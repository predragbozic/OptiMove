set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
lock table messages_staff.admission, messages_staff.send_delivery in share row exclusive mode;

do $preflight$
begin
  if not exists(select from messages_staff.admission where singleton and not enabled and epoch=0)
    or exists(select from messages_staff.send_delivery)
    or not exists (select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where p.oid='messages_staff.deliver_next()'::regprocedure
        and p.proowner=n.nspowner and n.nspowner=current_user::regrole::oid and not p.prosecdef
        and md5(p.prosrc)='14de4af5375a64c3f4abe54650893e44')
    or exists (
      select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.oid in ('messages_staff.deliver_next()'::regprocedure,
        'messages_staff.reject_delivery_while_held()'::regprocedure) and a.grantee<>p.proowner
    )
    or not exists (select from pg_trigger t where t.tgrelid='messages_staff.send_delivery'::regclass
      and t.tgname='messages_staff_delivery_held' and t.tgenabled='O' and t.tgtype=23
      and t.tgfoid='messages_staff.reject_delivery_while_held()'::regprocedure)
  then raise exception 'In-app Messages delivery requires the exact held baseline' using errcode='55000';
  end if;
end
$preflight$;

-- Deployment alone does not enable delivery. Only the schema owner can
-- change this switch, independently of send admission.
create table messages_staff.in_app_delivery (
  singleton boolean primary key check(singleton),
  enabled boolean not null default false
);
alter table messages_staff.in_app_delivery enable row level security;
revoke all on messages_staff.in_app_delivery from public;
do $acl$
begin
  if exists (select from pg_class c cross join lateral aclexplode(c.relacl) a
    where c.oid='messages_staff.in_app_delivery'::regclass and a.grantee<>c.relowner)
  then raise exception 'In-app delivery switch must be owner-only' using errcode='55000';
  end if;
end
$acl$;
insert into messages_staff.in_app_delivery(singleton,enabled) values(true,false);

create or replace function messages_staff.reject_delivery_while_held() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $guard$
begin
  if tg_op='INSERT' and new.outcome='pending' and new.decided_at is null and new.notification_id is null then
    return new;
  end if;
  if tg_op='UPDATE' and coalesce((select enabled from messages_staff.in_app_delivery where singleton for share),false) then
    return new;
  end if;
  raise exception 'Scoped Messages delivery is held' using errcode='55000';
end
$guard$;

create or replace function messages_staff.deliver_next() returns table(
  message_id uuid, conversation_id uuid, actor_user_id uuid, recipient_user_id uuid, outcome text
)
language plpgsql security invoker set search_path=pg_catalog as $deliver$
declare
  receipt messages_staff.send_receipt%rowtype;
  notice uuid;
  pair_threads uuid[];
begin
  -- Send admission and in-app delivery can be paused independently.
  if not coalesce((select enabled from messages_staff.admission where singleton and epoch=1 for share),false)
    or not coalesce((select enabled from messages_staff.in_app_delivery where singleton for share),false) then
    return;
  end if;
  select r.* into receipt from messages_staff.send_delivery d
  join messages_staff.send_receipt r on r.message_id=d.message_id
  where d.outcome='pending' order by d.message_id limit 1 for update of d skip locked;
  if not found then return; end if;

  perform from public.users u where u.id=receipt.recipient_user_id and u.is_active for share;
  if not found then
    update messages_staff.send_delivery d set outcome='suppressed',decided_at=clock_timestamp() where d.message_id=receipt.message_id;
    return query select receipt.message_id,receipt.conversation_id,receipt.actor_user_id,receipt.recipient_user_id,'suppressed'::text;
    return;
  end if;

  -- A block between this pair applies across direct and contact threads,
  -- including blocks placed after the message was queued.
  select array(
    select c.id from public.message_conversations c
    where c.conversation_type in ('direct','coach_contact')
      and exists (select from public.message_participants p where p.conversation_id=c.id and p.user_id=receipt.actor_user_id)
      and exists (select from public.message_participants p where p.conversation_id=c.id and p.user_id=receipt.recipient_user_id)
      and not exists (select from public.message_participants p where p.conversation_id=c.id
        and p.user_id not in (receipt.actor_user_id,receipt.recipient_user_id))
    order by c.id
  ) into pair_threads;
  perform from public.message_participants p
    where p.conversation_id=receipt.conversation_id or p.conversation_id=any(pair_threads)
    order by p.conversation_id,p.user_id for share;
  if not exists (select from public.message_participants p
      where p.conversation_id=receipt.conversation_id and p.user_id=receipt.recipient_user_id)
    or exists (select from public.message_participants p
      where (p.conversation_id=receipt.conversation_id or p.conversation_id=any(pair_threads)) and p.blocked_at is not null)
    or not exists (select from public.messages m
      where m.id=receipt.message_id and m.conversation_id=receipt.conversation_id and m.deleted_at is null for share)
  then
    update messages_staff.send_delivery d set outcome='suppressed',decided_at=clock_timestamp() where d.message_id=receipt.message_id;
    return query select receipt.message_id,receipt.conversation_id,receipt.actor_user_id,receipt.recipient_user_id,'suppressed'::text;
    return;
  end if;

  insert into public.app_notifications(recipient_user_id,actor_user_id,type,title,entity_type,entity_id,dedupe_key)
  values(receipt.recipient_user_id,receipt.actor_user_id,'scoped_message_received','New message',
    'message_conversation',receipt.conversation_id,'scoped-message:' || receipt.message_id)
  on conflict (dedupe_key) where dedupe_key is not null do nothing
  returning id into notice;
  if notice is null then
    select n.id into notice from public.app_notifications n where n.dedupe_key='scoped-message:' || receipt.message_id
      and n.recipient_user_id=receipt.recipient_user_id and n.actor_user_id=receipt.actor_user_id
      and n.type='scoped_message_received' and n.entity_type='message_conversation' and n.entity_id=receipt.conversation_id
      and n.body is null for share;
    if not found then raise exception 'Scoped Messages notification identity conflict' using errcode='23514'; end if;
  end if;
  update messages_staff.send_delivery d set notification_id=notice,outcome='published',decided_at=clock_timestamp()
    where d.message_id=receipt.message_id;
  return query select receipt.message_id,receipt.conversation_id,receipt.actor_user_id,receipt.recipient_user_id,'published'::text;
end
$deliver$;
