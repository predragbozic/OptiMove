-- Unnumbered draft for the routed and direct Settings and timezone paths.
begin;
lock table training_load.source_provider_admission, training_load.source_provider_attempts,
  training_load.source_provider_attempt_teams in share mode nowait;
do $patch$
declare
  target oid := 'training_load.hold_gpexe_team_lock(uuid,text)'::regprocedure;
  definition text;
begin
  if not exists (
    select from pg_proc where oid='training_load.source_provider_team_is_fenced(uuid)'::regprocedure
      and proowner=current_user::regrole and prosecdef and proconfig=array['search_path=pg_catalog']
      and md5(prosrc)='9cf4c8769f92f006705b90199ceda3c5'
  ) or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
    from training_load.source_provider_admission) is distinct from true
    or exists (select from training_load.source_provider_attempts)
    or exists (select from training_load.source_provider_attempt_teams)
  then raise exception 'Sources direct settings: expected exact closed empty checker stage'; end if;
  select pg_get_functiondef(oid) into strict definition from pg_proc
    where oid=target and proowner=current_user::regrole and md5(prosrc)='b9256be3983f73229f514a9658ecfe11';
  if cardinality(string_to_array(definition,$before$
begin
  if not pg_try_advisory_xact_lock(hashtextextended('gpexe-import-team:' || owner_team::text, 21)) then
    raise exception 'gpexe: a GPEXE check, import or connection change is running for team % (%); try again when it has finished', owner_team, what;
  end if;
  if what in ('connection change','first connection','session time zone change')
    and training_load.source_provider_team_is_fenced(owner_team) then
    raise exception 'gpexe: a GPEXE check, import or connection change is running for team % (%); try again when it has finished', owner_team, what;
  end if;
end;
$before$))<>2
  then raise exception 'Sources direct settings: ambiguous legacy function'; end if;
  execute replace(definition,$before$
begin
  if not pg_try_advisory_xact_lock(hashtextextended('gpexe-import-team:' || owner_team::text, 21)) then
    raise exception 'gpexe: a GPEXE check, import or connection change is running for team % (%); try again when it has finished', owner_team, what;
  end if;
  if what in ('connection change','first connection','session time zone change')
    and training_load.source_provider_team_is_fenced(owner_team) then
    raise exception 'gpexe: a GPEXE check, import or connection change is running for team % (%); try again when it has finished', owner_team, what;
  end if;
end;
$before$,$after$
begin
  if not pg_try_advisory_xact_lock(hashtextextended('gpexe-import-team:' || owner_team::text, 21)) then
    raise exception 'gpexe: a GPEXE check, import or connection change is running for team % (%); try again when it has finished', owner_team, what;
  end if;
end;
$after$);
  if not exists (select from pg_proc where oid=target and md5(prosrc)='d541967be9032fcde33e444ec15d331b')
  then raise exception 'Sources direct settings: unexpected installed function'; end if;
end
$patch$;
commit;
