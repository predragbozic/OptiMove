begin read only;
select
  (select count(*)=3 from public.schema_migrations m join (values
    ('migrations_v2/202701151130_messages_team_athlete_replies.sql','47602664bad6776afe646f35893bd41f3bc33be747bc3caae44d1e5b352018e2'),
    ('migrations_v2/202701151140_messages_in_app_delivery.sql','87805f40a0e2cfc78f6b260def6dd040eccf0a1083cfb37a1f577da9fa8abd19'),
    ('migrations_v2/202701151150_messages_native_staff_grants.sql','89b80b65b9a48450514789791aec6bdf0671b8959686d26660f2a4b3a940e21d')
  ) expected(name,checksum) on m.migration_name=expected.name and m.checksum=expected.checksum) as reviewed_migrations,
  (select count(*)=1 and bool_and(singleton and not enabled and epoch=0) from messages_staff.admission)
    and not exists(select from messages_staff.admission_permit)
    and not exists(select from messages_staff.admission_audit) as send_closed,
  (select count(*)=1 and bool_and(singleton and not enabled) from messages_staff.in_app_delivery)
    and not exists(select from messages_staff.send_delivery)
    and not exists(select from messages_staff.send_receipt) as delivery_closed,
  (select array_agg(r.basic_key order by r.basic_key)
    from public.permission_role_items i join public.permission_roles r on r.id=i.role_id
    where i.permission_word='messages.send' and r.owner_scope='system' and r.is_basic and r.archived_at is null)
      = array['club_admin','team_coach']::text[]
    and (select count(*)=2 from public.permission_role_items where permission_word='messages.send')
    and (select count(distinct r.id)=2 from public.permission_role_changes ch
      join public.permission_roles r on r.id=ch.role_id and r.revision=ch.revision_after
      join public.permission_role_items i on i.role_id=r.id and i.permission_word='messages.send'
      where r.owner_scope='system' and r.is_basic and r.archived_at is null
        and r.basic_key in ('club_admin','team_coach')
        and ch.migration_name='migrations_v2/202701151150_messages_native_staff_grants.sql'
        and ch.items_added=array['messages.send']::text[])
    and not exists(select from public.permission_club_role_version_items where permission_word='messages.send')
    and not exists(select from public.permission_custom_role_items where permission_word='messages.send') as native_grants_exact,
  exists(select from pg_trigger t where t.tgrelid='messages_staff.send_delivery'::regclass
    and t.tgname='messages_staff_delivery_held' and t.tgenabled='O'
    and t.tgfoid='messages_staff.reject_delivery_while_held()'::regprocedure)
    and not exists(select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.oid in ('messages_staff.set_admission(boolean)'::regprocedure,'messages_staff.deliver_next()'::regprocedure)
        and a.grantee<>p.proowner)
    and not exists(select from pg_class c cross join lateral aclexplode(c.relacl) a
      where c.oid='messages_staff.in_app_delivery'::regclass and a.grantee<>c.relowner) as private_controls;
commit;
