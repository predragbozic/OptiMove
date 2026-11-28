import { createHash, randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { readSourceProviderQuota } from "./sourceProviderQuota.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class AttemptCommitUnconfirmed extends Error {
  constructor(result, cause) {
    super("Sources transaction commit was not acknowledged", { cause });
    this.result = result;
  }
}

const deadlineElapsed = Symbol("deadlineElapsed");

async function bounded(work, remaining) {
  const ms = remaining();
  if (ms <= 0) throw deadlineElapsed;
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise((_,reject) => { timer = setTimeout(() => reject(deadlineElapsed),ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function shortTransaction(pool, work, remaining) {
  let connection;
  let checkout;
  try {
    connection = await bounded(() => {
      checkout = pool.connect();
      return checkout;
    },remaining);
  } catch (error) {
    if (error === deadlineElapsed) checkout?.then(late => late.release(true),() => {});
    throw error;
  }
  let committing = false;
  let reusable = true;
  let result;
  const client = { query: (...args) => bounded(() => connection.query(...args),remaining) };
  try {
    await client.query("begin");
    await client.query("select set_config('statement_timeout',$1,true)",[String(Math.max(1,remaining()))]);
    result = await bounded(() => work(client),remaining);
    committing = true;
    await client.query("commit");
    return result;
  } catch (error) {
    // A timed out transaction is destroyed. The bounded query wrapper stops
    // any asynchronous continuation from issuing a later query on it.
    reusable = !committing && error !== deadlineElapsed
      && await client.query("rollback").then(() => true,() => false);
    throw committing ? new AttemptCommitUnconfirmed(result,error) : error;
  } finally {
    connection.release(!reusable);
  }
}

async function readScope(client, context, sessionToken, connectionId) {
  const hash = createHash("sha256").update(sessionToken).digest("base64url");
  // The SQL command repeats current session, workspace and permission checks
  // under its ordered locks. This read deliberately takes no earlier row lock.
  const { rows: [scope] } = await client.query(`
    select s.id as session_id,c.owner_club_id as club_id
    from public.auth_sessions s cross join training_load.source_credential_connections c
    where s.user_id=$1 and s.token_hash=$2 and s.expires_at>clock_timestamp()
      and c.id=$3 and c.source_system='gpexe' and c.owner_scope='club'
      and ($4::uuid is null or c.owner_club_id=$4)
  `, [context.userId,hash,connectionId,context.workspace.scopeId ?? null]);
  return scope;
}

async function command(client, phase, input, deadlineMs, outcome = null) {
  const scope = [phase,input.attemptId,input.digest,input.actor,input.session,input.club,input.connection,input.workspace];
  const lease = [input.leaseMs,deadlineMs,outcome];
  const statement = input.actorBasis
    ? "select training_load.source_provider_claim_command($1,$2,$3,$4,$5,$6,$7,$8,$9,'test',null,null,$10,$11,$12) as status"
    : "select training_load.source_provider_claim_command($1,$2,$3,$4,$5,$6,$7,$8,'test',null,null,$9,$10,$11) as status";
  const values = input.actorBasis ? [...scope,input.actorBasis,...lease] : [...scope,...lease];
  const { rows: [{ status }] } = await client.query(statement,values);
  return status;
}

const scopedSessionExpired = Symbol("scopedSessionExpired");

async function requireUnexpiredSession(client, input) {
  const session = await client.query(`
    select from public.auth_sessions where id=$1 and user_id=$2 and expires_at>clock_timestamp()
  `, [input.session, input.actor]);
  if (!session.rowCount) throw scopedSessionExpired;
}

async function verifySettledReceipt(client, input, status) {
  const standing = await client.query(`
    select training_load.source_provider_claim_standing($1,$2,$3,$4,$5) as allowed
  `, [input.actor,input.club,input.workspace,input.actorBasis,input.session]);
  if (!standing.rows[0].allowed) return "missing";
  const proof = await client.query(`
    select from training_load.source_provider_attempts p
    join training_load.source_connection_audit a on a.connection_id=p.connection_id
      and a.metadata->>'attempt_id'=p.id::text
      and a.performed_by_user_id=p.actor_id and a.basis=p.actor_basis and a.action=p.operation
    where p.id=$1 and p.actor_id=$2 and p.club_id=$3 and p.connection_id=$4
      and p.actor_basis=$5 and p.workspace_type=$6 and p.operation='test'
      and p.state=$7 and p.counted
      and p.nonce_digest=sha256($8::bytea || uuid_send($9::uuid))
      and (($7='succeeded' and a.outcome='ok') or ($7='failed' and a.outcome in ('failed','refused')))
  `, [input.attemptId,input.actor,input.club,input.connection,input.actorBasis,input.workspace,status,input.digest,input.session]);
  await requireUnexpiredSession(client,input);
  return proof.rowCount === 1 ? "confirmed" : "unknown";
}

async function runTransport(invokeTransport, payload, remaining) {
  const budget = remaining();
  if (budget <= 0) return { status:"not_sent" };
  const controller = new AbortController();
  const { signal } = controller;
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ status:"unknown" });
    },budget);
  });
  try {
    return await Promise.race([timeout, Promise.resolve().then(async () => {
      if (signal.aborted || remaining() <= 0) return { status:"not_sent" };
      try {
        const answer = await invokeTransport(payload,{ signal, budgetMs: remaining() });
        if (signal.aborted || remaining() <= 0) return { status:"unknown" };
        if (answer?.sent === false) return { status:"not_sent" };
        if (answer?.sent !== true || typeof answer.ok !== "boolean") return { status:"unknown" };
        return { status:answer.ok ? "succeeded" : "failed", value:answer.value };
      } catch {
        return { status:"unknown" };
      }
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// Internal dark worker. When it is eventually called from a route, context
// must come from resolveConnectionAdmin and sessionToken from requireAuth.
// There is no mount, environment switch, transport default, or fallback to
// the legacy provider when SQL refuses this attempt.
export function createClosedSourceTestWorker({
  enabled = false, persistedBasis = false, pool, loadTransport, invokeTransport, applyResult,
  deadlineMs = 5000, leaseMs = 30000, now = () => performance.now(), captureOrdinal = false, reconcileReceipt = false,
} = {}) {
  if (enabled !== true) return async () => ({ status:"disabled" });
  if (!pool || [loadTransport,invokeTransport,applyResult].some(callback => typeof callback !== "function")
    || !Number.isSafeInteger(deadlineMs) || !Number.isSafeInteger(leaseMs)
    || deadlineMs < 1 || deadlineMs >= leaseMs || leaseMs > 120000) {
    throw new Error("Incomplete Sources Test worker configuration");
  }

  return async ({ context, sessionToken, connectionId, attemptId } = {}) => {
    if (!UUID.test(context?.userId ?? "") || !UUID.test(connectionId ?? "") || !UUID.test(attemptId ?? "")
      || typeof sessionToken !== "string" || !sessionToken) return { status:"missing" };
    const workspace = context.workspace;
    if (context.basis === "platform_admin" && workspace?.type === "club" && !persistedBasis) {
      // Existing routes allow this case. v121 cannot represent it because
      // its club standing is native-only. Admission stays off until parity.
      return { status:"unsupported_scope" };
    }
    const native = context.basis === "club_admin" && workspace?.type === "club" && UUID.test(workspace.scopeId ?? "");
    const platform = context.basis === "platform_admin" && (
      (workspace?.type === "platform" && workspace.scopeId == null)
      || (persistedBasis && workspace?.type === "club" && UUID.test(workspace.scopeId ?? ""))
    );
    if (!native && !platform) return { status:"missing" };

    const hardDeadline = now() + deadlineMs;
    const remaining = () => Math.max(0,Math.floor(hardDeadline - now()));
    let input;
    let reachedTransport=false;
    try {
      const prepared = await shortTransaction(pool,async client => {
        const gate = await client.query("select from training_load.source_provider_admission where singleton and enabled and epoch>0");
        if (!gate.rowCount) return "disabled";
        const scope = await readScope(client,context,sessionToken,connectionId);
        if (!scope) return "missing";
        const budget = remaining();
        if (budget <= 0) return "not_sent";
        input = { attemptId, actor:context.userId, session:scope.session_id, club:scope.club_id,
          connection:connectionId, workspace:workspace.type, digest:randomBytes(32), leaseMs,
          actorBasis:persistedBasis ? context.basis : null };
        const status = await command(client,"reserve",input,budget);
        if (status === "reserved" && captureOrdinal) {
          const counts = await readSourceProviderQuota(client,{ actor:input.actor,connection:input.connection,omitAttempt:input.attemptId });
          input.attemptNo = Math.max(counts.per_user,counts.per_connection)+1;
        }
        return status;
      },remaining);
      if (prepared !== "reserved") return { status:prepared };
      const acquired = await shortTransaction(pool,async client => {
        const budget = remaining();
        if (budget <= 0) return { status:"not_sent" };
        const status = await command(client,"consume",input,budget);
        if (status !== "dispatching") return { status };
        const payload = await loadTransport(client,{ connectionId, clubId:input.club });
        if (payload == null || payload.refusal || remaining() <= 0) {
          const status = await command(client,"finalize",input,1,"not_sent");
          return status === "not_sent" && payload?.refusal ? { status, refusal: payload.refusal } : { status };
        }
        return { status,payload };
      },remaining);
      if (acquired.status !== "dispatching") return acquired;
      // Check after COMMIT acknowledgement, when the DB checkout is gone.
      reachedTransport=true;
      const outcome = await runTransport(invokeTransport,acquired.payload,remaining);
      return await shortTransaction(pool,async client => {
        const status = await command(client,"finalize",input,1,outcome.status);
        if (status === "missing") return { status };
        if (status !== outcome.status) return { status:"unknown" };
        if (!["succeeded","failed"].includes(status)) return { status };
        const value = await applyResult(client,{ attemptId,connectionId,clubId:input.club,context,attemptNo:input.attemptNo },outcome);
        await requireUnexpiredSession(client,input);
        return { status,value };
      },remaining);
    } catch (error) {
      if (reconcileReceipt && error instanceof AttemptCommitUnconfirmed && error.result?.value?.result && input?.actorBasis && remaining() > 0) {
        try {
          const { status, value } = error.result;
          const proof = await shortTransaction(pool,client => verifySettledReceipt(client,input,status),remaining);
          if (proof === "missing") return { status:"missing" };
          if (proof === "confirmed") {
            return { status,value:{ ...value,result:{ ...value.result,commitConfirmation:"verified_after_commit_error" } } };
          }
        } catch (verificationError) {
          if (verificationError === scopedSessionExpired) return { status:"missing" };
        }
      }
      if (error === scopedSessionExpired) return { status:"missing" };
      if (!reachedTransport && (error === deadlineElapsed || error?.cause === deadlineElapsed || error?.code === "57014")) {
        return { status:"not_sent" };
      }
      return { status:"unknown" };
    }
  };
}
