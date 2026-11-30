begin read only;
set local search_path=pg_catalog, public;
do $preflight$
begin
  if (select count(*) from public.schema_migrations
       where migration_name='migrations_v2/202612311000_training_load_v129_import_approve_closed.sql'
         and checksum='b16c23a2139fe63f67dd32049ae23b49dc3dc47a919a82a3fa1df8e2ac9dff5e') <> 1
     or exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
          and migration_name>'migrations_v2/202612311000_training_load_v129_import_approve_closed.sql')
     or public.permission_word_honoured('import.approve') is distinct from false
     or public.permission_word_honoured('import.undo') is distinct from false
     or exists(
       select from (values
         ('training_load.validate_gpexe_import_approval()','d194d06ce749ff65348b83cc9e2fb8b5'),
         ('training_load.validate_gpexe_track_choice()','a11a2ab76528682aeafe610b003c86ff'),
         ('training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)','72a23b0529cf45b272363563ee6f25a8'),
         ('public.permission_word_honoured(text)','439322da5e9d1c759f59cfbe90074fc6'),
         ('public.permission_club_module_closed(uuid,text)','1ddbaf5d0eca6e9ec8656cd9fb43067c'),
         ('public.lock_permission_actor(uuid,text,uuid,uuid,uuid,uuid,boolean)','50d042ff81721bf983da67521ee8f8bb'),
         ('public.lock_club_ceiling(uuid[],text)','ee43ae057289f628c199efabf1160d27')
       ) pinned(signature,body)
       left join pg_proc p on p.oid=to_regprocedure(pinned.signature)
       where md5(p.prosrc) is distinct from pinned.body
     )
     or not has_schema_privilege(current_user,'training_load','CREATE')
     or not has_table_privilege(current_user,'public.user_club_roles','REFERENCES')
     or not has_table_privilege(current_user,'public.users','REFERENCES')
     or exists(select from pg_roles where rolname in ('anon','authenticated','service_role')
                and (rolsuper or pg_has_role(oid,current_user,'MEMBER')))
     or to_regclass('training_load.imports_club_exception') is not null
     or to_regclass('training_load.imports_club_exception_audit') is not null
     or to_regclass('training_load.imports_club_policy_requests') is not null
     or exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='training_load'
         and (starts_with(p.proname,'imports_club_policy_') or starts_with(p.proname,'imports_club_exception_')))
  then
    raise exception 'Club Imports v130 refused: v129 frontier, authority catalog, phase or migrator role changed' using errcode='23514';
  end if;
end
$preflight$;
select true as v129_predecessor_and_owner_role_exact;
commit;
