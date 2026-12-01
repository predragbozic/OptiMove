-- Prepare scoped Messages admission while keeping epoch zero and delivery held.
set local search_path=pg_catalog;
set local lock_timeout='5s';
set local statement_timeout='30s';

lock table messages_staff.admission, messages_staff.scope, messages_staff.send_delivery,
  public.message_conversations, public.messages in access exclusive mode nowait;

do $before$
begin
  if not exists (select from public.schema_migrations
      where migration_name='migrations_v2/202701071000_messages_v136_delivery_held.sql'
        and checksum='0452867d4808ba985fff98c3912399a9474316266d5f0947e633f95459cad177') then
    raise exception 'Messages admission preparation requires the exact v136 held migration' using errcode='55000';
  end if;
  if not exists (select from public.schema_migrations
      where migration_name='migrations_v2/202701081000_training_load_v137_sources_test_pilot_closed.sql'
        and checksum='ef8138100bfcd2f290e32ba609cd7f4c4fece970e435be5cad4c50f1ff3b360f') then
    raise exception 'Messages admission preparation requires the exact v137 predecessor' using errcode='55000';
  end if;
  if exists(select from (values
    ('messages_staff.refuse_closed_write()','3d2230dd4a67805507fb5da2b9862593'),
    ('messages_staff.refuse_scope_change()','51b4c74bf252000561afe1baf9b17558'),
    ('messages_staff.guard_conversation_marker()','4516d9fa31cf640630a703f424aa8f27'),
    ('messages_staff.assert_scope_agrees()','bf2d6fd57ba8c8a03aba5fad306ee9b0'),
    ('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)','82224959ca3c7d9f2507651644eea099'),
    ('messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)','fd7d0d8b900d3867a59fe354ebceb1d7'),
    ('messages_staff.deliver_next()','14de4af5375a64c3f4abe54650893e44'),
    ('messages_staff.reject_delivery_while_held()','c4be69a5669f4f11239a537e45c8e85a')
  ) expected(signature,body) left join pg_proc p on p.oid=to_regprocedure(expected.signature)
  where md5(p.prosrc) is distinct from expected.body or p.prosecdef is distinct from false
    or p.proowner is distinct from current_user::regrole::oid
    or p.proconfig is distinct from array['search_path=pg_catalog']
    or exists (select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner)) then
    raise exception 'Messages admission predecessor functions differ' using errcode='55000';
  end if;
end
$before$;

do $state$
begin
  if not exists (select from pg_constraint
      where conrelid='messages_staff.admission'::regclass and conname='messages_staff_admission_closed'
        and convalidated and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))')
    or exists (
      select from (values
        ('public.message_conversations'::regclass,'messages_staff_marker_guard',23,false,'messages_staff.guard_conversation_marker()'),
        ('public.message_conversations'::regclass,'messages_staff_marker_has_scope',5,true,'messages_staff.assert_scope_agrees()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_has_marker',5,true,'messages_staff.assert_scope_agrees()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_immutable',58,false,'messages_staff.refuse_scope_change()'),
        ('messages_staff.admission'::regclass,'messages_staff_admission_keep_closed',62,false,'messages_staff.refuse_closed_write()'),
        ('messages_staff.scope'::regclass,'messages_staff_scope_keep_closed',6,false,'messages_staff.refuse_closed_write()'),
        ('messages_staff.send_delivery'::regclass,'messages_staff_delivery_held',23,false,'messages_staff.reject_delivery_while_held()')
      ) e(relation,name,events,deferred,handler) left join pg_trigger t on t.tgrelid=e.relation and t.tgname=e.name
      where t.tgenabled is distinct from 'O' or t.tgtype is distinct from e.events
        or t.tgfoid is distinct from to_regprocedure(e.handler) or t.tgnargs is distinct from 0
        or t.tgdeferrable is distinct from e.deferred or t.tginitdeferred is distinct from e.deferred
        or case when e.name='messages_staff_marker_has_scope'
          then regexp_replace(pg_get_triggerdef(t.oid), '.* WHEN ', '') is distinct from
            '(((new.source_type)::text = ''staff_scoped''::text)) EXECUTE FUNCTION messages_staff.assert_scope_agrees()'
          else t.tgqual is not null end
    )
    or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
      from messages_staff.admission) is distinct from true
    or (select count(*)=1 and bool_and(singleton and first_committed_send_at is null)
      from messages_staff.send_state) is distinct from true
    or exists (select from messages_staff.scope)
    or exists (select from messages_staff.send_receipt)
    or exists (select from messages_staff.send_delivery)
    or exists (select from public.message_conversations where source_type='staff_scoped')
    or exists (select from public.permission_role_items where permission_word='messages.send')
    or exists (select from public.permission_club_role_version_items where permission_word='messages.send')
    or exists (select from public.permission_custom_role_items where permission_word='messages.send') then
    raise exception 'Messages admission preparation requires unused closed state without grants' using errcode='55000';
  end if;
end
$state$;

-- A transaction permit is internal to the operator path. The ordinary trigger
-- rejects raw updates, even on the database owner connection, outside that path.
create table messages_staff.admission_permit (
  transaction_id xid8 primary key,
  enabled boolean not null
);
alter table messages_staff.admission_permit enable row level security;
revoke all on messages_staff.admission_permit from public;

