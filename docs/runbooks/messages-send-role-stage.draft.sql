-- Local unnumbered preparation. This installs an internal vocabulary word while admission stays closed.
-- Grant seeds are a later policy decision; the closed stage grants no authority to existing role rows.
begin;
set local lock_timeout='2s';
set local statement_timeout='3s';
set local transaction_timeout='5s';
do $migrator$
begin
  if not pg_try_advisory_xact_lock(822026) then raise exception 'Messages Send staging: migrator active'; end if;
end
$migrator$;
lock table messages_staff.admission,messages_staff.send_state,public.schema_migrations in share mode nowait;
do $stage$
declare
  evaluator regprocedure := 'public.permission_word_honoured(text)'::regprocedure;
  previous text;
  proposed text;
begin
  if not exists (select from public.schema_migrations
    where migration_name='migrations_v2/202612251000_messages_v123_closed_scope.sql'
      and checksum='02272da572e0a3ec93ca0705ffafda3a6dd54120156daf99f98a6a6b9252f940')
    or to_regprocedure('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)') is null
    or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
      from messages_staff.admission) is distinct from true
    or (select count(*)=1 and bool_and(singleton and first_committed_send_at is null)
      from messages_staff.send_state) is distinct from true then
    raise exception 'Messages Send staging requires the untouched closed command';
  end if;
  if not exists (select from pg_proc where oid=evaluator
    and md5(prosrc)='6a30d1efc10f2e065c5a53ab570c82c9'
    and not prosecdef and provolatile='i' and proconfig=array['search_path=pg_catalog, public']) then
    raise exception 'Messages Send staging found an unexpected role evaluator';
  end if;
  previous := pg_get_functiondef(evaluator);
  proposed := replace(previous, '''sources.connect'')', '''sources.connect'', ''messages.send'')');
  if proposed=previous then raise exception 'Messages Send staging could not find its evaluator insertion point'; end if;
  execute proposed;
  if not public.permission_word_honoured('messages.send') then raise exception 'Messages Send stage did not install'; end if;
end
$stage$;
commit;
