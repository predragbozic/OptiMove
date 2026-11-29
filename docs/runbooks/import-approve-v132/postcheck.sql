select
  (select management_ready and approve_active and contract_version=1
     from training_load.imports_club_policy_stage()) as active_phase,
  public.permission_word_honoured('import.approve') and not public.permission_word_honoured('import.undo') as only_approve,
  (select count(*)=1 and bool_and(singleton and revision=1 and active and legacy_retired)
   from training_load.imports_approve_phase_v131) as stale_native_writes_retired,
  (select count(*)=1 and bool_and(revision=1 and expected_revision=0 and active)
   from training_load.imports_approve_phase_requests_v131) as exactly_one_open_receipt,
  (select count(*)=1 from training_load.import_approve_v132_seed where layer='role')
   and not exists(select from training_load.import_approve_v132_seed seed
      left join public.permission_roles r on seed.layer='role' and seed.id=r.id
      where seed.layer='role' and (r.basic_key is distinct from 'team_coach' or r.archived_at is not null))
    as only_team_default_seeded,
  to_regprocedure('training_load.apply_imports_approve_transition_v131(uuid,text,text,bigint,boolean)') is null
    as no_callable_opener,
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
  ('public.permission_club_role_version_items',4,'4cd4e5f14d89fa25a8ebfc3931e84794'),
  ('public.permission_club_role_versions',5,'d65c278aae0a9c1c4dacfa6d8855ee50'),
  ('public.permission_custom_role_items',3,'57fbd470aebcf5dd807762eec841674a'),
  ('public.permission_custom_roles',4,'7c0f3c325ba59d01d34d7fe354d9682d')
) expected(relation,count,hash)
cross join lateral (select count(*) count,
  md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgname)) hash,
  bool_and(g.tgenabled='O') enabled
 from pg_trigger g where not g.tgisinternal and g.tgrelid=to_regclass(expected.relation)) actual
where actual.count<>expected.count or actual.hash is distinct from expected.hash or actual.enabled is distinct from true)) and (not exists(select from (values
 ('public.permission_club_role_version_items_guard()','83a84ef861b0d36e7414199c621a17d8','v'),
 ('public.permission_club_role_versions_complete()','be76e47899bbfe63ed97910b3ac4c382','v'),
 ('public.permission_custom_role_items_guard()','d5292bd85372d5f1f49ecb156f5df95c','v'),
 ('public.permission_custom_roles_complete()','f72283de511b3bcce3cb4aa68f1df423','v'),
 ('public.permission_import_approve_protected_team_role(uuid)','98582f1bfdda5974db7a3d558ac03465','s'),
 ('public.permission_import_approve_protected_native_custom(uuid)','01013205372fd18ac8ac4bc9f77d595f','s')
) expected(signature,body,volatility) left join pg_proc f on f.oid=to_regprocedure(expected.signature)
 where md5(f.prosrc) is distinct from expected.body or f.proowner is distinct from current_user::regrole::oid
    or f.prosecdef is distinct from false or f.provolatile::text is distinct from expected.volatility
    or f.proconfig is distinct from array['search_path=pg_catalog, public'])
and not exists(select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid in ('public.permission_import_approve_protected_team_role(uuid)'::regprocedure,
      'public.permission_import_approve_protected_native_custom(uuid)'::regprocedure) and a.grantee<>p.proowner)) as exact_retained_role_guard;
