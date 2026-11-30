begin read only;
set local search_path=pg_catalog;
set local statement_timeout='5s';
select
  exists(select from public.schema_migrations
    where migration_name='migrations_v2/202701071000_messages_v136_delivery_held.sql'
      and checksum='0452867d4808ba985fff98c3912399a9474316266d5f0947e633f95459cad177') as exact_migration,
  (select count(*)=1 and bool_and(singleton and not enabled and epoch=0) from messages_staff.admission)
    and exists(select from pg_constraint where conrelid='messages_staff.admission'::regclass
      and conname='messages_staff_admission_closed' and convalidated
      and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))') as physically_closed,
  not exists(select from (values
    ('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)','82224959ca3c7d9f2507651644eea099'),
    ('messages_staff.deliver_next()','14de4af5375a64c3f4abe54650893e44'),
    ('messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)','fd7d0d8b900d3867a59fe354ebceb1d7'),
    ('messages_staff.reject_delivery_while_held()','c4be69a5669f4f11239a537e45c8e85a')
  ) expected(signature,body) left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where md5(p.prosrc) is distinct from expected.body or p.prosecdef is distinct from false
      or exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner))
    as commands_and_privileges_match,
  exists(select from pg_trigger where tgrelid='messages_staff.send_delivery'::regclass
    and tgname='messages_staff_delivery_held' and tgenabled='O' and tgtype=23
    and tgfoid='messages_staff.reject_delivery_while_held()'::regprocedure) as delivery_guard_enabled,
  not exists(select from messages_staff.scope) and not exists(select from messages_staff.send_receipt)
    and not exists(select from messages_staff.send_delivery)
    and not exists(select from public.permission_role_items where permission_word='messages.send')
    and not exists(select from public.permission_club_role_version_items where permission_word='messages.send')
    and not exists(select from public.permission_custom_role_items where permission_word='messages.send') as unused_and_ungranted;
commit;
