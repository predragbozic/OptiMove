import { createHash } from "node:crypto";

export function scopedMessagesConfigured() {
  return process.env.MESSAGES_SCOPED_SEND_ENABLED === "true";
}

export async function scopedMessagesAdmissionOpen(query) {
  if (!scopedMessagesConfigured()) return false;
  try {
    const { rows: [row] } = await query(`select exists(
      select from messages_staff.admission a
      join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(
        'messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)')
      join pg_catalog.pg_namespace n on n.oid=p.pronamespace
      where a.singleton and a.enabled and a.epoch=1 and pg_catalog.has_schema_privilege(p.pronamespace, 'USAGE')
        and pg_catalog.has_function_privilege(p.oid, 'EXECUTE')
        and (pg_catalog.to_regclass('messages_staff.admission_audit') is null
          or (current_user=session_user and not pg_catalog.pg_has_role(session_user,n.nspowner,'MEMBER')))
    ) as open`);
    return row?.open === true;
  } catch (error) {
    if (error.code === "42P01" || error.code === "3F000" || error.code === "42501") return false;
    throw error;
  }
}

const nativeAudienceSql = `
  with workspace as materialized (
    select w.workspace_type as scope_type,w.scope_id,c.id as club_id,
      case when w.workspace_type='team' then t.name else c.name end as scope_name
    from public.user_workspace_preferences w
    left join public.teams t on w.workspace_type='team' and t.id=w.scope_id and t.is_active
    join public.clubs c on c.id=case when w.workspace_type='club' then w.scope_id else t.club_id end
      and c.is_active
    join public.users actor on actor.id=w.user_id and actor.is_active
    join public.auth_sessions s on s.user_id=w.user_id and s.token_hash=$2 and s.expires_at>clock_timestamp()
    where w.user_id=$1 and w.workspace_type in ('club','team')
      and exists (select from messages_staff.admission where singleton and enabled and epoch=1)
      and public.user_has_permission($1,'messages.send',w.workspace_type,w.scope_id)
      and ((w.workspace_type='club' and exists (
        select from public.user_club_roles r
        where r.user_id=$1 and r.club_id=w.scope_id and r.is_active and r.role='club_admin'
      )) or (w.workspace_type='team' and exists (
        select from public.user_team_roles r
        where r.user_id=$1 and r.team_id=w.scope_id and r.is_active and r.role='team_coach'
      )))
  )
  select w.scope_type,w.scope_id,w.scope_name,coalesce((
    select json_agg(result order by lower(result.name), result."userId") from (
      select u.id as "userId", coalesce(nullif(u.display_name,''),nullif(u.full_name,''),'Participant') as name
      from (
        select a.user_id from public.athlete_memberships am
        join public.athletes a on a.id=am.athlete_id and a.is_active
        where am.club_id=w.club_id and am.status='active' and am.archived_at is null
          and am.starts_at<=clock_timestamp() and (am.ends_at is null or am.ends_at>clock_timestamp())
          and (w.scope_type='club' or am.team_id=w.scope_id)
        union
        select r.user_id from public.user_club_roles r
        where w.scope_type='club' and r.club_id=w.club_id and r.is_active and r.role='club_admin'
        union
        select r.user_id from public.teams t join public.user_team_roles r on r.team_id=t.id
        where t.club_id=w.club_id and t.is_active and r.is_active and r.role='team_coach'
          and (w.scope_type='club' or t.id=w.scope_id)
      ) eligible join public.users u on u.id=eligible.user_id and u.is_active
      where u.id<>$1 and ($3::uuid is null or exists (
        select from messages_staff.scope cs where cs.conversation_id=$3 and cs.scope_type=w.scope_type
          and cs.scope_id=w.scope_id and cs.club_id=w.club_id
          and $1 in (cs.user_low,cs.user_high) and u.id in (cs.user_low,cs.user_high)
      ))
    ) result
  ),'[]') as recipients from workspace w`;

const teamReplyAudienceSql = `
  select s.scope_id, t.name as scope_name, coach.id as recipient_id,
    coalesce(nullif(coach.display_name,''),nullif(coach.full_name,''),'Participant') as recipient_name
  from messages_staff.scope s
  join public.teams t on t.id=s.scope_id and t.club_id=s.club_id and t.is_active
  join public.clubs c on c.id=s.club_id and c.is_active
  join public.users coach on coach.id=case when s.user_low=$1 then s.user_high else s.user_low end and coach.is_active
  where s.conversation_id=$3 and s.scope_type='team' and $1 in (s.user_low,s.user_high)
    and exists (select from messages_staff.admission where singleton and enabled and epoch=1)
    and exists (select from public.auth_sessions session join public.users actor on actor.id=session.user_id
      where session.user_id=$1 and session.token_hash=$2 and session.expires_at>clock_timestamp() and actor.is_active)
    and exists (select from public.athletes a join public.athlete_memberships m on m.athlete_id=a.id
      where a.user_id=$1 and a.is_active and m.team_id=s.scope_id and m.club_id=s.club_id
        and m.status='active' and m.archived_at is null and m.starts_at<=clock_timestamp()
        and (m.ends_at is null or m.ends_at>clock_timestamp()))
    and exists (select from public.user_team_roles r
      where r.user_id=coach.id and r.team_id=s.scope_id and r.role='team_coach' and r.is_active)
    and public.user_has_permission(coach.id,'messages.send','team',s.scope_id)`;

export async function loadScopedMessagesAudience(query, req, conversationId = null) {
  if (!req.user?.id || !req.sessionToken || !(await scopedMessagesAdmissionOpen(query))) return null;
  const sessionHash = createHash("sha256").update(req.sessionToken).digest("base64url");
  try {
    const { rows: [row] } = await query(nativeAudienceSql, [req.user.id, sessionHash, conversationId]);
    if (row?.recipients.length) {
      return { contextKey: row.scope_type + ":" + row.scope_id, scopeName: row.scope_name, recipients: row.recipients };
    }
    if (!conversationId) return null;
    const { rows: [reply] } = await query(teamReplyAudienceSql, [req.user.id, sessionHash, conversationId]);
    if (!reply) return null;
    return { contextKey: "team:" + reply.scope_id, scopeName: reply.scope_name,
      recipients: [{ userId: reply.recipient_id, name: reply.recipient_name }] };
  } catch (error) {
    if (error.code === "42P01" || error.code === "3F000" || error.code === "42501") return null;
    throw error;
  }
}
