alter table plans.plan_days add column builder_edit_source_day_id uuid;
alter table plans.plans add column builder_edit_tracks_days boolean not null default false;

create schema program_push_private;
revoke all on schema program_push_private from public;

create table program_push_private.program_push_devices (
  endpoint text primary key,
  session_hash text not null references public.auth_sessions(token_hash) on delete cascade,
  p256dh text not null,
  auth text not null
);
create index program_push_devices_session_idx on program_push_private.program_push_devices(session_hash);

create table program_push_private.program_push_jobs (
  notification_id uuid not null references public.app_notifications(id) on delete cascade,
  endpoint text not null references program_push_private.program_push_devices(endpoint) on delete cascade,
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  primary key (notification_id, endpoint)
);
create index program_push_jobs_available_idx on program_push_private.program_push_jobs(available_at);
create index program_push_jobs_endpoint_idx on program_push_private.program_push_jobs(endpoint);
alter table program_push_private.program_push_devices enable row level security;
alter table program_push_private.program_push_jobs enable row level security;
revoke all on program_push_private.program_push_devices, program_push_private.program_push_jobs from public;

create function program_push_private.enqueue_program_push() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  insert into program_push_private.program_push_jobs(notification_id, endpoint)
  select new.id, d.endpoint from program_push_private.program_push_devices d
  join public.auth_sessions s on s.token_hash = d.session_hash
  where s.user_id = new.recipient_user_id and s.expires_at > now();
  return new;
end;
$$;
revoke all on function program_push_private.enqueue_program_push() from public;

-- Remove any access inherited from installation-wide default privileges.
do $$
declare
  grantee_name name;
begin
  for grantee_name in
    select distinct r.rolname
    from (
      select n.nspowner as owner_id, x.grantee
      from pg_namespace n cross join lateral aclexplode(n.nspacl) x
      where n.nspname = 'program_push_private'
      union all
      select c.relowner, x.grantee
      from pg_class c cross join lateral aclexplode(c.relacl) x
      where c.relnamespace = 'program_push_private'::regnamespace
      union all
      select p.proowner, x.grantee
      from pg_proc p cross join lateral aclexplode(p.proacl) x
      where p.pronamespace = 'program_push_private'::regnamespace
    ) a join pg_roles r on r.oid = a.grantee
    where a.grantee <> a.owner_id
  loop
    execute format('revoke all on schema program_push_private from %I', grantee_name);
    execute format('revoke all on all tables in schema program_push_private from %I', grantee_name);
    execute format('revoke all on function program_push_private.enqueue_program_push() from %I', grantee_name);
  end loop;
end;
$$;

create trigger enqueue_program_push after insert on public.app_notifications
for each row when (new.entity_type = 'plan' and new.type in (
  'weekly_plan_assigned', 'specific_program_assigned', 'weekly_plan_training_added',
  'assigned_program_day_added', 'assigned_program_block_added'
)) execute function program_push_private.enqueue_program_push();
