-- Prepare the Test-only pilot without opening epoch-zero admission.
set local search_path = pg_catalog;
set local lock_timeout = '2s';

lock table training_load.source_provider_admission, training_load.source_provider_attempts,
  training_load.source_provider_attempt_teams in access exclusive mode nowait;

do $gate$
begin
  if not exists (
    select from public.schema_migrations
    where migration_name = 'migrations_v2/202612291000_training_load_v127_sources_raw_team_participants.sql'
      and checksum = '68c4e3df45fcef5a913431525491b0c34f31cb4a199448a547c3617ec5dd3367'
  ) or (select md5(prosrc) from pg_proc where oid =
    to_regprocedure('training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)'))
      is distinct from '11a33e7da5f7a9d60c2eb94235c32c32'
    or not exists (
      select from pg_proc p where p.oid = to_regprocedure('training_load.source_provider_store_closed()')
        and md5(p.prosrc) = '952568303b4b671a17dd04ced6660840'
    ) or not exists (
      select from pg_proc p
      where p.oid = to_regprocedure('training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)')
        and p.proowner = current_user::regrole::oid
        and p.proowner = (select nspowner from pg_namespace where nspname = 'training_load')
        and p.prorettype = 'text'::regtype and not p.prosecdef and p.provolatile = 'v'
        and p.proconfig = array['search_path=pg_catalog', 'lock_timeout=2s']
        and not exists (
          select from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role')
            and has_function_privilege(r.oid, p.oid, 'EXECUTE')
        )
        and not exists (select from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) grants
                        where grants.grantee <> p.proowner)
    )
    or (select count(*) = 1 and bool_and(singleton and not enabled and epoch = 0)
        from training_load.source_provider_admission) is distinct from true
    or exists (select from training_load.source_provider_attempts)
    or exists (select from training_load.source_provider_attempt_teams)
    or not exists (
      select from pg_constraint
      where conrelid = 'training_load.source_provider_admission'::regclass
        and conname = 'source_provider_admission_closed' and convalidated
        and pg_get_expr(conbin, conrelid) = '((NOT enabled) AND (epoch = 0))'
    )
    or 3 <> (
      select count(*) from pg_trigger
      where not tgisinternal and tgrelid in (
        'training_load.source_provider_admission'::regclass,
        'training_load.source_provider_attempts'::regclass,
        'training_load.source_provider_attempt_teams'::regclass
      )
    ) or 3 <> (
      select count(*) from pg_trigger g where g.tgenabled = 'O' and not g.tgisinternal
        and g.tgtype = 62 and g.tgqual is null and g.tgnargs = 0
        and g.tgfoid = to_regprocedure('training_load.source_provider_store_closed()')
        and (g.tgrelid, g.tgname) in (
          ('training_load.source_provider_admission'::regclass, 'source_provider_admission_keep_closed'),
          ('training_load.source_provider_attempts'::regclass, 'source_provider_attempts_keep_closed'),
          ('training_load.source_provider_attempt_teams'::regclass, 'source_provider_attempt_teams_keep_closed')
        )
    )
  then raise exception 'The exact unused v127 closed Sources catalog is required'; end if;
end
$gate$;

-- Distinguish this limited admission from the ordinary checked-overlap mode.
alter table training_load.source_provider_admission
  add column test_only boolean not null default false,
  add column pilot_actor uuid references public.users(id);

do $pilot$
declare
  sig regprocedure := 'training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)'::regprocedure;
  definition text := pg_get_functiondef(sig);
  marker constant text := 'if not found then return ''disabled''; end if;';
begin
  if cardinality(string_to_array(definition,marker))<>2 then
    raise exception 'Exact Sources command marker required' using errcode='55000';
  end if;
  execute replace(definition,marker,marker||$gate$
  if exists (select from training_load.source_provider_admission where singleton and test_only
      and (pilot_actor is distinct from p_actor or p_workspace is distinct from 'platform'
        or p_basis is distinct from 'platform_admin' or p_operation is distinct from 'test')) then
    return 'missing';
  end if;$gate$);
end
$pilot$;
