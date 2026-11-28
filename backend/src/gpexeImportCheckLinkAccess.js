import { createHash } from "node:crypto";
import { lockClubCeiling } from "./clubCeilingLock.js";
import { lockTeamForImport } from "./gpexeImportWriter.js";

const WORDS = new Set(["import.check", "import.link"]);

// Candidate native standing check for callers that already hold a transaction.
// Legacy routes keep their current path until their bridge is deployed.
export async function lockImportCheckLinkStanding(k, { userId, token, clubId, teamId, scopeType, scopeId }, word) {
  if (!WORDS.has(word) || !token || !["club", "team"].includes(scopeType)
    || scopeId !== (scopeType === "club" ? clubId : teamId)) return false;
  await lockClubCeiling(k, [clubId], "shared");
  await lockTeamForImport(k, teamId);
  const owner = await k.query(
    "select 1 from public.teams t join public.clubs c on c.id=t.club_id "
    + "where t.id=$1 and c.id=$2 and coalesce(t.is_active,true) and coalesce(c.is_active,true) for share of t,c",
    [teamId, clubId],
  );
  if (!owner.rowCount) return false;

  const actor = await k.query("select public.lock_permission_actor($1,$2,$3) as basis", [userId, scopeType, scopeId]);
  if (actor.rows[0]?.basis === "platform_admin") return false;
  const nativeRole = scopeType === "club"
    ? "select 1 from public.user_club_roles where user_id=$1 and club_id=$2 and role='club_admin' and is_active"
    : "select 1 from public.user_team_roles where user_id=$1 and team_id=$2 and role='team_coach' and is_active";
  if (!(await k.query(nativeRole, [userId, scopeId])).rowCount) return false;
  const tokenHash = createHash("sha256").update(token).digest("base64url");
  const { rows: [{ allowed }] } = await k.query(`
    select exists(select 1 from public.auth_sessions s where s.user_id=$1 and s.token_hash=$2
                  and s.expires_at>clock_timestamp() for share)
       and exists(select 1 from public.user_workspace_preferences w where w.user_id=$1
                  and w.workspace_type=$3 and w.scope_id=$4 for share)
       and public.permission_word_honoured($5)
       and public.user_has_permission($1,$5,$3,$4) as allowed`,
    [userId, tokenHash, scopeType, scopeId, word],
  );
  return allowed === true;
}
