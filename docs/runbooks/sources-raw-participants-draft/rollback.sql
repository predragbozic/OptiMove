begin;
set local search_path=pg_catalog;
set local lock_timeout='5s';
do $guard$
declare
  routine regprocedure := 'training_load.hold_gpexe_team_lock(uuid,text)'::regprocedure;
  original text := '(''connection change'',''first connection'',''session time zone change'')';
  checked text := '(''connection change'',''first connection'',''session time zone change'',''athlete link'',''check'',''check source'',''binding'',''ending a binding'',''moving the team to another club'',''ending a source instance'')';
  original_hash constant text := 'fa686ac3a0f9771e0a53a435d1cc2d44';
  checked_hash constant text := 'fdfbbb63cd63ff3730500c299f666bfe';
  definition text;
  body text;
begin
  if not pg_try_advisory_xact_lock(822026) then raise exception 'Raw participants adoption: migrator active'; end if;
  lock table training_load.source_provider_admission,training_load.source_provider_attempts,
    training_load.source_provider_attempt_teams,public.schema_migrations in share mode nowait;
  if (select count(*) from public.schema_migrations where (migration_name,checksum) in (
      ('migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql','661ed721a59c5257a3868939d8d33d48031d29ca11b09091ad1908f3e7421cdc'),
      ('migrations_v2/202612271000_messages_v125_closed_send.sql','a22ef283b943f39820beb8df43d512125c3723fc18fc25a26da4f8434c93c509')) )<>2
    or exists (select from public.schema_migrations where migration_name>'migrations_v2/202612271000_messages_v125_closed_send.sql'
      and migration_name not in ('migrations_v2/202612281000_training_load_v126_sources_closed_identity.sql','migrations_v2/202612291000_training_load_v127_sources_raw_team_participants.sql'))
    or not exists (select from public.schema_migrations where migration_name='migrations_v2/202612291000_training_load_v127_sources_raw_team_participants.sql' and checksum='68c4e3df45fcef5a913431525491b0c34f31cb4a199448a547c3617ec5dd3367')
    or not exists (select from public.schema_migrations where migration_name='migrations_v2/202612281000_training_load_v126_sources_closed_identity.sql'
      and checksum='f9bc274cf20acf63d07cbf62963e967a9f145183d484a9704bf36cf95b3d8368')
    or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)'))
      is distinct from '11a33e7da5f7a9d60c2eb94235c32c32'
    or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
      from training_load.source_provider_admission) is distinct from true
    or exists (select from training_load.source_provider_attempts)
    or exists (select from training_load.source_provider_attempt_teams)
    or not exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
      and conname='source_provider_admission_closed' and convalidated
      and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))')
    or (select md5(prosrc) from pg_proc where oid='training_load.source_provider_store_closed()'::regprocedure)
      is distinct from '952568303b4b671a17dd04ced6660840'
    or (select count(*) from pg_trigger where not tgisinternal and tgrelid in (
      'training_load.source_provider_admission'::regclass,'training_load.source_provider_attempts'::regclass,
      'training_load.source_provider_attempt_teams'::regclass))<>3
    or (select count(*) from pg_trigger where not tgisinternal and tgenabled='O' and tgtype=62
      and tgqual is null and tgnargs=0 and tgfoid='training_load.source_provider_store_closed()'::regprocedure
      and (tgrelid,tgname) in (
        ('training_load.source_provider_admission'::regclass,'source_provider_admission_keep_closed'),
        ('training_load.source_provider_attempts'::regclass,'source_provider_attempts_keep_closed'),
        ('training_load.source_provider_attempt_teams'::regclass,'source_provider_attempt_teams_keep_closed')))<>3
  then raise exception 'Raw participants adoption requires the exact closed and unused Sources store'; end if;

  select pg_get_functiondef(oid),prosrc into strict definition,body from pg_proc
    where oid=routine and proowner=current_user::regrole and not prosecdef
      and provolatile='v' and proconfig is null;
  if md5(body)<>checked_hash or cardinality(string_to_array(definition,checked))<>2
    or md5(replace(body,checked,original))<>original_hash then
    raise exception 'Raw participants restore refused: guard fingerprint changed';
  end if;
  execute replace(definition,checked,original);
  if (select md5(prosrc) from pg_proc where oid=routine) is distinct from original_hash then
    raise exception 'Raw participants restore refused: v124 body mismatch';
  end if;
  delete from public.schema_migrations where migration_name='migrations_v2/202612291000_training_load_v127_sources_raw_team_participants.sql'
    and checksum='68c4e3df45fcef5a913431525491b0c34f31cb4a199448a547c3617ec5dd3367';
  if not found then raise exception 'Raw participants restore refused: migration record missing'; end if;
end
$guard$;
commit;
