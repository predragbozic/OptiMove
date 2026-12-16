-- GPS systems. Preserve v22 history and platform administration. Club
-- changes require the transaction actor and matching active club workspace.
-- The HTTP service also verifies the session and the named directory entry.
create or replace function training_load.validate_gpexe_import_approver() returns trigger as $$
declare
  club_grant boolean := false;
  actor uuid;
  owner_club uuid;
  own_account boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'gpexe_import_approvers rows are never deleted; revoke instead';
  end if;
  if tg_op = 'UPDATE' then
    if old.revoked_at is not null then
      raise exception 'gpexe_import_approvers: grant % is already revoked', old.id;
    end if;
    if new.id is distinct from old.id or new.owner_team_id is distinct from old.owner_team_id
       or new.user_id is distinct from old.user_id or new.granted_by_user_id is distinct from old.granted_by_user_id
       or new.granted_at is distinct from old.granted_at or new.grant_reason is distinct from old.grant_reason
       or new.revoked_at is null then
      raise exception 'gpexe_import_approvers: only revoking is allowed';
    end if;
    actor := new.revoked_by_user_id;
    if nullif(btrim(new.revoke_reason), '') is null then
      raise exception 'Removal reason required';
    end if;
  else
    actor := new.granted_by_user_id;
  end if;
  if not public.permission_actor_absent() then
    if actor is distinct from public.permission_context_actor() then
      raise exception 'Approval actor changed' using errcode = '42501';
    end if;
  end if;
  -- Lock each user before their role, including the platform path.
  perform 1 from public.users u join public.user_global_roles g on g.user_id = u.id
    where u.id = actor and u.is_active and g.role = 'platform_admin' and g.is_active
    for share of u, g;
  if found then
    if tg_op = 'UPDATE' then return new; end if;
  else
    if public.permission_actor_absent() or actor = new.user_id
       or (tg_op = 'INSERT' and new.revoked_at is not null) then
      raise exception 'Club approval change refused' using errcode = '42501';
    end if;
    select c.id into owner_club from public.users u
      join public.user_club_roles r on r.user_id = u.id
      join public.user_workspace_preferences w on w.user_id = u.id and w.workspace_type = 'club' and w.scope_id = r.club_id
      join public.teams t on t.club_id = r.club_id
      join public.clubs c on c.id = t.club_id
      where u.id = actor and u.is_active and r.is_active and r.role = 'club_admin'
        and t.id = new.owner_team_id and coalesce(t.is_active, true) and coalesce(c.is_active, true)
        and public.permission_club_lock_held(c.id, 'exclusive')
      for share of u, r, w, t, c;
    if not found then
      raise exception 'Club approval change refused' using errcode = '42501';
    end if;
    -- Removing the exact old grant must still work after a coach has
    -- lost their team role or approval permission, including team mode.
    if tg_op = 'UPDATE' then
      -- Match the active club directory, including a former coach. The
      -- grant row is already locked. Do not wait for a reverse-order
      -- profile change. Lock a live basis through commit.
      select u.created_by_user_id = actor into own_account from public.users u
        where u.id = new.user_id and u.is_active for update nowait;
      if not found or public.user_has_permission(actor, 'staff.assign', 'club', owner_club) is distinct from true then
        raise exception 'Club removal refused' using errcode = '42501';
      end if;
      perform 1 from public.user_club_roles r
        where r.user_id = new.user_id and r.club_id = owner_club and r.is_active for share nowait;
      if found then return new; end if;
      perform 1 from public.user_team_roles r join public.teams t on t.id = r.team_id
        where r.user_id = new.user_id and t.club_id = owner_club and r.is_active for share of r, t nowait;
      if found then return new; end if;
      perform 1 from public.user_role_assignments a
        join public.permission_roles pr on pr.id = a.role_id and pr.archived_at is null
        where a.user_id = new.user_id and a.revoked_at is null
          and (a.expires_at is null or a.expires_at > clock_timestamp())
          and ((a.scope_type = 'club' and a.scope_id = owner_club)
            or (a.scope_type = 'team' and exists (select 1 from public.teams t
              where t.id = a.scope_id and t.club_id = owner_club for share nowait)))
        for share of a, pr nowait;
      if found then return new; end if;
      -- Only the creator sees an unassigned account. A move into a
      -- different club, a platform admin or a sole athlete is excluded.
      if own_account then
        perform 1 from public.user_global_roles where user_id = new.user_id order by id for share nowait;
        perform 1 from public.user_club_roles where user_id = new.user_id order by id for share nowait;
        perform 1 from public.user_team_roles where user_id = new.user_id order by id for share nowait;
        if not exists (select 1 from public.user_club_roles where user_id = new.user_id and is_active)
          and not exists (select 1 from public.user_team_roles where user_id = new.user_id and is_active)
          and not exists (select 1 from public.user_global_roles where user_id = new.user_id and role = 'platform_admin' and is_active)
          and (not exists (select 1 from public.athletes where user_id = new.user_id)
            or exists (select 1 from public.user_global_roles where user_id = new.user_id and is_active)) then
          return new;
        end if;
      end if;
      raise exception 'Club removal refused' using errcode = '42501';
    end if;
    club_grant := true;
    -- The caller has the v92 club lock, covering the first custom role.
    -- Lock effective team role rows and versions before the final check.
    perform public.lock_permission_actor(new.user_id, 'team', new.owner_team_id);
    -- Match the v56 writer even for a team with no switch row yet.
    perform pg_advisory_xact_lock(hashtextextended('team_import_switch:' || new.owner_team_id::text, 0));
    if exists (select 1 from training_load.gpexe_team_import_switch s
               where s.owner_team_id = new.owner_team_id and s.mode = 'team' for share) then
      raise exception 'Team already uses role-based approval' using errcode = '42501';
    end if;
  end if;
  perform 1 from public.users u join public.user_team_roles tr on tr.user_id = u.id
    where u.id = new.user_id and u.is_active and tr.team_id = new.owner_team_id
      and tr.role = 'team_coach' and tr.is_active
    for share of u, tr;
  if not found then
    raise exception 'Active team coach required';
  end if;
  if club_grant and public.user_has_permission(new.user_id, 'import.approve', 'team', new.owner_team_id)
      is distinct from true then
    raise exception 'Coach approval unavailable' using errcode = '42501';
  end if;
  return new;
end;
$$ language plpgsql set search_path = pg_catalog, public;
