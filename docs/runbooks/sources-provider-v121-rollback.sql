begin;
set local lock_timeout='5s';
do $migrator$
begin
  if not pg_try_advisory_xact_lock(822026) then raise exception 'v121 rollback refused: migrator running'; end if;
end
$migrator$;
lock table training_load.source_provider_admission, training_load.source_provider_attempts,
  training_load.source_provider_attempt_teams in share mode nowait;
do $v121$
declare installed timestamptz;
begin
  if not exists (select from public.schema_migrations where
      migration_name='migrations_v2/202612211000_training_load_v119_sources_provider_team_pointer_generations.sql'
      and checksum='55178f2f8ed4cdb7a738431383997532b15d4b03f7001b76004e1119029df99d')
    or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name>'migrations_v2/202612211000_training_load_v119_sources_provider_team_pointer_generations.sql' and migration_name<>'migrations_v2/202612231000_training_load_v121_sources_provider_closed_claim_commands.sql')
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
  select applied_at into installed from public.schema_migrations where migration_name='migrations_v2/202612231000_training_load_v121_sources_provider_closed_claim_commands.sql' and checksum='232c3e048bbfb6512c90491499864077f075a0557b1b118128b4f0c610e28f4f';
  if installed is null or exists (select from public.schema_migrations
    where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name<>'migrations_v2/202612231000_training_load_v121_sources_provider_closed_claim_commands.sql'
      and (migration_name>'migrations_v2/202612231000_training_load_v121_sources_provider_closed_claim_commands.sql' or applied_at>=installed)) then
    raise exception 'v121 rollback refused: registry changed';
  end if;
  if exists (
    select from (values
      ('training_load.source_provider_claim_standing(uuid,uuid,text,uuid)', '55a5543fbd8b4648f828b4a12d0f5dec', array['search_path=pg_catalog']),
      ('training_load.source_provider_claim_witness(uuid,uuid,uuid,text)', 'f1d8ff97f0e4ccaef94285c77eaf8dc9', array['search_path=pg_catalog']),
      ('training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,uuid,text,integer,integer,text)', 'eb2fa4a84dfe500661ff5b9a1bfa409f', array['search_path=pg_catalog','lock_timeout=2s'])
    ) as expected(signature,body_md5,settings)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where md5(p.prosrc) is distinct from expected.body_md5 or p.prosecdef is distinct from false
      or p.proconfig is distinct from expected.settings or p.prorettype is null
      or p.proowner is distinct from (select relowner from pg_class where oid='training_load.source_provider_admission'::regclass)
      or exists (select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner)
      or exists (select from pg_roles r where r.rolname in ('anon','authenticated','service_role')
        and has_function_privilege(r.oid,p.oid,'EXECUTE'))
  ) then raise exception 'v121 command body, owner or ACL changed'; end if;
end
$v121$;
drop function training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,uuid,text,integer,integer,text);
drop function training_load.source_provider_claim_witness(uuid,uuid,uuid,text);
drop function training_load.source_provider_claim_standing(uuid,uuid,text,uuid);
delete from public.schema_migrations where migration_name='migrations_v2/202612231000_training_load_v121_sources_provider_closed_claim_commands.sql' and checksum='232c3e048bbfb6512c90491499864077f075a0557b1b118128b4f0c610e28f4f';
commit;
