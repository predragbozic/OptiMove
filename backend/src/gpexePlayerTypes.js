import { createHash } from "node:crypto";
import { lockRosterDecider } from "./activityRosterCommands.js";
import { rosterBasisForWorkspace, RosterError } from "./activityRoster.js";
import { mayReviewReasons } from "./gpexeAttendanceSuggestions.js";
import { writeImportedAthleteTypes } from "./activityTypeChangeService.js";

const writes = new Set(["created", "supplemented", "corrected", "manual_replaced"]);
const MAX_SHARE = 0.6;
const MIN_PEERS = 3;

// Only whole-session GPS values being written. No drills, coaching estimates,
// scaled recordings, helper values or retained corrections in the comparison.
export function recordedPlayers(preview) {
  const players = new Map();
  for (const a of preview?.athletes || []) {
    if (!a.athleteId || a.notImported || a.blocksSession || a.gps?.status !== "measured" || a.trackChoice?.stale) continue;
    const whole = (a.results || []).filter(r => r.level === "full" && writes.has(r.outcome) && !r.manualCorrectionKept);
    if (whole.length !== 1) continue;
    players.set(a.athleteId, a.scaleRecording ? [] : whole[0].values || []);
  }
  return players;
}

function trainingOnly(candidate) {
  const session = candidate.preview?.session;
  // Reclassifying a match in the team dropdown cannot turn on a suggestion.
  return session?.activityTypeKey === "training_session" &&
    (candidate.suggestedActivityTypeKey == null || candidate.suggestedActivityTypeKey === "training_session") &&
    ["FULL TRAINING", "TRAINING", "TRAINING SESSION"].includes(String(session.categoryName).trim().toUpperCase());
}

const POWER = "more.complementary_data.power.distance";

// Use verified conditions of the three HMLD bands (25–60, 60–75 and 75+ W/kg).
// No matching by display name or assuming a missing band was zero.
async function powerZones(client, team, players) {
  const ids = [...new Set([...players.values()].flat().filter(v => v.sourceMetricKey?.startsWith(POWER))
    .map(v => v.metricDefinitionId))];
  if (!ids.length) return new Map();
  const { rows } = await client.query(
    `select d.id, v.condition_description as config from training_load.metric_definitions d
       join training_load.metric_definition_versions v on v.id=d.current_version_id and v.metric_definition_id=d.id
      where d.id=any($1::uuid[]) and d.state='active' and v.unit='m'
        and (d.owner_scope='system' or d.owner_club_id=$2)`, [ids, team.club_id]);
  const zones = new Map();
  for (const { id, config: c } of rows) {
    if (c?.unit !== "W/kg") continue;
    if (c.operator === "between" && c.min === 25 && c.max === 60) zones.set(id, "z25");
    if (c.operator === "between" && c.min === 60 && c.max === 75) zones.set(id, "z60");
    if (c.operator === ">=" && c.value === 75) zones.set(id, "z75");
  }
  return zones;
}

function loads(values, zones) {
  const metrics = new Map();
  for (const v of values) {
    if (v.value == null || v.value === "" || !Number.isFinite(Number(v.value)) || Number(v.value) < 0) continue;
    const value = Number(v.value);
    let key;
    if (v.sourceMetricKey === "athlete_session.total_distance" && v.unit === "m" && value > 0) key = "distance";
    if (v.unit === "m" && [POWER, POWER + ".open_top"].includes(v.sourceMetricKey)) key = zones.get(v.metricDefinitionId);
    if (v.unit === "count" && Number.isInteger(value)) {
      if (v.sourceMetricKey === "more.events.acceleration_events_count") key = "acc";
      if (v.sourceMetricKey === "more.events.deceleration_events_count") key = "dec";
    }
    if (!key || !v.metricDefinitionId) continue;
    // Ambiguous mappings cannot support a comparison.
    metrics.set(key, metrics.has(key) ? null : { value, definition: v.metricDefinitionId });
  }
  for (const [key, parts] of [["hmld", ["z25", "z60", "z75"]], ["acc_dec", ["acc", "dec"]]]) {
    const inputs = parts.map(p => metrics.get(p));
    if (inputs.every(Boolean)) metrics.set(key, {
      value: inputs.reduce((total, part) => total + part.value, 0),
      definition: inputs.map(p => p.definition).join("/"),
    });
  }
  return metrics;
}

