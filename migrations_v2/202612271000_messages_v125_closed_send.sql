-- v125 installs scoped Messages commands while v123 admission remains hard closed.
do $migrator$ begin if not pg_try_advisory_xact_lock(822026) then raise exception 'Scoped Messages command: migrator active'; end if; end $migrator$;
set local lock_timeout='2s';
set local statement_timeout='3s';
set local transaction_timeout='5s';
lock table public.message_conversations in access share mode nowait;
lock table messages_staff.admission,messages_staff.scope,public.schema_migrations in share mode nowait;
lock table public.permission_role_items,public.permission_club_role_version_items,public.permission_custom_role_items in share mode nowait;
do $gate$
begin
  if not exists (select from public.schema_migrations
    where migration_name='migrations_v2/202612251000_messages_v123_closed_scope.sql'
      and checksum='02272da572e0a3ec93ca0705ffafda3a6dd54120156daf99f98a6a6b9252f940')
    or not exists (select from public.schema_migrations where migration_name='migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql'
      and checksum='661ed721a59c5257a3868939d8d33d48031d29ca11b09091ad1908f3e7421cdc')
    or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name>'migrations_v2/202612261000_training_load_v124_sources_closed_participants.sql')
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
do $preflight$
begin
  if to_regclass('messages_staff.send_receipt') is not null
    or to_regclass('messages_staff.send_state') is not null
    or to_regclass('messages_staff.send_delivery') is not null
    or to_regprocedure('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)') is not null
    or to_regprocedure('messages_staff.deliver_next()') is not null
    or to_regprocedure('messages_staff.guard_send_state()') is not null
    or to_regprocedure('messages_staff.guard_send_delivery()') is not null
    or public.permission_word_honoured('messages.send')
    or exists (select from public.permission_role_items where permission_word='messages.send')
    or exists (select from public.permission_club_role_version_items where permission_word='messages.send')
    or exists (select from public.permission_custom_role_items where permission_word='messages.send')
    or (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.permission_word_honoured(text)'))
      is distinct from '6a30d1efc10f2e065c5a53ab570c82c9' then
    raise exception 'Messages v125 preflight requires absent command, hidden word and exact evaluator';
  end if;
end
$preflight$;


create table messages_staff.send_receipt (
  actor_user_id uuid not null references public.users(id),
  request_id uuid not null,
  fingerprint text not null check(fingerprint ~ '^[0-9a-f]{64}$'),
  recipient_user_id uuid not null references public.users(id),
  scope_type text not null check(scope_type in ('club','team')),
  scope_id uuid not null,
  club_id uuid not null references public.clubs(id),
  conversation_id uuid not null references messages_staff.scope(conversation_id),
  message_id uuid not null unique references public.messages(id),
  created_at timestamptz not null,
  primary key(actor_user_id, request_id)
);
alter table messages_staff.send_receipt enable row level security;
create trigger messages_staff_send_receipt_immutable before update or delete or truncate on messages_staff.send_receipt
for each statement execute function messages_staff.refuse_scope_change();
revoke all on messages_staff.send_receipt from public;

create table messages_staff.send_state (
  singleton boolean primary key default true check(singleton),
  first_committed_send_at timestamptz
);
insert into messages_staff.send_state default values;

create function messages_staff.guard_send_state() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $use_guard$
begin
  if old.first_committed_send_at is null and new.first_committed_send_at is not null
    and old.singleton=new.singleton then return new; end if;
  raise exception 'Scoped Messages first-use evidence is immutable' using errcode='23514';
end
$use_guard$;
create trigger messages_staff_send_state_update before update on messages_staff.send_state
for each row execute function messages_staff.guard_send_state();
create trigger messages_staff_send_state_keep before insert or delete or truncate on messages_staff.send_state
for each statement execute function messages_staff.refuse_scope_change();

create table messages_staff.send_delivery (
  message_id uuid primary key references messages_staff.send_receipt(message_id),
  notification_id uuid unique,
  outcome text not null default 'pending' check(outcome in ('pending','published','suppressed')),
  decided_at timestamptz,
  check((outcome='pending')=(decided_at is null)),
  check((outcome='published')=(notification_id is not null))
);
create trigger messages_staff_send_delivery_immutable before delete or truncate on messages_staff.send_delivery
for each statement execute function messages_staff.refuse_scope_change();

create function messages_staff.guard_send_delivery() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $delivery_guard$
begin
  if old.outcome='pending' and new.outcome in ('published','suppressed')
    and old.message_id=new.message_id and new.decided_at is not null then return new; end if;
  raise exception 'Scoped Messages delivery decision is immutable' using errcode='23514';
end
$delivery_guard$;
create trigger messages_staff_send_delivery_decide before update on messages_staff.send_delivery
for each row execute function messages_staff.guard_send_delivery();
create index messages_staff_send_delivery_pending
  on messages_staff.send_delivery(message_id) where outcome='pending';
alter table messages_staff.send_state enable row level security;
alter table messages_staff.send_delivery enable row level security;
revoke all on messages_staff.send_state,messages_staff.send_delivery from public;

create function messages_staff.deliver_next() returns table(
  message_id uuid, conversation_id uuid, actor_user_id uuid, recipient_user_id uuid, outcome text
)
language plpgsql security invoker set search_path=pg_catalog as $deliver$
declare
  r messages_staff.send_receipt%rowtype;
  v_notice uuid;
  v_key text;
begin
  if not coalesce((select enabled from messages_staff.admission where singleton and epoch=1 for share),false) then
    return;
  end if;

  select candidate.* into r from messages_staff.send_delivery d
  join messages_staff.send_receipt candidate on candidate.message_id=d.message_id
  where d.outcome='pending'
  order by d.message_id limit 1 for update of d skip locked;
  if not found then return; end if;

  -- Text never leaves the message history. A removed/deactivated recipient cannot receive a later hint.
  if not exists (
    select from public.users u where u.id=r.recipient_user_id and u.is_active for share
  ) or not exists (
    select from public.message_participants p
    join public.messages m on m.conversation_id=p.conversation_id
    where p.user_id=r.recipient_user_id and p.conversation_id=r.conversation_id
      and m.id=r.message_id and m.deleted_at is null
    for share of p,m
  ) then
    update messages_staff.send_delivery d set outcome='suppressed',decided_at=clock_timestamp() where d.message_id=r.message_id;
    return query select r.message_id,r.conversation_id,r.actor_user_id,r.recipient_user_id,'suppressed'::text;
    return;
  end if;

  v_key := 'scoped-message:' || r.message_id;
  insert into public.app_notifications(recipient_user_id,actor_user_id,type,title,entity_type,entity_id,dedupe_key)
  values(r.recipient_user_id,r.actor_user_id,'message_received','New message','message',r.message_id,v_key)
  on conflict (dedupe_key) where dedupe_key is not null do nothing
  returning id into v_notice;
  if v_notice is null then
    select n.id into v_notice from public.app_notifications n where n.dedupe_key=v_key
      and n.recipient_user_id=r.recipient_user_id and n.actor_user_id=r.actor_user_id
      and n.type='message_received' and n.entity_type='message' and n.entity_id=r.message_id and n.body is null
    for share;
    if not found then raise exception 'Scoped Messages notification identity conflict' using errcode='23514'; end if;
  end if;
  update messages_staff.send_delivery d set notification_id=v_notice,outcome='published',decided_at=clock_timestamp() where d.message_id=r.message_id;
  return query select r.message_id,r.conversation_id,r.actor_user_id,r.recipient_user_id,'published'::text;
end
$deliver$;
revoke all on function messages_staff.guard_send_state() from public;
revoke all on function messages_staff.deliver_next(),messages_staff.guard_send_delivery() from public;

create function messages_staff.send(
  p_actor uuid, p_session_hash text, p_scope_type text, p_scope_id uuid,
  p_recipient uuid, p_conversation uuid, p_body text, p_request uuid
) returns table(conversation_id uuid, message_id uuid, replayed boolean)
language plpgsql security invoker
set search_path = pg_catalog
as $send$
declare
  v_club uuid;
  v_id uuid;
  v_existing_club uuid;
  v_message uuid;
  v_body text := btrim(coalesce(p_body, ''));
  v_low uuid := least(p_actor, p_recipient);
  v_high uuid := greatest(p_actor, p_recipient);
  v_time timestamptz;
  v_pair_threads uuid[];
  v_fingerprint text;
  v_receipt messages_staff.send_receipt%rowtype;
begin
  if not coalesce((select enabled from messages_staff.admission where singleton and epoch=1 for share),false) then
    raise exception 'Messages scope prototype is closed' using errcode = '55000';
  end if;
  if p_actor is null or p_recipient is null or p_actor = p_recipient or p_scope_id is null or p_request is null then
    raise exception 'Conversation unavailable' using errcode = 'P0002';
  end if;
  if p_scope_type = 'club' then
    v_club := p_scope_id;
  elsif p_scope_type = 'team' then
    select t.club_id into v_club from public.teams t where t.id = p_scope_id and t.is_active;
  end if;
  if v_club is null then
    raise exception 'Conversation unavailable' using errcode = 'P0002';
  end if;

  perform public.lock_club_ceiling(array[v_club], 'shared');
  -- Sort both participant users before any further actor/recipient locks.
  perform 1 from public.users u where u.id in (p_actor, p_recipient) order by u.id for share;
  perform public.lock_permission_actor(p_actor, p_scope_type, p_scope_id);
  if not exists (select 1 from public.clubs c where c.id = v_club and c.is_active for share)
    or (p_scope_type = 'team' and not exists (select 1 from public.teams t
      where t.id = p_scope_id and t.club_id = v_club and t.is_active for share))
    or not exists (select 1 from public.users u where u.id = p_recipient and u.is_active)
    or not exists (select 1 from public.auth_sessions s join public.users u on u.id = s.user_id
      where s.user_id = p_actor and s.token_hash = p_session_hash and s.expires_at > clock_timestamp() and u.is_active for share of s)
    or not exists (select 1 from public.user_workspace_preferences w where w.user_id = p_actor
      and w.workspace_type = p_scope_type and w.scope_id = p_scope_id for share)
    or (p_scope_type = 'club' and not exists (select 1 from public.user_club_roles r
      where r.user_id=p_actor and r.club_id=v_club and r.is_active and r.role='club_admin' for share))
    or (p_scope_type = 'team' and not exists (select 1 from public.user_team_roles r
      where r.user_id=p_actor and r.team_id=p_scope_id and r.is_active and r.role='team_coach' for share))
    or not public.permission_word_honoured('messages.send')
    or not public.user_has_permission(p_actor, 'messages.send', p_scope_type, p_scope_id) then
    raise exception 'Conversation unavailable' using errcode = 'P0002';
  end if;

  -- The same active native staff or current athlete relationship enables pick and send.
  if not exists (select 1 from public.athletes a join public.athlete_memberships am on am.athlete_id = a.id
    where a.user_id = p_recipient and a.is_active and am.club_id = v_club
      and am.status = 'active' and am.archived_at is null and am.starts_at <= clock_timestamp()
      and (am.ends_at is null or am.ends_at > clock_timestamp())
      and (p_scope_type = 'club' or am.team_id = p_scope_id)
    for share of a, am)
    and not (p_scope_type = 'club' and exists (
      select 1 from public.user_club_roles r
      where r.user_id=p_recipient and r.club_id=v_club and r.is_active and r.role='club_admin' for share
    ))
    and not exists (
      select 1 from public.user_team_roles r join public.teams t on t.id=r.team_id
      where r.user_id=p_recipient and r.is_active and r.role='team_coach'
        and t.club_id=v_club and t.is_active and (p_scope_type='club' or t.id=p_scope_id)
      for share of t, r
    ) then
    raise exception 'Conversation unavailable' using errcode = 'P0002';
  end if;

  if v_body = '' then
    raise exception 'Message is required' using errcode = '22023';
  end if;

  -- Serialize the caller's retries before locking the unordered conversation pair.
  perform pg_advisory_xact_lock(719402679, hashtext(p_actor || ':' || p_request));
  v_fingerprint := encode(sha256(convert_to(
    jsonb_build_array(p_scope_type,p_scope_id,v_club,p_recipient,p_conversation,v_body)::text,
    'UTF8'
  )), 'hex');

  -- Lock after eligibility so a blocked unrelated pair cannot leak information.
  -- The unordered pair key serializes new starts across different scopes.
  perform pg_advisory_xact_lock(719402677, hashtext(v_low || ':' || v_high));
  select s.conversation_id,s.club_id into v_id,v_existing_club from messages_staff.scope s
  where s.scope_type = p_scope_type and s.scope_id = p_scope_id and s.user_low = v_low and s.user_high = v_high;
  if (v_id is not null and v_existing_club is distinct from v_club)
    or (p_conversation is not null and v_id is distinct from p_conversation) then
    raise exception 'Conversation unavailable' using errcode = 'P0002';
  end if;
  -- Existing /block only mutates one participant row. Lock both participant
  -- rows of every exact pair in stable order, then read fresh after any wait.
  select array(
    select c.id from public.message_conversations c
    where c.conversation_type in ('direct','coach_contact')
      and exists (select 1 from public.message_participants p where p.conversation_id=c.id and p.user_id=p_actor)
      and exists (select 1 from public.message_participants p where p.conversation_id=c.id and p.user_id=p_recipient)
      and not exists (select 1 from public.message_participants p where p.conversation_id=c.id and p.user_id not in (p_actor,p_recipient))
    order by c.id
  ) into v_pair_threads;
  perform 1 from public.message_participants p
    where p.conversation_id=any(v_pair_threads)
    order by p.conversation_id, p.user_id for update;
  if exists (select 1 from public.message_participants p
    where p.conversation_id=any(v_pair_threads) and p.blocked_at is not null) then
    raise exception 'This conversation is blocked' using errcode='42501';
  end if;

  select * into v_receipt from messages_staff.send_receipt r
  where r.actor_user_id=p_actor and r.request_id=p_request;
  if found then
    if v_receipt.fingerprint<>v_fingerprint or v_id is distinct from v_receipt.conversation_id then
      raise exception 'Scoped Messages request already used' using errcode='22000';
    end if;
    return query select v_receipt.conversation_id,v_receipt.message_id,true;
    return;
  end if;

  if v_id is null then
    insert into public.message_conversations(conversation_type, created_by_user_id, source_type, source_id)
      values ('direct', p_actor, 'staff_scoped', p_scope_id) returning id into v_id;
    insert into messages_staff.scope(conversation_id,scope_type,team_id,club_id,user_low,user_high)
      values (v_id, p_scope_type, case when p_scope_type = 'team' then p_scope_id end, v_club, v_low, v_high);
    insert into public.message_participants(conversation_id, user_id, participant_role)
      values (v_id, p_actor, 'owner'), (v_id, p_recipient, 'member');
  end if;

  perform 1 from public.message_conversations c where c.id = v_id for update;
  perform 1 from public.message_participants p where p.conversation_id = v_id order by p.user_id for update;
  if (select count(*) from public.message_participants p where p.conversation_id = v_id) <> 2
    or (select count(*) from public.message_participants p where p.conversation_id = v_id and p.user_id in (p_actor,p_recipient)) <> 2 then
    raise exception 'Conversation unavailable' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.message_participants p where p.conversation_id = v_id and p.blocked_at is not null) then
    raise exception 'This conversation is blocked' using errcode = '42501';
  end if;

  v_time := clock_timestamp();
  insert into public.messages(conversation_id, sender_user_id, body, created_at)
    values (v_id, p_actor, v_body, v_time) returning id into v_message;
  update public.message_conversations c set last_message_at=v_time, updated_at=v_time where c.id = v_id;
  update public.message_participants p set hidden_at=null,
    last_read_at=case when p.user_id=p_actor then v_time else p.last_read_at end where p.conversation_id=v_id;
  -- The immutable receipt is the audit and a pending notification intent keyed by message ID.
  insert into messages_staff.send_receipt(
    actor_user_id,request_id,fingerprint,recipient_user_id,scope_type,scope_id,club_id,
    conversation_id,message_id,created_at
  ) values(p_actor,p_request,v_fingerprint,p_recipient,p_scope_type,p_scope_id,v_club,v_id,v_message,v_time);
  insert into messages_staff.send_delivery(message_id) values(v_message);
  update messages_staff.send_state set first_committed_send_at=v_time where singleton and first_committed_send_at is null;
  if not found and not exists (select from messages_staff.send_state where singleton and first_committed_send_at is not null) then
    raise exception 'Scoped Messages first-use evidence unavailable' using errcode='55000';
  end if;
  return query select v_id,v_message,false;
