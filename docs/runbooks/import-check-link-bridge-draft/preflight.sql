-- UNNUMBERED DRAFT. Resolve gated catalog tokens on the exact predecessor before rehearsal.
-- Read-only. Pin the previous deployed build independently.
select exists (select 1 from public.schema_migrations where migration_name='@@PREVIOUS_MIGRATION_NAME@@' and checksum='@@PREVIOUS_MIGRATION_SHA256@@') as predecessor_exact,
       not exists (select 1 from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name > '@@PREVIOUS_MIGRATION_NAME@@') as registry_matches,
       (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.permission_word_honoured(text)'))='@@PREVIOUS_EVALUATOR_MD5@@' as permission_body_exact,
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
