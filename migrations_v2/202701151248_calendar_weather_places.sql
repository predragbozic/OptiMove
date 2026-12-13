alter table calendar.locations add column if not exists latitude double precision;
alter table calendar.locations add column if not exists longitude double precision;
alter table calendar.locations add column if not exists timezone text;
alter table calendar.locations add constraint calendar_place_coordinates_pair
  check ((latitude is null and longitude is null) or
         (latitude is not null and longitude is not null and latitude between -90 and 90 and longitude between -180 and 180));

alter table calendar.events add column if not exists place_snapshot jsonb;

-- An event from before 1248 has no snapshot. Until the first catalog edit,
-- the location still holds exactly what was known at rollout. Keep that value
-- on the location's own id, once, without rewriting events or their revisions.
-- Earlier catalog versions cannot be reconstructed.
alter table calendar.locations add column legacy_place_snapshot jsonb;

create function calendar.capture_legacy_place() returns trigger
language plpgsql set search_path = pg_catalog, calendar as $$
begin
  new.legacy_place_snapshot := old.legacy_place_snapshot;
  if old.legacy_place_snapshot is null and exists (
    select 1 from calendar.events e where e.location_id = old.id and e.place_snapshot is null
  ) then
    new.legacy_place_snapshot := jsonb_build_object(
      'name', old.name, 'address', old.address, 'note', old.note,
      'latitude', old.latitude, 'longitude', old.longitude, 'timezone', old.timezone);
  end if;
  return new;
end
$$;

create trigger capture_legacy_place before update on calendar.locations
for each row execute function calendar.capture_legacy_place();

create function calendar.capture_event_place() returns trigger
language plpgsql set search_path = pg_catalog, calendar as $$
begin
  if TG_OP = 'UPDATE' then
    if new.location_id is not distinct from old.location_id then return new; end if;
  end if;
  new.place_snapshot := null;
  if new.location_id is not null then
    select jsonb_build_object('name', l.name, 'address', l.address, 'note', l.note,
      'latitude', l.latitude, 'longitude', l.longitude, 'timezone', l.timezone)
      into new.place_snapshot from calendar.locations l where l.id = new.location_id for share;
  end if;
  return new;
end
$$;

create trigger capture_event_place before insert or update of location_id on calendar.events
for each row execute function calendar.capture_event_place();