end
$send$;

revoke all on function messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid) from public;

do $acl$
declare grantee_name text;
begin
  for grantee_name in
    select r.rolname from pg_class t cross join lateral aclexplode(t.relacl) a
    join pg_roles r on r.oid=a.grantee
    where t.oid in ('messages_staff.send_receipt'::regclass,'messages_staff.send_state'::regclass,'messages_staff.send_delivery'::regclass) and a.grantee<>t.relowner
  loop
    execute format('revoke all on messages_staff.send_receipt,messages_staff.send_state,messages_staff.send_delivery from %I',grantee_name);
  end loop;
  for grantee_name in
    select r.rolname from pg_proc p cross join lateral aclexplode(p.proacl) a
    join pg_roles r on r.oid=a.grantee
    where p.oid in ('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)'::regprocedure,'messages_staff.guard_send_state()'::regprocedure,'messages_staff.deliver_next()'::regprocedure,'messages_staff.guard_send_delivery()'::regprocedure) and a.grantee<>p.proowner
  loop
    execute format('revoke all on function messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid),messages_staff.guard_send_state(),messages_staff.deliver_next(),messages_staff.guard_send_delivery() from %I',grantee_name);
  end loop;
end
$acl$;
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

do $stage$
declare
  evaluator regprocedure := 'public.permission_word_honoured(text)'::regprocedure;
  previous text;
  proposed text;
