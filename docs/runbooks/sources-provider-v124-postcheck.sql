begin read only;
set local search_path=pg_catalog,public;
select
  coalesce(((select relowner from pg_class where oid='training_load.source_provider_admission'::regclass)
    =current_user::regrole::oid),false) as exact_migrator_owner,
  coalesce(((select count(*)=2 from public.schema_migrations where (migration_name,checksum) in (
      ('migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql','5305f20ae0c33aef85fe5defef8853735b3117faefb6f13d0c49d18f5dd3421d'),
      ('migrations_v2/202612251000_messages_v123_closed_scope.sql','02272da572e0a3ec93ca0705ffafda3a6dd54120156daf99f98a6a6b9252f940')))
    and not exists (select from public.schema_migrations
      where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name>'migrations_v2/202612251000_messages_v123_closed_scope.sql'
        and migration_name<>'migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql')),false) as exact_required_registry,
  coalesce((exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
      and conname='source_provider_admission_closed' and contype='c' and convalidated
      and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))')
    and (select count(*) from pg_trigger where not tgisinternal and tgrelid in (
      'training_load.source_provider_admission'::regclass,'training_load.source_provider_attempts'::regclass,
      'training_load.source_provider_attempt_teams'::regclass))=3
    and (select count(*) from pg_trigger where not tgisinternal and tgenabled='O' and tgtype=62
      and tgqual is null and tgnargs=0 and tgfoid=to_regprocedure('training_load.source_provider_store_closed()')
      and (tgrelid,tgname) in (
        ('training_load.source_provider_admission'::regclass,'source_provider_admission_keep_closed'),
        ('training_load.source_provider_attempts'::regclass,'source_provider_attempts_keep_closed'),
        ('training_load.source_provider_attempt_teams'::regclass,'source_provider_attempt_teams_keep_closed')))=3
    and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.source_provider_store_closed()'))='952568303b4b671a17dd04ced6660840'
    and (select count(*)=1 and bool_and(singleton and not enabled and epoch=0) from training_load.source_provider_admission)
    and not exists(select from training_load.source_provider_attempts)
    and not exists(select from training_load.source_provider_attempt_teams)),false) as physical_closed_empty,
  coalesce((not exists (
    select from (values
      ('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)','d37e017839814a1c95531dbba35cfd66',null::text[]),
      ('training_load.hold_gpexe_team_lock(uuid,text)','fa686ac3a0f9771e0a53a435d1cc2d44',null::text[]),
      ('training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)','7317867b2c029535d06a5d4167b98568',array['search_path=pg_catalog','lock_timeout=2s'])
    ) as expected(signature,body_md5,settings)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where md5(p.prosrc) is distinct from expected.body_md5 or p.prosecdef is distinct from false
      or p.provolatile is distinct from 'v' or p.proconfig is distinct from expected.settings
      or p.proowner is distinct from current_user::regrole::oid
  )),false) as expected_participants,
  coalesce((exists (
    select from pg_proc where oid=to_regprocedure('training_load.source_provider_team_is_fenced(uuid)')
      and proowner=current_user::regrole and prosecdef and proconfig=array['search_path=pg_catalog']
      and provolatile='v' and md5(prosrc)='9cf4c8769f92f006705b90199ceda3c5'
  ) and not exists (
    select from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid=to_regprocedure('training_load.source_provider_team_is_fenced(uuid)') and a.grantee<>p.proowner
  )),false) as exact_private_checker,
  coalesce((exists (select from public.schema_migrations where migration_name='migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql' and checksum='661ed721a59c5257a3868939d8d33d48031d29ca11b09091ad1908f3e7421cdc')),false) as v124_registry;
rollback;
