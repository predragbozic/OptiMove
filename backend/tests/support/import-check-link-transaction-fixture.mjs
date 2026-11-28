import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { DISPOSABLE_DATABASE_NAME_PATTERN } from "./disposable-db.mjs";

const words = new Set(["import.check", "import.link"]);

// Disposable-only pilot for transaction order. Supply the existing team
// lock from the application imported after the private URL is configured.
export async function runImportTeamEffectFixture(pool, lockTeam, context, word, effect) {
  assert.ok(words.has(word));
  const k = await pool.connect();
  try {
    const { rows: [{ database }] } = await k.query("select current_database() as database");
    assert.match(database, DISPOSABLE_DATABASE_NAME_PATTERN);
    await k.query("begin isolation level read committed");
    await k.query("set local lock_timeout='3s'");
    if (!await authorized(k, lockTeam, context, word)) {
      await k.query("rollback");
      return { status: "missing" };
    }
    const result = await effect(k);
    await k.query("commit");
    return { status: "ok", result };
  } catch (error) {
    await k.query("rollback").catch(() => {});
    throw error;
  } finally {
    k.release();
  }
}

async function authorized(k, lockTeam, { userId, token, clubId, teamId, scopeType, scopeId }, word) {
  if (!token || !["club", "team"].includes(scopeType)
    || scopeId !== (scopeType === "club" ? clubId : teamId)) return false;
  await k.query("select public.lock_club_ceiling(array[$1::uuid], 'shared')", [clubId]);
  await lockTeam(k, teamId);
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

export async function reclaimStaleImportCheckFixture(k, teamId, staleMinutes) {
  return (await k.query(`
    update training_load.gpexe_import_checks
       set status='failed',finished_at=now(),error_code='abandoned',
           error_message='The check stopped reporting progress (for example the server restarted).'
     where owner_team_id=$1 and status='running' and heartbeat_at<now()-make_interval(mins=>$2)
     returning id`, [teamId, staleMinutes])).rows.map(row => row.id);
}
