import { can, clubScope, teamScope } from "./permissions.js";
import { privateOrganizationTemplateScopeSql } from "./programTemplateWorkspace.js";

const PLATFORM_ROLES = new Set(["admin", "platform_admin", "general_admin"]);
const CLUB_ROLES = new Set(["club_admin", "club_manager"]);
const TEAM_ROLES = new Set(["team_admin", "team_coach", "team_trainer"]);
const COACH_ROLES = new Set(["coach", "independent_coach", "fitness_coach", "trainer"]);

export function normalizeRole(role) {
  return String(role || "user").trim().toLowerCase();
}

// Everything below in this block is role_hint-derived and intentionally NOT
// exported - role_hint is a temporary legacy column (see authz.js) with
// exactly two remaining, non-security uses: publicRole/accessScope feed the
// login response's UI label fields only. No security decision anywhere in
// the app may read role_hint, directly or through these helpers - use
// req.authz (isAthlete, athleteId, platformRoles, clubRoles, teamRoles,
// managedTeamIds, isIndependentCoach, capabilities), loaded once per request
// by attachAuthorizationContext, instead. If a file needs to import one of
// these by name, that's a sign it's making a security decision from
// role_hint and needs to move to req.authz instead, not a sign this file
// needs a wider export list.
function roleHintIsAthlete(user) {
  return normalizeRole(user?.role_hint) === "athlete";
}

function roleHintIsPlatformAdmin(user) {
  return PLATFORM_ROLES.has(normalizeRole(user?.role_hint));
}

function roleHintIsClubAdmin(user) {
  return CLUB_ROLES.has(normalizeRole(user?.role_hint));
}

function roleHintIsTeamCoach(user) {
  return TEAM_ROLES.has(normalizeRole(user?.role_hint));
}

function roleHintIsCoachUser(user) {
  const role = normalizeRole(user?.role_hint);
  return Boolean(user) && (
    PLATFORM_ROLES.has(role) || CLUB_ROLES.has(role) || TEAM_ROLES.has(role) || COACH_ROLES.has(role)
  );
}

// Deliberately does NOT map role_hint "user" (the generic default) to
// "coach" - a generic account must present as what it is, not as a coach it
// then gets 403'd for. Anything unrecognized falls through to the raw role
// string rather than being guessed as a coach. DISPLAY ONLY - feeds the
// login response's "role" label, never a permission decision.
export function publicRole(user) {
  const role = normalizeRole(user?.role_hint);
  if (PLATFORM_ROLES.has(role)) return "platform_admin";
  if (CLUB_ROLES.has(role)) return "club_admin";
  if (TEAM_ROLES.has(role)) return "team_coach";
  if (COACH_ROLES.has(role)) return "coach";
  if (role === "athlete") return "athlete";
  return role;
}

// DISPLAY ONLY - feeds the login response's "accessScope" label, never a
// permission decision. Use req.authz.capabilities for real capability
// checks.
export function accessScope(user) {
  if (roleHintIsPlatformAdmin(user)) return "platform";
  if (roleHintIsClubAdmin(user)) return "club";
  if (roleHintIsTeamCoach(user)) return "team";
  if (roleHintIsAthlete(user)) return "athlete";
  if (roleHintIsCoachUser(user)) return "coach";
  return "user";
}

// Real signal: an active platform_admin row in public.user_global_roles,
// loaded once per request into req.authz.platformRoles by
// attachAuthorizationContext. role_hint is never consulted.
export function canAccessAllAthletes(req) {
  return Boolean(req?.authz?.platformRoles?.length);
}

// Roles V-2 (docs/ai/roles-v-steps-plan.md section 9): the clubs and teams of the account's OLD role rows
// (req.authz.clubRoles / teamRoles, the same active rows the predicate below used to read in SQL) where the account may
// view athletes - can(authz, "athletes.view", that club or team), so a club's own role version or its licence that
// takes the word away removes those athletes from every reader of the predicate (R4 section 6). Computed once per call
// from the request's authz snapshot; pure, no query. can() throws PermissionsUnavailableError (503) when the role tables
// could not be read, for an account that has an old role row (fail closed). A platform admin never needs it (every
// wrapper below short-circuits first).
export function athleteViewScopes(req) {
  const authz = req?.authz;
  const clubIds = new Set();
  const teamIds = new Set();
  for (const r of authz?.clubRoles || []) {
    const id = String(r.clubId);
    if (!clubIds.has(id) && can(authz, "athletes.view", clubScope(id))) clubIds.add(id);
  }
  for (const r of authz?.teamRoles || []) {
    const id = String(r.teamId);
    if (!teamIds.has(id) && can(authz, "athletes.view", teamScope(id))) teamIds.add(id);
  }
  return { clubIds: [...clubIds], teamIds: [...teamIds] };
}

