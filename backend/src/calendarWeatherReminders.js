import { eventTargetsAthleteSql } from "./calendarAccess.js";
import { eventShowsPlaceSql } from "./calendarEventAccess.js";

export const weatherNoticeTypes = ["calendar_weather_hydration", "calendar_weather_recovery"];
export const weatherTypeListSql = weatherNoticeTypes.map(type => "'" + type + "'").join(", ");

export function validWeatherPlace({ latitude, longitude, timezone } = {}) {
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180
      || typeof timezone !== "string" || !timezone || timezone.length > 80 || /^[+-]/.test(timezone)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); return true; }
  catch { return false; }
}

export async function confirmWeatherPlace(executor, { eventId, athleteId, userId, latitude, longitude, timezone, eventRevision }) {
  return (await executor.query(`
    insert into calendar_weather_private.event_places(event_id, user_id, event_revision, latitude, longitude, timezone)
    select e.id, $3, e.revision, $4, $5, $6 from calendar.events e
    join calendar.event_types t on t.id = e.event_type_id
    join pg_timezone_names tz on tz.name = e.timezone
    join public.athletes profile on profile.id = $2 and profile.user_id = $3 and profile.is_active
    where e.id = $1 and e.revision = $7 and e.status = 'planned' and t.kind in ('training','match')
      and e.location_id is null and nullif(btrim(e.location), '') is null
      and e.day is not null and e.start_time is not null
      and (e.day + e.start_time) at time zone tz.name > now()
      and ${eventTargetsAthleteSql("e.id", "$2", "e.day")}
    on conflict (event_id, user_id) do update set event_revision = excluded.event_revision,
      latitude = excluded.latitude, longitude = excluded.longitude, timezone = excluded.timezone
    returning latitude, longitude, timezone`,
  [eventId, athleteId, userId, Number(latitude.toFixed(2)), Number(longitude.toFixed(2)), timezone, eventRevision])).rows[0] ?? null;
}

export async function readAthleteWeatherEvent(executor, { eventId, athleteId, userId, recovery = false }) {
  // The recovery dialog only needs a label. Follow the actual recipient's
  // current notice and end-day team, without joining any location or pin.
  if (recovery) {
    const { rows: [event] } = await executor.query(`
      select e.id, e.title, t.kind as "eventKind"
      from calendar.events e
      join calendar.event_types t on t.id = e.event_type_id
      join public.athletes profile on profile.id = $2 and profile.user_id = $3 and profile.is_active
      where e.id = $1 and ${eventTargetsAthleteSql("e.id", "$2", "coalesce(e.end_day, e.day)")}
        and exists (
          select 1 from public.app_notifications n
          where n.recipient_user_id = $3 and n.entity_id = e.id and n.type = 'calendar_weather_recovery'
            and ${weatherNoticeEligibleSql("n")}
        )`, [eventId, athleteId, userId]);
    return event ?? null;
  }
  const { rows: [row] } = await executor.query(`
    select e.id, e.revision, e.title, e.day::text, e.end_day::text as "endDay",
      e.start_time::text as "startTime", e.end_time::text as "endTime", e.timezone as timezone,
      t.kind as "eventKind",
      case when l.id is not null then coalesce(e.place_snapshot, l.legacy_place_snapshot, jsonb_build_object('name',l.name,'address',l.address,'latitude',l.latitude,'longitude',l.longitude))
        when ep.event_id is not null then jsonb_build_object('latitude',ep.latitude,'longitude',ep.longitude)
        when e.location is not null then jsonb_build_object('text',e.location)
      end as place
    from calendar.events e
    join calendar.event_types t on t.id = e.event_type_id and t.kind in ('training','match')
    join public.athletes profile on profile.id = $2 and profile.user_id = $3 and profile.is_active
    left join public.teams ot on ot.id = e.owner_team_id
    left join calendar.locations l on l.id = e.location_id and ${eventShowsPlaceSql("e","ot","l")}
    left join calendar_weather_private.event_places ep on ep.event_id = e.id and ep.user_id = $3
      and ep.event_revision = e.revision and e.location_id is null and nullif(btrim(e.location), '') is null
    where e.id = $1 and e.status = 'planned' and ${eventTargetsAthleteSql("e.id", "$2", "e.day")}`,
  [eventId, athleteId, userId]);
  return row ?? null;
}
// The event defines the instant. A private weather pin only changes where
// the forecast is read. An edit to the title or target list does not move it.
function reminderScheduleSql(event, prefs, zone) {
  return `cross join lateral (values
    ('hydration', ${prefs}.hydration,
      ((${event}.day + ${event}.start_time) at time zone ${zone}.name) - interval '60 minutes'),
    ('recovery', ${prefs}.recovery and (coalesce(${event}.end_day,${event}.day) + ${event}.end_time > ${event}.day + ${event}.start_time),
      ((coalesce(${event}.end_day,${event}.day) + ${event}.end_time) at time zone ${zone}.name) + interval '15 minutes')
  ) rule(kind, enabled, scheduled_for)`;
}

