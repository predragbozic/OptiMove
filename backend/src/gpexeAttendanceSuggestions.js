import { createHash } from "node:crypto";
import { rosterBasisForWorkspace } from "./activityRoster.js";
import { canApproveGpexeImport } from "./gpexeImportAccess.js";
import { effectiveApprovalStatus } from "./importsApprovalStatus.js";

// A previous reason is a suggestion only. Read access to the import list
// alone must never expose medical or individual attendance information.
async function canReadAttendance(client, ctx, team) {
  const basis = rosterBasisForWorkspace(ctx.workspace, ctx.authz, team);
  if (!basis) return false;
  if (basis === "platform_admin") return true;
  const { rows: [rights] } = await client.query(
    `select public.permission_word_honoured('load.roster.decide')
        and public.user_has_permission($1, 'load.roster.decide', $2, $3)
        and public.user_has_permission($1, 'load.view.team', $2, $3)
        and public.user_has_permission($1, 'load.view.athlete', $2, $3)
        and public.user_has_permission($1, 'athletes.view', $2, $3) as allowed`,
    [ctx.userId, ctx.workspace.type, ctx.workspace.scopeId],
  );
  return rights?.allowed === true;
}

// This additional gate is specific to reusing historical reasons. Ordinary
// attendance remains independent of the import switch. At write and replay
// the caller holds the team import mutex and roster/actor locks.
export async function mayReviewReasons(client, ctx, team, lock = false) {
  if (!(await canReadAttendance(client, ctx, team))) return false;
  const query = client.query.bind(client);
  if (lock) {
    await query("select 1 from training_load.gpexe_team_import_switch where owner_team_id = $1 for share", [team.id]);
    await query(`select 1 from training_load.gpexe_import_approvers where owner_team_id = $1
                   and user_id = $2 and revoked_at is null for share`, [team.id, ctx.userId]);
  }
  const native = await canApproveGpexeImport({ query }, ctx.userId, team.id);
  const approval = await effectiveApprovalStatus(query, { user: { id: ctx.userId }, sessionToken: ctx.sessionToken },
    { teamId: team.id, clubId: team.club_id, workspace: ctx.workspace }, native);
  return approval.canApprove === true;
}

export function missingRecordingIds(preview) {
  if (!Array.isArray(preview?.athletes) || !preview.athletes.length || preview.anomalies?.length ||
      preview.athletes.some(row => !row?.athleteId || row.notImported?.code === "athlete_not_linked")) return [];
  const recorded = new Set(preview.athletes.map(row => row.athleteId));
  return (preview.teamAthletesWithoutGpexeRecord || []).filter(row => row.athleteId && !recorded.has(row.athleteId)).map(row => row.athleteId);
}

// Select the two latest team sessions *before* looking for matching reasons.
// A gap, a session back with the team or a second session on the same day
// must not manufacture a run of absences. Injury flags alone never qualify.
export async function repeatedAbsences(client, ctx, teamId, candidate, excludeActivityId = null) {
  const ids = missingRecordingIds(candidate.preview);
  if (!ids.length || !candidate.sessionStartedAt || !candidate.previewHash) return [];
  const { rows } = await client.query(
    `with recent as materialized (
       select a.id, a.started_at, a.occurred_local_date
         from training.activities a
        where a.owner_scope = 'team' and a.owner_team_id = $1 and a.lifecycle_state <> 'superseded'
          and a.id is distinct from $4::uuid
          and coalesce(a.started_at, a.occurred_local_date::timestamp at time zone a.timezone_snapshot)
            >= $2::timestamptz - interval '14 days'
          and coalesce(a.started_at, a.occurred_local_date::timestamp at time zone a.timezone_snapshot) < $2
          and training.activity_has_roster(a.id)
        order by coalesce(a.started_at, a.occurred_local_date::timestamp at time zone a.timezone_snapshot) desc, a.id
        limit 2
     ), aliases as materialized (
       select s.id, aa.activity_id from recent s cross join lateral training.activity_alias_ids(s.id) aa
     ), candidates as materialized (
       select d.athlete_id, min(d.reason_key) as reason, min(s.started_at) as first_at,
              array_agg(d.id order by s.started_at, d.id) as decisions
         from recent s join aliases x on x.id = s.id
         join training.activity_athlete_decisions d on d.activity_id = x.activity_id
           and d.superseded_by_decision_id is null and d.athlete_id = any($3::uuid[])
        group by d.athlete_id
       having count(*) = 2 and count(distinct s.id) = 2 and count(distinct s.occurred_local_date) = 2
          and count(s.started_at) = 2 and bool_and(d.decision_kind = 'did_not_participate')
          and count(d.reason_key) = 2 and count(distinct d.reason_key) = 1
     ), evidence as materialized (
       select f.athlete_id from recent s cross join lateral training.canonical_activity_results(s.id) f
        where f.fact_kind = 'metric_value' and f.athlete_id in (select athlete_id from candidates)
       union all
       select o.athlete_id from aliases x join training.activity_source_observations o on o.activity_id = x.activity_id
        where o.resolved_at is null
     )
     select c.athlete_id, c.reason, c.decisions
       from candidates c join public.athletes p on p.id = c.athlete_id and p.is_active
       join training.participation_reasons r on r.key = c.reason and r.is_active and r.key <> 'other'
      where exists (select 1 from public.athlete_membership_periods m
                     join public.athlete_memberships current_team on current_team.id = m.membership_id
                       and current_team.team_id = m.team_id and current_team.athlete_id = m.athlete_id
                       and current_team.membership_type = 'team' and current_team.status = 'active'
                     where m.team_id = $1 and m.membership_type = 'team' and m.athlete_id = c.athlete_id
                       and m.valid_from <= c.first_at and m.valid_to is null)
        and not exists (select 1 from evidence where athlete_id = c.athlete_id)
      order by c.athlete_id`,
    [teamId, candidate.sessionStartedAt, ids, excludeActivityId],
  );
  return rows.map(row => ({
    athleteId: row.athlete_id, reasonKey: row.reason,
    // Fingerprint only. No notes, earlier IDs, author names or clinical flags.
    proof: createHash("sha256").update(JSON.stringify([
      ctx.userId, ctx.workspace.type, ctx.workspace.scopeId ?? null, teamId, candidate.id, candidate.previewHash,
      row.athlete_id, row.reason, row.decisions,
    ])).digest("hex"),
  }));
}
