-- Local unnumbered draft rollback.
begin;
do $migrator$ begin if not pg_try_advisory_xact_lock(822026) then raise exception 'Scoped Messages command: migrator active'; end if; end $migrator$;
set local lock_timeout='2s';
set local statement_timeout='3s';
set local transaction_timeout='5s';
lock table public.message_conversations in access share mode nowait;
lock table messages_staff.admission,messages_staff.scope,public.schema_migrations in share mode nowait;
do $gate$
begin
  if not exists (select from public.schema_migrations
    where migration_name='migrations_v2/202612251000_messages_v123_closed_scope.sql'
      and checksum='02272da572e0a3ec93ca0705ffafda3a6dd54120156daf99f98a6a6b9252f940')
    or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name>'migrations_v2/202612251000_messages_v123_closed_scope.sql')
    or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
      from messages_staff.admission) is distinct from true
    or exists (select from messages_staff.scope)
    or exists (select from public.message_conversations where source_type='staff_scoped') then
    raise exception 'Scoped Messages command requires untouched v123';
  end if;
end
$gate$;
do $closed_catalogue$
begin
  if (select count(*) from pg_trigger
    where not tgisinternal and tgrelid in
      ('messages_staff.admission'::regclass,'messages_staff.scope'::regclass,'public.message_conversations'::regclass)) <> 6
    or exists (
      select from (values
        ('messages_staff.admission'::regclass,'messages_staff_admission_keep_closed',62,false,'messages_staff.refuse_closed_write()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_keep_closed',6,false,'messages_staff.refuse_closed_write()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_immutable',58,false,'messages_staff.refuse_scope_change()'),
        ('public.message_conversations'::regclass,'messages_staff_marker_guard',23,false,'messages_staff.guard_conversation_marker()'),
        ('public.message_conversations'::regclass,'messages_staff_marker_has_scope',5,true,'messages_staff.assert_scope_agrees()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_has_marker',5,true,'messages_staff.assert_scope_agrees()')
      ) e(rel,name,type,deferred,handler)
      left join pg_trigger t on t.tgrelid=e.rel and t.tgname=e.name
      where t.tgenabled is distinct from 'O' or t.tgtype is distinct from e.type
        or t.tgdeferrable is distinct from e.deferred or t.tginitdeferred is distinct from e.deferred
        or t.tgfoid is distinct from to_regprocedure(e.handler) or t.tgnargs is distinct from 0
    )
    or not exists (
      select from pg_constraint where conrelid='messages_staff.admission'::regclass
        and conname='messages_staff_admission_closed' and convalidated
        and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))'
    )
    or exists (
      select from (values
        ('messages_staff.refuse_closed_write()', '3d2230dd4a67805507fb5da2b9862593'),
        ('messages_staff.refuse_scope_change()', '51b4c74bf252000561afe1baf9b17558'),
        ('messages_staff.guard_conversation_marker()', '4516d9fa31cf640630a703f424aa8f27'),
        ('messages_staff.assert_scope_agrees()', 'bf2d6fd57ba8c8a03aba5fad306ee9b0')
      ) e(handler,body)
      left join pg_proc p on p.oid=to_regprocedure(e.handler)
      where md5(p.prosrc) is distinct from e.body
        or p.prosecdef is distinct from false or p.proconfig is distinct from array['search_path=pg_catalog']
    )
    or exists (select from pg_namespace n cross join lateral aclexplode(n.nspacl) a
      where n.oid='messages_staff'::regnamespace and a.grantee<>n.nspowner)
    or exists (select from pg_class c cross join lateral aclexplode(c.relacl) a
      where c.relnamespace='messages_staff'::regnamespace and a.grantee<>c.relowner)
    or exists (select from pg_attribute c join pg_class t on t.oid=c.attrelid cross join lateral aclexplode(c.attacl) a
      where t.relnamespace='messages_staff'::regnamespace and a.grantee<>t.relowner)
    or exists (select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.pronamespace='messages_staff'::regnamespace and a.grantee<>p.proowner) then
    raise exception 'Messages closed catalogue or ACL changed';
  end if;
end
$closed_catalogue$;

do $send_catalogue$
begin
  if not exists (
    select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where p.oid=to_regprocedure('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)')
      and p.proowner=n.nspowner and not p.prosecdef and p.provolatile='v'
      and p.proconfig=array['search_path=pg_catalog'] and md5(p.prosrc)='4f53172cee6014450a1544687b288850'
  ) or not exists (select from pg_class where oid=to_regclass('messages_staff.send_receipt') and relrowsecurity)
  or not exists (select from pg_trigger where tgrelid=to_regclass('messages_staff.send_receipt')
    and tgname='messages_staff_send_receipt_immutable' and tgenabled='O' and tgtype=58
    and tgfoid=to_regprocedure('messages_staff.refuse_scope_change()'))
  or exists (
    select from pg_roles r where r.rolname in ('anon','authenticated','service_role')
      and (has_schema_privilege(r.oid,'messages_staff','USAGE,CREATE')
        or has_function_privilege(r.oid,'messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)','EXECUTE'))
  ) then raise exception 'Scoped Messages command catalogue or privilege changed'; end if;
end
$send_catalogue$;
do $receipt$ begin if exists(select from messages_staff.send_receipt) then raise exception 'Scoped Messages rollback requires no send receipts'; end if; end $receipt$;
drop function messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid);
drop table messages_staff.send_receipt;
commit;
