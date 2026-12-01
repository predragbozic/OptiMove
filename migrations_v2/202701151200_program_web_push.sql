alter table plans.plan_days add column builder_edit_source_day_id uuid;
alter table plans.plans add column builder_edit_tracks_days boolean not null default false;

create table public.program_push_devices (
  endpoint text primary key,
  session_hash text not null references public.auth_sessions(token_hash) on delete cascade,
  p256dh text not null,
  auth text not null
);
create index program_push_devices_session_idx on public.program_push_devices(session_hash);

create table public.program_push_jobs (
  notification_id uuid not null references public.app_notifications(id) on delete cascade,
  endpoint text not null references public.program_push_devices(endpoint) on delete cascade,
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  primary key (notification_id, endpoint)
);
create index program_push_jobs_available_idx on public.program_push_jobs(available_at);
create index program_push_jobs_endpoint_idx on public.program_push_jobs(endpoint);
alter table public.program_push_devices enable row level security;
alter table public.program_push_jobs enable row level security;
revoke all on public.program_push_devices, public.program_push_jobs from public;

create function public.enqueue_program_push() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  insert into public.program_push_jobs(notification_id, endpoint)
  select new.id, d.endpoint from public.program_push_devices d
  join public.auth_sessions s on s.token_hash = d.session_hash
  where s.user_id = new.recipient_user_id and s.expires_at > now();
  return new;
end;
$$;
revoke all on function public.enqueue_program_push() from public;
do $$
declare
  browser_role text;
begin
  for browser_role in select rolname from pg_roles where rolname in ('anon', 'authenticated') loop
    execute format('revoke all on public.program_push_devices, public.program_push_jobs from %I', browser_role);
    execute format('revoke all on function public.enqueue_program_push() from %I', browser_role);
  end loop;
end;
$$;

create trigger enqueue_program_push after insert on public.app_notifications
for each row when (new.entity_type = 'plan' and new.type in (
  'weekly_plan_assigned', 'specific_program_assigned', 'weekly_plan_training_added',
  'assigned_program_day_added', 'assigned_program_block_added'
)) execute function public.enqueue_program_push();