// Match the current occurrence in the bell, on open and before push delivery.
export function weatherNoticeEligibleSql(n, { delivery = false } = {}) {
  return `exists (select 1 from calendar.events we
    join calendar.event_types wt on wt.id = we.event_type_id and wt.kind in ('training','match')
    join public.athletes wa on wa.user_id = ${n}.recipient_user_id and wa.is_active
    join calendar_weather_private.preferences wp on wp.user_id = wa.user_id
    join pg_timezone_names wz on wz.name = we.timezone
    ${reminderScheduleSql("we", "wp", "wz")}
    where we.id = ${n}.entity_id and we.status = 'planned' and we.start_time is not null
      and ${n}.entity_type = 'calendar_event' and ${n}.type = 'calendar_weather_' || rule.kind
      and rule.enabled and extract(epoch from rule.scheduled_for)::bigint::text = ${n}.metadata->>'scheduledFor'
      ${delivery ? "and rule.scheduled_for <= statement_timestamp() and rule.scheduled_for > statement_timestamp() - interval '15 minutes'" : ""}
      and ${eventTargetsAthleteSql("we.id", "wa.id", "(case when rule.kind = 'recovery' then coalesce(we.end_day, we.day) else we.day end)")})`;
}

const candidates = `
  with candidates as (
    select distinct e.id as event_id, p.user_id, rule.kind, rule.scheduled_for
    from calendar.events e
    join calendar.event_types t on t.id = e.event_type_id and t.kind in ('training','match')
    join calendar_weather_private.preferences p on p.hydration or p.recovery
    join public.users u on u.id = p.user_id and u.is_active
    join public.athletes a on a.user_id = p.user_id and a.is_active
    join pg_timezone_names tz on tz.name = e.timezone
    ${reminderScheduleSql("e", "p", "tz")}
    where e.status = 'planned' and e.start_time is not null
      and (case when rule.kind = 'recovery' then coalesce(e.end_day, e.day) else e.day end)
        between ($1::timestamptz at time zone 'UTC')::date - 2 and ($1::timestamptz at time zone 'UTC')::date + 2
      and rule.enabled and rule.scheduled_for <= $1::timestamptz and rule.scheduled_for > $1::timestamptz - interval '15 minutes'
      and ${eventTargetsAthleteSql("e.id", "a.id", "(case when rule.kind = 'recovery' then coalesce(e.end_day, e.day) else e.day end)")}
      and not exists (select 1 from calendar_weather_private.event_dispatches d
        where d.event_id = e.id and d.user_id = p.user_id and d.kind = rule.kind
          and (d.scheduled_for = rule.scheduled_for or d.delivered_at is not null))
      and not exists (select 1 from public.app_notifications previous
        where previous.entity_type = 'calendar_event' and previous.entity_id = e.id and previous.recipient_user_id = p.user_id
          and previous.type = 'calendar_weather_' || rule.kind and previous.read_at is not null)
    order by rule.scheduled_for, e.id, p.user_id, rule.kind limit 200
  )`;

// Off by default. Preview uses the same candidate query but never writes or contacts a provider.
export async function processWeatherReminders({ pool, now = new Date(), mode = process.env.OPTIMOVE_WEATHER_REMINDERS }) {
  if (!["preview", "deliver"].includes(mode)) return { mode: "off", count: 0 };
  if (mode === "preview") {
    const rows = await pool.query(candidates + " select count(*)::int as count from candidates", [now]);
    return { mode, count: rows.rows[0].count };
  }
  const result = await pool.query(candidates + `,
    claimed as (
      insert into calendar_weather_private.event_dispatches(event_id, user_id, kind, scheduled_for)
      select event_id, user_id, kind, scheduled_for from candidates on conflict do nothing returning event_id, user_id, kind, scheduled_for
    ), inserted as (
      insert into public.app_notifications(recipient_user_id, type, title, body, entity_type, entity_id, metadata)
      select c.user_id, 'calendar_weather_' || c.kind,
        case c.kind when 'hydration' then 'Hydration before training' else 'Recovery after training' end,
        case c.kind when 'hydration' then 'Bring water. Open your event for the conditions and hydration information.'
          else 'Open your event for recovery information.' end,
        'calendar_event', c.event_id, jsonb_build_object('scheduledFor', extract(epoch from c.scheduled_for)::bigint)
      from candidates c join claimed r using (event_id, user_id, kind, scheduled_for)
      returning id, recipient_user_id
    ), push as (
      insert into program_push_private.program_push_jobs(notification_id, endpoint)
      select i.id, d.endpoint from inserted i
      join public.auth_sessions s on s.user_id = i.recipient_user_id and s.expires_at > now()
      join program_push_private.program_push_devices d on d.session_hash = s.token_hash
      on conflict do nothing
    )
    select count(*)::int as count from inserted`, [now]);
  return { mode, count: result.rows[0].count };
}
