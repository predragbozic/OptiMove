create table training_load.athlete_report_system_template (
  singleton boolean primary key default true check (singleton),
  draft_reference_id uuid not null references training_load.dashboard_reference_system_templates(id),
  published_reference_id uuid references training_load.dashboard_reference_system_templates(id),
  revision integer not null default 1 check (revision > 0),
  updated_by uuid not null references public.users(id),
  updated_at timestamptz not null default clock_timestamp()
);

alter table training_load.athlete_report_system_template enable row level security;
revoke all on training_load.athlete_report_system_template from public;
do $$
declare role_name text;
begin
  for role_name in select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
  loop
    execute format('revoke all on training_load.athlete_report_system_template from %I',role_name);
  end loop;
end
$$;
