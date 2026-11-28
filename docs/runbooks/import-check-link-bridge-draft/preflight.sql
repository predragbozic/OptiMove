-- UNNUMBERED DRAFT. Resolve gated catalog tokens on the exact predecessor before rehearsal.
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
-- Read-only. Pin the previous deployed build independently.
select exists (select 1 from public.schema_migrations where migration_name='migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql' and checksum='5305f20ae0c33aef85fe5defef8853735b3117faefb6f13d0c49d18f5dd3421d') as predecessor_exact,
       not exists (select 1 from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name > 'migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql') as registry_matches,
       (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.permission_word_honoured(text)'))='6a30d1efc10f2e065c5a53ab570c82c9' as permission_body_exact,
       (select count(*) from public.permission_roles r where owner_scope='system' and basic_key in ('club_admin','team_coach') and archived_at is null)=2 as exact_native_seed_roles,
       not (exists (select 1 from public.permission_role_items where permission_word in ('import.check','import.link'))
    or exists (select 1 from public.permission_club_role_version_items where permission_word in ('import.check','import.link'))
    or exists (select 1 from public.permission_custom_role_items where permission_word in ('import.check','import.link'))) as import_items_unstaged,
       public.permission_word_honoured('variables.view') and public.permission_word_honoured('programs.assign')
         and public.permission_word_honoured('programs.publish') and public.permission_word_honoured('tests.schedule.manage')
         and public.permission_word_honoured('variables.rename_archive')
         and public.permission_word_honoured('variables.manage')
         and public.permission_word_honoured('mappings.manage') and not public.permission_word_honoured('import.check') and not public.permission_word_honoured('import.link') as exact_prior_words,
       to_regclass('plans.program_manage_v109_use') is not null
         and to_regclass('plans.program_assign_publish_v110_use') is not null
         and to_regclass('tests.schedule_manage_bridge_use') is not null and to_regclass('training_load.variable_rename_archive_v112_use') is not null
         and to_regclass('training_load.variables_manage_v113_use') is not null
         and to_regclass('training_load.mappings_manage_bridge_use') is not null as prior_staging_evidence_present,
       to_regclass('training_load.import_check_link_bridge_use') is null
         and to_regclass('training_load.import_check_link_seed') is null as bridge_tables_absent;
