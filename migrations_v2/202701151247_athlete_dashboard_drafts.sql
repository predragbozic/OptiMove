-- Private authoring only. No relation to a club, a publication or an athlete assignment.
-- The existing system template and its published snapshot remain untouched.
create table training_load.athlete_dashboard_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id),
  name text not null check (name=btrim(name) and length(name) between 1 and 200),
  description text not null default '' check (length(description)<=2000),
  reference_id uuid not null references training_load.dashboard_reference_system_templates(id),
  widgets jsonb not null check (jsonb_typeof(widgets)='array' and jsonb_array_length(widgets)<=16),
  revision integer not null default 1 check (revision>0),
  updated_at timestamptz not null default clock_timestamp()
);

create unique index athlete_dashboard_draft_owner_name
  on training_load.athlete_dashboard_drafts(owner_id,lower(name));
alter table training_load.athlete_dashboard_drafts enable row level security;
revoke all on training_load.athlete_dashboard_drafts from public;
do $$
declare role_name text;
begin
  for role_name in select rolname from pg_roles where rolname in ('anon','authenticated','authenticator','service_role')
  loop
    execute format('revoke all on training_load.athlete_dashboard_drafts from %I',role_name);
  end loop;
end
$$;
