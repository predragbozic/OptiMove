import { pool } from "./db.js";
import { lockTeamForImport } from "./gpexeImportWriter.js";
import { loadRosterSnapshot, resolveRosterTarget, RosterError } from "./activityRoster.js";
import { lockAliasSet, lockRosterDecider, commitCertainlyRefused, withinBound } from "./activityRosterCommands.js";
import { activityInjuryAnnotations, injuryAnnotationView } from "./activityInjuryAnnotations.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new RosterError(404, "notFound", "Not found.");

export async function setActivityInjury(ctx, activityId, athleteId, body) {
  if (!UUID.test(athleteId)) throw notFound();
  if (!body || typeof body.marked !== "boolean" || !UUID.test(body.requestId)
    || (body.expectedEventId !== null && !UUID.test(body.expectedEventId))) {
    throw new RosterError(400, "invalid_injury_change", "Choose an injury status and refresh the roster before saving.");
  }
  const athleteKey = athleteId.toLowerCase();
  const requestId = body.requestId.toLowerCase();
  const expectedEventId = body.expectedEventId?.toLowerCase() ?? null;
  const client = await pool.connect();
  let committing = false;
  let broken = false;
  const onError = () => { broken = true; };
  client.on("error", onError);
  try {
    await client.query("begin");
    await client.query("set local lock_timeout = '3s'");
    const target = await resolveRosterTarget(client, ctx, activityId);
    await lockRosterDecider(client, ctx, target, true);
    const teamId = String(target.team.id);
    const clubId = String(target.team.club_id);
    if (target.basis !== "platform_admin") {
      const rights = (await client.query(
        "select public.user_has_permission($1, 'load.view.athlete', $2, $3) and public.user_has_permission($1, 'athletes.view', $2, $3) as allowed",
        [ctx.userId, ctx.workspace.type, ctx.workspace.scopeId],
      )).rows[0];
      if (!rights?.allowed) throw notFound();
    }
    await lockTeamForImport(client, teamId);
    const { canonicalId, aliasIds } = await lockAliasSet(client, activityId);
    const locked = await resolveRosterTarget(client, ctx, canonicalId);
    if (String(locked.team.id) !== teamId || locked.basis !== target.basis) throw notFound();

    const { athletes } = await loadRosterSnapshot(client, canonicalId);
    const athlete = athletes.find(row => row.athleteId === athleteKey);
    if (!athlete) throw notFound();
    const active = await client.query("select id from public.athletes where id = $1 and is_active for share", [athleteKey]);
    if (!active.rowCount) throw notFound();

    const current = (await activityInjuryAnnotations(client, canonicalId, teamId, clubId)).get(athleteKey) ?? injuryAnnotationView(null);
    const prior = (await client.query(
      "select id, marked, athlete_id, owner_team_id, owner_club_id, activity_id, actor_id, previous_id from training.activity_injury_annotations where id = $1",
      [requestId],
    )).rows[0];
    if (prior) {
      if (String(prior.actor_id) !== String(ctx.userId) || String(prior.owner_team_id) !== teamId || String(prior.owner_club_id) !== clubId
        || String(prior.athlete_id) !== athleteKey || !aliasIds.includes(String(prior.activity_id))
        || prior.marked !== body.marked || (prior.previous_id ?? null) !== expectedEventId) {
        throw new RosterError(409, "injury_request_conflict", "Refresh the roster and try again.");
      }
    } else {
      if (current.eventId !== expectedEventId) {
        throw new RosterError(409, "injury_changed", "Injury status changed. Refresh the roster and try again.");
      }
      if (body.marked && !athlete.measured) {
        throw new RosterError(409, "injury_requires_measured", "You can add this annotation to a measured athlete.");
      }
      if (current.marked !== body.marked) {
        await client.query(
          "insert into training.activity_injury_annotations (id, activity_id, owner_team_id, owner_club_id, athlete_id, marked, previous_id, actor_id) values ($1, $2, $3, $4, $5, $6, $7, $8)",
          [requestId, canonicalId, teamId, clubId, athleteKey, body.marked, expectedEventId, ctx.userId],
        );
        await client.query("update training_load.activity_roster_m3a_use set first_checked_write_at = clock_timestamp() where singleton and first_checked_write_at is null");
        current.eventId = requestId;
        current.marked = body.marked;
      }
    }
    committing = true;
    await withinBound(client.query("commit"), 3000);
    return { status: 200, body: { injury: current } };
  } catch (error) {
    if (committing && !commitCertainlyRefused(error)) {
      broken = true;
      throw new RosterError(503, "outcome_unknown", "The injury update could not be confirmed. Refresh the roster before trying again.");
    }
    await client.query("rollback").catch(() => { broken = true; });
    if (["55P03", "40P01"].includes(error?.code)) {
      throw new RosterError(503, "roster_busy", "The session is being changed. Try again.");
    }
    if (error?.code === "23505") throw new RosterError(409, "injury_request_conflict", "Refresh the roster and try again.");
    throw error;
  } finally {
    client.removeListener("error", onError);
    if (broken) client.on("error", () => {});
    client.release(broken);
  }
}