export function lowTrainingLoads(candidate, players, zones) {
  if (!trainingOnly(candidate) || players.size <= MIN_PEERS) return [];
  const measurements = [...players].map(([id, values]) => [id, loads(values, zones)]);
  const suggested = new Map();
  const combined = new Map();
  // Give the coach one reason, even if several metrics qualify.
  for (const metric of ["distance", "hmld", "acc_dec", "acc", "dec"]) {
    const measured = measurements.map(([id, values]) => [id, values.get(metric)])
      .filter(([, v]) => v).sort((a, b) => a[1].value - b[1].value);
    for (const [athleteId, own] of measured) {
      if (suggested.has(athleteId)) continue;
      const peers = measured.filter(([id, v]) => id !== athleteId && v.definition === own.definition);
      if (peers.length < MIN_PEERS) continue;
      const middle = (peers.length - 1) / 2;
      const median = (peers[Math.floor(middle)][1].value + peers[Math.ceil(middle)][1].value) / 2;
      if (median > 0 && own.value <= median * MAX_SHARE) {
        // The sum can explain a low Acc or Dec, never qualify on its own.
        // Median(Acc + Dec) need not equal median(Acc) + median(Dec).
        const hint = { athleteId, metric, value: own.value, median };
        if (metric === "acc_dec") combined.set(athleteId, hint);
        else suggested.set(athleteId, combined.get(athleteId) ?? hint);
      }
    }
  }
  return [...suggested.values()];
}

// Choose the most recent team roster first, including a possible intervening
// return to training. Only current decisions and the latest annotation count.
async function recentInjuries(client, team, candidate, ids, excludeId) {
  const { rows } = await client.query(
    `with previous as materialized (
       select a.id, a.started_at,
              (a.occurred_local_date + 1)::timestamp at time zone a.timezone_snapshot as day_end
         from training.activities a
        where a.owner_scope='team' and a.owner_team_id=$1 and a.lifecycle_state <> 'superseded'
          and a.id is distinct from $4::uuid
          and coalesce(a.started_at, a.occurred_local_date::timestamp at time zone a.timezone_snapshot)
              >= $2::timestamptz - interval '14 days'
          and coalesce(a.started_at, a.occurred_local_date::timestamp at time zone a.timezone_snapshot) < $2
          and training.activity_has_roster(a.id)
        order by coalesce(a.started_at, a.occurred_local_date::timestamp at time zone a.timezone_snapshot) desc, a.id
        limit 1
     ), aliases as materialized (
       select aa.activity_id from previous p cross join lateral training.activity_alias_ids(p.id) aa
     ), flags as (
       select distinct on (i.athlete_id) i.athlete_id, i.marked, i.id
       from training.activity_injury_annotations i join aliases x using(activity_id)
       where i.owner_team_id=$1 and i.owner_club_id=$5 and i.athlete_id=any($3::uuid[])
       order by i.athlete_id, i.ordinal desc
     ), absences as (
       select d.athlete_id, min(d.id::text) as id
       from training.activity_athlete_decisions d join aliases x using(activity_id)
       where d.athlete_id=any($3::uuid[]) and d.superseded_by_decision_id is null
       group by d.athlete_id having count(*)=1 and bool_and(d.decision_kind='did_not_participate'
           and d.reason_key in ('contact_injury','non_contact_injury'))
     )
     select a.id, p.id as previous_id, f.id as flag_id, d.id as decision_id
       from previous p cross join public.athletes a
       left join flags f on f.athlete_id=a.id left join absences d on d.athlete_id=a.id
      where a.id=any($3::uuid[]) and a.is_active and (f.marked or d.id is not null)
        and exists (select 1 from public.athlete_membership_periods m
                     join public.athlete_memberships now_team on now_team.id=m.membership_id
                       and now_team.team_id=m.team_id and now_team.athlete_id=m.athlete_id
                       and now_team.membership_type='team' and now_team.status='active'
                    where m.team_id=$1 and m.membership_type='team' and m.athlete_id=a.id
                      and (m.valid_from<=p.started_at or
                           (p.started_at is null and p.day_end <= $2 and m.valid_from < p.day_end))
                      and m.valid_to is null)
        and training.session_type_offered('rtp_session', $5, false)`,
    [team.id, candidate.sessionStartedAt, ids, excludeId, team.club_id],
  );
  return new Map(rows.map(r => [r.id, r]));
}

