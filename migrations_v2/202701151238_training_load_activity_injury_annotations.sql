create table training.activity_injury_annotations (
  id uuid primary key,
  ordinal bigint generated always as identity unique,
  activity_id uuid not null,
  owner_team_id uuid not null,
  owner_club_id uuid not null,
  athlete_id uuid not null,
  marked boolean not null,
  previous_id uuid references training.activity_injury_annotations(id),
  actor_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp()
);

-- Activity IDs remain audit pointers after a GPS undo removes an activity.
-- Inserts still require an active canonical team session and an active athlete.
create function training.activity_injury_annotation_guard() returns trigger
language plpgsql set search_path = pg_catalog, training, public as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'Activity injury annotations are append-only';
  end if;
  perform training.assert_canonical_team_activity(new.activity_id, new.owner_team_id, 'activity_injury_annotations');
  if not exists (select 1 from public.teams where id = new.owner_team_id and club_id = new.owner_club_id) then
    raise exception 'Activity injury annotation team must be in the active club';
  end if;
  if not exists (select 1 from public.athletes a join training.activity_roster(new.activity_id) r on r.athlete_id = a.id
                 where a.id = new.athlete_id and a.is_active) then
    raise exception 'Athlete must be active';
  end if;
  if new.previous_id is not null and not exists (
    select 1 from training.activity_injury_annotations prior
    join training.activity_alias_ids(new.activity_id) aliases on aliases.activity_id = prior.activity_id
    where prior.id = new.previous_id and prior.athlete_id = new.athlete_id
      and prior.owner_team_id = new.owner_team_id and prior.owner_club_id = new.owner_club_id
  ) then
    raise exception 'Activity injury annotation must follow the same athlete and session';
  end if;
  return new;
end $$;

create trigger activity_injury_annotation_insert
  before insert on training.activity_injury_annotations
  for each row execute function training.activity_injury_annotation_guard();

create trigger activity_injury_annotation_immutable
  before update or delete or truncate on training.activity_injury_annotations
  for each statement execute function training.activity_injury_annotation_guard();

create index activity_injury_annotations_session_athlete_idx
  on training.activity_injury_annotations(owner_club_id, owner_team_id, activity_id, athlete_id, ordinal desc);

alter table training.activity_injury_annotations enable row level security;

-- Repeat the private audit boundary even with Supabase default role grants.
do $acl$
declare target record; grant_row record;
begin
  for target in
    select c.oid::regclass::text as name, c.relowner as owner_id, c.relacl as acl, c.relkind as kind
    from pg_class c where c.oid in ('training.activity_injury_annotations'::regclass,
      'training.activity_injury_annotations_ordinal_seq'::regclass)
    union all
    select p.oid::regprocedure::text, p.proowner, p.proacl, 'f'::"char"
    from pg_proc p where p.oid = 'training.activity_injury_annotation_guard()'::regprocedure
  loop
    for grant_row in select distinct a.grantee from aclexplode(coalesce(target.acl, acldefault(case target.kind when 'S' then 's'::"char" else target.kind end, target.owner_id))) a
      where a.grantee <> target.owner_id
    loop
      execute format('revoke all on %s %s from %s',
        case target.kind when 'f' then 'function' when 'S' then 'sequence' else 'table' end,
        target.name, case when grant_row.grantee = 0 then 'PUBLIC' else quote_ident(pg_get_userbyid(grant_row.grantee)) end);
    end loop;
  end loop;
end
$acl$;
