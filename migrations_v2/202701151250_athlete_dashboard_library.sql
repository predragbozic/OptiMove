-- Keep the original singleton and assignments intact. A legacy reader must never
-- interpret a second dashboard's grant as access to My Training Load.
create table training_load.athlete_report_layouts (
  id uuid primary key default gen_random_uuid(),
  club_id uuid references public.clubs(id),
  source_draft_id uuid unique references training_load.athlete_dashboard_drafts(id),
  name text not null check (name=btrim(name) and length(name) between 1 and 200),
  description text not null default '' check (length(description)<=2000),
  reference_id uuid not null references training_load.dashboard_reference_system_templates(id),
  widgets jsonb not null check (jsonb_typeof(widgets)='array' and jsonb_array_length(widgets)<=16),
  revision integer not null check (revision>0),
  published_name text,
  published_reference_id uuid references training_load.dashboard_reference_system_templates(id),
  published_widgets jsonb,
  published_revision integer,
  updated_by uuid not null references public.users(id),
  updated_at timestamptz not null default clock_timestamp(),
  check (num_nonnulls(club_id,source_draft_id)=1),
  check ((club_id is not null and num_nonnulls(published_name,published_reference_id,published_widgets,published_revision)=0)
    or (num_nonnulls(published_name,published_reference_id,published_widgets,published_revision)=4
      and published_revision between 1 and revision and jsonb_typeof(published_widgets)='array'
      and jsonb_array_length(published_widgets) between 1 and 16))
);
create unique index athlete_layout_club_names on training_load.athlete_report_layouts(club_id,lower(name)) where club_id is not null;
create unique index athlete_layout_system_names on training_load.athlete_report_layouts(lower(published_name)) where club_id is null;
create unique index athlete_layout_published_club_names on training_load.athlete_report_layouts(club_id,lower(published_name)) where club_id is not null;

create table training_load.athlete_layout_assignments (
  id uuid primary key default gen_random_uuid(),
  dashboard_id uuid not null references training_load.athlete_report_layouts(id),
  team_id uuid not null references public.teams(id),
  athlete_id uuid references public.athletes(id),
  system_reference_id uuid references training_load.dashboard_reference_system_templates(id),
  club_reference_version_id uuid references training_load.dashboard_reference_versions(id),
  excluded boolean not null default false,
  include_team_average boolean not null default false,
  updated_by uuid not null references public.users(id),
  updated_at timestamptz not null default clock_timestamp(),
  unique nulls not distinct (team_id,athlete_id,dashboard_id),
  check ((excluded and athlete_id is not null and not include_team_average
    and num_nonnulls(system_reference_id,club_reference_version_id)=0)
    or (not excluded and num_nonnulls(system_reference_id,club_reference_version_id)=1))
);

alter table training_load.athlete_report_layouts enable row level security;
alter table training_load.athlete_layout_assignments enable row level security;

-- One read contract for the roster, GPS deep links and the athlete. Always
-- re-check the current club of the team and expose only published layouts.
create view training_load.athlete_dashboard_access with (security_invoker=true) as
  select id,team_id,athlete_id,report_key,system_reference_id,club_reference_version_id,
    excluded,include_team_average,updated_at,'My Training Load'::text as name,'system'::text as kind
  from training_load.athlete_report_assignments
  union all
  select a.id,a.team_id,a.athlete_id,a.dashboard_id::text,a.system_reference_id,a.club_reference_version_id,
    a.excluded,a.include_team_average,a.updated_at,l.published_name,case when l.club_id is null then 'system' else 'club' end
  from training_load.athlete_layout_assignments a
  join public.teams t on t.id=a.team_id
  join training_load.athlete_report_layouts l on l.id=a.dashboard_id
    and (l.club_id is null or l.club_id=t.club_id) and l.published_widgets is not null;

revoke all on training_load.athlete_report_layouts,training_load.athlete_layout_assignments,training_load.athlete_dashboard_access from public;
do $$
declare role_name text;
begin
  for role_name in select rolname from pg_roles where rolname in ('anon','authenticated','authenticator','service_role')
  loop
    execute format('revoke all on training_load.athlete_report_layouts,training_load.athlete_layout_assignments,training_load.athlete_dashboard_access from %I',role_name);
  end loop;
end
$$;
