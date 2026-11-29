import { createHash } from "node:crypto";

// Holds the exact selected workspace and authenticated cookie-session for one
// transaction. Call after the permission/legacy actor lock and before any
// candidate or team lock. The returned check handles wall-clock expiry.
export async function lockGpexeWorkspaceSession(client, { userId, token, scopeType, scopeId }) {
  if (!token || !["platform", "club", "team"].includes(scopeType)
    || (scopeType === "platform" ? scopeId !== null : !scopeId)) return null;
  const preference = await client.query(
    "select scope_id from public.user_workspace_preferences where user_id=$1 and workspace_type=$2 and scope_id is not distinct from $3::uuid for share",
    [userId, scopeType, scopeId],
  );
  if (!preference.rowCount) return null;
  const hash = createHash("sha256").update(String(token)).digest("base64url");
  const session = await client.query(
    "select id from public.auth_sessions where user_id=$1 and token_hash=$2 and expires_at>clock_timestamp() for share",
    [userId, hash],
  );
  if (!session.rowCount) return null;
  const sessionId = session.rows[0].id;
  return async () => (await client.query(
    "select id from public.auth_sessions where id=$1 and expires_at>clock_timestamp()",
    [sessionId],
  )).rowCount > 0;
}
