-- Read-only; all columns must be true immediately after preparation.
select
  exists (select from public.schema_migrations
    where migration_name = 'migrations_v2/202701081000_training_load_v137_sources_test_pilot_closed.sql'
      and checksum = 'ef8138100bfcd2f290e32ba609cd7f4c4fece970e435be5cad4c50f1ff3b360f') as exact_migration,
  exists (select from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('training_load.hold_gpexe_team_lock(uuid,text)')
      and p.proowner = current_user::regrole::oid and not p.prosecdef and p.provolatile = 'v'
      and p.proconfig is null and md5(p.prosrc) = 'fdfbbb63cd63ff3730500c299f666bfe') as team_lock_matches,
  (select count(*) = 1 and bool_and(singleton and not enabled and epoch = 0
           and not test_only and pilot_actor is null)
   from training_load.source_provider_admission) as pilot_closed,
  not exists (select from training_load.source_provider_attempts)
    and not exists (select from training_load.source_provider_attempt_teams) as no_attempts,
  exists (
    select from pg_catalog.pg_constraint
    where conrelid = 'training_load.source_provider_admission'::regclass
      and conname = 'source_provider_admission_closed' and convalidated
      and pg_catalog.pg_get_expr(conbin, conrelid) = '((NOT enabled) AND (epoch = 0))'
  ) as physical_closure,
  3 = (select count(*) from pg_catalog.pg_trigger where not tgisinternal and tgrelid in (
    'training_load.source_provider_admission'::regclass,
    'training_load.source_provider_attempts'::regclass,
    'training_load.source_provider_attempt_teams'::regclass
  )) and 3 = (
    select count(*) from pg_catalog.pg_trigger g
    where g.tgenabled = 'O' and not g.tgisinternal and g.tgtype = 62
      and g.tgqual is null and g.tgnargs = 0
      and g.tgfoid = pg_catalog.to_regprocedure('training_load.source_provider_store_closed()')
      and (g.tgrelid, g.tgname) in (
        ('training_load.source_provider_admission'::regclass, 'source_provider_admission_keep_closed'),
        ('training_load.source_provider_attempts'::regclass, 'source_provider_attempts_keep_closed'),
        ('training_load.source_provider_attempt_teams'::regclass, 'source_provider_attempt_teams_keep_closed')
      )
  ) and (select md5(prosrc) from pg_catalog.pg_proc where oid = pg_catalog.to_regprocedure('training_load.source_provider_store_closed()')) = '952568303b4b671a17dd04ced6660840' as closure_triggers,
  exists (
    select from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)')
      and p.proowner = current_user::regrole::oid and not p.prosecdef and p.provolatile = 'v'
      and p.proowner = (select nspowner from pg_catalog.pg_namespace where nspname = 'training_load')
      and p.prorettype = 'text'::regtype
      and not exists (select from pg_catalog.pg_roles r
        where r.rolname in ('anon', 'authenticated', 'service_role')
          and pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE'))
      and p.proconfig = array['search_path=pg_catalog', 'lock_timeout=2s']
      and md5(p.prosrc) = '2de507173959fbfc933dfaf4cd823b40'
      and not exists (
        select from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) grants
        where grants.grantee <> p.proowner
      )
  ) as private_claim;
