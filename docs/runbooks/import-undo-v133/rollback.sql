begin;
set local search_path=pg_catalog,public;
set local lock_timeout='5s';
do $migrator$
begin
  if not pg_try_advisory_xact_lock(822026) then raise exception 'Migrator busy'; end if;
end
$migrator$;
lock table training_load.import_deletion_log in access exclusive mode nowait;
lock table training_load.import_undo_scope_use, training_load.import_undo_scope_witness in access exclusive mode nowait;
do $down$
declare definition text; seam text; check_result record;
begin
  select * into check_result from (
with expected(signature,body,ddl,volatility,defaults,fixed_path) as (values
      ('training_load.import_undo_scope_arm_event(uuid,uuid,uuid,uuid)','eebed24070983ddd675ddfcca07eface','a89fb40ddfa3aa6cd290fe9446aa125a','v',0,true),
      ('training_load.import_undo_scope_audit_right(uuid,uuid,uuid)','0d3e3dae7e53473391aef8b564140e32','6de656af660e36b5bed6c83450f3a0dc','v',0,true),
      ('training_load.import_undo_scope_authority(uuid,uuid,uuid,text,uuid,text)','4304a8f8c697f665343674f21b556dd7','a7e34d32cbf4ae4a68f029ecb55b0eb2','v',0,true),
      ('training_load.import_undo_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text)','747d83c95e3ed24113df39744b3c109e','ac5bf8bd0669cf357f4e2276dab9ad6e','v',0,true),
      ('training_load.import_undo_scope_command(uuid,uuid,uuid,uuid,text,uuid,text,text)','3bf7eea33f8e574629cd2a21459c6b77','47dd8e0b2ddb4b4f1698e8b9e04a692e','v',3,false),
      ('training_load.import_undo_scope_finish_command()','ce7d539d2ae254812731379d44bbea61','1b91ea0f388031757ab0bf8c6cec04b0','v',0,true),
      ('training_load.import_undo_scope_keep_use()','da62d80a0dddc45fa9416549b2162250','72908ff667d7b890f260f19090a77274','v',0,true),
      ('training_load.import_undo_scope_phase()','7e53b593127669ce6dfe2e70f5c754f7','382f66f4a9cb0c55d8dcb7c4384a9339','s',0,true),
      ('training_load.import_undo_scope_require_finish()','5105d4ab21a9912c668265d794da6f0c','eb85e149bf12f48891120123189a3c36','v',0,true),
      ('training_load.import_undo_scope_right(uuid,uuid,uuid)','a8c36a029e3661dc9f7a9b1b00b16fc8','8dade5ae67bbb58724ec5429edc2343c','v',0,true),
      ('training_load.lock_gpexe_session_undo_right(uuid,uuid)','615ac75ce8c7add4094a35d0cf85f00a','393b146f691d57c5f9a0f8a2ba5b86d5','v',0,false),
      ('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)','d37e017839814a1c95531dbba35cfd66','bbd8ab67934609b1f8cf16ff2904ceb6','v',3,false),
      ('training_load.validate_import_deletion_log_v60()','17832f6d150e4e794395658aae9ca7b9','2387f82b57100cec337201934af2bae1','v',0,false)
), roles as (
  select oid from pg_roles where rolname in ('anon','authenticated','service_role')
), objects as (
  select c.* from pg_class c where c.oid in (
    'training_load.import_undo_scope_witness'::regclass,'training_load.import_undo_scope_use'::regclass)
), routines as (
  select p.* from pg_proc p where p.pronamespace='training_load'::regnamespace
    and left(p.proname::text,length('import_undo_scope_'))='import_undo_scope_'
), installed as (
  select applied_at from public.schema_migrations
    where migration_name='migrations_v2/202701041000_training_load_v133_import_undo_closed.sql' and checksum='3f7ac8883aeeca6c1061da30cd2d244b448b3362dd6e06d775f463086bd8a685'
)
select
  (select count(*)=1 from installed) and not exists (
    select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name<>'migrations_v2/202701041000_training_load_v133_import_undo_closed.sql'
      and (migration_name>'migrations_v2/202701041000_training_load_v133_import_undo_closed.sql' or applied_at >= (select applied_at from installed))
  ) as exact_registry,
  public.permission_word_honoured('import.undo') is false and public.permission_word_honoured('import.approve') is true
    and (select count(*)=1 and coalesce(bool_and(contract_version=1 and not active),false)
         from training_load.import_undo_scope_phase()) as closed_phase,
  not exists(select from training_load.import_undo_scope_witness)
    and (select count(*)=1 and coalesce(bool_and(singleton and first_scoped_write_at is null),false)
         from training_load.import_undo_scope_use) as unused_private_state,
  (select count(*)=10 from routines) and not exists (
    select from expected e left join pg_proc p on p.oid=to_regprocedure(e.signature)
    where p.oid is null or md5(p.prosrc) is distinct from e.body or md5(pg_get_functiondef(p.oid)) is distinct from e.ddl
      or p.proowner is distinct from (select oid from pg_roles where rolname=current_user)
      or p.prosecdef or p.provolatile::text<>e.volatility or p.pronargdefaults<>e.defaults
      or p.proconfig is distinct from case when e.fixed_path then array['search_path=pg_catalog'] end
  ) as exact_routines,
  (select count(*)=2 and coalesce(bool_and(relrowsecurity and relowner=(select oid from pg_roles where rolname=current_user)),false)
    from objects)
    and not exists (select from objects c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      where a.grantee<>c.relowner)
    and not exists (select from objects c join pg_attribute at on at.attrelid=c.oid where at.attacl is not null)
    and not exists (select from roles r cross join objects c where
      has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))
    and not exists (select from routines p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where a.grantee<>p.proowner)
    and not exists (select from roles r cross join routines p where has_function_privilege(r.oid,p.oid,'EXECUTE'))
    as owner_private,
  (select count(*)=3 and coalesce(bool_and(tgenabled='O'),false) and
      md5(string_agg(pg_get_triggerdef(oid)||'|'||tgenabled::text,chr(10) order by tgname))='660d8cdd733f55c798fc3ae49b77985f'
    from pg_trigger where tgrelid='training_load.import_deletion_log'::regclass and not tgisinternal)
    and (select count(*)=3 and coalesce(bool_and(tgenabled='O'),false) and
      md5(string_agg(pg_get_triggerdef(oid)||'|'||tgenabled::text,chr(10) order by tgname))='4010cdd41b6d0229d706c2a4ecb86cb5'
    from pg_trigger where tgrelid in (select oid from objects) and not tgisinternal) as exact_guards
  ) exact;
  if (check_result.exact_registry and check_result.closed_phase and check_result.unused_private_state
    and check_result.exact_routines and check_result.owner_private and check_result.exact_guards) is distinct from true then
    raise exception 'Undo v133 rollback requires exact unused closed state' using errcode='23514';
  end if;
  select pg_get_functiondef('training_load.validate_import_deletion_log_v60()'::regprocedure) into strict definition;
  seam:='training_load.import_undo_scope_audit_right(new.deleted_by_user_id,new.owner_team_id,new.event_id)';
  if cardinality(string_to_array(definition,seam))<>2 then raise exception 'Undo v133 unexpected restore seam'; end if;
  execute replace(definition,seam,'training_load.lock_gpexe_session_undo_right(new.deleted_by_user_id, new.owner_team_id)');
  if (select md5(prosrc) from pg_proc where oid='training_load.validate_import_deletion_log_v60()'::regprocedure)
    is distinct from 'f00bd8533daef19560b07704c87fd4e2' then raise exception 'Undo v133 restored body differs'; end if;
end
$down$;
drop function training_load.import_undo_scope_command(uuid,uuid,uuid,uuid,text,uuid,text,text);
drop function training_load.import_undo_scope_audit_right(uuid,uuid,uuid);
drop function training_load.import_undo_scope_arm_event(uuid,uuid,uuid,uuid);
drop function training_load.import_undo_scope_finish_command();
drop function training_load.import_undo_scope_right(uuid,uuid,uuid);
drop function training_load.import_undo_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text);
drop function training_load.import_undo_scope_authority(uuid,uuid,uuid,text,uuid,text);
drop function training_load.import_undo_scope_phase();
drop table training_load.import_undo_scope_use, training_load.import_undo_scope_witness;
drop function training_load.import_undo_scope_keep_use();
drop function training_load.import_undo_scope_require_finish();
delete from public.schema_migrations where migration_name='migrations_v2/202701041000_training_load_v133_import_undo_closed.sql' and checksum='3f7ac8883aeeca6c1061da30cd2d244b448b3362dd6e06d775f463086bd8a685';
commit;
