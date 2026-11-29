import { createHash } from "node:crypto";

// Activation is a separate staged permission change. The unnumbered SQL
// packet alone preserves the existing mounted approval path.
export async function approvalScopeForRequest(query, req, access, commandKind = "approve") {
  if (access.platformAdmin) return undefined;
  const { rows: [stage] } = await query(
    "select public.permission_word_honoured('import.approve') as active, to_regclass('training_load.import_approve_scope_witness') is not null as installed",
  );
  if (!stage.active) return undefined;
  if (!stage.installed || !req.sessionToken) return null;
  const { type, scopeId } = access.workspace;
  if (!["club", "team"].includes(type)) return null;
  if (type === "team") {
    const { rows: [right] } = await query(
      "select public.user_has_permission($1,'import.approve','team',$2) as allowed",
      [req.user.id, access.teamId],
    );
    if (String(scopeId) !== String(access.teamId) || !right.allowed) return null;
  } else {
    if (String(scopeId) !== String(access.clubId)) return null;
    const { rows: [policy] } = await query(
      "select to_regprocedure('training_load.imports_club_exception_allowed(uuid,uuid,uuid,text)') is not null as installed",
    );
    if (!policy.installed) return null;
  }
  return {
    commandKind, actor: req.user.id, team: access.teamId, club: access.clubId, scopeType: type, scopeId,
    sessionHash: createHash("sha256").update(req.sessionToken).digest("base64url"),
  };
}

export async function beginApprovalScope(client, scope, candidateId) {
  if (!scope) return;
  await client.query(
    "select training_load.import_approve_scope_begin($1,$2,$3,$4,$5,$6,$7,$8)",
    [scope.actor, scope.team, candidateId, scope.club, scope.scopeType, scope.scopeId, scope.sessionHash, scope.commandKind ?? "approve"],
  );
}

export async function finishApprovalScope(client, scope, candidateId) {
  if (!scope) return;
  await assertApprovalScope(client, scope, candidateId);
  await client.query("select training_load.import_approve_scope_finish_command()");
}

export async function readWithApprovalScope(pool, scope, candidateId, read) {
  if (!scope) return read(pool);
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("begin isolation level read committed");
    await client.query("select set_config('lock_timeout','5s',true), set_config('statement_timeout','20s',true), set_config('idle_in_transaction_session_timeout','15s',true)");
    await beginApprovalScope(client, scope, candidateId);
    await assertApprovalScope(client, scope, candidateId);
    const answer = await read(client);
    await client.query("rollback");
    return answer;
  } catch (error) {
    await client.query("rollback").catch(() => { broken = true; });
    throw error;
  } finally {
    client.release(broken);
  }
}

export async function assertApprovalScope(client, scope, candidateId) {
  if (scope) await client.query(
    "select * from training_load.import_approve_scope_right($1,$2,$3,false,$4)",
    [scope.actor,scope.team,candidateId,scope.commandKind ?? "approve"],
  );
}
