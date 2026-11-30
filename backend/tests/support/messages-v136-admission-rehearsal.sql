-- Disposable-only epoch-1 rehearsal. This file is not a production migration.
set local lock_timeout='5s';
set local search_path=pg_catalog;

do $before$
begin
  if current_database() !~ '^optimove_tests_[a-z0-9_]+$'
    or not coalesce(inet_server_addr() in ('127.0.0.1'::inet,'::1'::inet),false)
    or not exists (select from public.schema_migrations
      where migration_name='migrations_v2/202701071000_messages_v136_delivery_held.sql'
        and checksum='0452867d4808ba985fff98c3912399a9474316266d5f0947e633f95459cad177') then
    raise exception 'Messages admission rehearsal requires the exact closed disposable database' using errcode='55000';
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
    or p.proowner is distinct from current_user::regrole::oid) then
    raise exception 'Messages admission predecessor functions differ' using errcode='55000';
  end if;
end
$before$;

lock table messages_staff.admission in access exclusive mode;
do $state$
begin
  if (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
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
    raise exception 'Messages admission rehearsal requires unused closed state without grants' using errcode='55000';
  end if;
end
$state$;

-- A transaction permit is internal to the operator path. The ordinary trigger
-- rejects raw updates, even on the lab owner connection, outside that path.
create table messages_staff.admission_rehearsal_permit (
  transaction_id xid8 primary key,
  enabled boolean not null
);
alter table messages_staff.admission_rehearsal_permit enable row level security;
revoke all on messages_staff.admission_rehearsal_permit from public;

create function messages_staff.guard_rehearsal_admission() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $guard$
begin
  if tg_op<>'UPDATE' then
    raise exception 'Messages admission rows are immutable' using errcode='55000';
  end if;
  if not exists (select from messages_staff.admission_rehearsal_permit
      where transaction_id=pg_current_xact_id_if_assigned() and enabled=new.enabled)
    or new.singleton is distinct from old.singleton or new.epoch<>1
    or not ((old.epoch=0 and not old.enabled and new.enabled)
      or (old.epoch=1 and old.enabled and not new.enabled)) then
    raise exception 'Messages admission transition unavailable' using errcode='55000';
  end if;
  return new;
end
$guard$;

create function messages_staff.set_rehearsal_admission(p_enable boolean) returns void
language plpgsql security invoker set search_path=pg_catalog as $operator$
begin
  if p_enable is null or current_database() !~ '^optimove_tests_[a-z0-9_]+$'
    or not coalesce(inet_server_addr() in ('127.0.0.1'::inet,'::1'::inet),false) then
    raise exception 'Messages admission operator is disposable-only' using errcode='55000';
  end if;
  insert into messages_staff.admission_rehearsal_permit values(pg_current_xact_id(),p_enable);
  update messages_staff.admission set enabled=p_enable,epoch=1 where singleton;
  if not found then raise exception 'Messages admission row unavailable' using errcode='55000'; end if;
  delete from messages_staff.admission_rehearsal_permit where transaction_id=pg_current_xact_id();
end
$operator$;

create function messages_staff.require_rehearsal_open() returns void
language plpgsql security invoker set search_path=pg_catalog as $open$
begin
  if not coalesce((select enabled from messages_staff.admission where singleton and epoch=1 for share),false) then
    raise exception 'Scoped Messages admission is closed' using errcode='55000';
  end if;
end
$open$;

create function messages_staff.guard_rehearsal_scope_insert() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $scope$
begin
  perform messages_staff.require_rehearsal_open();
  return new;
end
$scope$;

create or replace function messages_staff.guard_conversation_marker() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $marker$
begin
  if tg_op='UPDATE' then
    if (old.source_type='staff_scoped' or new.source_type='staff_scoped')
      and row(new.source_type,new.source_id,new.conversation_type,new.id)
       is distinct from row(old.source_type,old.source_id,old.conversation_type,old.id) then
      raise exception 'Scoped Messages marker is immutable' using errcode='23514';
    end if;
  elsif new.source_type='staff_scoped' then
    perform messages_staff.require_rehearsal_open();
  end if;
  return new;
end
$marker$;

-- A restarted pre-marker HTTP process can still reach its old insert SQL.
-- A scoped message is durable only if the sanctioned writer records its exact
-- receipt and delivery intent in the same transaction.
create function messages_staff.guard_rehearsal_receipt() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $receipt$
begin
  if exists(select from public.message_conversations where id=new.conversation_id and source_type='staff_scoped') then
    perform messages_staff.require_rehearsal_open();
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
  add constraint messages_staff_admission_rehearsal_phase check ((epoch=0 and not enabled) or epoch=1);
create trigger messages_staff_admission_rehearsal_update before update on messages_staff.admission
for each row execute function messages_staff.guard_rehearsal_admission();
create trigger messages_staff_admission_rehearsal_keep before insert or delete or truncate on messages_staff.admission
for each statement execute function messages_staff.refuse_scope_change();

drop trigger messages_staff_scope_keep_closed on messages_staff.scope;
create trigger messages_staff_scope_rehearsal_open before insert on messages_staff.scope
for each row execute function messages_staff.guard_rehearsal_scope_insert();

create constraint trigger messages_staff_rehearsal_receipt after insert on public.messages
deferrable initially deferred for each row execute function messages_staff.guard_rehearsal_receipt();

revoke execute on function messages_staff.guard_rehearsal_admission(),
  messages_staff.set_rehearsal_admission(boolean),messages_staff.require_rehearsal_open(),
  messages_staff.guard_rehearsal_scope_insert(),messages_staff.guard_rehearsal_receipt() from public;
