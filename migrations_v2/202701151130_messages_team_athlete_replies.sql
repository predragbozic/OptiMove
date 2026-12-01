-- Reuse the pinned v138 writer, including its pair locks, receipts and delivery hold.
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
lock table messages_staff.admission in share mode;

do $replies$
declare
  target regprocedure := 'messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)'::regprocedure;
  declaration constant text := '  v_club uuid;';
  role_lock constant text := '  perform public.lock_permission_actor(p_actor, p_scope_type, p_scope_id);';
  staff_start constant text := '    or not exists (select 1 from public.user_workspace_preferences w';
  staff_end constant text := 'or not public.user_has_permission(p_actor, ''messages.send'', p_scope_type, p_scope_id) then';
  definition text;
begin
  if not exists (select from messages_staff.admission where singleton and not enabled and epoch=0)
    or not exists (select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where p.oid=target and p.prosecdef and p.proowner=n.nspowner
        and p.proconfig=array['search_path=pg_catalog']
        and md5(p.prosrc)='fd7d0d8b900d3867a59fe354ebceb1d7')
    then raise exception 'Team replies require the exact closed Messages writer' using errcode='55000';
  end if;
  definition := pg_get_functiondef(target);
  if cardinality(string_to_array(definition,declaration))<>2
    or cardinality(string_to_array(definition,role_lock))<>2
    or cardinality(string_to_array(definition,staff_start))<>2
    or cardinality(string_to_array(definition,staff_end))<>2
    then raise exception 'Team reply writer markers changed' using errcode='55000';
  end if;

  definition := replace(definition,declaration,declaration||E'\n  v_athlete_reply boolean := false;');
  definition := replace(definition,role_lock,$gate$
  -- A reply derives entitlement from an exact team conversation and current
  -- membership. Only staff may start a conversation without its existing ID.
  if p_scope_type='team' and p_conversation is not null and exists (
    select from messages_staff.scope s where s.conversation_id=p_conversation
      and s.scope_type='team' and s.scope_id=p_scope_id and s.club_id=v_club
      and s.user_low=v_low and s.user_high=v_high
  ) and exists (
    select from public.athletes a join public.athlete_memberships am on am.athlete_id=a.id
    where a.user_id=p_actor and a.is_active and am.team_id=p_scope_id and am.club_id=v_club
      and am.status='active' and am.archived_at is null and am.starts_at<=clock_timestamp()
      and (am.ends_at is null or am.ends_at>clock_timestamp())
    for share of a,am
  ) then
    perform public.lock_permission_actor(p_recipient, p_scope_type, p_scope_id);
    v_athlete_reply := exists (
      select from public.user_team_roles r where r.user_id=p_recipient and r.team_id=p_scope_id
        and r.is_active and r.role='team_coach' for share
    ) and public.user_has_permission(p_recipient,'messages.send',p_scope_type,p_scope_id);
  end if;
  if not v_athlete_reply then
    perform public.lock_permission_actor(p_actor, p_scope_type, p_scope_id);
  end if;$gate$);
  definition := replace(definition,staff_start,
    '    or (not v_athlete_reply and (not exists (select 1 from public.user_workspace_preferences w');
  definition := replace(definition,staff_end,
    'or not public.user_has_permission(p_actor, ''messages.send'', p_scope_type, p_scope_id))) then');
  execute definition;
end
$replies$;