// Roles V-7 (docs/ai/roles-v-steps-plan.md, "V-7 design"): the clubs and teams of athleteViewScopes(req) where the account
// may ALSO view programs - can(authz, "programs.view", that club or team). A club's athletes' plans are the club-shaped
// part of Programs (P-2); the readers of a plan through the athlete branch (canAccessPlan, the Builder's editable-plan and
// weekly-plan reads, an athlete's plan reads) take these arrays, so a club role version or a licence that takes the word
// away removes those plans for that role. Own plans and the public library are the person's, never narrowed here.
export function programViewScopes(req) {
  const authz = req?.authz;
  const { clubIds, teamIds } = athleteViewScopes(req);
  return {
    clubIds: clubIds.filter((id) => can(authz, "programs.view", clubScope(id))),
    teamIds: teamIds.filter((id) => can(authz, "programs.view", teamScope(id))),
  };
}

// May this account use Programs at one club or team (a coach workspace's scope; moduleView.js coachModuleGate on the
// Builder, the Program Library and the plan reads, roles V-7)?
export function canViewProgramsAt(authz, scope) {
  return can(authz, "programs.view", scope);
}

// May this account read an athlete's plans (GET /api/athletes/:id/plans and /program-data on the coach path)? The
// athlete access of canAccessAthlete, through the programs.view arrays.
export async function canAccessAthletePlans(query, req, athleteId) {
  if (!req?.user) return false;
  if (canAccessAllAthletes(req)) return true;
  const { clubIds, teamIds } = programViewScopes(req);
  const result = await query(
    `
    select 1
    from public.athletes a
    where (a.athlete_id = $1 or a.source_external_id = $1 or a.id::text = $1)
      and ${athleteAccessPredicate("a", "$2", "$3", "$4")}
    limit 1
    `,
    [athleteId, req.user.id, clubIds, teamIds],
  );
  return result.rowCount > 0;
}

// May this account view the athletes of one club or team (a view workspace's own scope, roles V-2)? The one place a
// scope-level athletes.view question is asked outside the predicate's arrays (routes/organization.js GET / for a view
// workspace).
export function canViewAthletesAt(authz, scope) {
  return can(authz, "athletes.view", scope);
}

export function athleteListAccessFilter(req, athleteAlias = "a", startParam = 1) {
  if (!req?.user) return { sql: "and false", params: [] };
  if (canAccessAllAthletes(req)) return { sql: "", params: [] };
  const { clubIds, teamIds } = athleteViewScopes(req);
  return {
    sql: `and ${athleteAccessPredicate(athleteAlias, `$${startParam}`, `$${startParam + 1}`, `$${startParam + 2}`)}`,
    params: [req.user.id, clubIds, teamIds],
  };
}

export async function canAccessAthlete(query, req, athleteId) {
  if (!req?.user) return false;
  if (canAccessAllAthletes(req)) return true;
  const { clubIds, teamIds } = athleteViewScopes(req);
  const result = await query(
    `
    select 1
    from public.athletes a
    where (a.athlete_id = $1 or a.source_external_id = $1 or a.id::text = $1)
      and ${athleteAccessPredicate("a", "$2", "$3", "$4")}
    limit 1
    `,
    [athleteId, req.user.id, clubIds, teamIds],
  );
  return result.rowCount > 0;
}

