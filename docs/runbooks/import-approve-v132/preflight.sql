select
  exists(select from public.schema_migrations where
    migration_name='migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql'
    and checksum='8fef1bb3d7949ce86011e705e652576f10604ebc1d4fe253853147fc072fa175') as exact_v131,
  (select not management_ready and not approve_active from training_load.imports_club_policy_stage())
    and not public.permission_word_honoured('import.approve')
    and not public.permission_word_honoured('import.undo') as stage_closed,
  (not exists(select from (values
  ('training_load.validate_gpexe_import_approval()','d194d06ce749ff65348b83cc9e2fb8b5',null::text[]),
  ('training_load.validate_gpexe_track_choice()','a11a2ab76528682aeafe610b003c86ff',null::text[]),
  ('training_load.import_approve_scope_track_inserted()','58bd0be2e3e5216f686addbc880c3fb8',array['search_path=pg_catalog']),
  ('training_load.guard_imports_approve_phase_v131()','474677aacd13c4695e1e86a473182284',array['search_path=pg_catalog'])
) pinned(signature,body,config) left join pg_proc f on f.oid=to_regprocedure(pinned.signature)
  where md5(f.prosrc) is distinct from pinned.body or f.proowner is distinct from current_user::regrole::oid
  or f.proconfig is distinct from pinned.config or f.prosecdef is distinct from false or f.provolatile is distinct from 'v')
and (select count(*)=4 and bool_and(t.tgenabled='O' and t.tgfoid=to_regprocedure('training_load.guard_imports_approve_phase_v131()')
  and (t.tgrelid,t.tgname,t.tgtype) in (
    ('training_load.imports_approve_phase_v131'::regclass,'imports_approve_phase_guard',27),
    ('training_load.imports_approve_phase_v131'::regclass,'imports_approve_phase_guard_truncate',34),
    ('training_load.imports_approve_phase_requests_v131'::regclass,'imports_approve_phase_requests_guard',27),
    ('training_load.imports_approve_phase_requests_v131'::regclass,'imports_approve_phase_requests_guard_truncate',34)))
  from pg_trigger t where not t.tgisinternal and t.tgrelid in (
     'training_load.imports_approve_phase_v131'::regclass,'training_load.imports_approve_phase_requests_v131'::regclass))) as exact_write_and_phase_bodies,
  (not exists(select from (values
    ('public.permission_club_role_version_items_guard()','bec037f372b4afb9334cd56f31916aa7'),
    ('public.permission_club_role_versions_complete()','b9c58f7a95deb48d89e1626700fe7e08'),
    ('public.permission_custom_role_items_guard()','1b2833cefe8e83ece62f039d8e122e49'),
    ('public.permission_custom_roles_complete()','d3f4777620765d2ea9270bddf82b6893')
  ) expected(signature,body) left join pg_proc f on f.oid=to_regprocedure(expected.signature)
    where md5(f.prosrc) is distinct from expected.body
       or f.proowner is distinct from current_user::regrole::oid
       or f.proconfig is distinct from array['search_path=pg_catalog, public']
       or f.prosecdef is distinct from false or f.provolatile is distinct from 'v') and not exists(select from (values
  ('public.permission_club_role_version_items',4,'4cd4e5f14d89fa25a8ebfc3931e84794'),
  ('public.permission_club_role_versions',5,'d65c278aae0a9c1c4dacfa6d8855ee50'),
  ('public.permission_custom_role_items',3,'57fbd470aebcf5dd807762eec841674a'),
  ('public.permission_custom_roles',4,'7c0f3c325ba59d01d34d7fe354d9682d')
) expected(relation,count,hash)
cross join lateral (select count(*) count,
  md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgname)) hash,
  bool_and(g.tgenabled='O') enabled
 from pg_trigger g where not g.tgisinternal and g.tgrelid=to_regclass(expected.relation)) actual
where actual.count<>expected.count or actual.hash is distinct from expected.hash or actual.enabled is distinct from true)) as exact_existing_role_guards;
