begin;

do $runner$
begin
  if not pg_try_advisory_xact_lock(822026) then raise exception 'Sources rollback refused: migrator running'; end if;
end
$runner$;
set local search_path=pg_catalog,public;
set local lock_timeout='5s';
lock table training_load.source_provider_admission, training_load.source_provider_attempts,
  training_load.source_provider_attempt_teams in share mode nowait;

do $gate$
begin
  if ((((select relowner from pg_class where oid='training_load.source_provider_admission'::regclass)
    =current_user::regrole::oid) and ((select count(*)=2 from public.schema_migrations where (migration_name,checksum) in (
      ('migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql','5305f20ae0c33aef85fe5defef8853735b3117faefb6f13d0c49d18f5dd3421d'),
      ('migrations_v2/202612251000_messages_v123_closed_scope.sql','02272da572e0a3ec93ca0705ffafda3a6dd54120156daf99f98a6a6b9252f940')))
    and not exists (select from public.schema_migrations
      where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name>'migrations_v2/202612251000_messages_v123_closed_scope.sql'
        and migration_name<>'migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql')) and (exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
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
    and not exists(select from training_load.source_provider_attempt_teams))) and exists (select from public.schema_migrations where migration_name='migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql' and checksum='661ed721a59c5257a3868939d8d33d48031d29ca11b09091ad1908f3e7421cdc') and (not exists (
    select from (values
      ('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)','d37e017839814a1c95531dbba35cfd66',null::text[]),
      ('training_load.hold_gpexe_team_lock(uuid,text)','fa686ac3a0f9771e0a53a435d1cc2d44',null::text[]),
      ('training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)','7317867b2c029535d06a5d4167b98568',array['search_path=pg_catalog','lock_timeout=2s'])
    ) as expected(signature,body_md5,settings)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where md5(p.prosrc) is distinct from expected.body_md5 or p.prosecdef is distinct from false
      or p.provolatile is distinct from 'v' or p.proconfig is distinct from expected.settings
      or p.proowner is distinct from current_user::regrole::oid
  )) and (exists (
    select from pg_proc where oid=to_regprocedure('training_load.source_provider_team_is_fenced(uuid)')
      and proowner=current_user::regrole and prosecdef and proconfig=array['search_path=pg_catalog']
      and provolatile='v' and md5(prosrc)='9cf4c8769f92f006705b90199ceda3c5'
  ) and not exists (
    select from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid=to_regprocedure('training_load.source_provider_team_is_fenced(uuid)') and a.grantee<>p.proowner
  ))) is distinct from true then
    raise exception 'Sources participants v124: rollback requires exact closed, unused v124 and no later migration';
  end if;
end
$gate$;

do $replace$
declare
  target oid;
  definition text;
begin
  target := 'training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)'::regprocedure;
  select pg_get_functiondef(oid) into strict definition from pg_proc where oid=target;
  if cardinality(string_to_array(definition,$before$  if not exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
      and conname='source_provider_admission_closed' and contype='c' and convalidated
      and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))') then
    if training_load.source_provider_team_is_fenced(p_team) then
      raise exception 'source_provider:undo_team_fenced' using errcode='55P03';
    end if;
  end if;

  -- 4. The event the requested candidate$before$))<>2
  then raise exception 'Sources participants v124: ambiguous routine seam'; end if;
  execute replace(definition,$before$  if not exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
      and conname='source_provider_admission_closed' and contype='c' and convalidated
      and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))') then
    if training_load.source_provider_team_is_fenced(p_team) then
      raise exception 'source_provider:undo_team_fenced' using errcode='55P03';
    end if;
  end if;

  -- 4. The event the requested candidate$before$,$after$  -- 4. The event the requested candidate$after$);

  target := 'training_load.hold_gpexe_team_lock(uuid,text)'::regprocedure;
  select pg_get_functiondef(oid) into strict definition from pg_proc where oid=target;
  if cardinality(string_to_array(definition,$before$  if what in ('connection change','first connection','session time zone change') then
    if not exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
      and conname='source_provider_admission_closed' and contype='c' and convalidated
      and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))') then
      if training_load.source_provider_team_is_fenced(owner_team) then
        raise exception 'gpexe: a GPEXE check, import or connection change is running for team % (%); try again when it has finished', owner_team, what;
      end if;
    end if;
  end if;
end;
$before$))<>2
  then raise exception 'Sources participants v124: ambiguous routine seam'; end if;
  execute replace(definition,$before$  if what in ('connection change','first connection','session time zone change') then
    if not exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
      and conname='source_provider_admission_closed' and contype='c' and convalidated
      and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))') then
      if training_load.source_provider_team_is_fenced(owner_team) then
        raise exception 'gpexe: a GPEXE check, import or connection change is running for team % (%); try again when it has finished', owner_team, what;
      end if;
    end if;
  end if;
end;
$before$,$after$end;
$after$);

  target := 'training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)'::regprocedure;
  select pg_get_functiondef(oid) into strict definition from pg_proc where oid=target;
  if cardinality(string_to_array(definition,$before$    if exists (
      select from training_load.gpexe_import_checks
      where owner_team_id=any(selected_teams) and status='running'
    ) then return 'busy'; end if;

    with elapsed as ($before$))<>2
  then raise exception 'Sources participants v124: ambiguous routine seam'; end if;
  execute replace(definition,$before$    if exists (
      select from training_load.gpexe_import_checks
      where owner_team_id=any(selected_teams) and status='running'
    ) then return 'busy'; end if;

    with elapsed as ($before$,$after$    with elapsed as ($after$);

end
$replace$;

drop function training_load.source_provider_team_is_fenced(uuid);
delete from public.schema_migrations where migration_name='migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql';
do $gate$
begin
  if ((((select relowner from pg_class where oid='training_load.source_provider_admission'::regclass)
    =current_user::regrole::oid) and ((select count(*)=2 from public.schema_migrations where (migration_name,checksum) in (
      ('migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql','5305f20ae0c33aef85fe5defef8853735b3117faefb6f13d0c49d18f5dd3421d'),
      ('migrations_v2/202612251000_messages_v123_closed_scope.sql','02272da572e0a3ec93ca0705ffafda3a6dd54120156daf99f98a6a6b9252f940')))
    and not exists (select from public.schema_migrations
      where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name>'migrations_v2/202612251000_messages_v123_closed_scope.sql'
        and migration_name<>'migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql')) and (exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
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
    and not exists(select from training_load.source_provider_attempt_teams))) and not exists (select from public.schema_migrations where migration_name='migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql') and (not exists (
    select from (values
      ('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)','43736ad4b05f3393a77d06ed01b184bc',null::text[]),
      ('training_load.hold_gpexe_team_lock(uuid,text)','d541967be9032fcde33e444ec15d331b',null::text[]),
      ('training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)','47868b333ae07a2815f79a74b0785eb4',array['search_path=pg_catalog','lock_timeout=2s'])
    ) as expected(signature,body_md5,settings)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where md5(p.prosrc) is distinct from expected.body_md5 or p.prosecdef is distinct from false
      or p.provolatile is distinct from 'v' or p.proconfig is distinct from expected.settings
      or p.proowner is distinct from current_user::regrole::oid
  ))
  and to_regprocedure('training_load.source_provider_team_is_fenced(uuid)') is null) is distinct from true then
    raise exception 'Sources participants v124: prior catalog or registry restoration differs';
  end if;
end
$gate$;

commit;
