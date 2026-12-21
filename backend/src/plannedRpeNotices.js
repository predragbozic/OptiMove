import { WEEKLY_PLAN_SESSION_FILTER_SQL } from "./trainingLoadAccess.js";
import { athleteTrainingLoadAllowed } from "./athleteTrainingLoadLicence.js";
import { emitRealtimeEvent } from "./realtime.js";

// Same logical identity as the RPE form, even after editing regenerates
// physical session IDs. Never include a workout name or any measurement.
const pending = `
  from plans.plan_sessions ps
  join plans.plan_days pd on pd.id = ps.plan_day_id
  join plans.plans p on p.id = pd.plan_id
  join public.athletes a on a.id = p.athlete_id
  where ${WEEKLY_PLAN_SESSION_FILTER_SQL}
    and a.is_active and a.user_id is not null
    and ps.rpe_explicit
    and training_load.planned_rpe_actionable(p.id, pd.date, ps.training_load_enabled, ps.rpe_enabled, ps.rpe_explicit)
    and not exists (select 1 from training_load.session_feedback sf
                    where sf.logical_session_id = ps.logical_session_id and sf.athlete_id = p.athlete_id)
    and not exists (select 1 from plans.plans legacy where legacy.edit_source_plan_id = p.id
                    and legacy.is_edit_draft and legacy.legacy_pre_migration_draft)`;

// Called in the same transaction as publication. At read time the bell
// rechecks the live request AND the athlete's local date before pagination,
// counting or marking read. Future sessions need no separate scheduler.
export async function queuePlannedRpeNotices(client, planIds, actorId, logicalId = null) {
  if (!planIds.length) return [];
  const { rows } = await client.query(
    `select distinct p.athlete_id ${pending} and p.id = any($1::uuid[]) and ($2::uuid is null or ps.logical_session_id = $2)`, [planIds, logicalId],
  );
  const eligible = [];
  for (const row of rows) {
    if (await athleteTrainingLoadAllowed(row.athlete_id, client.query.bind(client))) eligible.push(row.athlete_id);
  }
  if (!eligible.length) return [];
  const sent = await client.query(
    `insert into public.app_notifications (recipient_user_id, actor_user_id, type, title, body, entity_type, entity_id, metadata, dedupe_key)
     select a.user_id, $2, 'training_load_planned_reminder', 'Rate your session',
            'Weekly plan · ' || to_char(pd.date, 'DD.MM.YYYY')
              || coalesce(' · ' || to_char(ps.session_time, 'HH24:MI'), ' · ' || nullif(ps.am_pm::text,''), ''),
            'training_load_planned_session', ps.logical_session_id,
            jsonb_build_object('sessionDate', to_char(pd.date, 'YYYY-MM-DD'), 'explicitRequest', true),
            'requested_rpe:v1:' || a.user_id || ':' || ps.logical_session_id || ':' || to_char(pd.date, 'YYYY-MM-DD')
     ${pending} and p.id = any($1::uuid[]) and a.id = any($3::uuid[]) and ($4::uuid is null or ps.logical_session_id = $4)
     on conflict (dedupe_key) where dedupe_key is not null do update
       set body = excluded.body where app_notifications.body is distinct from excluded.body
     returning recipient_user_id`,
    [planIds, actorId, eligible, logicalId],
  );
  return [...new Set(sent.rows.map(row => row.recipient_user_id))];
}

export const plannedRpeVisibleSql = `exists (
  select 1 ${pending}
    and a.user_id = n.recipient_user_id and ps.logical_session_id = n.entity_id
    and to_char(pd.date, 'YYYY-MM-DD') = n.metadata->>'sessionDate'
    and pd.date <= (now() at time zone coalesce(a.device_timezone, 'UTC'))::date
)`;

export function emitPlannedRpeNotices(users) {
  for (const id of users) emitRealtimeEvent(id, "notifications_changed", { type: "training_load_planned_reminder" });
}