create table messages_staff.admission_audit (
  enabled boolean primary key,
  login_role name not null,
  operator_role name not null,
  recorded_at timestamptz not null default clock_timestamp()
);
alter table messages_staff.admission_audit enable row level security;
revoke all on messages_staff.admission_audit from public;
create trigger messages_staff_admission_audit_keep before update or delete or truncate on messages_staff.admission_audit
for each statement execute function messages_staff.refuse_scope_change();

create function messages_staff.guard_admission() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $guard$
begin
  if tg_op<>'UPDATE' then
    raise exception 'Messages admission rows are immutable' using errcode='55000';
  end if;
  if not exists (select from messages_staff.admission_permit
      where transaction_id=pg_current_xact_id_if_assigned() and enabled=new.enabled)
    or new.singleton is distinct from old.singleton or new.epoch<>1
    or not ((old.epoch=0 and not old.enabled and new.enabled)
      or (old.epoch=1 and old.enabled and not new.enabled)) then
    raise exception 'Messages admission transition unavailable' using errcode='55000';
  end if;
  return new;
end
$guard$;

create function messages_staff.set_admission(p_enable boolean) returns void
language plpgsql security invoker set search_path=pg_catalog as $operator$
begin
  if p_enable is null then raise exception 'Messages admission transition requires a target' using errcode='55000'; end if;
  insert into messages_staff.admission_permit values(pg_current_xact_id(),p_enable);
  update messages_staff.admission set enabled=p_enable,epoch=1 where singleton;
  if not found then raise exception 'Messages admission row unavailable' using errcode='55000'; end if;
  insert into messages_staff.admission_audit (enabled,login_role,operator_role)
    values(p_enable,session_user,current_user);
  delete from messages_staff.admission_permit where transaction_id=pg_current_xact_id();
end
$operator$;

create function messages_staff.require_open() returns void
language plpgsql security invoker set search_path=pg_catalog as $open$
begin
  if not coalesce((select enabled from messages_staff.admission where singleton and epoch=1 for share),false) then
    raise exception 'Scoped Messages admission is closed' using errcode='55000';
  end if;
end
$open$;

create function messages_staff.guard_scope_insert() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $scope$
begin
  perform messages_staff.require_open();
  return new;
end
$scope$;

create or replace function messages_staff.guard_conversation_marker() returns trigger
language plpgsql security definer set search_path=pg_catalog as $marker$
begin
  if tg_op='UPDATE' then
    if (old.source_type='staff_scoped' or new.source_type='staff_scoped')
      and row(new.source_type,new.source_id,new.conversation_type,new.id)
       is distinct from row(old.source_type,old.source_id,old.conversation_type,old.id) then
      raise exception 'Scoped Messages marker is immutable' using errcode='23514';
    end if;
  elsif new.source_type='staff_scoped' then
    perform messages_staff.require_open();
  end if;
  return new;
end
$marker$;

-- A restarted pre-marker HTTP process can still reach its old insert SQL.
-- A scoped message is durable only if the sanctioned writer records its exact
-- receipt and delivery intent in the same transaction.
create function messages_staff.guard_receipt() returns trigger
language plpgsql security definer set search_path=pg_catalog as $receipt$
begin
  if exists(select from public.message_conversations where id=new.conversation_id and source_type='staff_scoped') then
    perform messages_staff.require_open();
    if not exists (select from messages_staff.send_receipt r
      join messages_staff.send_delivery d on d.message_id=r.message_id
      join messages_staff.scope s on s.conversation_id=r.conversation_id
      where r.message_id=new.id and r.conversation_id=new.conversation_id and r.actor_user_id=new.sender_user_id
        and r.scope_type=s.scope_type and r.scope_id=s.scope_id and r.club_id=s.club_id) then
      raise exception 'Scoped message requires its durable receipt' using errcode='23514';
    end if;
  end if;
  return null;
end
$receipt$;

drop trigger messages_staff_admission_keep_closed on messages_staff.admission;
alter table messages_staff.admission drop constraint messages_staff_admission_closed,
  add constraint messages_staff_admission_phase check ((epoch=0 and not enabled) or epoch=1);
create trigger messages_staff_admission_update before update on messages_staff.admission
for each row execute function messages_staff.guard_admission();
create trigger messages_staff_admission_keep before insert or delete or truncate on messages_staff.admission
for each statement execute function messages_staff.refuse_scope_change();

drop trigger messages_staff_scope_keep_closed on messages_staff.scope;
create trigger messages_staff_scope_open before insert on messages_staff.scope
for each row execute function messages_staff.guard_scope_insert();

create constraint trigger messages_staff_receipt after insert on public.messages
deferrable initially deferred for each row execute function messages_staff.guard_receipt();

revoke execute on function messages_staff.guard_admission(),
  messages_staff.set_admission(boolean),messages_staff.require_open(),
  messages_staff.guard_scope_insert(),messages_staff.guard_receipt() from public;

alter function messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid) security definer;
alter function messages_staff.assert_scope_agrees() security definer;

-- Reject ambient default ACLs and effective API privileges before committing.
do $private$
begin
  if exists (select from pg_namespace n cross join lateral aclexplode(n.nspacl) a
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
    )) then
    raise exception 'Messages admission catalogue has unexpected privileges' using errcode='55000';
  end if;
end
$private$;
