with expected_migrations(name, checksum) as (
  values
    ('migrations_v2/202701151234_training_load_club_metric_confirmation.sql', '3736c678ab29e7c6c834cad0f5412e05f5409260d5c124b073aa8c7b2f112fb1'),
    ('migrations_v2/202701151235_training_load_review_existing_club_metrics.sql', '2d4fc6b0dbdd79d5323f7d79c6ff171624a0abdd3524984d2df762c9e22e31fe')
), expected_bodies(name, body) as (
  values
    ('copy_dashboard_page_contents','dd774a91daa99b742d58e7a0323be794'),
    ('copy_dashboard_page_widget','8de68548437e4085c0841a3a56147a0f'),
    ('confirm_existing_club_dashboard_metrics','946bbb509fb0de089bdd46bbb9a6350f')
), routines as (
  select e.*, p.oid, p.prosrc, p.proowner, p.proacl, p.prosecdef
  from expected_bodies e left join pg_catalog.pg_proc p
    on p.pronamespace = 'training_load'::regnamespace and p.proname = e.name
), proof as (
  select from pg_catalog.pg_class c
  where c.oid = pg_catalog.to_regclass('training_load.dashboard_club_metric_proofs')
    and c.relowner = current_user::regrole::oid and c.relrowsecurity
    and not exists (select from pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))) g
      where g.grantee <> c.relowner)
)
select (select count(*) = 2 from expected_migrations e join public.schema_migrations m
          on m.migration_name = e.name and m.checksum = e.checksum) as migrations_recorded,
       (select count(*) = 3 and coalesce(bool_and(md5(prosrc) = body and not prosecdef
          and proowner = current_user::regrole::oid
          and not exists (select from pg_catalog.aclexplode(coalesce(proacl, pg_catalog.acldefault('f', proowner))) g
            where g.grantee <> proowner)), false) from routines where oid is not null) as routines_private,
       exists (select from proof) as proof_private;
