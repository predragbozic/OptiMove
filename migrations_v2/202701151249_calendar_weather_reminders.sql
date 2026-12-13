create schema calendar_weather_private;
revoke all on schema calendar_weather_private from public;

create table calendar_weather_private.preferences (
  user_id uuid primary key references public.users(id) on delete cascade,
  hydration boolean not null default false,
  recovery boolean not null default false
);

create table calendar_weather_private.event_places (
  event_id uuid not null references calendar.events(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  event_revision integer not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  timezone text not null,
  primary key (event_id, user_id)
);

create table calendar_weather_private.event_dispatches (
  event_id uuid not null references calendar.events(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('hydration', 'recovery')),
  scheduled_for timestamptz not null,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  primary key (event_id, user_id, kind, scheduled_for)
);

alter table calendar_weather_private.preferences enable row level security;
alter table calendar_weather_private.event_places enable row level security;
alter table calendar_weather_private.event_dispatches enable row level security;
revoke all on all tables in schema calendar_weather_private from public;

-- Remove grants from installation-wide defaults, including grants to groups
-- whose members inherit them. PUBLIC was revoked separately above. Neither
-- the owner's rights nor defaults for any other schema are changed.
do $$
declare
  grantee_name name;
begin
  for grantee_name in
    select distinct r.rolname
    from (
      select n.nspowner as owner_id, x.grantee
      from pg_namespace n cross join lateral aclexplode(n.nspacl) x
      where n.nspname = 'calendar_weather_private'
      union all
      select c.relowner, x.grantee
      from pg_class c cross join lateral aclexplode(c.relacl) x
      where c.relnamespace = 'calendar_weather_private'::regnamespace
    ) a join pg_roles r on r.oid = a.grantee
    where a.grantee <> a.owner_id
  loop
    execute format('revoke all on schema calendar_weather_private from %I', grantee_name);
    execute format('revoke all on all tables in schema calendar_weather_private from %I', grantee_name);
  end loop;
end;
$$;
