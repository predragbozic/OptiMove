select
  exists(select from public.schema_migrations
    where migration_name='migrations_v2/202701011000_training_load_v130_imports_club_policy_closed.sql'
      and checksum='433865d4f50e9f1e41f1a988b86a5d3a32d3d7d437b6ceca48f122dba6848e83')
  and not exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
    and migration_name>'migrations_v2/202701011000_training_load_v130_imports_club_policy_closed.sql') as exact_predecessor,
  not public.permission_word_honoured('import.approve') and not public.permission_word_honoured('import.undo')
    and (select not management_ready and not approve_active from training_load.imports_club_policy_stage()) as permissions_closed,
  to_regclass('training_load.imports_approve_phase_v131') is null
    and to_regclass('training_load.imports_approve_phase_requests_v131') is null as state_absent,
  not exists(select from (values
    ('training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)','72a23b0529cf45b272363563ee6f25a8'),
    ('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)','48dc04d82138a322974e9382d4b8d8a3'),
    ('training_load.validate_gpexe_import_approval()','d194d06ce749ff65348b83cc9e2fb8b5'),
    ('training_load.validate_gpexe_track_choice()','a11a2ab76528682aeafe610b003c86ff'),
    ('public.permission_word_honoured(text)','439322da5e9d1c759f59cfbe90074fc6')
  ) pinned(signature,body) left join pg_proc fn on fn.oid=to_regprocedure(pinned.signature)
    where md5(fn.prosrc) is distinct from pinned.body or fn.proowner is distinct from current_user::regrole::oid) as exact_migrator_and_writers,
  ((select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid='training_load.gpexe_import_approvals'::regclass)='c964a4de951693536ba8310f21b4c4e8'
and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid='training_load.gpexe_track_choices'::regclass)='0e6f1cce5dd899d5a0e54d3051cf7409'
and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))='58bd0be2e3e5216f686addbc880c3fb8') as journal_triggers_exact;
