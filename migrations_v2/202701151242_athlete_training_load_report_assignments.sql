create table training_load.athlete_report_assignments (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id),
  athlete_id uuid references public.athletes(id),
  report_key text not null default 'my_training_load' check (report_key = 'my_training_load'),
  system_reference_id uuid references training_load.dashboard_reference_system_templates(id),
  club_reference_version_id uuid references training_load.dashboard_reference_versions(id),
  excluded boolean not null default false,
  updated_by uuid not null references public.users(id),
  updated_at timestamptz not null default clock_timestamp(),
  unique nulls not distinct (team_id, athlete_id, report_key),
  check (
    (excluded and athlete_id is not null and system_reference_id is null and club_reference_version_id is null)
    or (not excluded and num_nonnulls(system_reference_id, club_reference_version_id) = 1)
  )
);

alter table training_load.athlete_report_assignments enable row level security;
revoke all on training_load.athlete_report_assignments from public;
do $$
declare role_name text;
begin
  for role_name in select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
  loop
    execute format('revoke all on training_load.athlete_report_assignments from %I',role_name);
  end loop;
end
$$;

