begin read only;
set local search_path=pg_catalog;
set local statement_timeout='5s';

select
  exists(select from public.schema_migrations
    where migration_name='migrations_v2/202701091000_messages_v138_admission_prepared.sql'
      and checksum='fefebf8767bfd1cb5f36908de59af18867984059f2689a22a6a4cda0f9e4a0a5') as exact_migration,
  (select count(*)=1 and bool_and(singleton and not enabled and epoch=0) from messages_staff.admission)
    and not exists(select from messages_staff.admission_permit)
    and not exists(select from messages_staff.admission_audit)
    and exists(select from pg_constraint where conrelid='messages_staff.admission'::regclass
      and conname='messages_staff_admission_phase' and contype='c' and convalidated
      and pg_get_expr(conbin,conrelid)='(((epoch = 0) AND (NOT enabled)) OR (epoch = 1))') as prepared_closed,
  not exists(
    select from (values
        ('public.message_conversations'::regclass,'messages_staff_marker_guard',23,false,'messages_staff.guard_conversation_marker()'),
        ('public.message_conversations'::regclass,'messages_staff_marker_has_scope',5,true,'messages_staff.assert_scope_agrees()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_has_marker',5,true,'messages_staff.assert_scope_agrees()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_immutable',58,false,'messages_staff.refuse_scope_change()'),
      ('messages_staff.admission'::regclass,'messages_staff_admission_update',19,false,'messages_staff.guard_admission()'),
      ('messages_staff.admission'::regclass,'messages_staff_admission_keep',46,false,'messages_staff.refuse_scope_change()'),
      ('messages_staff.admission_audit'::regclass,'messages_staff_admission_audit_keep',58,false,'messages_staff.refuse_scope_change()'),
      ('messages_staff.scope'::regclass,'messages_staff_scope_open',7,false,'messages_staff.guard_scope_insert()'),
      ('public.messages'::regclass,'messages_staff_receipt',5,true,'messages_staff.guard_receipt()')
    ) e(relation,name,events,deferred,handler) left join pg_trigger t on t.tgrelid=e.relation and t.tgname=e.name
    where t.tgenabled is distinct from 'O' or t.tgtype is distinct from e.events
      or t.tgfoid is distinct from to_regprocedure(e.handler) or t.tgdeferrable is distinct from e.deferred
      or t.tginitdeferred is distinct from e.deferred or t.tgnargs is distinct from 0
      or case when e.name='messages_staff_marker_has_scope'
        then regexp_replace(pg_get_triggerdef(t.oid), '.* WHEN ', '') is distinct from
          '(((new.source_type)::text = ''staff_scoped''::text)) EXECUTE FUNCTION messages_staff.assert_scope_agrees()'
        else t.tgqual is not null end
  ) as write_fences,
  not exists(
    select from (values
      ('messages_staff.set_admission(boolean)',false),
      ('messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)',true),
      ('messages_staff.guard_receipt()',true),
      ('messages_staff.guard_conversation_marker()',true),
      ('messages_staff.assert_scope_agrees()',true)
    ) e(signature,elevated) left join pg_proc p on p.oid=to_regprocedure(e.signature)
    where p.prosecdef is distinct from e.elevated or p.proowner is distinct from current_user::regrole::oid
      or p.proconfig is distinct from array['search_path=pg_catalog']
      or exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner)
  ) and not (exists (select from pg_namespace n cross join lateral aclexplode(n.nspacl) a
      where n.oid='messages_staff'::regnamespace and a.grantee<>n.nspowner)
    or exists (select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      left join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a on true
      where n.oid='messages_staff'::regnamespace and (p.proowner<>n.nspowner or a.grantee<>p.proowner))
    or exists (select from pg_class c join pg_namespace n on n.oid=c.relnamespace
      left join lateral aclexplode(c.relacl) a on true
      where n.oid='messages_staff'::regnamespace and (c.relowner<>n.nspowner or a.grantee<>c.relowner))
    or exists (select from pg_attribute col join pg_class c on c.oid=col.attrelid
      cross join lateral aclexplode(col.attacl) a
      where c.relnamespace='messages_staff'::regnamespace and a.grantee<>c.relowner)
    or exists (select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and (
      has_schema_privilege(r.oid,'messages_staff','USAGE,CREATE')
      or exists(select from pg_proc p where p.pronamespace='messages_staff'::regnamespace and has_function_privilege(r.oid,p.oid,'EXECUTE'))
      or exists(select from pg_class c where c.relnamespace='messages_staff'::regnamespace and c.relkind='r'
        and (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          or has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
    ))) as commands_private,
  ((select md5(prosrc) from pg_proc where oid=to_regprocedure('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)'))
    = '82224959ca3c7d9f2507651644eea099') as old_send_retired,
  ((select md5(prosrc) from pg_proc where oid=to_regprocedure('messages_staff.deliver_next()'))
    = '14de4af5375a64c3f4abe54650893e44')
    and exists(select from pg_trigger where tgrelid='messages_staff.send_delivery'::regclass
      and tgname='messages_staff_delivery_held' and tgenabled='O' and tgtype=23
      and tgfoid=to_regprocedure('messages_staff.reject_delivery_while_held()')) as delivery_held,
  (select count(*)=1 and bool_and(singleton and first_committed_send_at is null) from messages_staff.send_state)
    and not exists(select from public.message_conversations where source_type='staff_scoped')
    and not exists(select from messages_staff.scope)
    and not exists(select from messages_staff.send_receipt)
    and not exists(select from messages_staff.send_delivery)
    and not exists(select from public.permission_role_items where permission_word='messages.send')
    and not exists(select from public.permission_club_role_version_items where permission_word='messages.send')
    and not exists(select from public.permission_custom_role_items where permission_word='messages.send') as unused_without_grants;
commit;
