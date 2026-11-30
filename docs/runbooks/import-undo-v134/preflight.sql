begin read only;
set local search_path=pg_catalog;
select exists (select from public.schema_migrations where migration_name='migrations_v2/202701041000_training_load_v133_import_undo_closed.sql' and checksum='3f7ac8883aeeca6c1061da30cd2d244b448b3362dd6e06d775f463086bd8a685') as predecessor,
  not exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name>'migrations_v2/202701041000_training_load_v133_import_undo_closed.sql') as registry_current,
  not exists (
    select from (values
    ('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)','d37e017839814a1c95531dbba35cfd66'),
    ('training_load.import_undo_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text)','747d83c95e3ed24113df39744b3c109e'),
    ('training_load.import_undo_scope_audit_right(uuid,uuid,uuid)','0d3e3dae7e53473391aef8b564140e32'),
    ('training_load.import_undo_scope_authority(uuid,uuid,uuid,text,uuid,text)','4304a8f8c697f665343674f21b556dd7'),
    ('public.permission_club_role_version_items_guard()','83a84ef861b0d36e7414199c621a17d8'),
    ('public.permission_club_role_versions_complete()','be76e47899bbfe63ed97910b3ac4c382'),
    ('public.permission_custom_role_items_guard()','d5292bd85372d5f1f49ecb156f5df95c'),
    ('public.permission_custom_roles_complete()','f72283de511b3bcce3cb4aa68f1df423')
    ) expected(signature,body) left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where md5(p.prosrc) is distinct from expected.body or p.proowner is distinct from current_user::regrole::oid
  ) as predecessor_bodies,
  public.permission_word_honoured('import.approve') and not public.permission_word_honoured('import.undo') as words_unchanged,
  to_regclass('training_load.import_undo_cutover_state') is null as slot_empty,
  exists (select from training_load.import_undo_scope_use where singleton and first_scoped_write_at is null)
    and not exists (select from training_load.import_undo_scope_witness) as scope_unused;
commit;
