with command as (
  select p.*, n.nspowner
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where p.oid=to_regprocedure(
    'training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)')
), closure as (
  select p.oid,p.prosrc
  from pg_proc p where p.oid=to_regprocedure('training_load.source_provider_store_closed()')
)
select
  (select md5(prosrc) || case when proowner=current_user::regrole and not prosecdef and provolatile='v' and proconfig is null then '' else ':metadata-changed' end
    from pg_proc where oid=to_regprocedure('training_load.hold_gpexe_team_lock(uuid,text)'))='fdfbbb63cd63ff3730500c299f666bfe' as team_guard_body,
  (select count(*)=3 from public.schema_migrations where (migration_name,checksum) in (
    ('migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql','661ed721a59c5257a3868939d8d33d48031d29ca11b09091ad1908f3e7421cdc'),
    ('migrations_v2/202612271000_messages_v125_closed_send.sql','a22ef283b943f39820beb8df43d512125c3723fc18fc25a26da4f8434c93c509'),
    ('migrations_v2/202612281000_training_load_v126_sources_closed_identity.sql','f9bc274cf20acf63d07cbf62963e967a9f145183d484a9704bf36cf95b3d8368')
  )) and not exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
    and migration_name>'migrations_v2/202612271000_messages_v125_closed_send.sql' and migration_name not in ('migrations_v2/202612281000_training_load_v126_sources_closed_identity.sql','migrations_v2/202612291000_training_load_v127_sources_raw_team_participants.sql'))
    and exists (select from public.schema_migrations where migration_name='migrations_v2/202612291000_training_load_v127_sources_raw_team_participants.sql' and checksum='68c4e3df45fcef5a913431525491b0c34f31cb4a199448a547c3617ec5dd3367') as registry_ok,
  coalesce((select md5(prosrc)='11a33e7da5f7a9d60c2eb94235c32c32' from command),false) as command_body,
  coalesce((select not prosecdef and provolatile='v' and proowner=nspowner
    and proconfig=array['search_path=pg_catalog','lock_timeout=2s']
    and not exists (
      select from aclexplode(coalesce(proacl,acldefault('f',proowner))) as entry
      where entry.grantee<>proowner)
    and not exists (
      select from pg_roles r where r.rolname in ('anon','authenticated','service_role')
        and has_function_privilege(r.oid,command.oid,'EXECUTE'))
    from command),false) as owner_only_invoker,
  coalesce((select md5(prosrc)='952568303b4b671a17dd04ced6660840'
    and (select count(*) from pg_trigger where not tgisinternal and tgenabled='O' and tgtype=62
      and tgqual is null and tgnargs=0 and tgfoid=closure.oid
      and (tgrelid,tgname) in (
        ('training_load.source_provider_admission'::regclass,'source_provider_admission_keep_closed'),
        ('training_load.source_provider_attempts'::regclass,'source_provider_attempts_keep_closed'),
        ('training_load.source_provider_attempt_teams'::regclass,'source_provider_attempt_teams_keep_closed')))=3
    from closure),false) as three_closed_triggers,
  exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
    and conname='source_provider_admission_closed' and contype='c' and convalidated
    and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))') as closed_constraint,
  coalesce((select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
    from training_load.source_provider_admission),false)
    and not exists (select from training_load.source_provider_attempts)
    and not exists (select from training_load.source_provider_attempt_teams) as closed_and_unused;