begin
  if not exists (select from public.schema_migrations
    where migration_name='migrations_v2/202612251000_messages_v123_closed_scope.sql'
      and checksum='02272da572e0a3ec93ca0705ffafda3a6dd54120156daf99f98a6a6b9252f940')
    or to_regprocedure('messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)') is null
    or exists (select from public.permission_role_items where permission_word='messages.send')
    or exists (select from public.permission_club_role_version_items where permission_word='messages.send')
    or exists (select from public.permission_custom_role_items where permission_word='messages.send')
    or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
      from messages_staff.admission) is distinct from true
    or (select count(*)=1 and bool_and(singleton and first_committed_send_at is null)
      from messages_staff.send_state) is distinct from true then
    raise exception 'Messages Send staging requires the untouched closed command';
  end if;
  if not exists (select from pg_proc where oid=evaluator
    and md5(prosrc)='6a30d1efc10f2e065c5a53ab570c82c9'
    and not prosecdef and provolatile='i' and proconfig=array['search_path=pg_catalog, public']) then
    raise exception 'Messages Send staging found an unexpected role evaluator';
  end if;
  previous := pg_get_functiondef(evaluator);
  proposed := replace(previous, '''sources.connect'')', '''sources.connect'', ''messages.send'')');
  if proposed=previous then raise exception 'Messages Send staging could not find its evaluator insertion point'; end if;
  execute proposed;
  if not public.permission_word_honoured('messages.send') then raise exception 'Messages Send stage did not install'; end if;
end
$stage$;
do $role_postcheck$
begin
  if not exists (select from pg_proc p where p.oid='public.permission_word_honoured(text)'::regprocedure
    and md5(p.prosrc)='31bede557dcc8efa2f27c04764083cc3' and not p.prosecdef and p.provolatile='i'
    and p.proconfig=array['search_path=pg_catalog, public'])
    or not public.permission_word_honoured('messages.send')
    or exists (select from public.permission_role_items where permission_word='messages.send')
    or exists (select from public.permission_club_role_version_items where permission_word='messages.send')
    or exists (select from public.permission_custom_role_items where permission_word='messages.send') then
    raise exception 'Messages Send hidden role evaluator or grants differ';
  end if;
end
$role_postcheck$;
