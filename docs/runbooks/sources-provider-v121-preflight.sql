begin read only;
set local lock_timeout='2s';
set local statement_timeout='3s';
do $require_v119$
begin
  if (select relowner from pg_class where oid='training_load.source_provider_admission'::regclass)
      is distinct from current_user::regrole::oid then
    raise exception 'v121 requires the existing Sources store owner';
  end if;
  if not exists (select from public.schema_migrations where
      migration_name='migrations_v2/202612211000_training_load_v119_sources_provider_team_pointer_generations.sql'
      and checksum='55178f2f8ed4cdb7a738431383997532b15d4b03f7001b76004e1119029df99d')
    or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name>'migrations_v2/202612211000_training_load_v119_sources_provider_team_pointer_generations.sql')
    or not exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
      and conname='source_provider_admission_closed' and contype='c' and convalidated
      and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))')
    or (select count(*) from pg_trigger where not tgisinternal and tgrelid in (
      'training_load.source_provider_admission'::regclass,
      'training_load.source_provider_attempts'::regclass,
      'training_load.source_provider_attempt_teams'::regclass)) <> 3
    or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
      from training_load.source_provider_admission) is distinct from true
    or exists(select from training_load.source_provider_attempts)
    or exists(select from training_load.source_provider_attempt_teams)
    or (select count(*) from pg_trigger where not tgisinternal and tgenabled='O'
      and (tgrelid,tgname) in (
        ('training_load.source_provider_admission'::regclass,'source_provider_admission_keep_closed'),
        ('training_load.source_provider_attempts'::regclass,'source_provider_attempts_keep_closed'),
        ('training_load.source_provider_attempt_teams'::regclass,'source_provider_attempt_teams_keep_closed')
      ) and tgfoid=to_regprocedure('training_load.source_provider_store_closed()') and tgtype=62
        and tgqual is null and tgnargs=0) <> 3
    or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.source_provider_store_closed()'))
      is distinct from '952568303b4b671a17dd04ced6660840' then
    raise exception 'closed Sources command requires v119 and the original closed store';
  end if;
end
$require_v119$;
select true as v121_ready;
commit;
