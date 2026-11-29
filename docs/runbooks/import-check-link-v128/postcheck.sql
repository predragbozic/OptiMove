do $standing$
begin
  if exists (
    select from (values
      ('public.lock_club_ceiling(uuid[],text)','ee43ae057289f628c199efabf1160d27'),
      ('public.lock_permission_actor(uuid,text,uuid,uuid,uuid,uuid,boolean)','50d042ff81721bf983da67521ee8f8bb'),
      ('public.user_has_permission(uuid,text,text,uuid)','6f3ae322a169fe73fb1dcb336e1b768d')
    ) expected(signature,body_md5)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where md5(p.prosrc) is distinct from expected.body_md5
  ) then raise exception 'Imports Check and Link standing functions changed'; end if;
end $standing$;
do $privacy$
begin
  if exists (
    select from pg_class c cross join lateral aclexplode(c.relacl) a
    where c.oid in ('training_load.import_check_link_seed'::regclass,'training_load.import_check_link_bridge_use'::regclass)
      and a.grantee<>c.relowner
  ) or exists (
    select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid=to_regprocedure('training_load.keep_import_check_link_bridge_use()') and a.grantee<>p.proowner
  ) or exists (
    select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and
      (has_table_privilege(r.oid,'training_load.import_check_link_seed','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       or has_table_privilege(r.oid,'training_load.import_check_link_bridge_use','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       or has_function_privilege(r.oid,'training_load.keep_import_check_link_bridge_use()','EXECUTE'))
  ) then raise exception 'Imports Check and Link private ACLs changed'; end if;
end $privacy$;
-- Read-only.
select (select count(*) from public.schema_migrations where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql'
         and checksum='b243f382ef3d189906693f215fda3fe25a7763725304bc1ed25759bc5b1fb8c6')=1 as bridge_exact,
       (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.permission_word_honoured(text)'))='439322da5e9d1c759f59cfbe90074fc6' as permission_body_exact,
       public.permission_word_honoured('messages.send') and public.permission_word_honoured('variables.view') and public.permission_word_honoured('import.check') and public.permission_word_honoured('import.link')
         and public.permission_word_honoured('tests.schedule.manage') and public.permission_word_honoured('variables.rename_archive')
         and public.permission_word_honoured('variables.manage') and public.permission_word_honoured('mappings.manage') as required_words_staged,
       to_regclass('plans.program_manage_v109_use') is not null
         and to_regclass('plans.program_assign_publish_v110_use') is not null
         and to_regclass('tests.schedule_manage_bridge_use') is not null and to_regclass('training_load.variable_rename_archive_v112_use') is not null
         and to_regclass('training_load.variables_manage_v113_use') is not null
         and to_regclass('training_load.mappings_manage_bridge_use') is not null as prior_staging_evidence_preserved,
       ((select count(*)=2 from pg_trigger t
        where t.tgrelid='training_load.import_check_link_bridge_use'::regclass
          and t.tgname in ('import_check_link_keep_use','import_check_link_keep_use_truncate')
          and t.tgenabled='O'
          and t.tgfoid=to_regprocedure('training_load.keep_import_check_link_bridge_use()'))
       and (select md5(prosrc) from pg_proc
         where oid=to_regprocedure('training_load.keep_import_check_link_bridge_use()'))='4198c9ce164bbd1bb720304bc1cd9307') as first_use_guard_exact,
       (select count(*)=1 from training_load.import_check_link_bridge_use) as marker_present,
       (select bool_and(relrowsecurity) from pg_class where oid in (
         'training_load.import_check_link_bridge_use'::regclass,'training_load.import_check_link_seed'::regclass
       )) as bridge_rls_enabled,
       not exists (
         with expected as (select layer,id,unnest(words) as word from training_load.import_check_link_seed),
         actual as (
           select 'role' as layer,role_id as id,permission_word as word from public.permission_role_items
           union all select 'version',version_id,permission_word from public.permission_club_role_version_items
           union all select 'custom',custom_role_id,permission_word from public.permission_custom_role_items
         )
         (select * from expected except select * from actual)
         union all
         (select * from actual where word in ('import.check','import.link') except select * from expected)
       ) as seeded_items_exact,
       not exists (
         with audit as (
           select 'role' as layer,role_id as id,revision_after,items_added from public.permission_role_changes
           where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql'
           union all select 'version',version_id,revision_after,items_added from public.permission_club_role_version_changes
           where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql'
           union all select 'custom',custom_role_id,revision_after,items_added from public.permission_custom_role_changes
           where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql'
         )
         select 1 from training_load.import_check_link_seed s full join audit a using(layer,id)
         where a.revision_after is distinct from s.revision_before+1 or a.items_added is distinct from s.words
       ) as seeded_audit_exact;
select layer,count(*) from training_load.import_check_link_seed group by layer order by layer;
select first_checked_write_at from training_load.import_check_link_bridge_use; -- Informational
