import { lockGpexeWorkspaceSession } from "./gpexeRequestScope.js";
import { lockClubCeiling } from "./clubCeilingLock.js";
import { lockTeamForImport } from "./gpexeImportWriter.js";

const WORDS = new Set(["import.check", "import.link"]);

// Candidate native standing check for callers that already hold a transaction.
// Legacy routes keep their current path until their bridge is deployed.
export async function prepareImportCheckLinkStanding(k, { userId, token, clubId, teamId, scopeType, scopeId }, word) {
  if (!WORDS.has(word) || !token || !["club", "team"].includes(scopeType)
    || scopeId !== (scopeType === "club" ? clubId : teamId)) return false;
  await lockClubCeiling(k, [clubId], "shared");
  const hint = await k.query("select 1 from public.teams where id=$1 and club_id=$2 and coalesce(is_active,true)", [teamId, clubId]);
  if (!hint.rowCount) return false;
  let actor;
  try {
    actor = await k.query("select public.lock_permission_actor($1,$2,$3) as basis", [userId, scopeType, scopeId]);
  } catch (error) {
    // The team can move between the unlocked hint and the SQL actor check.
    // Every caller rolls back on false, including this aborted transaction.
    if (error.code === "55000" && error.message === "permissions: the club lock must be taken before the first row lock") return false;
    throw error;
  }
  if (actor.rows[0]?.basis === "platform_admin") return false;
  const nativeRole = scopeType === "club"
    ? "select 1 from public.user_club_roles where user_id=$1 and club_id=$2 and role='club_admin' and is_active"
    : "select 1 from public.user_team_roles where user_id=$1 and team_id=$2 and role='team_coach' and is_active";
  if (!(await k.query(nativeRole, [userId, scopeId])).rowCount) return false;
  const currentSession = await lockGpexeWorkspaceSession(k, { userId, token, scopeType, scopeId });
  if (!currentSession) return false;
  return {
    currentSession,
    async takeTeam() {
      await lockTeamForImport(k, teamId);
      const owner = await k.query(
        "select 1 from public.teams t join public.clubs c on c.id=t.club_id "
        + "where t.id=$1 and c.id=$2 and coalesce(t.is_active,true) and coalesce(c.is_active,true) for share of t,c",
        [teamId, clubId],
      );
      if (!owner.rowCount || !await currentSession()) return false;
      const { rows: [{ allowed }] } = await k.query(`
        select public.permission_word_honoured($1)
          and public.user_has_permission($2,$1,$3,$4) as allowed`,
        [word, userId, scopeType, scopeId],
      );
      return allowed === true;
    },
  };
}

export async function lockImportCheckLinkStanding(client, access, word) {
  const prepared = await prepareImportCheckLinkStanding(client, access, word);
  return prepared ? prepared.takeTeam() : false;
}
