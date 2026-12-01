import { pool } from "./db.js";
import { EventError, notFound } from "./calendarEventAccess.js";
import { isUuid } from "./calendarEventService.js";

export async function effectiveDefaultEventType(clubId, types) {
  if (!types.length) return null;
  const installed = (await pool.query("select to_regclass('calendar.platform_event_defaults') is not null as ready")).rows[0].ready;
  if (!installed) return null;
  return effectiveType(await readPreferences(clubId), types);
}

async function readPreferences(clubId) {
  const { rows: [preferences] } = await pool.query(
    `select c.event_type_id as club_type,
            case when $1::uuid is null then p.event_type_id else c.event_type_id end as selected_type,
            case when $1::uuid is null then p.event_type_id else inherited.id end as inherited_type
       from (values (true)) as config(singleton)
       left join calendar.platform_event_defaults p using (singleton)
       left join calendar.club_event_defaults c on c.club_id = $1
       left join calendar.event_types source on source.id = p.event_type_id
       left join calendar.event_types inherited on inherited.owner_scope = 'club'
            and inherited.owner_club_id = $1 and inherited.seed_key = source.seed_key`, [clubId],
  );
  return preferences;
}

function effectiveType(preferences, types) {
  const available = new Set(types.map(type => String(type.id)));
  return [preferences.club_type, preferences.inherited_type].find(id => available.has(String(id))) ?? null;
}

export async function readEventDefaults(clubId) {
  const preferences = await readPreferences(clubId);
  const { rows } = await pool.query(
    `select t.id, t.label
       from calendar.event_types t
      where t.archived_at is null and
            (($1::uuid is null and t.owner_scope = 'system' and t.seed_key is not null)
             or (t.owner_scope = 'club' and t.owner_club_id = $1))
      order by t.sort_order, t.label, t.id`, [clubId],
  );
  return {
    types: rows.map(({ id, label }) => ({ id, label })),
    selectedId: preferences.selected_type,
    effectiveId: effectiveType(preferences, rows),
  };
}

export async function saveEventDefaults(userId, clubId, body) {
  const id = body?.eventTypeId;
  if (id !== null && !isUuid(id)) throw new EventError(400, "invalid_event_type", "Choose an available event type.");
  let result;
  try {
    result = clubId === null
      ? await pool.query(
        `with authorized as materialized (select calendar.lock_event_writer_basis($2, 'user', $2, 'platform_admin')),
              eligible as materialized (
                select id from calendar.event_types
                 where id = $1 and owner_scope = 'system' and seed_key is not null and archived_at is null
                   and exists (select 1 from authorized) for share
              )
         insert into calendar.platform_event_defaults (singleton, event_type_id)
         select true, $1::uuid from authorized
          where $1::uuid is null or exists (select 1 from eligible)
         on conflict (singleton) do update set event_type_id = excluded.event_type_id`, [id, userId],
      )
      : await pool.query(
        `with authorized as materialized (select calendar.lock_settings_writer_checked($3, $1, null)),
              eligible as materialized (
                select id from calendar.event_types
                 where id = $2 and owner_scope = 'club' and owner_club_id = $1 and archived_at is null
                   and exists (select 1 from authorized) for share
              )
         insert into calendar.club_event_defaults (club_id, event_type_id)
         select $1::uuid, $2::uuid from authorized
          where $2::uuid is null or exists (select 1 from eligible)
         on conflict (club_id) do update set event_type_id = excluded.event_type_id`, [clubId, id, userId],
      );
  } catch (error) {
    if (error?.code === "42501") throw notFound();
    throw error;
  }
  if (!result.rowCount) throw notFound();
}
