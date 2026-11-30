-- Disposable-only replacement rehearsal after the ordinary consumer tests.
set local lock_timeout='5s';
set local search_path=pg_catalog;
do $guard$
begin
  if current_database() !~ '^optimove_tests_[a-z0-9_]+$'
    or not coalesce(inet_server_addr() in ('127.0.0.1'::inet,'::1'::inet),false) then
    raise exception 'Messages command replacement requires a disposable loopback database' using errcode='55000';
  end if;
end
$guard$;

lock table messages_staff.admission, messages_staff.send_delivery in access exclusive mode;

do $replace$
declare
  old_send regprocedure := 'messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)'::regprocedure;
  old_delivery regprocedure := 'messages_staff.deliver_next()'::regprocedure;
begin
  if exists(select from (values
    (old_send,'fd7d0d8b900d3867a59fe354ebceb1d7'),
    (old_delivery,'92536011676630267423ff6c0168822a')
  ) expected(signature,body) left join pg_proc p on p.oid=expected.signature
  where md5(p.prosrc) is distinct from expected.body or p.prosecdef is distinct from false
    or p.proowner is distinct from current_user::regrole::oid) then
    raise exception 'Messages command predecessor changed' using errcode='55000';
  end if;
  execute replace(pg_get_functiondef(old_send),'FUNCTION messages_staff.send(','FUNCTION messages_staff.send_v2(');
end
$replace$;

revoke all on function messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid) from public;

create or replace function messages_staff.send(
  p_actor uuid, p_session_hash text, p_scope_type text, p_scope_id uuid,
  p_recipient uuid, p_conversation uuid, p_body text, p_request uuid
) returns table(conversation_id uuid, message_id uuid, replayed boolean)
language plpgsql security invoker set search_path=pg_catalog as $retired$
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
  raise exception 'Scoped Messages delivery is held' using errcode='55000';
end
$guard$;
revoke all on function messages_staff.reject_delivery_while_held() from public;
create trigger messages_staff_delivery_held before update on messages_staff.send_delivery
for each row execute function messages_staff.reject_delivery_while_held();
