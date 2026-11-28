-- Test fixture only. The runtime routes and v123's migration remain unchanged.
do $fixture$
begin
  if current_database() !~ '^optimove_tests_[a-z0-9_]+$' then
    raise exception 'Scoped Messages HTTP proof requires a disposable database';
  end if;
end
$fixture$;
create function messages_staff.send(
  p_actor uuid, p_session_hash text, p_scope_type text, p_scope_id uuid,
  p_recipient uuid, p_conversation uuid, p_body text
) returns table(conversation_id uuid, message_id uuid)
language plpgsql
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
begin
  if not coalesce((select enabled from messages_staff.admission where singleton and epoch=1 for share),false) then
    raise exception 'Messages scope prototype is closed' using errcode = '55000';
  end if;
  if p_actor is null or p_recipient is null or p_actor = p_recipient or p_scope_id is null then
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
  return query select v_id, v_message;
end
$send$;

revoke all on function messages_staff.send(uuid,text,text,uuid,uuid,uuid,text) from public;
