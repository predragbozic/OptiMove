-- Immutable snapshots. An inputs-only revision never replaces the last actual rating.
-- A batch owns one request key per actor. All its rows are written together.
create table public.athlete_team_fitness (
  team_id uuid not null references public.teams(id) on delete restrict,
  athlete_id uuid not null references public.athletes(id) on delete restrict,
  revision integer not null check (revision > 0),
  author_id uuid not null references public.users(id) on delete restrict,
  request_id uuid not null,
  request_hash text not null,
  created_at timestamptz not null default now(),
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object'),
  source text not null check (source in ('inputs', 'manual', 'estimate')),
  assessed_on date,
  level numeric(4,1) check (level between 0 and 100),
  purpose text check (purpose in ('general', 'press', 'control')),
  formula_version smallint,
  primary key (team_id, athlete_id, revision),
  unique (author_id, request_id, athlete_id),
  check ((source = 'inputs') = (level is null) and (level is null) = (assessed_on is null)),
  check ((source = 'estimate') = (purpose is not null) and (purpose is null) = (formula_version is null))
);
create index athlete_team_fitness_assessments
  on public.athlete_team_fitness (team_id, athlete_id, assessed_on desc, revision desc)
  where assessed_on is not null;
alter table public.athlete_team_fitness enable row level security;
revoke all on public.athlete_team_fitness from public;
-- Supabase may supply default grants for these roles. Local installations need neither role.
do $$
begin
  if exists (select from pg_roles where rolname='anon') then
    revoke all on public.athlete_team_fitness from anon;
  end if;
  if exists (select from pg_roles where rolname='authenticated') then
    revoke all on public.athlete_team_fitness from authenticated;
  end if;
end $$;
