-- Unnumbered Sources rehearsal. Admission stays physically closed.
begin;
lock table training_load.source_provider_admission, training_load.source_provider_attempts,
  training_load.source_provider_attempt_teams in share mode nowait;
do $patch$
declare
  target oid;
  definition text;
begin
  if not exists (select from public.schema_migrations
    where migration_name='migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql'
    and checksum='5305f20ae0c33aef85fe5defef8853735b3117faefb6f13d0c49d18f5dd3421d')
    or (select count(*)=1 and bool_and(not enabled and epoch=0)
      from training_load.source_provider_admission) is distinct from true
    or exists (select from training_load.source_provider_attempts)
    or exists (select from training_load.source_provider_attempt_teams)
  then raise exception 'Sources Undo/Check: expected closed, empty v122 store'; end if;

  if not exists (
    select from pg_proc where oid='training_load.source_provider_team_is_fenced(uuid)'::regprocedure
      and proowner=current_user::regrole and prosecdef and proconfig=array['search_path=pg_catalog']
      and md5(prosrc)='9cf4c8769f92f006705b90199ceda3c5'
  ) or exists (
    select from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid='training_load.source_provider_team_is_fenced(uuid)'::regprocedure and a.grantee<>p.proowner
  ) then raise exception 'Sources Undo/Check: private team checker changed'; end if;

  target := 'training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)'::regprocedure;
  select pg_get_functiondef(oid) into strict definition from pg_proc
    where oid=target and proowner=current_user::regrole and md5(prosrc)='443078cd7462fdbf7cd097cc23bbf705';
  if cardinality(string_to_array(definition,$anchor$  if training_load.source_provider_team_is_fenced(p_team) then
    raise exception 'source_provider:undo_team_fenced' using errcode='55P03';
  end if;

  -- 4. The event the requested candidate$anchor$))<>2
  then raise exception 'Sources Undo/Check: ambiguous function seam'; end if;
  execute replace(definition,$anchor$  if training_load.source_provider_team_is_fenced(p_team) then
    raise exception 'source_provider:undo_team_fenced' using errcode='55P03';
  end if;

  -- 4. The event the requested candidate$anchor$,$replacement$  -- 4. The event the requested candidate$replacement$);
  if not exists (select from pg_proc where oid=target and md5(prosrc)='43736ad4b05f3393a77d06ed01b184bc')
  then raise exception 'Sources Undo/Check: unexpected installed function'; end if;

  target := 'training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)'::regprocedure;
  select pg_get_functiondef(oid) into strict definition from pg_proc
    where oid=target and proowner=current_user::regrole and md5(prosrc)='7317867b2c029535d06a5d4167b98568';
  if cardinality(string_to_array(definition,$anchor$    if exists (
      select from training_load.gpexe_import_checks
      where owner_team_id=any(selected_teams) and status='running'
    ) then return 'busy'; end if;

    with elapsed as ($anchor$))<>2
  then raise exception 'Sources Undo/Check: ambiguous function seam'; end if;
  execute replace(definition,$anchor$    if exists (
      select from training_load.gpexe_import_checks
      where owner_team_id=any(selected_teams) and status='running'
    ) then return 'busy'; end if;

    with elapsed as ($anchor$,$replacement$    with elapsed as ($replacement$);
  if not exists (select from pg_proc where oid=target and md5(prosrc)='47868b333ae07a2815f79a74b0785eb4')
  then raise exception 'Sources Undo/Check: unexpected installed function'; end if;
end
$patch$;
drop function training_load.source_provider_team_is_fenced(uuid);
commit;
