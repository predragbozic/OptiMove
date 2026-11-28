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
  coalesce((select case md5(prosrc)
    when '7317867b2c029535d06a5d4167b98568' then 'previous'
    when '11a33e7da5f7a9d60c2eb94235c32c32' then 'staged'
    else 'mismatch' end from command),'missing') as command_phase,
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
