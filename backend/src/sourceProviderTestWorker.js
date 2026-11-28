import { createHash, randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function shortTransaction(pool, work) {
  const client = await pool.connect();
  let committing = false;
  let reusable = true;
  try {
    await client.query("begin");
    await client.query("set local statement_timeout='4s'");
    const result = await work(client);
    committing = true;
    await client.query("commit");
    return result;
  } catch (error) {
    // A lost COMMIT response is not authority to send or return an effect.
    reusable = !committing && await client.query("rollback").then(() => true, () => false);
    throw error;
  } finally {
    client.release(!reusable);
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
        const answer = await invokeTransport(payload,{ signal });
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
  deadlineMs = 5000, leaseMs = 30000, now = () => performance.now(),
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
        return command(client,"reserve",input,budget);
      });
      if (prepared !== "reserved") return { status:prepared };
      const acquired = await shortTransaction(pool,async client => {
        const budget = remaining();
        if (budget <= 0) return { status:"not_sent" };
        const status = await command(client,"consume",input,budget);
        if (status !== "dispatching") return { status };
        const payload = await loadTransport(client,{ connectionId, clubId:input.club });
        if (payload == null || remaining() <= 0) {
          return { status:await command(client,"finalize",input,1,"not_sent") };
        }
        return { status,payload };
      });
      if (acquired.status !== "dispatching") return { status:acquired.status };
      // Check after COMMIT acknowledgement, when the DB checkout is gone.
      const outcome = await runTransport(invokeTransport,acquired.payload,remaining);
      return await shortTransaction(pool,async client => {
        const status = await command(client,"finalize",input,1,outcome.status);
        if (status === "missing") return { status };
        if (status !== outcome.status) return { status:"unknown" };
        if (!["succeeded","failed"].includes(status)) return { status };
        const value = await applyResult(client,{ attemptId,connectionId,clubId:input.club },outcome);
        return { status,value };
      });
    } catch {
      return { status:"unknown" };
    }
  };
}
