-- Preserve closed Messages admission and retire v125 delivery and send commands.
set local search_path=pg_catalog;
set local lock_timeout='5s';
set local statement_timeout='30s';

lock table messages_staff.admission, messages_staff.send_delivery in access exclusive mode nowait;

do $before$
begin
  if not exists (select from public.schema_migrations
      where migration_name='migrations_v2/202612271000_messages_v125_closed_send.sql'
        and checksum='a22ef283b943f39820beb8df43d512125c3723fc18fc25a26da4f8434c93c509')
    or not public.permission_word_honoured('messages.send')
    or exists (select from public.permission_role_items where permission_word='messages.send')
    or exists (select from public.permission_club_role_version_items where permission_word='messages.send')
    or exists (select from public.permission_custom_role_items where permission_word='messages.send')
    or to_regprocedure('messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)') is not null then
    raise exception 'Messages closed-stage prerequisites changed' using errcode='55000';
  end if;
end
$before$;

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

do $untouched$
begin
  if (select count(*)=1 and bool_and(singleton and first_committed_send_at is null) from messages_staff.send_state) is distinct from true
    or exists (select from messages_staff.send_receipt) or exists (select from messages_staff.send_delivery) then
    raise exception 'Scoped Messages first-use evidence found';
  end if;
end
$untouched$;
do $send_catalogue$
begin
  if not exists (
    select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where p.oid=to_regprocedure('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)')
      and p.proowner=n.nspowner and not p.prosecdef and p.provolatile='v'
      and p.proconfig=array['search_path=pg_catalog'] and md5(p.prosrc)='fd7d0d8b900d3867a59fe354ebceb1d7'
  ) or (select count(*) from pg_class where oid in (to_regclass('messages_staff.send_receipt'),
      to_regclass('messages_staff.send_state'),to_regclass('messages_staff.send_delivery')) and relrowsecurity) <> 3
  or exists (
    select from (values
      ('messages_staff.guard_send_state()','0e56ab33556b29920879a4591fe8427f'),
      ('messages_staff.deliver_next()','92536011676630267423ff6c0168822a'),
      ('messages_staff.guard_send_delivery()','e1e90bfe614e8a06615cc7cc03a8a036')
    ) e(handler,body)
    left join pg_proc p on p.oid=to_regprocedure(e.handler)
    where md5(p.prosrc) is distinct from e.body or p.prosecdef is distinct from false
      or p.proconfig is distinct from array['search_path=pg_catalog']
      or p.proowner is distinct from (select nspowner from pg_namespace where oid='messages_staff'::regnamespace)
  )
  or (select count(*) from pg_trigger where
      (tgrelid,tgname,tgtype,tgfoid) in (
        (to_regclass('messages_staff.send_state'),'messages_staff_send_state_update',19,to_regprocedure('messages_staff.guard_send_state()')),
        (to_regclass('messages_staff.send_state'),'messages_staff_send_state_keep',46,to_regprocedure('messages_staff.refuse_scope_change()')),
        (to_regclass('messages_staff.send_delivery'),'messages_staff_send_delivery_immutable',42,to_regprocedure('messages_staff.refuse_scope_change()')),
        (to_regclass('messages_staff.send_delivery'),'messages_staff_send_delivery_decide',19,to_regprocedure('messages_staff.guard_send_delivery()'))
      ) and tgenabled='O' and not tgisinternal) <> 4
  or not exists (select from pg_trigger where tgrelid=to_regclass('messages_staff.send_receipt')
    and tgname='messages_staff_send_receipt_immutable' and tgenabled='O' and tgtype=58
    and tgfoid=to_regprocedure('messages_staff.refuse_scope_change()'))
  or exists (
    select from pg_roles r where r.rolname in ('anon','authenticated','service_role')
      and (has_schema_privilege(r.oid,'messages_staff','USAGE,CREATE')
        or exists(select from pg_proc p where p.pronamespace='messages_staff'::regnamespace and has_function_privilege(r.oid,p.oid,'EXECUTE'))
        or exists(select from pg_class c where c.oid in ('messages_staff.send_receipt'::regclass,'messages_staff.send_state'::regclass,'messages_staff.send_delivery'::regclass)
          and (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
            or has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))))
  ) then raise exception 'Scoped Messages command catalogue or privilege changed'; end if;
end
$send_catalogue$;

do $stage$
declare
  source regprocedure := 'messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)'::regprocedure;
  definition text := pg_get_functiondef(source);
begin
  if cardinality(string_to_array(definition,'FUNCTION messages_staff.send('))<>2 then
    raise exception 'Messages send declaration changed' using errcode='55000';
  end if;
  execute replace(definition,'FUNCTION messages_staff.send(','FUNCTION messages_staff.send_v2(');
end
$stage$;

create or replace function messages_staff.send(
  p_actor uuid, p_session_hash text, p_scope_type text, p_scope_id uuid,
  p_recipient uuid, p_conversation uuid, p_body text, p_request uuid
) returns table(conversation_id uuid, message_id uuid, replayed boolean)
language plpgsql security invoker
set search_path = pg_catalog
as $retired$
begin
  raise exception 'Messages scope prototype is closed' using errcode='55000';
end
$retired$;

create or replace function messages_staff.deliver_next() returns table(
  message_id uuid, conversation_id uuid, actor_user_id uuid, recipient_user_id uuid, outcome text
)
language plpgsql security invoker set search_path=pg_catalog as $held$
begin
  return;
end
$held$;

create function messages_staff.reject_delivery_while_held() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $guard$
begin
  if tg_op='INSERT' and new.outcome='pending' and new.decided_at is null and new.notification_id is null then
    return new;
  end if;
  raise exception 'Scoped Messages delivery is held' using errcode='55000';
end
$guard$;
create trigger messages_staff_delivery_held before insert or update on messages_staff.send_delivery
for each row execute function messages_staff.reject_delivery_while_held();

do $acl$
declare r record;
begin
  for r in select p.oid::regprocedure as signature,
      case when a.grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(a.grantee)) end as recipient
    from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid in ('messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)'::regprocedure,
                    'messages_staff.reject_delivery_while_held()'::regprocedure)
      and a.grantee<>p.proowner
  loop
    execute format('revoke all on function %s from %s', r.signature, r.recipient);
  end loop;
end
$acl$;