export async function playerTypeReview(client, ctx, team, candidate, excludeId = null) {
  const players = recordedPlayers(candidate.preview);
  const review = { eligibleIds: [...players.keys()], suggestions: [] };
  // A correction of an imported measurement must not imply that a player
  // exception already saved in Activities will be reset to the team type.
  if (!excludeId && players.size && candidate.preview.session?.activityTypeSource === "imported_session") {
    const { rows } = await client.query(
      `select p.athlete_id, t.activity_type_key
         from training_load.metric_source_connections c
         join training_load.metric_events e on e.source_connection_id=c.id
         join training.activity_metric_event_links l on l.metric_event_id=e.id and l.link_status='confirmed'
         join training.activities a on a.id=training.resolve_canonical_activity_id(l.activity_id)
         join training.activity_participants p on p.activity_id=a.id and p.merge_status='canonical'
         join training.participant_activity_types t on t.participant_id=p.id and t.ended_at is null
        where c.source_system='gpexe' and c.owner_scope='team' and c.owner_team_id=$1 and c.state='active'
          and a.owner_team_id=$1 and e.source_external_id=$2 and p.athlete_id=any($3::uuid[])`,
      [team.id, "team_session:" + candidate.gpexeTeamSessionId, review.eligibleIds]);
    if (rows.length) review.existing = Object.fromEntries(rows.map(r => [r.athlete_id, r.activity_type_key]));
  }
  if (!trainingOnly(candidate) || players.size <= MIN_PEERS || !candidate.sessionStartedAt) return review;
  const low = lowTrainingLoads(candidate, players, await powerZones(client, team, players));
  if (!low.length) return review;
  const injuries = await recentInjuries(client, team, candidate, low.map(a => a.athleteId), excludeId);
  for (const player of low) {
    const prior = injuries.get(player.athleteId);
    if (!prior || review.existing?.[player.athleteId]) continue;
    // A fingerprint for detecting stale reviews, never an authorization token.
    const proof = createHash("sha256").update(JSON.stringify([ctx.userId, ctx.workspace.type, ctx.workspace.scopeId,
      team.id, candidate.id, candidate.previewHash, player, prior])).digest("hex");
    review.suggestions.push({ ...player, proof });
  }
  return review;
}

export async function authorizePlayerTypes(client, ctx, team) {
  const basis = rosterBasisForWorkspace(ctx.workspace, ctx.authz, team);
  if (!basis) return null;
  await lockRosterDecider(client, ctx, { team, basis }, true);
  return await mayReviewReasons(client, ctx, team, true) ? basis : null;
}

export async function applyPlayerTypes(client, ctx, team, basis, candidate, activityId, choices) {
  const review = choices.some(c => c.proof)
    ? await playerTypeReview(client, ctx, team, candidate, activityId)
    : { eligibleIds: [...recordedPlayers(candidate.preview).keys()] };
  for (const choice of choices) {
    if (!review.eligibleIds.includes(choice.athleteId) ||
        (choice.proof && !review.suggestions.some(s => s.athleteId === choice.athleteId && s.proof === choice.proof))) {
      throw new RosterError(409, "athlete_type_changed", "Reopen this session and check player types.");
    }
  }
  await writeImportedAthleteTypes({ client, ctx, teamId: team.id, clubId: team.club_id, basis, activityId,
    sessionTypeKey: candidate.preview.session.activityTypeKey }, choices);
}
