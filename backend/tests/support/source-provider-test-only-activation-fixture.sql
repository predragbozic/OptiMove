-- This worksheet is for the disposable test only. It is not a migration.
set local search_path = pg_catalog;
set local lock_timeout = '2s';
do $gate$
begin
  if current_database() !~ '^optimove_tests_[a-z0-9_]+$'
    or (inet_server_addr() << inet '127.0.0.0/8' or inet_server_addr() = inet '::1') is distinct from true
  then raise exception 'A disposable loopback database is required'; end if;
end
$gate$;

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
    or (select count(*) = 1 and bool_and(singleton and not enabled and epoch = 0)
        from training_load.source_provider_admission) is distinct from true
    or exists (select from training_load.source_provider_attempts)
    or exists (select from training_load.source_provider_attempt_teams)
    or not exists (
      select from pg_constraint
      where conrelid = 'training_load.source_provider_admission'::regclass
        and conname = 'source_provider_admission_closed' and convalidated
        and pg_get_expr(conbin, conrelid) = '((NOT enabled) AND (epoch = 0))'
    ) or 3 <> (
      select count(*) from pg_trigger g where g.tgenabled = 'O' and not g.tgisinternal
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
alter table training_load.source_provider_admission add column test_only boolean not null default false;
-- The fixture physically disallows all durable operations except Test.
alter table training_load.source_provider_attempts add constraint source_provider_test_rehearsal_operation
  check (operation = 'test' and admission_epoch = 1);
alter table training_load.source_provider_admission add constraint source_provider_test_rehearsal_epoch
  check ((epoch = 0 and not enabled) or epoch = 1);
alter table training_load.source_provider_admission drop constraint source_provider_admission_closed;
alter table training_load.source_provider_admission disable trigger source_provider_admission_keep_closed;
alter table training_load.source_provider_attempts disable trigger source_provider_attempts_keep_closed;
alter table training_load.source_provider_attempt_teams disable trigger source_provider_attempt_teams_keep_closed;
update training_load.source_provider_admission set enabled = true, epoch = 1, test_only = true where singleton;