export async function canAccessPlan(query, req, planId, { editable = false } = {}) {
  if (!req?.user) return false;
  // Roles V-7: a plan reached through its athlete needs athletes.view AND programs.view there.
  const { clubIds, teamIds } = programViewScopes(req);
  const params = [planId, req.user.id, Boolean(req.authz?.isAthlete), clubIds, teamIds, canAccessAllAthletes(req)];
  const workspaceFilter = await privateOrganizationTemplateScopeSql(req, params, query);
  const ownPlanStatus = editable
    ? "or p.created_by_user_id = $2"
    : "or (p.created_by_user_id = $2 and (p.visibility = 'private' or p.is_template = true))";
  const result = await query(
    `
    select 1
    from plans.plans p
    left join public.athletes a on a.id = p.athlete_id
    where p.id = $1
      and ${workspaceFilter}
      and (
        $6::boolean
        or (p.visibility = 'public' and (not $3::boolean or not (p.plan_type = 'program' and p.is_template = true)))
        ${ownPlanStatus}
        or (a.id is not null and ${athleteAccessPredicate("a", "$2", "$4", "$5")})
        or (
          p.plan_type = 'program'
          and p.is_template = true
          and exists (
            select 1
            from public.athletes viewer_athlete
            left join public.athlete_library_access ala on ala.athlete_id = viewer_athlete.id
            where (
                viewer_athlete.user_id = $2
                or exists (
                  select 1
                  from public.user_athletes viewer_link
                  where viewer_link.user_id = $2
                    and viewer_link.athlete_id = viewer_athlete.id
                    and viewer_link.relationship_type = 'athlete'
                    and viewer_link.is_active = true
                )
              )
              and coalesce(viewer_athlete.is_active, true)
              and (not coalesce(ala.free_only, true) or coalesce(p.is_free, true))
              and coalesce(p.status, 'active') not in ('draft', 'archived')
              and coalesce(p.library_scope, 'my') <> 'workspace'
              and (
                exists (
                  select 1
                  from library.program_access active_access
                  where active_access.plan_id = p.id
                    and active_access.user_id = $2
                    and active_access.status in ('accessed', 'used', 'completed')
                    and (active_access.expires_at is null or active_access.expires_at > now())
                )
                or (
                  not coalesce(p.requires_approval, false)
                  and not coalesce(ala.require_approval, false)
                )
              )
              and (
                (coalesce(p.library_scope, 'my') = 'my' and coalesce(ala.can_view_coach_library, true) and coalesce(p.athlete_can_view_directly, false) and exists (
                  select 1
                  from public.user_athletes coach_rel
                  where coach_rel.athlete_id = viewer_athlete.id
                    and coach_rel.user_id = p.created_by_user_id
                    and coach_rel.relationship_type = 'coach'
                    and coach_rel.is_active = true
                ))
                -- Team/club library visibility is keyed off the viewer athlete's
                -- ACTIVE athlete_memberships rows, not the legacy
                -- viewer_athlete.club_id/team_id pointer - an athlete can hold
                -- several active team/club memberships at once, and an archived
                -- one must never keep unlocking a scope it no longer belongs to.
                or (coalesce(p.library_scope, 'my') = 'team' and coalesce(ala.can_view_team_library, false) and coalesce(p.athlete_can_view_directly, false) and p.visibility in ('team', 'club', 'public') and exists (
                  select 1
                  from public.user_team_roles creator_team
                  join public.athlete_memberships viewer_team_membership
                    on viewer_team_membership.team_id = creator_team.team_id
                    and viewer_team_membership.membership_type = 'team'
                    and viewer_team_membership.status = 'active'
                  where creator_team.user_id = p.created_by_user_id
                    and creator_team.is_active = true
                    and viewer_team_membership.athlete_id = viewer_athlete.id
                ))
                or (coalesce(p.library_scope, 'my') = 'club' and coalesce(ala.can_view_club_library, false) and coalesce(p.athlete_can_view_directly, false) and p.visibility in ('club', 'public') and exists (
                  select 1
                  from public.user_club_roles creator_club
                  join public.athlete_memberships viewer_club_membership
                    on viewer_club_membership.club_id = creator_club.club_id
                    and viewer_club_membership.membership_type = 'club'
                    and viewer_club_membership.status = 'active'
                  where creator_club.user_id = p.created_by_user_id
                    and creator_club.is_active = true
                    and viewer_club_membership.athlete_id = viewer_athlete.id
                ))
                or (coalesce(p.library_scope, 'my') = 'optimove' and coalesce(ala.can_view_optimove_library, false) and coalesce(p.athlete_can_view_directly, false) and p.visibility = 'public')
                or (coalesce(p.library_scope, 'my') = 'marketplace' and coalesce(ala.can_view_marketplace, false) and coalesce(p.athlete_can_view_directly, false) and p.visibility = 'public')
              )
          )
        )
      )
    limit 1
    `,
    params,
  );
  return result.rowCount > 0;
}

// Deliberately does NOT read athleteAlias.club_id/team_id - those are legacy
// "primary pointer" columns only (see athlete_memberships migration), and an
// athlete can hold several active club/team memberships at once, which a
// single FK column can never represent. Active access always comes from a
// real, currently-active row: a direct login (athletes.user_id), an active
// private-coach relationship (user_athletes), or an active club/team
// membership (athlete_memberships) matching one of the viewer's own LIVE
// club/team role rows, and only in the clubs / teams of athleteViewScopes(req),
// where the request's authz holds athletes.view (roles V-2: the word narrows,
// the live row still decides, so a role revoked during a request closes access
// as before). `clubsParam` / `teamsParam` are the
// positions of those two uuid arrays; they are required, so a caller that was
// not moved to the word fails loudly instead of reading the role tables.
// Archived memberships never grant access - the EXISTS checks below are
// always scoped to status = 'active'.
export function athleteAccessPredicate(athleteAlias, userParam, clubsParam, teamsParam) {
  if (!athleteAlias || !userParam || !clubsParam || !teamsParam) {
    throw new Error("athleteAccessPredicate needs the athlete alias, the user parameter and the athletes.view club and team id arrays.");
  }
  return `(
    ${athleteAlias}.user_id = ${userParam}
    or exists (
      select 1
      from public.user_athletes ua
      where ua.athlete_id = ${athleteAlias}.id
        and ua.user_id = ${userParam}
        and ua.is_active = true
    )
    or exists (
      select 1
      from public.user_team_roles utr
      join public.athlete_memberships tm
        on tm.team_id = utr.team_id
        and tm.membership_type = 'team'
        and tm.status = 'active'
      where utr.user_id = ${userParam}
        and utr.is_active = true
        and utr.team_id = any(${teamsParam}::uuid[])
        and tm.athlete_id = ${athleteAlias}.id
    )
    or exists (
      select 1
      from public.user_club_roles ucr
      join public.athlete_memberships cm
        on cm.club_id = ucr.club_id
        and cm.membership_type = 'club'
        and cm.status = 'active'
      where ucr.user_id = ${userParam}
        and ucr.is_active = true
        and ucr.club_id = any(${clubsParam}::uuid[])
        and cm.athlete_id = ${athleteAlias}.id
    )
  )`;
}
