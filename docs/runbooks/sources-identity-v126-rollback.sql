begin;
set local search_path=pg_catalog,public;
set local lock_timeout='5s';
do $migrator$
begin
  if not pg_try_advisory_xact_lock(822026) then raise exception 'Identity fence: migration runner active'; end if;
end
$migrator$;
lock table training_load.source_provider_admission, training_load.source_provider_attempts,
  training_load.source_provider_attempt_teams, public.schema_migrations in share mode nowait;

do $gate$
declare
  target regprocedure := 'training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)'::regprocedure;
  definition text;
begin
  if (select count(*)=3 from public.schema_migrations where (migration_name,checksum) in (
    ('migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql','661ed721a59c5257a3868939d8d33d48031d29ca11b09091ad1908f3e7421cdc'),
    ('migrations_v2/202612271000_messages_v125_closed_send.sql','a22ef283b943f39820beb8df43d512125c3723fc18fc25a26da4f8434c93c509'),
    ('migrations_v2/202612281000_training_load_v126_sources_closed_identity.sql','f9bc274cf20acf63d07cbf62963e967a9f145183d484a9704bf36cf95b3d8368')
  )) is distinct from true
  or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
    and migration_name>'migrations_v2/202612271000_messages_v125_closed_send.sql'
    and migration_name<>'migrations_v2/202612281000_training_load_v126_sources_closed_identity.sql')
  or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
    from training_load.source_provider_admission) is distinct from true
  or exists (select from training_load.source_provider_attempts)
  or exists (select from training_load.source_provider_attempt_teams)
  or not exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
    and conname='source_provider_admission_closed' and contype='c' and convalidated
    and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))')
  or (select count(*) from pg_trigger where not tgisinternal and tgenabled='O' and tgtype=62
      and tgqual is null and tgnargs=0 and tgfoid=to_regprocedure('training_load.source_provider_store_closed()')
      and (tgrelid,tgname) in (
        ('training_load.source_provider_admission'::regclass,'source_provider_admission_keep_closed'),
        ('training_load.source_provider_attempts'::regclass,'source_provider_attempts_keep_closed'),
        ('training_load.source_provider_attempt_teams'::regclass,'source_provider_attempt_teams_keep_closed')))<>3
  or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.source_provider_store_closed()'))
      is distinct from '952568303b4b671a17dd04ced6660840'
  then raise exception 'Identity fence: expected exact closed and unused Sources store'; end if;

  if exists (select from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid=target and a.grantee<>p.proowner)
  then raise exception 'Identity fence: unexpected command grants'; end if;

  select pg_get_functiondef(p.oid) into strict definition from pg_proc p where p.oid=target
    and p.proowner=current_user::regrole and not p.prosecdef and p.provolatile='v'
    and p.proconfig=array['search_path=pg_catalog','lock_timeout=2s'] and md5(p.prosrc)='11a33e7da5f7a9d60c2eb94235c32c32';
  if cardinality(string_to_array(definition,$before$    if exists (
      select from training_load.gpexe_athlete_identity_requests
      where owner_team_id=any(selected_teams) and status='running'
        and started_at>clock_timestamp()-interval '180 seconds'
    ) then return 'busy'; end if;

    with elapsed as ($before$))<>2 then
    raise exception 'Identity fence: ambiguous command seam';
  end if;
  execute replace(definition,$before$    if exists (
      select from training_load.gpexe_athlete_identity_requests
      where owner_team_id=any(selected_teams) and status='running'
        and started_at>clock_timestamp()-interval '180 seconds'
    ) then return 'busy'; end if;

    with elapsed as ($before$,$after$    with elapsed as ($after$);
  if not exists (select from pg_proc where oid=target and md5(prosrc)='7317867b2c029535d06a5d4167b98568') then
    raise exception 'Identity fence: installed command body differs';
  end if;
  delete from public.schema_migrations
  where migration_name='migrations_v2/202612281000_training_load_v126_sources_closed_identity.sql' and checksum='f9bc274cf20acf63d07cbf62963e967a9f145183d484a9704bf36cf95b3d8368';
  if not found then raise exception 'Identity fence: restored registry record is missing'; end if;
end
$gate$;
commit;
