import crypto from "node:crypto";
import { Router } from "express";
import { pool, query } from "../db.js";
import { athleteIdTaken, athleteIdConflict } from "../athleteProfileId.js";
import { withExerciseReuseTransaction } from "../exerciseAccess.js";
import {
  isPlatformAdministrator,
  loadAuthorizationContext,
} from "../authz.js";
import { can, clubScope, GLOBAL_SCOPE, teamScope } from "../permissions.js";
import { athleteViewScopes, canViewAthletesAt } from "../access.js";
import { destroySessionsForUser, hashPassword } from "../auth.js";
import { createNotification } from "../notifications.js";
import { resolveActiveWorkspace, resolveActiveWorkspaceReadOnly, VIEW_WORKSPACE_TYPES } from "../workspace.js";
import { canCreateInviteInContext, canRevokeInvite, INVITE_CONTEXT_TYPES, inviteContextShapeValid, lockAthleteInviteActions } from "../inviteContext.js";
import {
  canCreateJoinLinkInContext,
  canManageJoinLink,
  canReviewJoinApplication,
  closeUnusableJoinLinkApplications,
  findJoinLinkIdsNeedingCleanupCheck,
  joinLinkContextShapeValid,
  joinLinkStatus,
  lockApplicantAthleteCreation,
  lockJoinLinkActions,
} from "../joinLinkContext.js";
import { resolveAppOrigin } from "../appOrigin.js";
import { CONTENT_LANGUAGE_REFUSED, isContentLanguage } from "../contentLanguage.js";
import { revokeActiveEmailVerificationTokens, revokeActiveEmailVerificationTokensForJoinLink } from "../emailVerification.js";
import { EmailConfigError, EmailSendError, sendAccountEmailChangeVerification, sendPasswordResetEmail } from "../email.js";
import {
  accountEmailChangeResendTooSoon,
  issueAccountEmailChangeToken,
  loadActiveAccountEmailChangeRequest,
  loadLastAccountEmailChangeTokenSentAt,
  lockAccountEmailChangeActions,
  markAccountEmailChangeTokenSent,
  revokeActiveAccountEmailChangeTokens,
} from "../accountEmailChange.js";
import { issuePasswordResetToken, lockPasswordResetActions } from "../passwordReset.js";

const router = Router();
const isProduction = process.env.NODE_ENV === "production";

// Presentation/data-context filtering only - narrows which of the already-
// authorized clubs/teams/athletes/users this response includes, based on the
// account's currently active workspace (see backend/src/workspace.js). This
// is never a security boundary: every write endpoint below independently
// re-checks req.authz regardless of what this filtering shows, exactly as
// before this function existed. A platform workspace (or no workspace at
// all, e.g. right after a role was revoked) returns everything the account
// is authorized to see, unfiltered - the same as pre-Phase-5 behavior.
export function filterOrganizationDataForWorkspace(workspace, { clubs, teams, athletes, users, accessRequests }, actorUserId) {
  if (!workspace || workspace.type === "platform" || workspace.type === "athlete") {
    return { clubs, teams, athletes, users, accessRequests };
  }

  const isSelf = (user) => String(user.id) === String(actorUserId);
  const hasAnyActiveScopedRole = (user) =>
    (user.clubRoles || []).some((r) => r.isActive) || (user.teamRoles || []).some((r) => r.isActive);
  // A user row survives the workspace narrowing regardless of club/team
  // match only when doing so can never leak a DIFFERENT club/team's roster:
  // always the viewer's own account, and an account the viewer created but
  // that doesn't yet hold any active club/team role anywhere (so it can
  // still be assigned one from inside this workspace) - never an account
  // whose only active scoped role is in some OTHER club/team, even if this
  // same viewer created it. canManageLogin is only ever true for the
  // viewer's own creations or a platform admin, and platform never reaches
  // this branch.
  const alwaysVisibleUser = (user) => isSelf(user) || (user.canManageLogin && !hasAnyActiveScopedRole(user));

  // A view workspace (roles R4-2) narrows exactly as its base type; what it is given to narrow is decided by
  // viewWorkspaceOrganization below (no athletes, the account itself unless it holds staff.assign there).
  if (workspace.type === "club" || workspace.type === "club_view") {
    const clubId = String(workspace.scopeId);
    const filteredClubs = clubs.filter((club) => String(club.id) === clubId);
    const filteredTeams = teams.filter((team) => String(team.club_id) === clubId);
    const filteredTeamIds = new Set(filteredTeams.map((team) => String(team.id)));
    // Matches on club/team id alone, regardless of membership status - an
    // archived-only tie must still surface here (same rows loadManagedAthletes
    // already decided this actor may see, e.g. for Show archived/Restore),
    // only rows with NO tie at all to this club are dropped.
    const filteredAthletes = athletes.filter((athlete) =>
      (athlete.memberships || []).some((m) => String(m.clubId) === clubId),
    );
    // A member through a live assignment only (roles R4-2, contract 11 (b)) is marked by loadUsers, and only for the
    // club whose members this viewer may see (clubMembersViewClubId).
    const filteredUsers = users.filter((user) =>
      alwaysVisibleUser(user)
      || (user.clubRoles || []).some((r) => String(r.clubId) === clubId)
      || (user.teamRoles || []).some((r) => filteredTeamIds.has(String(r.teamId)))
      || user[CLUB_ASSIGNMENT_MEMBER] === clubId,
    );
    const filteredAthleteIds = new Set(filteredAthletes.map((athlete) => String(athlete.id)));
    const filteredAccessRequests = accessRequests.filter((r) => filteredAthleteIds.has(String(r.athlete_id)));
    return { clubs: filteredClubs, teams: filteredTeams, athletes: filteredAthletes, users: filteredUsers, accessRequests: filteredAccessRequests };
  }

  if (workspace.type === "team" || workspace.type === "team_view") {
    const teamId = String(workspace.scopeId);
    const filteredTeams = teams.filter((team) => String(team.id) === teamId);
    const filteredAthletes = athletes.filter((athlete) =>
      (athlete.memberships || []).some((m) => m.membershipType === "team" && String(m.teamId) === teamId),
    );
    const filteredUsers = users.filter((user) => alwaysVisibleUser(user) || (user.teamRoles || []).some((r) => String(r.teamId) === teamId));
    const filteredAthleteIds = new Set(filteredAthletes.map((athlete) => String(athlete.id)));
    const filteredAccessRequests = accessRequests.filter((r) => filteredAthleteIds.has(String(r.athlete_id)));
    return { clubs: [], teams: filteredTeams, athletes: filteredAthletes, users: filteredUsers, accessRequests: filteredAccessRequests };
  }

  if (workspace.type === "private_coach") {
    // Only athletes tied to THIS account's own private-coach relationship -
    // never clubs/teams, even if the same account also holds those roles.
    const filteredAthletes = athletes.filter((athlete) => athlete.has_my_active_coach_relationship || athlete.has_my_archived_coach_relationship);
    const filteredAthleteIds = new Set(filteredAthletes.map((athlete) => String(athlete.id)));
    const filteredAccessRequests = accessRequests.filter((r) => filteredAthleteIds.has(String(r.athlete_id)));
    return { clubs: [], teams: [], athletes: filteredAthletes, users: [], accessRequests: filteredAccessRequests };
  }

  // Fail closed (roles R4-2, contract 5.1): a workspace type this function does not know shows nothing.
  return { clubs: [], teams: [], athletes: [], users: [], accessRequests: [] };
}

// Attaches, to each athlete row, the invite status the CURRENT viewer is
// allowed to see - never anyone else's invites from a different context.
// Only the invite matching the account's active workspace context (same
// context_type + context_id) is surfaced, and for private_coach only the
// invite THIS viewer personally sent (a private-coach invite is a 1:1
// relationship, not something a fellow coach should see). Never returns a
// token or token hash. Only the most recently created row per athlete is
// shown - an older, superseded (regenerated/revoked) row stays in the audit
// trail but never surfaces here.
async function loadAthleteInviteStatuses(activeWorkspace, athleteIds, viewerUserId) {
  const byAthlete = new Map();
  if (!activeWorkspace || !athleteIds.length || !INVITE_CONTEXT_TYPES.has(activeWorkspace.type)) return byAthlete;
  const contextType = activeWorkspace.type;
  const contextId = activeWorkspace.scopeId || null;
  const params = [athleteIds, contextType, contextId];
  let viewerClause = "";
  if (contextType === "private_coach") {
    viewerClause = "and i.invited_by_user_id = $4";
    params.push(viewerUserId);
  }
  const result = await query(
    `select distinct on (i.athlete_id)
       i.id, i.athlete_id, i.email, i.context_type, i.context_id, i.expires_at, i.created_at,
       i.accepted_at, i.revoked_at, i.invited_by_user_id,
       coalesce(u.display_name, u.full_name, u.email) as invited_by_name
     from public.athlete_invites i
     left join public.users u on u.id = i.invited_by_user_id
     where i.athlete_id = any($1::uuid[])
       and i.context_type = $2
       and coalesce(i.context_id::text, '') = coalesce($3::text, '')
       ${viewerClause}
     order by i.athlete_id, i.created_at desc`,
    params,
  );
  for (const row of result.rows) {
    const status = row.accepted_at ? "accepted" : row.revoked_at ? "revoked" : new Date(row.expires_at) <= new Date() ? "expired" : "pending";
    byAthlete.set(row.athlete_id, {
      status,
      invite: {
        id: row.id,
        email: row.email,
        contextType: row.context_type,
        contextId: row.context_id,
        expiresAt: row.expires_at,
        createdAt: row.created_at,
        invitedByUserId: row.invited_by_user_id,
        invitedByName: row.invited_by_name,
      },
    });
  }
  return byAthlete;
}

// perf/join-link-cleanup: an optional observer a test can install to prove
// how many real sweepUnusableJoinLink() transactions a request actually
// opened, without any always-on production counter. null (a genuine no-op,
// nothing to call) by default and in every production request; only a test
// that has explicitly called __setSweepObserverForTests installs a callback
// here, and it is responsible for resetting it back to null itself once
// done (see countCleanupTransactions in join-link-cleanup-batch.test.mjs,
// which always does so in a finally block). Never read or branched on for
// any business decision - purely an optional notification, and no
// NODE_ENV check gates it either. This replaces an earlier always-on
// `{ cleanupTransactionCount: 0 }` counter that was incremented
// unconditionally on every request (including production) - not full
// disabled-by-default instrumentation - and, before that, a
// pool.connect()-wrapping approach that interacted badly with connection
// pooling/teardown (both dropped - see this PR's commit history for why).
let sweepObserverForTests = null;

export function __setSweepObserverForTests(observer) {
  sweepObserverForTests = observer;
}

// Re-loads a join link FOR UPDATE under its own lock/transaction and closes
// out its still-open applications if it has become permanently unusable
// (expired/revoked/context-invalid) - see closeUnusableJoinLinkApplications.
// Always re-fetches fresh rather than trusting any caller-supplied row,
// since this may run well after that row was first read. Safe to call
// speculatively (e.g. once per link on every list load) - a healthy link
// costs one extra locked SELECT and nothing else.
async function sweepUnusableJoinLink(linkId) {
  sweepObserverForTests?.(linkId);
  const client = await pool.connect();
  try {
    await client.query("begin");
    const exec = (text, params) => client.query(text, params);
    await lockJoinLinkActions(exec, linkId);
    const fresh = await client.query(
      `select id, context_type, context_id, created_by_user_id, is_active, revoked_at, expires_at
       from public.athlete_join_links where id = $1 limit 1 for update`,
      [linkId],
    );
    let closed = 0;
    if (fresh.rows[0]) closed = await closeUnusableJoinLinkApplications(exec, fresh.rows[0]);
    await client.query("commit");
    return closed;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Group join links visible to the CURRENT viewer's active workspace - a
// separate system from the per-athlete invites above (see
// backend/src/joinLinkContext.js). private_coach shows only the viewer's own
// links (a personal 1:1 scope, like a private-coach invite); club shows every
// link for that club AND every team-context link for a team under that club
// (a club admin manages both); team shows only that team's own links;
// platform (for a platform admin) shows every link across every context.
// Never filtered by role_hint.
async function loadJoinLinksForWorkspace(req, activeWorkspace) {
  const authz = req.authz;
  let whereClause;
  const params = [];
  if (activeWorkspace?.type === "platform" && isPlatformAdministrator(authz)) {
    whereClause = "true";
  } else if (activeWorkspace?.type === "private_coach" && authz.isIndependentCoach) {
    params.push(req.user.id);
    whereClause = `l.context_type = 'private_coach' and l.created_by_user_id = $1`;
  } else if (activeWorkspace?.type === "club") {
    params.push(activeWorkspace.scopeId);
    whereClause = `(l.context_type = 'club' and l.context_id = $1) or (l.context_type = 'team' and l.context_id in (select id from public.teams where club_id = $1))`;
  } else if (activeWorkspace?.type === "team") {
    params.push(activeWorkspace.scopeId);
    whereClause = `l.context_type = 'team' and l.context_id = $1`;
  } else {
    return [];
  }
  const result = await query(
    `select l.id, l.context_type, l.context_id, l.created_by_user_id, l.label, l.expires_at, l.max_uses,
            l.approved_uses, l.is_active, l.revoked_at, l.created_at,
            coalesce(u.display_name, u.full_name, u.email) as created_by_name,
            (select count(*) from public.athlete_join_applications a where a.join_link_id = l.id and a.status = 'pending') as pending_count
     from public.athlete_join_links l
     left join public.users u on u.id = l.created_by_user_id
     where ${whereClause}
     order by l.created_at desc`,
    params,
  );
  // Opportunistic cleanup (no background job scheduler exists in this
  // codebase - see closeUnusableJoinLinkApplications): the current
  // authenticated viewer loading their own manageable links is what actually
  // sweeps a link that expired, was archived, or whose private-coach creator
  // lost the role, since its last mutation. Only attempted for a link that
  // still shows an outstanding pending count - a link with nothing pending
  // has nothing to sweep, and this keeps every ordinary load cheap.
  //
  // perf/join-link-cleanup: sweepUnusableJoinLink opens a real
  // connection+transaction+advisory-lock, so calling it once per pending
  // link here - even for a link that's still perfectly valid, the
  // overwhelmingly common case - used to cost N extra transactions for N
  // pending links regardless of how many actually needed anything closed.
  // findJoinLinkIdsNeedingCleanupCheck is a read-only batch prefilter (at
  // most 3 extra queries total, not one per link) that narrows this down to
  // only the links that MIGHT be permanently unusable; sweepUnusableJoinLink
  // itself is completely unchanged for every one of those candidates - same
  // lock, same re-fetch FOR UPDATE, same recheck, same mutation. A link the
  // prefilter clears is never touched at all.
  const pendingRows = result.rows.filter((row) => Number(row.pending_count) > 0);
  if (pendingRows.length) {
    const rowsById = new Map(result.rows.map((row) => [String(row.id), row]));
    const candidateIds = await findJoinLinkIdsNeedingCleanupCheck(query, pendingRows);
    for (const linkId of candidateIds) {
      const closed = await sweepUnusableJoinLink(linkId);
      if (closed > 0) {
        const row = rowsById.get(linkId);
        if (row) row.pending_count = 0;
      }
    }
  }
  return result.rows.map((row) => ({
    id: row.id,
    contextType: row.context_type,
    contextId: row.context_id,
    createdByUserId: row.created_by_user_id,
    createdByName: row.created_by_name,
    label: row.label,
    expiresAt: row.expires_at,
    maxUses: row.max_uses,
    approvedUses: row.approved_uses,
    pendingCount: Number(row.pending_count),
    status: joinLinkStatus(row),
    createdAt: row.created_at,
  }));
}

// Every application (any status, for history) against a join link the
// current viewer can already see per loadJoinLinksForWorkspace above - never
// a password hash or status token.
async function loadJoinApplicationsForWorkspace(req, activeWorkspace, links) {
  const linkIds = links.map((link) => link.id);
  if (!linkIds.length) return [];
  const result = await query(
    `select a.id, a.join_link_id, a.applicant_user_id, a.email, a.first_name, a.last_name, a.display_name,
            a.status, a.submitted_at, a.reviewed_at, a.rejection_reason, a.email_verified_at
     from public.athlete_join_applications a
     where a.join_link_id = any($1::uuid[])
     order by a.submitted_at desc`,
    [linkIds],
  );
  return result.rows.map((row) => ({
    id: row.id,
    joinLinkId: row.join_link_id,
    email: row.email,
    name: row.display_name || [row.first_name, row.last_name].filter(Boolean).join(" ") || row.email,
    accountType: row.applicant_user_id ? "existing" : "new",
    status: row.status,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    rejectionReason: row.rejection_reason,
    // An existing-account application (apply-existing) never needs email
    // verification at all - session-proven ownership already covers it
    // (see backend/src/routes/auth.js's apply-existing comment) - so it is
    // always reported verified here regardless of email_verified_at, which
    // stays null for that row by construction.
    emailVerified: Boolean(row.applicant_user_id) || Boolean(row.email_verified_at),
  }));
}

router.get("/", async (req, res, next) => {
  try {
    const expectedActor = req.get("X-OptiMove-Actor");
    if (expectedActor && expectedActor !== String(req.user.id)) return res.status(409).json({ error: "workspace_changed" });
    const workspacePromise = resolveActiveWorkspace(req.user.id, req.authz);
    // Roles R4-2: an account that does not pass requireCoach reached this route only through the entry gate
    // (organizationEntry.js) with a view workspace; it is decided again here on the workspace this request resolves,
    // and none of the loaders below (keyed on the old role tables) runs for it.
    if (!req.authz?.capabilities?.coachWorkspace) {
      const { workspace } = await workspacePromise;
      if (!VIEW_WORKSPACE_TYPES.has(workspace?.type)) return res.status(403).json({ error: "Forbidden" });
      return res.json(await viewWorkspaceOrganization(req, workspace, workspacePromise));
    }
    const [clubs, teams, athletes, users, accessRequests, { workspace: activeWorkspace }, archivedTeams] = await Promise.all([
      loadClubs(req),
      loadTeams(req, workspacePromise),
      loadManagedAthletes(req),
      loadUsers(req, workspacePromise),
      loadProgramAccessRequests(req),
      workspacePromise,
      loadArchivedTeams(req),
    ]);
    // A mixed account (a role of the old tables elsewhere) in a view workspace: the loaders above answered from its old
    // roles; the view answer is built from the view workspace alone, so nothing of its other clubs reaches it.
    if (VIEW_WORKSPACE_TYPES.has(activeWorkspace?.type)) {
      return res.json(await viewWorkspaceOrganization(req, activeWorkspace, workspacePromise));
    }
    const scoped = filterOrganizationDataForWorkspace(activeWorkspace, { clubs, teams, athletes, users, accessRequests }, req.user.id);
    // After the workspace filter, which decides on the full rows (an account whose only active role is in another club
    // must never become "unassigned" here and pass as the viewer's own creation).
    // The older visibility rules (own creations, shared clubs and teams) can return a former member whose tie to this club
    // is only an inactive role, and the workspace filter matches a club by id alone: the member rule is applied again here
    // on the full rows, then the rows are narrowed.
    const memberClubId = clubMembersViewClubId(req, activeWorkspace);
    if (memberClubId) {
      scoped.users = scoped.users
        .filter((row) => clubMemberRowVisible(row, memberClubId, req.user.id))
        .map((row) => narrowUserRowToClub(row, memberClubId));
    }
    const scopedArchivedTeams = archivedTeamsForWorkspace(activeWorkspace, archivedTeams);
    // Independent of each other - neither reads the other's result - so they
    // run concurrently instead of back-to-back. loadJoinApplicationsForWorkspace
    // still has to wait: it needs the actual joinLinks rows (their ids) to
    // know which applications belong to a link this viewer can see.
    const [inviteStatuses, joinLinks] = await Promise.all([
      loadAthleteInviteStatuses(activeWorkspace, scoped.athletes.map((a) => a.id), req.user.id),
      loadJoinLinksForWorkspace(req, activeWorkspace),
    ]);
    const athletesWithInviteStatus = scoped.athletes.map((athlete) => {
      const entry = inviteStatuses.get(athlete.id);
      return { ...athlete, inviteStatus: entry?.status || "none", invite: entry?.invite || null };
    });
    const joinApplications = await loadJoinApplicationsForWorkspace(req, activeWorkspace, joinLinks);
    res.json({
      scope: req.user?.role_hint || "coach",
      isPlatformAdmin: isPlatformAdministrator(req.authz),
      canCreateClub: can(req.authz, "platform.admin", GLOBAL_SCOPE),
      canCreateTeam: isPlatformAdministrator(req.authz) || req.authz.clubRoles.length > 0,
      canCreateAthlete: true,
      canCreateUser: isPlatformAdministrator(req.authz) || req.authz.clubRoles.length > 0,
      // The single source of truth for which club_admin/team_coach Add/Remove
      // controls the frontend may offer - computed with the exact same
      // functions the grant/revoke endpoints themselves enforce
      // (can() with "staff.assign" on the club or the team), so the frontend
      // never has to guess or re-derive this from role_hint or anything else.
      manageableClubIds: scoped.clubs.filter((club) => can(req.authz, "staff.assign", clubScope(club.id))).map((club) => club.id),
      manageableTeamIds: scoped.teams.filter((team) => can(req.authz, "staff.assign", teamScope(team.id))).map((team) => team.id),
      clubs: scoped.clubs,
      teams: scoped.teams,
      archivedTeams: scopedArchivedTeams,
      athletes: athletesWithInviteStatus,
      users: scoped.users,
      accessRequests: scoped.accessRequests,
      joinLinks,
      joinApplications,
      activeWorkspace,
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/organization for a view workspace (roles R4-2, contract 5.1). Built from the view workspace alone:
//   - club_view C: club C and its active teams, while the account holds org.view in C (can()); team_view T: team T,
//     while it holds org.view on T. Nothing else of any club, whatever other roles the account holds;
//   - athletes: with athletes.view in C or T (roles V-2, P-1), the workspace's athletes by their active membership, in
//     the reduced shape of loadViewAthletes (no login, invite, library or account fact; only this club's or team's
//     memberships); without it, none;
//   - users: the club's members only while the account holds staff.assign in C (the members rule of #717, with its
//     live assignments); otherwise the account itself only. Every row narrowed to this club;
//   - access requests, invite statuses, archived teams, join links and applications: none;
//   - every create flag false and no manageable id: writes stay behind requireCoach and their routes' own checks.
// The keys are a fixed list (VIEW_ORGANIZATION_KEYS), pinned by a test.
export const VIEW_ORGANIZATION_KEYS = Object.freeze([
  "scope", "isPlatformAdmin", "canCreateClub", "canCreateTeam", "canCreateAthlete", "canCreateUser", "manageableClubIds",
  "manageableTeamIds", "clubs", "teams", "archivedTeams", "athletes", "users", "accessRequests", "joinLinks",
  "joinApplications", "activeWorkspace",
]);

async function viewWorkspaceOrganization(req, workspace, workspacePromise) {
  const isClubView = workspace.type === "club_view";
  const scopeId = String(workspace.scopeId);
  const clubId = isClubView ? scopeId : (workspace.clubId ? String(workspace.clubId) : null);
  const mayView = isClubView ? can(req.authz, "org.view", clubScope(scopeId)) : can(req.authz, "org.view", teamScope(scopeId));
  // Roles V-2: the athletes of the workspace, only with athletes.view there (P-1), in the reduced shape of loadViewAthletes.
  const mayViewAthletes = canViewAthletesAt(req.authz, isClubView ? clubScope(scopeId) : teamScope(scopeId));
  const [clubsResult, teamsResult, users, athletes] = await Promise.all([
    mayView && isClubView
      ? query(`select id, name, short_name, logo_url, city, country from public.clubs where id = $1 and coalesce(is_active, true)`, [scopeId])
      : { rows: [] },
    mayView
      ? query(
        `select t.id, t.club_id, t.name, t.short_name, t.logo_url, c.name as club_name, coalesce(c.is_active, true) as club_active
           from public.teams t join public.clubs c on c.id = t.club_id
          where ${isClubView ? "t.club_id = $1" : "t.id = $1"} and coalesce(t.is_active, true) and coalesce(c.is_active, true)
          order by t.name`,
        [scopeId],
      )
      : { rows: [] },
    loadUsers(req, workspacePromise),
    mayViewAthletes ? loadViewAthletes(isClubView ? "club" : "team", scopeId) : [],
  ]);
  const scoped = filterOrganizationDataForWorkspace(
    workspace, { clubs: clubsResult.rows, teams: teamsResult.rows, athletes, users, accessRequests: [] }, req.user.id,
  );
  const memberClubId = clubMembersViewClubId(req, workspace);
  const visibleUsers = memberClubId
    ? scoped.users.filter((row) => clubMemberRowVisible(row, memberClubId, req.user.id))
    : users.filter((row) => String(row.id) === String(req.user.id));
  const body = {
    scope: req.user?.role_hint || "coach",
    isPlatformAdmin: isPlatformAdministrator(req.authz),
    canCreateClub: false,
    canCreateTeam: false,
    canCreateAthlete: false,
    canCreateUser: false,
    manageableClubIds: [],
    manageableTeamIds: [],
    clubs: scoped.clubs,
    teams: scoped.teams,
    archivedTeams: [],
    athletes: scoped.athletes,
    users: visibleUsers.map((row) => narrowUserRowToClub(row, clubId)),
    accessRequests: [],
    joinLinks: [],
    joinApplications: [],
    activeWorkspace: workspace,
  };
  return Object.fromEntries(VIEW_ORGANIZATION_KEYS.map((k) => [k, body[k]]));
}

// The athletes of a view workspace (roles V-2): active profiles with an active membership of the club (club_view: the
// club membership, the one the athlete list and a club admin's own list read; its team memberships in the club's active
// teams are shown with it) or of the team (team_view), in an active club (and team). The shape is a fixed list of keys (VIEW_ATHLETE_KEYS): names and ids, the picture and THIS club's or team's
// active memberships only - never a legacy club / team pointer (it can name another club), a login, an invite, the
// library settings or any account fact. Every row has has_active_access true (the screen's active list).
export const VIEW_ATHLETE_KEYS = Object.freeze([
  "id", "athlete_id", "source_external_id", "name", "image_url", "is_active", "club_id", "club_name", "team_id", "team_name",
  "memberships", "has_active_access",
]);

async function loadViewAthletes(kind, scopeId) {
  const scopeSql = kind === "club"
    ? `m.club_id = $1::uuid and (m.membership_type = 'club' or (m.membership_type = 'team' and coalesce(mt.is_active, false)))`
    : `m.team_id = $1::uuid and m.membership_type = 'team' and coalesce(mt.is_active, false)`;
  const result = await query(
    `with scope_memberships as (
       select m.id, m.athlete_id, m.membership_type, m.club_id, mc.name as club_name, m.team_id, mt.name as team_name
         from public.athlete_memberships m
         join public.clubs mc on mc.id = m.club_id and coalesce(mc.is_active, true)
         left join public.teams mt on mt.id = m.team_id
        where m.status = 'active' and ${scopeSql}
     )
     select a.id, a.athlete_id, a.source_external_id,
            coalesce(a.display_name, a.full_name, concat_ws(' ', a.first_name, a.last_name), a.athlete_id) as name,
            a.image_url,
            json_agg(json_build_object(
              'id', sm.id, 'membershipType', sm.membership_type, 'status', 'active', 'clubId', sm.club_id,
              'clubName', sm.club_name, 'teamId', sm.team_id, 'teamName', sm.team_name
            ) order by sm.membership_type, sm.club_name, sm.team_name) as memberships
       from public.athletes a
       join scope_memberships sm on sm.athlete_id = a.id
      where coalesce(a.is_active, true)
      group by a.id
      ${kind === "club" ? "having bool_or(sm.membership_type = 'club')" : ""}
      order by nullif(regexp_replace(coalesce(a.source_external_id, a.athlete_id), '\\D', '', 'g'), '')::numeric nulls last, name`,
    [scopeId],
  );
  return result.rows.map((row) => {
    const memberships = row.memberships || [];
    const club = memberships.find((m) => m.clubId) || null;
    const team = memberships.find((m) => m.membershipType === "team") || null;
    const out = {
      id: row.id,
      athlete_id: row.athlete_id,
      source_external_id: row.source_external_id,
      name: row.name,
      image_url: row.image_url,
      is_active: true,
      club_id: club ? club.clubId : null,
      club_name: club ? club.clubName : null,
      team_id: team ? team.teamId : null,
      team_name: team ? team.teamName : null,
      memberships,
      has_active_access: true,
    };
    return Object.fromEntries(VIEW_ATHLETE_KEYS.map((k) => [k, out[k]]));
  });
}

// Mirrors PLATFORM_ROLES / INDEPENDENT_COACH_ROLE_HINTS (access.js/authz.js)
// and the 20260802_user_global_roles.sql backfill mapping - kept as a
// separate literal here (rather than imported) because this is the one
// place a NEW account's role_hint choice must be translated into a real
// user_global_roles row at creation time, same set, same meaning.
const PLATFORM_ADMIN_ROLE_HINTS = new Set(["admin", "platform_admin", "general_admin"]);
const INDEPENDENT_COACH_ROLE_HINTS = new Set(["coach", "independent_coach", "fitness_coach", "trainer"]);

function globalRoleForRoleHint(roleHint) {
  if (PLATFORM_ADMIN_ROLE_HINTS.has(roleHint)) return "platform_admin";
  if (INDEPENDENT_COACH_ROLE_HINTS.has(roleHint)) return "independent_coach";
  return null;
}

// The platform admin's Home: one light row per active club (name, active teams, active athletes) and nothing about a
// person. Anyone who is not an active platform administrator, in any workspace, gets the same 404 as an unknown route.
router.get("/clubs-summary", async (req, res, next) => {
  try {
    // Authorization follows the ACTIVE workspace: a platform role held while another workspace is active changes nothing.
    const { workspace: activeWorkspace } = await resolveActiveWorkspace(req.user.id, req.authz);
    if (!(activeWorkspace?.type === "platform" && can(req.authz, "platform.admin", GLOBAL_SCOPE))) return res.status(404).json({ error: "Not found", path: `${req.baseUrl}${req.path}` });
    const { rows } = await query(
      `select c.id, c.name,
              (select count(*)::int from public.teams t where t.club_id = c.id and coalesce(t.is_active, true)) as team_count,
              (select count(distinct m.athlete_id)::int
                 from public.athlete_memberships m
                 join public.athletes a on a.id = m.athlete_id
                where m.club_id = c.id and m.status = 'active' and coalesce(a.is_active, true)) as athlete_count
         from public.clubs c
        where coalesce(c.is_active, true)
        order by lower(c.name), c.id`);
    res.setHeader("Cache-Control", "no-store");
    return res.json({ clubs: rows.map((r) => ({ id: r.id, name: r.name, teamCount: r.team_count, athleteCount: r.athlete_count })) });
  } catch (error) {
    return next(error);
  }
});

// A team picked in GPS systems must still belong to the same workspace
// when the write reaches the server. This only narrows staff.assign. The
// general account editor has its own cross-workspace assignment workflow.
async function matchesTeamContext(client, req, teamId, targetId = null) {
  const expected = req.body?.teamContext;
  if (expected === undefined) return true;
  if (!expected || expected.actor !== String(req.user.id) || expected.teamId !== teamId || !UUID_TEXT.test(teamId) || !UUID_TEXT.test(expected.clubId)) return false;
  // The caller holds the target user first for existing accounts. Lock
  // the team and its current parent before checking the team context.
  const run = (sql, args) => client.query(sql, args);
  const team = await run(
    `select t.id from public.teams t join public.clubs c on c.id = t.club_id
     where t.id = $1 and c.id = $2 and coalesce(t.is_active, true) and coalesce(c.is_active, true)
     for share of t, c`,
    [teamId, expected.clubId],
  );
  if (!team.rowCount) return false;
  const pref = (await run(
    "select workspace_type, scope_id from public.user_workspace_preferences where user_id = $1 for share", [req.user.id],
  )).rows[0];
  if (!pref || pref.workspace_type !== expected.type || String(pref.scope_id || "") !== (expected.type === "club" ? expected.clubId : "")) return false;
  const snapshot = resolveActiveWorkspaceReadOnly(req.user.id, req.authz, run);
  const { workspace } = await snapshot;
  if (!workspace || workspace.type !== expected.type) return false;
  if (workspace.type === "club" ? String(workspace.scopeId) !== expected.clubId : workspace.type !== "platform") return false;
  if (!targetId) return true;

  // Use the same account visibility, current membership and active team
  // filters as GET /. Do not expose roles from a second club in the reply.
  const users = await loadUsers(req, snapshot, run, targetId);
  const teams = (await run("select id, club_id from public.teams where club_id = $1 and coalesce(is_active, true)", [expected.clubId])).rows;
  const scoped = filterOrganizationDataForWorkspace(workspace, { teams, users, clubs: [], athletes: [], accessRequests: [] }, req.user.id);
  const club = clubMembersViewClubId(req, workspace);
  return scoped.users.some(row => row.loginActive && String(row.id) === targetId && (!club || clubMemberRowVisible(row, club, req.user.id)));
}

router.post("/users", async (req, res, next) => {
  try {
    // Frontend hides this form from anyone without club/platform scope, but
    // that's a UI convenience, not enforcement - the real restriction has to
    // live here too.
    if (!isPlatformAdministrator(req.authz) && req.authz.clubRoles.length === 0) {
      return res.status(403).json({ error: "Only a platform admin or club admin can create user accounts." });
    }
    const email = clean(req.body?.email).toLowerCase();
    const fullName = clean(req.body?.fullName);
    const password = String(req.body?.password || "");
    const requestedRole = clean(req.body?.roleHint) || "athlete";
    const roleHint = allowedUserRole(req.authz, requestedRole);
    if (!email || !password) return res.status(400).json({ error: "Email and password are required." });
    if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });
    const nameParts = splitName(fullName || email);
    const globalRole = globalRoleForRoleHint(roleHint);
    const requestedScope = req.body?.scopeType || req.body?.scopeId;
    const basicScope = requestedScope && {
      club_admin: { type: "club", table: "clubs", roles: "user_club_roles", key: "club_id", scopeOf: clubScope },
      team_coach: { type: "team", table: "teams", roles: "user_team_roles", key: "team_id", scopeOf: teamScope },
    }[roleHint];
    const scopeId = clean(req.body?.scopeId).toLowerCase();
    if (requestedScope && (!basicScope || requestedRole !== roleHint || req.body.scopeType !== basicScope.type || !UUID_TEXT.test(scopeId))) {
      return res.status(400).json({ error: "Choose a valid club or team for this role." });
    }
    if (req.body?.teamContext !== undefined && basicScope?.type !== "team") {
      return res.status(404).json({ error: "Team not found." });
    }
    if (basicScope && !can(req.authz, "staff.assign", basicScope.scopeOf(scopeId))) {
      return res.status(404).json({ error: "Club or team not found." });
    }
    const client = await pool.connect();
    try {
      await client.query("begin");
      if (basicScope) {
        const scope = await client.query(
          `select id from public.${basicScope.table} where id = $1 and coalesce(is_active, true) for share`,
          [scopeId],
        );
        if (!scope.rowCount || !await matchesTeamContext(client, req, scopeId)) {
          await client.query("rollback");
          return res.status(404).json({ error: "Club or team not found." });
        }
      }
      const result = await client.query(
        `insert into public.users (email, first_name, last_name, password_hash, full_name, display_name, role_hint, created_by_user_id, is_active)
         values ($1, $2, $3, $4, $5, $5, $6, $7, true)
         on conflict (email) do nothing
         returning id, email, full_name, display_name, role_hint`,
        [email, nameParts.firstName, nameParts.lastName, hashPassword(password), fullName || email, roleHint, req.user.id],
      );
      if (!result.rows[0]) {
        await client.query("rollback");
        return res.status(409).json({ error: "A user with this email already exists." });
      }
      // Written in the SAME transaction as the users row - there must never
      // be a moment where a platform_admin/independent_coach account exists
      // without its matching real user_global_roles row (or vice versa).
      if (globalRole) {
        await client.query(
          `insert into public.user_global_roles (user_id, role, is_active, granted_by_user_id)
           values ($1, $2, true, $3)
           on conflict (user_id, role) do update set is_active = true, updated_at = now()`,
          [result.rows[0].id, globalRole, req.user.id],
        );
      }
      if (basicScope) {
        await client.query(
          `insert into public.${basicScope.roles} (user_id, ${basicScope.key}, role, is_active, granted_by_user_id)
           values ($1, $2, $3, true, $4)`,
          [result.rows[0].id, scopeId, roleHint, req.user.id],
        );
      }
      await client.query("commit");
      res.status(201).json({ user: result.rows[0] });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

// Legacy name only - this has always disabled the account (users.is_active
// = false), never hard-deleted the row. Delegates to the same guarded
// service PUT /users/:userId/login-status uses, so both paths get the same
// self-disable guard, ownership/scope check, platform-admin-only-touches-
// platform-admin rule, and last-platform-admin protection. The response is
// explicitly labeled "disabled", not "deleted", to avoid implying the row
// was removed.
router.delete("/users/:userId", async (req, res, next) => {
  try {
    const result = await setUserLoginStatus(req, req.params.userId, false);
    res.status(result.status).json({ ...result.body, deleted: false });
  } catch (error) {
    next(error);
  }
});

router.put("/users/:userId/login-status", async (req, res, next) => {
  try {
    // Strictly a JSON boolean - "false" (string), 0/1, null, and a missing
    // field are all rejected rather than coerced. Boolean(req.body?.active)
    // used to turn a missing field into `false` (silently disabling the
    // account) and the string "false" into `true` (Boolean("false") ===
    // true) - both are exactly the kind of accidental-disable bug this
    // endpoint must never allow.
    if (typeof req.body?.active !== "boolean") {
      return res.status(400).json({ error: "INVALID_LOGIN_STATUS" });
    }
    const result = await setUserLoginStatus(req, req.params.userId, req.body.active);
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

// Shared lock key for the "how many platform admins can actually log in"
// invariant. Revoking the platform_admin role (which mutates
// user_global_roles) and disabling a platform admin's login (which mutates
// users) touch different tables and would never naturally serialize against
// each other through row locks alone - two concurrent requests on each path
// could both read "more than one qualifying admin left" and both succeed,
// leaving zero. Every code path that could reduce that count acquires this
// SAME pg_advisory_xact_lock before reading the count, so only one such
// operation is ever "inside the decision" at a time, regardless of which
// table it's about to modify. The key is an arbitrary constant - it carries
// no meaning beyond "this one lock" and must never change or be reused for
// anything else. pg_advisory_xact_lock auto-releases at transaction end
// (commit or rollback); never pair it with pg_advisory_unlock.
const PLATFORM_ADMIN_HEADCOUNT_LOCK_KEY = 726354981;

async function lockPlatformAdminHeadcount(client) {
  await client.query("select pg_advisory_xact_lock($1)", [PLATFORM_ADMIN_HEADCOUNT_LOCK_KEY]);
}

// Must be called AFTER lockPlatformAdminHeadcount, inside the same open
// transaction - re-reads the current state fresh rather than trusting
// anything read before the lock was acquired (this transaction may have
// waited an arbitrary amount of time behind another one holding the lock).
// "Qualifying" means BOTH users.is_active = true (can actually log in) AND
// user_global_roles.is_active = true (still holds the role) - a role-active
// account whose login is already disabled cannot use platform
// administration, so it must never count toward "there's still an admin
// left" when deciding whether a revoke or a disable would be the last one.
async function loadQualifyingPlatformAdminIds(client) {
  const result = await client.query(
    `select u.id
     from public.users u
     join public.user_global_roles g on g.user_id = u.id and g.role = 'platform_admin' and g.is_active = true
     where u.is_active = true
     order by u.id
     for update of u, g`,
  );
  return result.rows.map((row) => row.id);
}

// Enables/disables a login (users.is_active) without touching any role -
// global, club, team, or athlete FK. Never a hard delete. Shared by the
// legacy DELETE /users/:userId and the explicit PUT .../login-status.
//
// Ownership/scope follows the existing model unchanged: a platform admin can
// manage any account; anyone else only an account they created
// (created_by_user_id). Disabling always runs inside the shared advisory-
// locked transaction below, regardless of the target's platform-admin
// status - the target's real status is read fresh AFTER the lock is
// acquired, never trusted from a query run before this transaction opened.
// On top of the ownership/scope check:
//   - only a platform admin may disable a platform admin's login (their own
//     included), even if they technically created that account (a club
//     admin must never be able to lock out a platform admin);
//   - disabling the last remaining login-active + role-active platform
//     admin is rejected with 409 LAST_PLATFORM_ADMIN. This is checked
//     BEFORE the generic self-disable rule below, so a platform admin
//     disabling their own login gets the more specific 409 when they're the
//     last one, and the generic 400 otherwise;
//   - self-disable is otherwise always rejected, regardless of scope;
//   - the users.is_active update and the session deletion happen on the
//     same transaction client before commit, so a failure partway never
//     leaves a disabled account with live sessions or vice versa.
// Re-enabling a login (active === true) can never reduce the admin count,
// so it skips the shared lock entirely.
async function setUserLoginStatus(req, targetUserId, active) {
  const target = await query(`select id, created_by_user_id from public.users where id = $1 limit 1`, [targetUserId]);
  if (!target.rows[0]) return { status: 404, body: { error: "User not found or outside your access." } };

  const actorIsPlatformAdmin = isPlatformAdministrator(req.authz);
  const ownsTarget = String(target.rows[0].created_by_user_id) === String(req.user.id);
  if (!actorIsPlatformAdmin && !ownsTarget) {
    return { status: 404, body: { error: "User not found or outside your access." } };
  }

  if (!active) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      // Lock order (roles R2 contract, section 4.3.1): every advisory lock
      // first (platform headcount, then each affected club's headcount in
      // club id order), then the users rows of the whole union in ONE
      // statement in id order, then only the role rows the decision counts.
      // See lockLoginDisableRows below.
      await lockPlatformAdminHeadcount(client);
      const targetPlatformAdminRow = await client.query(
        `select 1 from public.user_global_roles where user_id = $1 and role = 'platform_admin' and is_active = true limit 1`,
        [targetUserId],
      );
      const targetIsPlatformAdmin = Boolean(targetPlatformAdminRow.rows[0]);
      if (targetIsPlatformAdmin && !actorIsPlatformAdmin) {
        await client.query("rollback");
        return { status: 403, body: { error: "Only a platform admin can manage a platform admin account." } };
      }
      const clubIds = await lockClubAdminHeadcountsOfUser(client, targetUserId);
      const qualifying = await lockLoginDisableRows(client, { includePlatformAdmins: targetIsPlatformAdmin, clubIds });
      if (targetIsPlatformAdmin) {
        const qualifyingIds = qualifying.platformAdminIds;
        const targetQualifies = qualifyingIds.some((id) => String(id) === String(targetUserId));
        if (targetQualifies && qualifyingIds.length <= 1) {
          await client.query("rollback");
          return { status: 409, body: { error: "LAST_PLATFORM_ADMIN" } };
        }
      }
      const blockedClubId = findClubAdminLastAdminBlock(clubIds, qualifying.clubAdminIdsByClub, targetUserId);
      if (blockedClubId) {
        await client.query("rollback");
        return { status: 409, body: { error: "LAST_CLUB_ADMIN" } };
      }
      if (String(targetUserId) === String(req.user.id)) {
        await client.query("rollback");
        return { status: 400, body: { error: "You cannot disable your own account." } };
      }
      const updated = await client.query(
        `update public.users set is_active = false, updated_at = now() where id = $1 returning id, is_active`,
        [targetUserId],
      );
      await client.query(`delete from public.auth_sessions where user_id = $1`, [targetUserId]);
      await client.query("commit");
      return { status: 200, body: { ok: true, active: updated.rows[0].is_active, disabled: true } };
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  // Re-enabling: no admin-count risk, so no shared lock - still confirm only
  // a platform admin may flip a platform admin's login back on.
  const targetPlatformAdminRow = await query(
    `select 1 from public.user_global_roles where user_id = $1 and role = 'platform_admin' and is_active = true limit 1`,
    [targetUserId],
  );
  if (targetPlatformAdminRow.rows[0] && !actorIsPlatformAdmin) {
    return { status: 403, body: { error: "Only a platform admin can manage a platform admin account." } };
  }
  const updated = await query(
    `update public.users set is_active = true, updated_at = now() where id = $1 returning id, is_active`,
    [targetUserId],
  );
  return { status: 200, body: { ok: true, active: updated.rows[0].is_active, disabled: false } };
}

// --- Platform-admin-initiated verified login-email change
// (security/verified-email-change) ---
// Lets a platform admin start a login-email change for ANY account,
// including an athlete-only account that never appears in this Users list
// (no staff role of any kind) - the whole reason this lives in
// organization.js rather than requiring the target to self-serve. Every
// endpoint below is gated on can(req.authz, "accounts.manage", GLOBAL_SCOPE),
// which only a platform admin passes (permissions.js) - a real,
// active public.user_global_roles row, never role_hint - matching every
// other platform-admin-only action in this file. The admin never sets or
// even sees the account's password here; only the target address's own
// inbox can complete the change, via the exact same public confirm
// endpoint (POST /api/auth/email-changes/:token/confirm) the self-service
// flow uses. users.email is never written by any of these three endpoints -
// only the confirm endpoint ever writes it.
router.post("/users/:userId/email-change/request", async (req, res, next) => {
  try {
    if (!can(req.authz, "accounts.manage", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only a platform admin can start a login-email change for another account." });
    const targetUserId = req.params.userId;
    const newEmail = String(req.body?.newEmail || "").trim().toLowerCase();
    if (!newEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) return res.status(400).json({ error: "INVALID_EMAIL" });

    const target = await query(`select id, email, display_name, full_name from public.users where id = $1 limit 1`, [targetUserId]);
    const targetUser = target.rows[0];
    if (!targetUser) return res.status(404).json({ error: "User not found." });
    if (newEmail === String(targetUser.email).toLowerCase()) return res.status(400).json({ error: "EMAIL_UNCHANGED" });

    const client = await pool.connect();
    let rawToken;
    let tokenId;
    let expiresAt;
    try {
      await client.query("begin");
      const exec = (text, params) => client.query(text, params);
      await lockAccountEmailChangeActions(exec, targetUserId);
      const existingOwner = await client.query(`select id from public.users where lower(email) = $1 limit 1`, [newEmail]);
      if (existingOwner.rows[0]) {
        await client.query("rollback");
        return res.status(409).json({ error: "EMAIL_ALREADY_IN_USE" });
      }
      // Audited: requested_by_user_id records the acting admin, not the
      // account owner - see request_source='platform_admin' below and
      // migrations/20260811_account_email_change.sql's own column comment.
      const issued = await issueAccountEmailChangeToken(exec, {
        userId: targetUserId,
        newEmail,
        requestedByUserId: req.user.id,
        requestSource: "platform_admin",
      });
      rawToken = issued.rawToken;
      tokenId = issued.tokenId;
      expiresAt = issued.expiresAt;
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    return await sendAdminEmailChangeVerificationAndRespond(req, res, {
      to: newEmail,
      recipientName: targetUser.display_name || targetUser.full_name || "",
      expiresAt,
      tokenId,
      rawToken,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/users/:userId/email-change/resend", async (req, res, next) => {
  try {
    if (!can(req.authz, "accounts.manage", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only a platform admin can resend this link." });
    const targetUserId = req.params.userId;
    const client = await pool.connect();
    let rawToken;
    let tokenId;
    let expiresAt;
    let newEmail;
    let recipientName;
    try {
      await client.query("begin");
      const exec = (text, params) => client.query(text, params);
      await lockAccountEmailChangeActions(exec, targetUserId);
      const active = await loadActiveAccountEmailChangeRequest(exec, targetUserId);
      if (!active) {
        await client.query("commit");
        return res.status(404).json({ error: "NO_PENDING_EMAIL_CHANGE" });
      }
      const existingOwner = await client.query(`select id from public.users where lower(email) = $1 and id != $2 limit 1`, [active.new_email, targetUserId]);
      if (existingOwner.rows[0]) {
        await client.query("commit");
        return res.status(409).json({ error: "EMAIL_ALREADY_IN_USE" });
      }
      const lastSentAt = await loadLastAccountEmailChangeTokenSentAt(exec, targetUserId);
      if (accountEmailChangeResendTooSoon(lastSentAt)) {
        await client.query("commit");
        return res.status(429).json({ error: "RESEND_TOO_SOON" });
      }
      const issued = await issueAccountEmailChangeToken(exec, {
        userId: targetUserId,
        newEmail: active.new_email,
        requestedByUserId: active.requested_by_user_id,
        requestSource: active.request_source,
      });
      rawToken = issued.rawToken;
      tokenId = issued.tokenId;
      expiresAt = issued.expiresAt;
      newEmail = active.new_email;
      const nameResult = await client.query(`select display_name, full_name from public.users where id = $1`, [targetUserId]);
      recipientName = nameResult.rows[0]?.display_name || nameResult.rows[0]?.full_name || "";
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    return await sendAdminEmailChangeVerificationAndRespond(req, res, { to: newEmail, recipientName, expiresAt, tokenId, rawToken });
  } catch (error) {
    next(error);
  }
});

router.post("/users/:userId/email-change/cancel", async (req, res, next) => {
  try {
    if (!can(req.authz, "accounts.manage", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only a platform admin can cancel this request." });
    const targetUserId = req.params.userId;
    const client = await pool.connect();
    try {
      await client.query("begin");
      const exec = (text, params) => client.query(text, params);
      await lockAccountEmailChangeActions(exec, targetUserId);
      await revokeActiveAccountEmailChangeTokens(exec, targetUserId);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Platform-admin-only account detail for the athlete-only "Account" card in
// Settings -> Athletes (security/verified-email-change) - the ONLY place in
// this file that ever returns a user's real login email to the client.
// Deliberately a separate, narrowly-scoped endpoint rather than adding
// u.email to loadManagedAthletes' shared query below: that query's JSON
// payload is read by every viewer of the Athletes list (coaches, club/team
// admins included), and a login email must never be visible to any of
// them - only a platform admin, and only through this one call, gated the
// same way as every other platform-admin-only endpoint in this file.
router.get("/users/:userId/account", async (req, res, next) => {
  try {
    if (!can(req.authz, "accounts.manage", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only a platform admin can view this." });
    const result = await query(`select id, email, is_active from public.users where id = $1 limit 1`, [req.params.userId]);
    const user = result.rows[0];
    if (!user) return res.status(404).json({ error: "User not found." });
    const pending = await loadActiveAccountEmailChangeRequest(query, user.id);
    res.json({
      email: user.email,
      loginActive: user.is_active,
      pendingEmailChange: pending
        ? { newEmail: pending.new_email, expiresAt: pending.expires_at, requestSource: pending.request_source }
        : null,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/users/:userId/email-change/status", async (req, res, next) => {
  try {
    if (!can(req.authz, "accounts.manage", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only a platform admin can view this." });
    const active = await loadActiveAccountEmailChangeRequest(query, req.params.userId);
    if (!active) return res.json({ pending: false });
    res.json({
      pending: true,
      newEmail: active.new_email,
      expiresAt: active.expires_at,
      requestSource: active.request_source,
    });
  } catch (error) {
    next(error);
  }
});

// Same content/dispatch as the self-service flow's own helper in
// backend/src/routes/auth.js - duplicated rather than imported across route
// files (matching this codebase's existing convention of not sharing route-
// level helpers between auth.js and organization.js) since the two callers
// differ only in how they authorize and where the row they read
// display_name/full_name from comes from.
async function sendAdminEmailChangeVerificationAndRespond(req, res, { to, recipientName, expiresAt, tokenId, rawToken }) {
  const confirmUrl = `${resolveAppOrigin(req)}/confirm-email-change?token=${encodeURIComponent(rawToken)}`;
  try {
    await sendAccountEmailChangeVerification({ to, verificationUrl: confirmUrl, recipientName, expiresAt });
    await markAccountEmailChangeTokenSent(query, tokenId);
  } catch (emailError) {
    console.error("Failed to send admin-initiated email-change verification:", emailError instanceof EmailConfigError || emailError instanceof EmailSendError ? emailError.message : "unexpected error");
    return res.status(502).json({ error: "EMAIL_SEND_FAILED" });
  }
  const responseBody = { ok: true, newEmail: to, expiresAt };
  if (!isProduction) responseBody.devEmailChangeToken = rawToken;
  return res.json(responseBody);
}

// Lets a platform admin trigger the existing self-service password-reset
// flow on an account's behalf, without ever setting or seeing a password
// themselves - reuses the exact same public.password_reset_tokens
// issuance/lock/throttle helpers POST /api/auth/password/forgot uses, just
// with the target resolved by id (an authenticated admin action) instead of
// by a publicly-submitted email (which stays deliberately response-timing-
// generic; this endpoint is authenticated and gated, so it can afford to
// return a specific NO_LOGIN error instead).
router.post("/users/:userId/password-reset/send", async (req, res, next) => {
  try {
    if (!can(req.authz, "accounts.manage", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only a platform admin can send a password reset link." });
    const targetUserId = req.params.userId;
    const target = await query(`select id, email, is_active, display_name, full_name from public.users where id = $1 limit 1`, [targetUserId]);
    const targetUser = target.rows[0];
    if (!targetUser) return res.status(404).json({ error: "User not found." });
    if (!targetUser.is_active) return res.status(409).json({ error: "NO_LOGIN" });

    const client = await pool.connect();
    let rawToken;
    let tokenId;
    let expiresAt;
    try {
      await client.query("begin");
      const exec = (text, params) => client.query(text, params);
      await lockPasswordResetActions(exec, targetUserId);
      const issued = await issuePasswordResetToken(exec, targetUserId);
      rawToken = issued.rawToken;
      tokenId = issued.tokenId;
      expiresAt = issued.expiresAt;
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    const resetUrl = `${resolveAppOrigin(req)}/reset-password?token=${encodeURIComponent(rawToken)}`;
    try {
      await sendPasswordResetEmail({ to: targetUser.email, resetUrl, recipientName: targetUser.display_name || targetUser.full_name || "", expiresAt });
      await query(`update public.password_reset_tokens set sent_at = now(), updated_at = now() where id = $1`, [tokenId]);
    } catch (emailError) {
      console.error("Failed to send admin-triggered password reset:", emailError instanceof EmailConfigError || emailError instanceof EmailSendError ? emailError.message : "unexpected error");
      return res.status(502).json({ error: "EMAIL_SEND_FAILED" });
    }
    const responseBody = { ok: true };
    if (!isProduction) responseBody.devResetToken = rawToken;
    res.json(responseBody);
  } catch (error) {
    next(error);
  }
});

// Allowed global roles - a "platform-wide" concept, structurally independent
// of any club/team scope and of role_hint. Only an active platform_admin
// from req.authz (real user_global_roles row, never role_hint) may grant or
// revoke either one, including for their own account.
const GLOBAL_ROLES = new Set(["platform_admin", "independent_coach"]);

router.put("/users/:userId/global-roles/:role", async (req, res, next) => {
  try {
    if (!can(req.authz, "platform.admin", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only a platform admin can grant global roles." });
    const role = clean(req.params.role);
    if (!GLOBAL_ROLES.has(role)) return res.status(400).json({ error: "Unknown global role." });
    const targetUserId = clean(req.params.userId);

    const client = await pool.connect();
    try {
      await client.query("begin");
      const target = await client.query(`select id from public.users where id = $1 limit 1`, [targetUserId]);
      if (!target.rows[0]) {
        await client.query("rollback");
        return res.status(404).json({ error: "User not found." });
      }
      // Idempotent grant/reactivate: never touches role_hint, users.is_active,
      // or any athlete/club/team role. Reactivating an existing (revoked) row
      // always clears its revoke audit fields - a role that's active again
      // has no "revoked by/at" to show.
      await client.query(
        `insert into public.user_global_roles (user_id, role, is_active, granted_by_user_id, revoked_at, revoked_by_user_id)
         values ($1, $2, true, $3, null, null)
         on conflict (user_id, role) do update
           set is_active = true,
               granted_by_user_id = excluded.granted_by_user_id,
               revoked_at = null,
               revoked_by_user_id = null,
               updated_at = now()`,
        [targetUserId, role, req.user.id],
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({ ok: true, globalRoles: await loadGlobalRoles(targetUserId) });
  } catch (error) {
    next(error);
  }
});

router.delete("/users/:userId/global-roles/:role", async (req, res, next) => {
  try {
    if (!can(req.authz, "platform.admin", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only a platform admin can revoke global roles." });
    const role = clean(req.params.role);
    if (!GLOBAL_ROLES.has(role)) return res.status(400).json({ error: "Unknown global role." });
    const targetUserId = clean(req.params.userId);
    const target = await query(`select id from public.users where id = $1 limit 1`, [targetUserId]);
    if (!target.rows[0]) return res.status(404).json({ error: "User not found." });

    const client = await pool.connect();
    try {
      await client.query("begin");
      if (role === "platform_admin") {
        // The same shared advisory lock the disable-login path takes, then a
        // fresh (login-active AND role-active) qualifying-count read - see
        // lockPlatformAdminHeadcount/loadQualifyingPlatformAdminIds. (The
        // disable-login path reads its own qualifying sets in
        // lockLoginDisableRows, after every advisory lock it takes.)
        await lockPlatformAdminHeadcount(client);
        const qualifyingIds = await loadQualifyingPlatformAdminIds(client);
        const targetQualifies = qualifyingIds.some((id) => String(id) === String(targetUserId));
        if (targetQualifies && qualifyingIds.length <= 1) {
          await client.query("rollback");
          return res.status(409).json({ error: "LAST_PLATFORM_ADMIN" });
        }
      }
      // Idempotent: if there's no active row for this (user, role) - already
      // revoked, or never granted - this affects zero rows and the request
      // still succeeds, returning the current (unchanged) role state.
      await client.query(
        `update public.user_global_roles
         set is_active = false, revoked_at = now(), revoked_by_user_id = $1, updated_at = now()
         where user_id = $2 and role = $3 and is_active = true`,
        [req.user.id, targetUserId, role],
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({ ok: true, globalRoles: await loadGlobalRoles(targetUserId) });
  } catch (error) {
    next(error);
  }
});

async function loadGlobalRoles(userId) {
  const result = await query(
    `select role, is_active as "isActive", granted_by_user_id as "grantedByUserId",
            revoked_at as "revokedAt", revoked_by_user_id as "revokedByUserId",
            created_at as "createdAt", updated_at as "updatedAt"
     from public.user_global_roles
     where user_id = $1
     order by role`,
    [userId],
  );
  return result.rows;
}

router.post("/clubs", async (req, res, next) => {
  let client;
  try {
    if (!can(req.authz, "platform.admin", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only platform admin can create clubs." });
    const name = clean(req.body?.name);
    if (!name) return res.status(400).json({ error: "Club name is required." });
    client = await pool.connect();
    await client.query("begin");
    const result = await client.query(
      `insert into public.clubs (name, short_name, logo_url, city, country, is_active)
       values ($1, $2, $3, $4, $5, true)
       returning id, name, short_name, logo_url, city, country`,
      [name, clean(req.body?.shortName), clean(req.body?.logoUrl), clean(req.body?.city), clean(req.body?.country)],
    );
    // The club's copy of the calendar's default event types (migration v49,
    // docs/ai/central-calendar-k2a-plan.md section 6): seeded once, here, in
    // the same transaction as the club — never on read.
    await client.query(`select calendar.seed_club_event_types($1)`, [result.rows[0].id]);
    await client.query("commit");
    res.status(201).json({ club: result.rows[0] });
  } catch (error) {
    if (client) await client.query("rollback").catch(() => {});
    next(error);
  } finally {
    client?.release();
  }
});

router.put("/clubs/:clubId", async (req, res, next) => {
  try {
    if (!can(req.authz, "org.club.edit", clubScope(req.params.clubId))) return res.status(403).json({ error: "Club is outside your access." });
    const name = clean(req.body?.name);
    if (!name) return res.status(400).json({ error: "Club name is required." });
    const result = await query(
      `update public.clubs
       set name = $2, short_name = $3, logo_url = $4, city = $5, country = $6, updated_at = now()
       where id = $1
       returning id, name, short_name, logo_url, city, country`,
      [req.params.clubId, name, clean(req.body?.shortName), clean(req.body?.logoUrl), clean(req.body?.city), clean(req.body?.country)],
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Club not found." });
    res.json({ club: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

router.delete("/clubs/:clubId", async (req, res, next) => {
  try {
    if (!can(req.authz, "platform.admin", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only platform admin can delete clubs." });
    const result = await query(
      `update public.clubs set is_active = false, updated_at = now() where id = $1 returning id`,
      [req.params.clubId],
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Club not found." });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post("/teams", async (req, res, next) => {
  let name;
  let clubId;
  try {
    if (!(isPlatformAdministrator(req.authz) || req.authz.clubRoles.length > 0)) return res.status(403).json({ error: "Only club admin can create teams." });
    name = clean(req.body?.name);
    clubId = clean(req.body?.clubId);
    if (!name) return res.status(400).json({ error: "Team name is required." });
    if (!clubId) return res.status(400).json({ error: "Club is required." });
    if (!can(req.authz, "org.teams.manage", clubScope(clubId))) return res.status(403).json({ error: "Club is outside your access." });
    const result = await query(
      `insert into public.teams (club_id, name, short_name, logo_url, is_active)
       values ($1, $2, $3, $4, true)
       returning id, club_id, name, short_name, logo_url`,
      [clubId, name, clean(req.body?.shortName), clean(req.body?.logoUrl)],
    );
    res.status(201).json({ team: result.rows[0] });
  } catch (error) {
    try {
      const taken = await teamNameTaken(error, clubId, name);
      if (taken) return res.status(409).json(taken);
    } catch {}
    next(error);
  }
});

// D44 (the owner, 2026-11-02): a team's name is unique in its club, archived
// teams included (teams_club_name_unique, the legacy schema). A clash is a 409
// that says whether the other team is archived — then the club restores it
// instead — and, only then, its id. Both writers decide the club's right
// before the write, so the id reaches only someone who manages that club. Any
// unique violation of a team write is the name (the other keys are the
// generated id), confirmed by reading the team that holds the name.
async function teamNameTaken(error, clubId, name, exceptTeamId = null) {
  if (error?.code !== "23505" || !clubId || !name) return null;
  const other = (await query(
    `select id, coalesce(is_active, true) as active from public.teams
      where club_id = $1 and name = $2 and ($3::uuid is null or id <> $3::uuid) limit 1`,
    [clubId, name, exceptTeamId],
  )).rows[0];
  if (!other) return null;
  return other.active
    ? { error: "team_name_taken", archived: false, message: "A team with this name already exists in this club." }
    : { error: "team_name_taken", archived: true, teamId: String(other.id), message: "An archived team with this name exists in this club — restore it instead." };
}

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEAM_ARCHIVED = Object.freeze({ error: "team_archived", message: "The team is archived. Restore the team first." });
const MEMBERSHIP_BUSY = Object.freeze({ error: "try_again", message: "The team or the athlete is being changed right now. Nothing was changed; try again in a moment." });

// D45: the refusals a membership write answers as such, from any of its steps:
// an archived team (TEAM_ARCHIVED, from a pre-check or requireActiveTeam) and a
// deadlock or a bounded lock wait (the transaction rolled back, nothing
// written). True when the answer was sent.
function answerMembershipRefusal(res, error) {
  if (error?.code === TEAM_ARCHIVED.error) {
    res.status(409).json(TEAM_ARCHIVED);
    return true;
  }
  if (error?.code === "40P01" || error?.code === "55P03") {
    res.status(409).json(MEMBERSHIP_BUSY);
    return true;
  }
  return false;
}

// D43 (the owner, 2026-11-02): a team's club is fixed after creation — teams
// never move between clubs (athletes do, through their memberships). The edit
// keeps the stored club and never writes club_id: a `clubId` equal to it is
// accepted as before (and may be left out, the edit form no longer sends it),
// another one is a 409 and nothing is written. The rights are those of today's
// edit of the same team (the team, then its own club), decided before the
// comparison, so a caller who may not edit the team learns nothing of its club.
router.put("/teams/:teamId", async (req, res, next) => {
  let name;
  let team;
  try {
    // Transitional (roles R1): "org.view" reproduces today's first gate, which the
    // team's own coach passes (and is then refused by the club check below). Once a
    // view-only role exists (R4) this gate becomes "resolve the team to its club,
    // then org.teams.manage"; a holder of org.view alone must never get further.
    if (!can(req.authz, "org.view", teamScope(req.params.teamId))) return res.status(403).json({ error: "Team is outside your access." });
    name = clean(req.body?.name);
    if (!name) return res.status(400).json({ error: "Team name is required." });
    // Only a platform admin gets here with an id that is not a UUID: it is no team.
    if (!UUID_TEXT.test(req.params.teamId)) return res.status(404).json({ error: "Team not found." });
    team = (await query(`select club_id, coalesce(is_active, true) as active from public.teams where id = $1`, [req.params.teamId])).rows[0];
    if (!team) return res.status(404).json({ error: "Team not found." });
    if (!can(req.authz, "org.teams.manage", clubScope(String(team.club_id)))) return res.status(403).json({ error: "Club is outside your access." });
    // D45: an archived team is restored first, then edited.
    if (!team.active) return res.status(409).json(TEAM_ARCHIVED);
    const clubId = clean(req.body?.clubId);
    if (clubId && clubId.toLowerCase() !== String(team.club_id).toLowerCase()) {
      return res.status(409).json({ error: "team_club_fixed", message: "A team's club cannot be changed." });
    }
    const result = await query(
      `update public.teams
       set name = $2, short_name = $3, logo_url = $4, updated_at = now()
       where id = $1 and coalesce(is_active, true)
       returning id, club_id, name, short_name, logo_url`,
      [req.params.teamId, name, clean(req.body?.shortName), clean(req.body?.logoUrl)],
    );
    // Nothing updated: the team was archived (or removed) after the read above.
    if (!result.rows[0]) {
      const now = (await query(`select 1 from public.teams where id = $1`, [req.params.teamId])).rows[0];
      return now ? res.status(409).json(TEAM_ARCHIVED) : res.status(404).json({ error: "Team not found." });
    }
    res.json({ team: result.rows[0] });
  } catch (error) {
    try {
      const taken = team ? await teamNameTaken(error, String(team.club_id), name, req.params.teamId) : null;
      if (taken) return res.status(409).json(taken);
    } catch {}
    next(error);
  }
});

// D44 (the owner, 2026-11-02): a club may stop a team one season and bring it
// back the next. Restoring is the club's decision — its admin or a platform
// admin, never the team's coach (as assigning the coach role, authz.js). The
// team's club is read from the database, archived teams included: the
// request's authorization context lists archived teams too (managedTeamIds is
// not filtered on is_active) but holds no team's club. A team the caller may
// not restore answers as a foreign team does today; a team of an archived club
// is refused; an active team answers 200 as it is. Only the team row changes.
// Since D45 the archive ended every team membership, so the team comes back
// without athletes (a new season adds new memberships); its coaches' roles are
// kept, and its GPEXE identities, dropped at the archive, are loaded again on
// demand.
router.put("/teams/:teamId/restore", async (req, res, next) => {
  try {
    const teamId = clean(req.params.teamId);
    const row = UUID_TEXT.test(teamId || "") ? (await query(
      `select id, club_id from public.teams where id = $1`,
      [teamId],
    )).rows[0] : null;
    if (!row) {
      return can(req.authz, "platform.admin", GLOBAL_SCOPE)
        ? res.status(404).json({ error: "Team not found." })
        : res.status(403).json({ error: "Team is outside your access." });
    }
    if (!row.club_id || !can(req.authz, "org.teams.manage", clubScope(String(row.club_id)))) return res.status(403).json({ error: "Team is outside your access." });
    // One statement restores the team, and only while it is still in the club
    // whose right was checked and that club is active: a club archived after the
    // read above never gets an active team back.
    const result = await query(
      `update public.teams t set is_active = true, updated_at = now()
         from public.clubs c
        where t.id = $1 and t.club_id = $2 and c.id = t.club_id
          and coalesce(c.is_active, true) and not coalesce(t.is_active, true)
        returning t.id, t.club_id, t.name, t.short_name, t.logo_url`,
      [teamId, row.club_id],
    );
    if (result.rows[0]) return res.json({ team: result.rows[0], restored: true });
    // Nothing restored: answered from the team's state now.
    const current = (await query(
      `select t.id, t.club_id, t.name, t.short_name, t.logo_url,
              coalesce(t.is_active, true) as active, coalesce(c.is_active, true) as club_active
         from public.teams t left join public.clubs c on c.id = t.club_id
        where t.id = $1`,
      [teamId],
    )).rows[0];
    if (current && String(current.club_id) === String(row.club_id)) {
      const { active, club_active: clubActive, ...team } = current;
      if (active) return res.json({ team, restored: false });
      if (!clubActive) return res.status(409).json({ error: "club_archived", message: "The team's club is archived, so the team can't be restored." });
    }
    res.status(409).json({ error: "team_changed", message: "The team changed meanwhile. Reload and try again." });
  } catch (error) {
    next(error);
  }
});

// D45 (the owner, 2026-11-02): only the club archives a team — its admin or a
// platform admin, never the team's coach (the right of a restore) — and the
// archive empties the team. In one transaction the team row is locked and
// archived, and every active team membership of the team is ended the way
// Remove from team ends one (archiveTeamMemberships). The athletes stay in the
// club (club memberships are not touched) and their history stays: the archived
// memberships and their closed periods, so the calendar and the roster show the
// team's earlier days and none after (membership on the day). The coaches'
// roles are kept. An archived team answers 200 as it is, with nothing written.
router.delete("/teams/:teamId", async (req, res, next) => {
  try {
    const teamId = clean(req.params.teamId);
    const row = UUID_TEXT.test(teamId || "") ? (await query(
      `select id, club_id from public.teams where id = $1`,
      [teamId],
    )).rows[0] : null;
    if (!row) {
      return can(req.authz, "platform.admin", GLOBAL_SCOPE)
        ? res.status(404).json({ error: "Team not found." })
        : res.status(403).json({ error: "Team is outside your access." });
    }
    if (!row.club_id || !can(req.authz, "org.teams.manage", clubScope(String(row.club_id)))) return res.status(403).json({ error: "Team is outside your access." });
    const client = await pool.connect();
    try {
      await client.query("begin");
      // The archive never waits without a bound: a team held by a membership
      // write or a stalled transaction is a 409 try_again, nothing written.
      await client.query("set local lock_timeout = '5s'");
      await client.query("set local statement_timeout = '15s'");
      // The lock a membership write's share lock waits for (lockActiveTeam), so
      // no member joins between the archive and the end of the memberships.
      const locked = (await client.query(
        `select t.club_id, coalesce(t.is_active, true) as active, coalesce(c.is_active, true) as club_active
           from public.teams t left join public.clubs c on c.id = t.club_id
          where t.id = $1
          for no key update of t`,
        [teamId],
      )).rows[0];
      if (!locked || String(locked.club_id) !== String(row.club_id)) {
        await client.query("rollback");
        return res.status(409).json({ error: "team_changed", message: "The team changed meanwhile. Reload and try again." });
      }
      if (!locked.active) {
        await client.query("rollback");
        return res.json({ ok: true, archived: false, membershipsArchived: 0 });
      }
      // As the restore: a team of an archived club stays as it is (no route
      // restores a club, so an archived team of it could never come back).
      if (!locked.club_active) {
        await client.query("rollback");
        return res.status(409).json({ error: "club_archived", message: "The team's club is archived." });
      }
      await client.query(`update public.teams set is_active = false, updated_at = now() where id = $1`, [teamId]);
      const ended = await archiveTeamMemberships(client, { teamId, wholeTeam: true, userId: req.user.id, reason: "team_archived" });
      await client.query("commit");
      res.json({ ok: true, archived: true, membershipsArchived: ended.length });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      // A bounded wait or a deadlock rolled everything back: nothing written.
      if (["55P03", "57014", "40P01"].includes(error?.code)) {
        return res.status(409).json({ error: "try_again", message: "The team is busy right now. Nothing was changed; try again in a moment." });
      }
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

router.post("/athletes", async (req, res, next) => {
  try {
    const fullName = clean(req.body?.fullName);
    const athleteId = clean(req.body?.athleteId);
    const { clubId, teamId } = await resolveAthleteClubTeam(req, clean(req.body?.clubId), clean(req.body?.teamId));
    if (!fullName) return res.status(400).json({ error: "Athlete name is required." });

    const generatedId = athleteId || await nextAthleteId();
    const { firstName, lastName } = splitName(fullName);
    const client = await pool.connect();
    try {
      await client.query("begin");
      const result = await client.query(
        `insert into public.athletes (
           athlete_id, source_external_id, first_name, last_name, full_name, display_name, image_url, created_by_user_id, club_id, team_id, is_active
         )
         values ($1, $2, $3, $4, $5, $5, $6, $7, $8, $9, true)
         returning id, athlete_id, source_external_id, full_name, display_name, image_url, club_id, team_id`,
        [generatedId, athleteId || generatedId, firstName, lastName, fullName, clean(req.body?.imageUrl), req.user.id, clubId, teamId],
      );
      await client.query(
        `insert into public.user_athletes (user_id, athlete_id, relationship_type, is_active)
         values ($1, $2, 'coach', true)
         on conflict do nothing`,
        [req.user.id, result.rows[0].id],
      );
      // The initial club/team assignment also becomes this athlete's first
      // active athlete_memberships row(s) - the new authoritative source for
      // club/team access (see ensureActiveMembership). All in one
      // transaction so a failure partway never leaves the athlete row
      // created without its matching membership/coach-link rows.
      // The one lock order (D45): the team, the club membership, the team
      // membership (the new athlete row is nobody else's yet).
      if (teamId) await requireActiveTeam(client, teamId);
      if (clubId) await ensureActiveMembership(client, result.rows[0].id, clubId, null, "club", req.user.id);
      if (teamId) await ensureActiveMembership(client, result.rows[0].id, clubId, teamId, "team", req.user.id);
      await client.query("commit");
      res.status(201).json({ athlete: result.rows[0] });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (answerMembershipRefusal(res, error)) return;
    next(error);
  }
});

router.put("/athletes/:athleteId", async (req, res, next) => {
  try {
    if (!(await canManageAthlete(req, req.params.athleteId))) return res.status(403).json({ error: "Athlete is outside your access." });
    const fullName = clean(req.body?.fullName);
    const athleteId = clean(req.body?.athleteId);
    const { clubId, teamId } = await resolveAthleteClubTeam(req, clean(req.body?.clubId), clean(req.body?.teamId));
    if (!fullName) return res.status(400).json({ error: "Athlete name is required." });
    // The athlete's exercise language (owner, 2026-11-03) is a setting of the
    // athlete's login: whoever may edit this profile may set it, after the same
    // check as every other field. A request without it leaves it as it is.
    const languageSent = Object.hasOwn(req.body || {}, "contentLanguage");
    if (languageSent && !isContentLanguage(req.body.contentLanguage)) return res.status(400).json({ error: CONTENT_LANGUAGE_REFUSED });
    const { firstName, lastName } = splitName(fullName);
    const client = await pool.connect();
    try {
      await client.query("begin");
      // The one lock order (D45): the team, the club membership, the team
      // membership, then the athlete row — the order of a team archive and of a
      // club-membership archive, so neither can wait on this edit in a cycle.
      // The athlete's login (its exercise language) comes last.
      if (!(await client.query(`select 1 from public.athletes where id = $1`, [req.params.athleteId])).rows[0]) {
        await client.query("rollback");
        return res.status(404).json({ error: "Athlete not found." });
      }
      if (teamId) await requireActiveTeam(client, teamId);
      // Editing the club/team fields here only ever ADDS an active
      // membership (an athlete may hold several at once) - it never
      // archives whatever was there before. Use the dedicated team/club
      // archive endpoints to end a specific membership.
      if (clubId) await ensureActiveMembership(client, req.params.athleteId, clubId, null, "club", req.user.id);
      if (teamId) await ensureActiveMembership(client, req.params.athleteId, clubId, teamId, "team", req.user.id);
      const expected = req.body?.expectedProfile;
      if (expected !== undefined) {
        const { rows: [current] } = await client.query(
          `select coalesce(display_name, full_name, concat_ws(' ', first_name, last_name), athlete_id) as "fullName",
                  coalesce(nullif(source_external_id, ''), athlete_id, '') as "athleteId", coalesce(image_url, '') as "imageUrl"
             from public.athletes where id = $1 for no key update`, [req.params.athleteId]);
        if (!current || Object.keys(current).some(key => current[key] !== expected?.[key])) {
          await client.query("rollback");
          return res.status(409).json({ error: "PROFILE_CHANGED", message: "Profile changed. Reopen this athlete before saving." });
        }
      }
      if (await athleteIdTaken(client,req.params.athleteId,athleteId)) {
        await client.query("rollback");
        return res.status(409).json({ error: "identifierUnavailable", message: "External ID unavailable." });
      }
      const result = await client.query(
        `update public.athletes
         set athlete_id = case when source_external_id is null or athlete_id = source_external_id
                               then coalesce(nullif($2, ''), athlete_id) else athlete_id end,
             source_external_id = coalesce(nullif($2, ''), source_external_id),
             first_name = $3,
             last_name = $4,
             full_name = $5,
             display_name = $5,
             image_url = $6,
             club_id = $7,
             team_id = $8
         where id = $1
         returning id, athlete_id, source_external_id, full_name, display_name, image_url, club_id, team_id`,
        [req.params.athleteId, athleteId, firstName, lastName, fullName, clean(req.body?.imageUrl), clubId, teamId],
      );
      if (!result.rows[0]) {
        await client.query("rollback");
        return res.status(404).json({ error: "Athlete not found." });
      }
      let contentLanguage = null;
      if (languageSent) {
        // A login that also holds coach or administrator access is refused
        // as the login switch refuses it (owner, 2026-11-03): its own
        // Account sets it. The athlete row is locked by the update above, so
        // its link to the login cannot change before the write below (the
        // login's roles are read unlocked, as the login switch reads them).
        const linked = (await client.query(`select user_id from public.athletes where id = $1`, [req.params.athleteId])).rows[0];
        if (linked?.user_id && await loginHasStaffCapability(linked.user_id)) {
          await client.query("rollback");
          return res.status(409).json({
            error: "MULTI_ROLE_ACCOUNT",
            message: "This user also has coach or administrator access. Their exercise language cannot be changed from the athlete profile; they set it in their own Account.",
          });
        }
        const login = await client.query(
          `update public.users u set content_language = $2, updated_at = now()
             from public.athletes a where a.id = $1 and u.id = a.user_id
           returning u.content_language`,
          [req.params.athleteId, req.body.contentLanguage],
        );
        if (!login.rows[0]) {
          await client.query("rollback");
          return res.status(400).json({ error: "This athlete has no login yet; the exercise language belongs to the login." });
        }
        contentLanguage = login.rows[0].content_language;
      }
      await client.query("commit");
      res.json({ athlete: contentLanguage ? { ...result.rows[0], content_language: contentLanguage } : result.rows[0] });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      if (athleteIdConflict(error)) return res.status(409).json({ error: "identifierUnavailable", message: "External ID unavailable." });
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (answerMembershipRefusal(res, error)) return;
    next(error);
  }
});

router.put("/athletes/:athleteId/library-access", async (req, res, next) => {
  try {
    if (!(await canManageAthlete(req, req.params.athleteId))) return res.status(403).json({ error: "Athlete is outside your access." });
    const access = await saveAthleteLibraryAccess(req.params.athleteId, req.user.id, req.body || {});
    res.json({ access });
  } catch (error) {
    next(error);
  }
});

router.put("/athlete-library-access/bulk", async (req, res, next) => {
  try {
    const athleteIds = Array.isArray(req.body?.athleteIds) ? req.body.athleteIds.map(clean).filter(Boolean) : [];
    if (!athleteIds.length) return res.status(400).json({ error: "Choose at least one athlete." });
    if (athleteIds.length > 200) return res.status(400).json({ error: "Too many athletes in one update." });

    const patch = req.body?.patch && typeof req.body.patch === "object" ? req.body.patch : {};
    const changed = [];
    for (const athleteId of athleteIds) {
      if (!(await canManageAthlete(req, athleteId))) return res.status(403).json({ error: "One or more athletes are outside your access." });
      changed.push(await saveAthleteLibraryAccess(athleteId, req.user.id, patch, { partial: true }));
    }
    res.json({ updated: changed });
  } catch (error) {
    next(error);
  }
});

router.post("/teams/:teamId/athletes", async (req, res, next) => {
  try {
    const teamId = clean(req.params.teamId);
    const athleteId = clean(req.body?.athleteId);
    if (!teamId || !athleteId) return res.status(400).json({ error: "Team and athlete are required." });
    if (!can(req.authz, "athletes.manage", teamScope(teamId))) return res.status(403).json({ error: "Team is outside your access." });
    // An id that is not a UUID answers as an unknown one, never as a database
    // error. The team's state comes before the athlete's right: whoever manages
    // the team may learn that it is archived (its coach included, whose
    // athletes left it with the archive).
    if (!UUID_TEXT.test(teamId)) return res.status(404).json({ error: "Team not found." });
    const team = await query(`select id, club_id, coalesce(is_active, true) as active from public.teams where id = $1 limit 1`, [teamId]);
    if (!team.rows[0]) return res.status(404).json({ error: "Team not found." });
    if (!team.rows[0].active) return res.status(409).json(TEAM_ARCHIVED);
    if (!UUID_TEXT.test(athleteId)) {
      return can(req.authz, "platform.admin", GLOBAL_SCOPE)
        ? res.status(404).json({ error: "Athlete not found." })
        : res.status(403).json({ error: "Athlete is outside your access." });
    }
    if (!(await canManageAthlete(req, athleteId))) return res.status(403).json({ error: "Athlete is outside your access." });
    const client = await pool.connect();
    try {
      await client.query("begin");
      // Adds an active membership rather than overwriting - an athlete may
      // already have other active club/team memberships, and this simply
      // adds one more (including a second team within the same club).
      // The one lock order (D45): the team, the club membership, the team
      // membership, the athlete. An archive that won the race leaves nothing
      // to join.
      await requireActiveTeam(client, teamId);
      await ensureActiveMembership(client, athleteId, team.rows[0].club_id, null, "club", req.user.id);
      await ensureActiveMembership(client, athleteId, team.rows[0].club_id, teamId, "team", req.user.id);
      const result = await client.query(
        `update public.athletes
         set club_id = $2, team_id = $3
         where id = $1
         returning id, athlete_id, source_external_id, full_name, display_name, image_url, club_id, team_id`,
        [athleteId, team.rows[0].club_id, teamId],
      );
      if (!result.rows[0]) {
        await client.query("rollback");
        return res.status(404).json({ error: "Athlete not found." });
      }
      await client.query("commit");
      res.json({ athlete: result.rows[0] });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (answerMembershipRefusal(res, error)) return;
    next(error);
  }
});

router.post("/athlete-invites", async (req, res, next) => {
  try {
    const athleteId = clean(req.body?.athleteId);
    const email = clean(req.body?.email).toLowerCase();
    const contextType = clean(req.body?.contextType);
    const contextId = req.body?.contextId != null ? clean(req.body.contextId) : null;
    if (!athleteId || !email) return res.status(400).json({ error: "Athlete and email are required." });
    if (!inviteContextShapeValid(contextType, contextId)) return res.status(400).json({ error: "UNSUPPORTED_INVITE_CONTEXT" });

    // Fast-fail pre-checks outside any transaction, purely so an obviously
    // unauthorized or already-linked call never pays for opening a
    // transaction/lock at all. Neither is the real enforcement point - both
    // are re-run fresh below, after the per-athlete lock is held, which is
    // what actually closes the races (see lockAthleteInviteActions).
    const permission = await canCreateInviteInContext(query, req, athleteId, contextType, contextId);
    if (!permission.ok) return res.status(permission.status).json({ error: permission.error });

    const athlete = await query(
      `select id, coalesce(display_name, full_name, athlete_id) as name
       from public.athletes where id = $1 and coalesce(is_active, true) limit 1`,
      [athleteId],
    );
    if (!athlete.rows[0]) return res.status(404).json({ error: "Athlete not found." });

    const client = await pool.connect();
    let invite;
    let token;
    try {
      await client.query("begin");
      const exec = (text, params) => client.query(text, params);
      // Same lock namespace/key that accept, link, and revoke all acquire
      // for this athlete_id before touching athletes.user_id or this
      // athlete's invite rows - see lockAthleteInviteActions. This is what
      // actually prevents a concurrent accept/link from linking the login
      // (or a concurrent revoke from resolving) while this request is
      // mid-decision.
      await lockAthleteInviteActions(exec, athleteId);
      // Re-check inside the lock: a concurrent accept/link could have
      // linked this athlete's login between the pre-check above and here.
      const recheck = await client.query(`select user_id from public.athletes where id = $1 for update`, [athleteId]);
      if (recheck.rows[0]?.user_id) {
        await client.query("rollback");
        return res.status(409).json({ error: "ATHLETE_ALREADY_HAS_LOGIN" });
      }
      // Re-run the exact same context/permission/membership check again,
      // now under the lock - membership or role could have been archived in
      // the window between the pre-check above and acquiring this lock.
      const lockedPermission = await canCreateInviteInContext(exec, req, athleteId, contextType, contextId);
      if (!lockedPermission.ok) {
        await client.query("rollback");
        return res.status(lockedPermission.status).json({ error: lockedPermission.error });
      }
      // Regenerating always revokes whatever open (not accepted, not
      // revoked) invite already exists for this exact (athlete, context) -
      // regardless of which email it was sent to - so there is only ever
      // one live link per athlete+context, matching the partial unique
      // index in the migration.
      await client.query(
        `update public.athlete_invites
         set revoked_at = now(), revoked_by_user_id = $1, revoke_reason = 'regenerated', updated_at = now()
         where athlete_id = $2 and context_type = $3 and coalesce(context_id::text, '') = coalesce($4::text, '')
           and accepted_at is null and revoked_at is null`,
        [req.user.id, athleteId, contextType, contextId],
      );
      token = crypto.randomBytes(32).toString("base64url");
      const tokenHash = hashInviteToken(token);
      const inserted = await client.query(
        `insert into public.athlete_invites (athlete_id, email, token_hash, invited_by_user_id, context_type, context_id, expires_at)
         values ($1, $2, $3, $4, $5, $6, now() + interval '7 days')
         returning id, athlete_id, email, expires_at, created_at, context_type, context_id`,
        [athleteId, email, tokenHash, req.user.id, contextType, contextId],
      );
      invite = inserted.rows[0];
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    const inviteUrl = `${appOrigin(req)}/invite?token=${encodeURIComponent(token)}`;
    const subject = encodeURIComponent("OptiMove athlete access");
    const body = encodeURIComponent(`Hi ${athlete.rows[0].name || ""},\n\nUse this link to activate your OptiMove athlete account:\n${inviteUrl}\n\nThis link expires in 7 days.`);
    res.status(201).json({
      invite: {
        id: invite.id,
        athleteId: invite.athlete_id,
        email: invite.email,
        expiresAt: invite.expires_at,
        createdAt: invite.created_at,
        contextType: invite.context_type,
        contextId: invite.context_id,
      },
      inviteUrl,
      mailtoUrl: `mailto:${encodeURIComponent(email)}?subject=${subject}&body=${body}`,
    });
  } catch (error) {
    next(error);
  }
});

router.delete("/athlete-invites/:inviteId", async (req, res, next) => {
  try {
    const inviteId = clean(req.params.inviteId);
    // Resolve athlete_id without any mutation, purely to have the lock key
    // before opening a transaction - if the invite doesn't exist at all,
    // there's nothing to lock or revoke.
    const resolved = await query(`select athlete_id from public.athlete_invites where id = $1 limit 1`, [inviteId]);
    if (!resolved.rows[0]) return res.status(404).json({ error: "Invite not found." });

    const client = await pool.connect();
    try {
      await client.query("begin");
      const exec = (text, params) => client.query(text, params);
      // Same per-athlete lock accept/link/generate all use - serializes this
      // revoke against a concurrent accept/link of the SAME token (or a
      // concurrent regenerate of a different open invite for this athlete).
      await lockAthleteInviteActions(exec, resolved.rows[0].athlete_id);

      const fresh = await client.query(
        `select id, athlete_id, context_type, context_id, invited_by_user_id, accepted_at, revoked_at
         from public.athlete_invites where id = $1 limit 1 for update`,
        [inviteId],
      );
      const invite = fresh.rows[0];
      if (!invite) {
        await client.query("rollback");
        return res.status(404).json({ error: "Invite not found." });
      }
      if (invite.accepted_at) {
        await client.query("rollback");
        return res.status(409).json({ error: "This invite has already been accepted." });
      }

      const permission = await canRevokeInvite(exec, req, invite);
      if (!permission.ok) {
        await client.query("rollback");
        return res.status(permission.status).json({ error: permission.error });
      }

      // Idempotent: revoking an already-revoked invite is a no-op success,
      // not an error - but the permission check above still ran first
      // against the fresh, locked row, so an unauthorized viewer never
      // learns whether it was already revoked.
      if (invite.revoked_at) {
        await client.query("commit");
        return res.json({ ok: true });
      }

      await client.query(
        `update public.athlete_invites
         set revoked_at = now(), revoked_by_user_id = $1, revoke_reason = 'revoked', updated_at = now()
         where id = $2 and accepted_at is null and revoked_at is null`,
        [req.user.id, inviteId],
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// --- Group athlete join links (feature/group-athlete-join-links) ---
// A SEPARATE system from the athlete-invites endpoints above - a join link
// targets a context (private_coach/club/team), not a pre-existing athlete
// profile, and many different people can submit a request against the same
// link. See backend/src/joinLinkContext.js for the shared permission
// matrix/lock.

router.post("/athlete-join-links", async (req, res, next) => {
  try {
    const contextType = clean(req.body?.contextType);
    const contextId = req.body?.contextId != null ? clean(req.body.contextId) : null;
    const label = clean(req.body?.label) || null;
    const expiresInDaysRaw = Number(req.body?.expiresInDays);
    const expiresInDays = Number.isFinite(expiresInDaysRaw) ? Math.trunc(expiresInDaysRaw) : NaN;
    if (!joinLinkContextShapeValid(contextType, contextId)) return res.status(400).json({ error: "UNSUPPORTED_JOIN_LINK_CONTEXT" });
    if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 30) {
      return res.status(400).json({ error: "Expiration must be between 1 and 30 days." });
    }
    let maxUses = null;
    const maxUsesRaw = req.body?.maxUses;
    if (maxUsesRaw !== null && maxUsesRaw !== undefined && maxUsesRaw !== "") {
      const parsed = Number(maxUsesRaw);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
        return res.status(400).json({ error: "Max uses must be a whole number between 1 and 500, or left empty for unlimited." });
      }
      maxUses = parsed;
    }
    if (contextType === "club" || contextType === "team") {
      const table = contextType === "club" ? "clubs" : "teams";
      const exists = await query(`select id from public.${table} where id = $1 and coalesce(is_active, true) limit 1`, [contextId]);
      if (!exists.rows[0]) return res.status(404).json({ error: contextType === "club" ? "Club not found." : "Team not found." });
    }
    const permission = canCreateJoinLinkInContext(req, contextType, contextId);
    if (!permission.ok) return res.status(permission.status).json({ error: permission.error });

    const token = crypto.randomBytes(32).toString("base64url");
    const tokenHash = hashInviteToken(token);
    const inserted = await query(
      `insert into public.athlete_join_links (token_hash, context_type, context_id, created_by_user_id, label, expires_at, max_uses)
       values ($1, $2, $3, $4, $5, now() + ($6 || ' days')::interval, $7)
       returning id, context_type, context_id, label, expires_at, max_uses, approved_uses, is_active, created_at`,
      [tokenHash, contextType, contextId, req.user.id, label, String(expiresInDays), maxUses],
    );
    const link = inserted.rows[0];
    res.status(201).json({
      link: {
        id: link.id,
        contextType: link.context_type,
        contextId: link.context_id,
        label: link.label,
        expiresAt: link.expires_at,
        maxUses: link.max_uses,
        approvedUses: link.approved_uses,
        pendingCount: 0,
        status: joinLinkStatus(link),
        createdAt: link.created_at,
      },
      joinUrl: `${appOrigin(req)}/join?token=${encodeURIComponent(token)}`,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/athlete-join-links", async (req, res, next) => {
  try {
    const { workspace: activeWorkspace } = await resolveActiveWorkspace(req.user.id, req.authz);
    const links = await loadJoinLinksForWorkspace(req, activeWorkspace);
    res.json({ links });
  } catch (error) {
    next(error);
  }
});

router.delete("/athlete-join-links/:linkId", async (req, res, next) => {
  try {
    const linkId = clean(req.params.linkId);
    // Resolve without mutation, purely to have the lock key - if the link
    // doesn't exist at all, there's nothing to lock or revoke.
    const resolved = await query(`select id from public.athlete_join_links where id = $1 limit 1`, [linkId]);
    if (!resolved.rows[0]) return res.status(404).json({ error: "Join link not found." });

    const client = await pool.connect();
    try {
      await client.query("begin");
      const exec = (text, params) => client.query(text, params);
      await lockJoinLinkActions(exec, linkId);

      const fresh = await client.query(
        `select id, context_type, context_id, created_by_user_id, is_active, revoked_at
         from public.athlete_join_links where id = $1 limit 1 for update`,
        [linkId],
      );
      const link = fresh.rows[0];
      if (!link) {
        await client.query("rollback");
        return res.status(404).json({ error: "Join link not found." });
      }
      const permission = canManageJoinLink(req, link);
      if (!permission.ok) {
        await client.query("rollback");
        return res.status(permission.status).json({ error: permission.error });
      }

      // Idempotent - revoking an already-revoked link is a no-op success.
      if (!link.is_active || link.revoked_at) {
        await client.query("commit");
        return res.json({ ok: true });
      }

      await client.query(
        `update public.athlete_join_links set is_active = false, revoked_at = now(), revoked_by_user_id = $1, updated_at = now() where id = $2`,
        [req.user.id, linkId],
      );
      // Revoking auto-cancels this link's still-open applications (pending or
      // requires_login) and clears their password hashes - none of them can
      // ever be reviewed/approved once the link itself is dead, so leaving
      // them open would just be stale, misleading state (and a lingering
      // password hash with nowhere safe to go). Already-approved/rejected/
      // cancelled applications are untouched - they stay as audit history.
      await client.query(
        `update public.athlete_join_applications
         set status = 'cancelled', password_hash = null, reviewed_at = now(), reviewed_by_user_id = $1, updated_at = now()
         where join_link_id = $2 and status in ('pending', 'requires_login')`,
        [req.user.id, linkId],
      );
      // Any still-active email-verification token for one of those
      // just-cancelled applications would otherwise remain a live, clickable
      // link to nowhere-useful indefinitely.
      await revokeActiveEmailVerificationTokensForJoinLink(exec, linkId);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post("/athlete-join-links/:linkId/regenerate", async (req, res, next) => {
  try {
    const linkId = clean(req.params.linkId);
    const resolved = await query(`select id from public.athlete_join_links where id = $1 limit 1`, [linkId]);
    if (!resolved.rows[0]) return res.status(404).json({ error: "Join link not found." });

    const client = await pool.connect();
    let link;
    let token;
    try {
      await client.query("begin");
      const exec = (text, params) => client.query(text, params);
      await lockJoinLinkActions(exec, linkId);

      const fresh = await client.query(
        `select id, context_type, context_id, created_by_user_id, is_active, revoked_at
         from public.athlete_join_links where id = $1 limit 1 for update`,
        [linkId],
      );
      const current = fresh.rows[0];
      if (!current) {
        await client.query("rollback");
        return res.status(404).json({ error: "Join link not found." });
      }
      const permission = canManageJoinLink(req, current);
      if (!permission.ok) {
        await client.query("rollback");
        return res.status(permission.status).json({ error: permission.error });
      }
      if (!current.is_active || current.revoked_at) {
        await client.query("rollback");
        return res.status(409).json({ error: "This join link has been revoked. Create a new one instead." });
      }

      // Regenerating changes the SAME row's token in place (unlike an
      // athlete-invite regenerate, which revokes an old row and inserts a
      // new one) - a join link is a persistent context-level entity, and its
      // id is what every already-submitted application (join_link_id) points
      // at, so those must never be disturbed by this.
      token = crypto.randomBytes(32).toString("base64url");
      const tokenHash = hashInviteToken(token);
      const updated = await client.query(
        `update public.athlete_join_links set token_hash = $2, updated_at = now() where id = $1
         returning id, context_type, context_id, label, expires_at, max_uses, approved_uses, is_active, created_at`,
        [linkId, tokenHash],
      );
      link = updated.rows[0];
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({
      link: {
        id: link.id,
        contextType: link.context_type,
        contextId: link.context_id,
        label: link.label,
        expiresAt: link.expires_at,
        maxUses: link.max_uses,
        approvedUses: link.approved_uses,
        status: joinLinkStatus(link),
        createdAt: link.created_at,
      },
      joinUrl: `${appOrigin(req)}/join?token=${encodeURIComponent(token)}`,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/athlete-join-applications/:applicationId/approve", async (req, res, next) => {
  try {
    const applicationId = clean(req.params.applicationId);
    const resolved = await query(`select join_link_id from public.athlete_join_applications where id = $1 limit 1`, [applicationId]);
    if (!resolved.rows[0]) return res.status(404).json({ error: "Request not found." });

    const client = await pool.connect();
    try {
      await client.query("begin");
      const exec = (text, params) => client.query(text, params);
      // Same per-join-link lock regenerate/revoke/apply all acquire - this is
      // what actually prevents two concurrent approvals of two different
      // pending applications on the SAME link from both squeezing past the
      // max_uses check, and what makes "two parallel approvals of the SAME
      // application create only one account" hold (the loser sees status is
      // no longer 'pending' once it gets the lock).
      await lockJoinLinkActions(exec, resolved.rows[0].join_link_id);

      const linkResult = await client.query(
        `select id, context_type, context_id, created_by_user_id, is_active, revoked_at, expires_at, max_uses, approved_uses
         from public.athlete_join_links where id = $1 limit 1 for update`,
        [resolved.rows[0].join_link_id],
      );
      const link = linkResult.rows[0];
      if (!link) {
        await client.query("rollback");
        return res.status(404).json({ error: "Join link not found." });
      }
      const permission = canReviewJoinApplication(req, link);
      if (!permission.ok) {
        await client.query("rollback");
        return res.status(permission.status).json({ error: permission.error });
      }

      // Opportunistic cleanup, same as the read-list loader (see
      // sweepUnusableJoinLink/loadJoinLinksForWorkspace) - if the link has
      // expired, been revoked, or its context (archived club/team, or a
      // private coach who lost the role) is no longer real, this closes THIS
      // application (and any siblings) as 'cancelled' with its password hash
      // cleared before the status check below ever runs. A healthy, still-
      // usable link is untouched (closeUnusableJoinLinkApplications no-ops).
      // From here on, every early exit COMMITS rather than rolls back -
      // this cleanup is a real mutation that must survive even when the
      // approve attempt itself goes on to fail for an unrelated reason
      // (already reviewed, full) - rolling it back would silently undo the
      // exact fix this is here for.
      await closeUnusableJoinLinkApplications(exec, link);

      const appResult = await client.query(
        `select id, join_link_id, applicant_user_id, email, first_name, last_name, display_name, password_hash, status, email_verified_at
         from public.athlete_join_applications where id = $1 limit 1 for update`,
        [applicationId],
      );
      const application = appResult.rows[0];
      if (!application || String(application.join_link_id) !== String(link.id)) {
        await client.query("commit");
        return res.status(404).json({ error: "Request not found." });
      }
      if (application.status !== "pending") {
        // Covers both "someone already reviewed this" and "the cleanup just
        // above closed it as no-longer-usable" - both are safely the same
        // generic response, since neither ever created anything.
        await client.query("commit");
        return res.status(409).json({ error: "This request has already been reviewed." });
      }
      // A brand-new-email application (applicant_user_id null) can never be
      // approved until the applicant has confirmed control of that email
      // via POST /email-verifications/:token/confirm - the real,
      // server-side gate (the frontend also disables Approve, but this is
      // what actually enforces it if that request is sent manually). An
      // authenticated apply-existing application never needs this - see the
      // comment on that route in backend/src/routes/auth.js for why.
      if (!application.applicant_user_id && !application.email_verified_at) {
        await client.query("commit");
        return res.status(409).json({ error: "EMAIL_NOT_VERIFIED" });
      }

      if (link.max_uses != null && Number(link.approved_uses) >= Number(link.max_uses)) {
        await client.query("commit");
        return res.status(409).json({ error: "JOIN_LINK_FULL" });
      }

      let resultingUserId;
      let resultingAthleteId;

      if (application.applicant_user_id) {
        // Existing account (POST .../apply-existing): never touches
        // password/email/role_hint, never disturbs any other role the
        // account holds. Reuses the athlete profile already linked to this
        // account (athletes.user_id is the real FK, protected by the
        // athletes_user_id_unique partial index), or creates exactly one new
        // one if it doesn't have one yet.
        //
        // A SECOND lock, keyed by applicant_user_id (not join_link_id) -
        // see lockApplicantAthleteCreation's comment in joinLinkContext.js.
        // Without it, two applications for the SAME account approved
        // concurrently through two DIFFERENT join links (so each holds a
        // different join-link lock and neither serializes the other) could
        // both see no existing athletes row and both attempt to insert one,
        // tripping athletes_user_id_unique on whichever loses and
        // surfacing as an unhandled 500 instead of both cleanly converging
        // on the same profile.
        await lockApplicantAthleteCreation(exec, application.applicant_user_id);
        const existingAthlete = await client.query(`select id from public.athletes where user_id = $1 limit 1`, [application.applicant_user_id]);
        if (existingAthlete.rows[0]) {
          resultingAthleteId = existingAthlete.rows[0].id;
        } else {
          const userRow = await client.query(`select email, full_name, display_name from public.users where id = $1 limit 1`, [application.applicant_user_id]);
          const fullName = userRow.rows[0]?.full_name || userRow.rows[0]?.display_name || userRow.rows[0]?.email || "Athlete";
          const generatedId = await nextAthleteId();
          const { firstName, lastName } = splitName(fullName);
          // created_by_user_id is the APPROVER (req.user.id) - the account
          // actually performing this creation, mirroring POST /athletes
          // elsewhere in this file - not the join link's original creator,
          // who may not even be the one reviewing this request (any current
          // holder of a club/team role may review).
          const createdAthlete = await client.query(
            `insert into public.athletes (athlete_id, source_external_id, first_name, last_name, full_name, display_name, user_id, created_by_user_id, is_active)
             values ($1, $1, $2, $3, $4, $4, $5, $6, true)
             returning id`,
            [generatedId, firstName, lastName, fullName, application.applicant_user_id, req.user.id],
          );
          resultingAthleteId = createdAthlete.rows[0].id;
        }
        resultingUserId = application.applicant_user_id;
      } else {
        // Brand-new email (POST .../apply): re-check it hasn't been claimed
        // by anyone since this application was submitted - never upsert a
        // password onto an existing row, and never silently approve into
        // the wrong account.
        const emailOwner = await client.query(`select id from public.users where lower(email) = lower($1) limit 1`, [application.email]);
        if (emailOwner.rows[0]) {
          await client.query(
            `update public.athlete_join_applications set status = 'requires_login', password_hash = null, updated_at = now() where id = $1`,
            [application.id],
          );
          await client.query("commit");
          return res.status(409).json({ error: "EMAIL_NOW_EXISTS_REQUIRES_LOGIN" });
        }
        const fullName = application.display_name || [application.first_name, application.last_name].filter(Boolean).join(" ") || application.email;
        let insertedUser;
        try {
          insertedUser = await client.query(
            `insert into public.users (email, first_name, last_name, password_hash, full_name, display_name, role_hint, is_active)
             values ($1, $2, $3, $4, $5, $5, 'athlete', true)
             returning id`,
            [application.email, application.first_name || "Athlete", application.last_name || "", application.password_hash, fullName],
          );
        } catch (insertError) {
          // A second, DIFFERENT join link's pending application for the same
          // email could be approved concurrently - each approve only locks
          // its OWN join_link_id, so this is the one race the per-link lock
          // above cannot close on its own. The database's own unique
          // constraint on users.email is the real backstop.
          if (insertError?.code === "23505") {
            await client.query(
              `update public.athlete_join_applications set status = 'requires_login', password_hash = null, updated_at = now() where id = $1`,
              [application.id],
            );
            await client.query("commit");
            return res.status(409).json({ error: "EMAIL_NOW_EXISTS_REQUIRES_LOGIN" });
          }
          throw insertError;
        }
        resultingUserId = insertedUser.rows[0].id;
        const generatedId = await nextAthleteId();
        const { firstName, lastName } = splitName(fullName);
        const createdAthlete = await client.query(
          `insert into public.athletes (athlete_id, source_external_id, first_name, last_name, full_name, display_name, user_id, created_by_user_id, is_active)
           values ($1, $1, $2, $3, $4, $4, $5, $6, true)
           returning id`,
          [generatedId, firstName, lastName, fullName, resultingUserId, req.user.id],
        );
        resultingAthleteId = createdAthlete.rows[0].id;
      }

      await client.query(
        `insert into public.user_athletes (user_id, athlete_id, relationship_type, is_active)
         values ($1, $2, 'athlete', true)
         on conflict (user_id, athlete_id, relationship_type) do update set is_active = true, updated_at = now()`,
        [resultingUserId, resultingAthleteId],
      );

      // The relationship/membership this join CONTEXT grants - never touches
      // any other existing relationship this athlete/account may already
      // have.
      if (link.context_type === "private_coach") {
        await client.query(
          `insert into public.user_athletes (user_id, athlete_id, relationship_type, is_active)
           values ($1, $2, 'coach', true)
           on conflict (user_id, athlete_id, relationship_type) do update set is_active = true, updated_at = now()`,
          [link.created_by_user_id, resultingAthleteId],
        );
      } else if (link.context_type === "club") {
        await ensureActiveMembership(client, resultingAthleteId, link.context_id, null, "club", req.user.id);
      } else if (link.context_type === "team") {
        const teamRow = await client.query(`select club_id from public.teams where id = $1 limit 1`, [link.context_id]);
        const clubId = teamRow.rows[0]?.club_id;
        // The one lock order (D45): the team, the club membership, the team membership.
        await requireActiveTeam(client, link.context_id);
        await ensureActiveMembership(client, resultingAthleteId, clubId, null, "club", req.user.id);
        await ensureActiveMembership(client, resultingAthleteId, clubId, link.context_id, "team", req.user.id);
      }
      await syncLegacyAthletePointer(resultingAthleteId, { query: (text, params) => client.query(text, params) });

      await client.query(
        `update public.athlete_join_applications
         set status = 'approved', password_hash = null, reviewed_at = now(), reviewed_by_user_id = $1,
             resulting_user_id = $2, resulting_athlete_id = $3, updated_at = now()
         where id = $4`,
        [req.user.id, resultingUserId, resultingAthleteId, application.id],
      );
      await client.query(
        `update public.athlete_join_links set approved_uses = approved_uses + 1, updated_at = now() where id = $1`,
        [link.id],
      );
      await client.query("commit");
      res.json({ ok: true, userId: resultingUserId, athleteId: resultingAthleteId });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (answerMembershipRefusal(res, error)) return;
    next(error);
  }
});

router.post("/athlete-join-applications/:applicationId/reject", async (req, res, next) => {
  try {
    const applicationId = clean(req.params.applicationId);
    const reason = clean(req.body?.reason) || null;
    const resolved = await query(`select join_link_id from public.athlete_join_applications where id = $1 limit 1`, [applicationId]);
    if (!resolved.rows[0]) return res.status(404).json({ error: "Request not found." });

    const client = await pool.connect();
    try {
      await client.query("begin");
      const exec = (text, params) => client.query(text, params);
      await lockJoinLinkActions(exec, resolved.rows[0].join_link_id);

      const linkResult = await client.query(
        `select id, context_type, context_id, created_by_user_id, is_active, revoked_at, expires_at
         from public.athlete_join_links where id = $1 limit 1 for update`,
        [resolved.rows[0].join_link_id],
      );
      const link = linkResult.rows[0];
      if (!link) {
        await client.query("rollback");
        return res.status(404).json({ error: "Join link not found." });
      }
      const permission = canReviewJoinApplication(req, link);
      if (!permission.ok) {
        await client.query("rollback");
        return res.status(permission.status).json({ error: permission.error });
      }

      // Same opportunistic cleanup as approve/the read-list loader - if this
      // link is dead, this closes the application as 'cancelled' (rather
      // than 'rejected') before the status check below, since nobody
      // actually reviewed it; either way it ends up closed with no hash.
      // From here on, every early exit COMMITS rather than rolls back, so
      // this cleanup is never silently undone.
      await closeUnusableJoinLinkApplications(exec, link);

      const appResult = await client.query(
        `select id, join_link_id, status from public.athlete_join_applications where id = $1 limit 1 for update`,
        [applicationId],
      );
      const application = appResult.rows[0];
      if (!application || String(application.join_link_id) !== String(link.id)) {
        await client.query("commit");
        return res.status(404).json({ error: "Request not found." });
      }
      if (application.status !== "pending") {
        await client.query("commit");
        return res.status(409).json({ error: "This request has already been reviewed." });
      }

      await client.query(
        `update public.athlete_join_applications
         set status = 'rejected', password_hash = null, reviewed_at = now(), reviewed_by_user_id = $1, rejection_reason = $2, updated_at = now()
         where id = $3`,
        [req.user.id, reason, application.id],
      );
      // Same reasoning as revoke's cascade - a rejected application's
      // verification link (if it ever had one) must never remain live.
      await revokeActiveEmailVerificationTokens(exec, application.id);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post("/program-access/:accessId/approve", async (req, res, next) => {
  try {
    const request = await loadProgramAccessRequest(req.params.accessId);
    if (!request) return res.status(404).json({ error: "Access request not found." });
    if (!(await canManageAthlete(req, request.athlete_id))) return res.status(403).json({ error: "Athlete is outside your access." });
    const result = await withExerciseReuseTransaction(pool, req.user.id, [request.plan_id], (runQuery) => runQuery(
      `update library.program_access
       set status = 'accessed',
           starts_at = coalesce(starts_at, now()),
           updated_at = now()
       where id = $1
       returning id, status, updated_at`,
      [req.params.accessId],
    ));
    if (result.rows[0]) await notifyProgramAccessDecision(request, req.user, "approved");
    res.json({ access: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

router.post("/program-access/bulk", async (req, res, next) => {
  try {
    const action = clean(req.body?.action);
    const accessIds = Array.isArray(req.body?.accessIds) ? req.body.accessIds.map((id) => clean(id)).filter(Boolean) : [];
    if (!["approve", "reject"].includes(action)) return res.status(400).json({ error: "Invalid access action." });
    if (!accessIds.length) return res.status(400).json({ error: "Select at least one access request." });
    if (accessIds.length > 100) return res.status(400).json({ error: "Too many requests selected." });

    const updated = [];
    const skipped = [];

    for (const accessId of accessIds) {
      const request = await loadProgramAccessRequest(accessId);
      if (!request) {
        skipped.push({ id: accessId, reason: "not_found" });
        continue;
      }
      if (request.status !== "requested") {
        skipped.push({ id: accessId, reason: "not_pending" });
        continue;
      }
      if (!(await canManageAthlete(req, request.athlete_id))) {
        skipped.push({ id: accessId, reason: "forbidden" });
        continue;
      }

      const approve = (runQuery) => runQuery(
        action === "approve"
          ? `update library.program_access
             set status = 'accessed',
                 starts_at = coalesce(starts_at, now()),
                 updated_at = now()
             where id = $1
               and status = 'requested'
             returning id, status, updated_at`
          : `update library.program_access
             set status = 'rejected',
                 updated_at = now()
             where id = $1
               and status = 'requested'
             returning id, status, updated_at`,
        [accessId],
      );
      const result = action === "approve"
        ? await withExerciseReuseTransaction(pool, req.user.id, [request.plan_id], approve)
        : await approve(query);
      if (result.rows[0]) {
        updated.push(result.rows[0]);
        await notifyProgramAccessDecision(request, req.user, action === "approve" ? "approved" : "rejected");
      }
      else skipped.push({ id: accessId, reason: "not_pending" });
    }

    res.json({ updated, skipped });
  } catch (error) {
    next(error);
  }
});

router.post("/program-access/:accessId/reject", async (req, res, next) => {
  try {
    const request = await loadProgramAccessRequest(req.params.accessId);
    if (!request) return res.status(404).json({ error: "Access request not found." });
    if (!(await canManageAthlete(req, request.athlete_id))) return res.status(403).json({ error: "Athlete is outside your access." });
    const result = await query(
      `update library.program_access
       set status = 'rejected',
           updated_at = now()
       where id = $1
       returning id, status, updated_at`,
      [req.params.accessId],
    );
    if (result.rows[0]) await notifyProgramAccessDecision(request, req.user, "rejected");
    res.json({ access: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

router.post("/program-access/:accessId/revoke", async (req, res, next) => {
  try {
    const request = await loadProgramAccessRequest(req.params.accessId);
    if (!request) return res.status(404).json({ error: "Program access not found." });
    if (!(await canManageAthlete(req, request.athlete_id))) return res.status(403).json({ error: "Athlete is outside your access." });
    const result = await query(
      `delete from library.program_access
       where id = $1
       returning id, status, updated_at`,
      [req.params.accessId],
    );
    res.json({ access: result.rows[0], removed: true });
  } catch (error) {
    next(error);
  }
});

// Archives the whole sporting PROFILE (athletes.is_active) - not any one
// relationship. This used to be a bare DELETE any manager could call to
// "remove an athlete from my list", which actually killed the profile for
// every coach/team/club at once. It is now explicitly named and restricted
// to a platform admin; a private coach, team coach, or club admin who wants
// to end THEIR OWN relationship must use the coach-relationship, team, or
// club membership endpoints below instead - those never touch this flag.
router.delete("/athletes/:athleteId/archive-profile", async (req, res, next) => {
  try {
    if (!can(req.authz, "athletes.remove", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only a platform admin can archive an athlete's whole profile." });
    const result = await query(
      `update public.athletes set is_active = false, updated_at = now() where id = $1 returning id`,
      [req.params.athleteId],
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Athlete not found." });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.put("/athletes/:athleteId/restore-profile", async (req, res, next) => {
  try {
    if (!can(req.authz, "athletes.remove", GLOBAL_SCOPE)) return res.status(403).json({ error: "Only a platform admin can restore an athlete's whole profile." });
    const result = await query(
      `update public.athletes set is_active = true, updated_at = now() where id = $1 returning id`,
      [req.params.athleteId],
    );
    if (!result.rows[0]) return res.status(404).json({ error: "Athlete not found." });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Archives ONLY the caller's own private-coach relationship (user_athletes,
// relationship_type='coach') - never someone else's. A coach can never
// archive another coach's relationship through this endpoint since it's
// always scoped to req.user.id. Does not touch athletes.is_active,
// athlete_memberships, users.is_active, or sessions.
router.delete("/athletes/:athleteId/coach-relationship", async (req, res, next) => {
  try {
    const result = await query(
      `update public.user_athletes
       set is_active = false, updated_at = now()
       where user_id = $1 and athlete_id = $2 and relationship_type = 'coach' and is_active = true
       returning id`,
      [req.user.id, req.params.athleteId],
    );
    if (!result.rows[0]) return res.status(404).json({ error: "You don't have an active private-coach relationship with this athlete." });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.put("/athletes/:athleteId/coach-relationship/restore", async (req, res, next) => {
  try {
    const result = await query(
      `update public.user_athletes
       set is_active = true, updated_at = now()
       where user_id = $1 and athlete_id = $2 and relationship_type = 'coach' and is_active = false
       returning id`,
      [req.user.id, req.params.athleteId],
    );
    if (!result.rows[0]) return res.status(404).json({ error: "No archived private-coach relationship with this athlete was found." });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Archives ONLY this athlete's membership in this one team - other team
// memberships, club memberships, private-coach relationships, the sporting
// profile, and the login are all untouched.
router.delete("/teams/:teamId/athletes/:athleteId", async (req, res, next) => {
  try {
    if (!can(req.authz, "athletes.remove", teamScope(req.params.teamId))) return res.status(403).json({ error: "Team is outside your access." });
    // An id that is not a UUID is no membership (a platform admin gets here with one).
    if (!UUID_TEXT.test(req.params.teamId) || !UUID_TEXT.test(req.params.athleteId)) {
      return res.status(404).json({ error: "This athlete has no active membership in this team." });
    }
    const client = await pool.connect();
    try {
      await client.query("begin");
      const ended = await archiveTeamMemberships(client, {
        teamId: req.params.teamId, athleteId: req.params.athleteId, userId: req.user.id, reason: clean(req.body?.reason) || null,
      });
      if (!ended.length) {
        await client.query("rollback");
        return res.status(404).json({ error: "This athlete has no active membership in this team." });
      }
      await client.query("commit");
      res.json({ ok: true });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (answerMembershipRefusal(res, error)) return;
    next(error);
  }
});

router.put("/teams/:teamId/athletes/:athleteId/restore", async (req, res, next) => {
  try {
    if (!can(req.authz, "athletes.manage", teamScope(req.params.teamId))) return res.status(403).json({ error: "Team is outside your access." });
    // An id that is not a UUID answers as an unknown one (a platform admin gets here with one).
    if (!UUID_TEXT.test(req.params.teamId)) return res.status(404).json({ error: "Team not found." });
    const team = await query(`select id, club_id, coalesce(is_active, true) as active from public.teams where id = $1 limit 1`, [req.params.teamId]);
    if (!team.rows[0]) return res.status(404).json({ error: "Team not found." });
    // The team's state before the athlete id's form, so an id that is not a UUID
    // answers as an unknown one does on an archived team too (D45).
    if (!team.rows[0].active) return res.status(409).json(TEAM_ARCHIVED);
    if (!UUID_TEXT.test(req.params.athleteId)) return res.status(404).json({ error: "No membership in this team was found." });
    const client = await pool.connect();
    try {
      await client.query("begin");
      // D45: an archived team takes no member back (it is restored first, empty).
      if (!(await lockActiveTeam(client, req.params.teamId))) {
        await client.query("rollback");
        return res.status(409).json(TEAM_ARCHIVED);
      }
      // The club membership before the team membership: the one lock order
      // (D45), the club-membership archive's too. Nothing is written here.
      await client.query(
        `select id from public.athlete_memberships
         where athlete_id = $1 and club_id = $2 and membership_type = 'club'
         for update`,
        [req.params.athleteId, team.rows[0].club_id],
      );
      // Lock the ONE row for this (athlete, team) identity, regardless of
      // its current status, then branch after the lock is held - not two
      // separate status-filtered SELECTs. That matters under concurrency:
      // if this query blocked waiting for another restore's lock on the
      // very same row, once that lock is released it re-reads the row's
      // now-current status rather than the stale "still archived" snapshot,
      // so a second concurrent restore converges on "already active" (200)
      // instead of finding nothing to restore (a spurious 404).
      const membership = await client.query(
        `select id, status from public.athlete_memberships
         where athlete_id = $1 and team_id = $2 and membership_type = 'team'
         order by updated_at desc, created_at desc
         limit 1
         for update`,
        [req.params.athleteId, req.params.teamId],
      );
      if (!membership.rows[0]) {
        await client.query("rollback");
        return res.status(404).json({ error: "No membership in this team was found." });
      }
      if (membership.rows[0].status === "active") {
        await client.query("commit");
        return res.json({ ok: true, alreadyActive: true });
      }
      await client.query(
        `update public.athlete_memberships
         set status = 'active', archived_at = null, archived_by_user_id = null, archive_reason = null, updated_at = now()
         where id = $1`,
        [membership.rows[0].id],
      );
      // A restored team membership must always have a club membership behind
      // it too - create/reactivate one if it was archived or never existed.
      await ensureActiveMembership(client, req.params.athleteId, team.rows[0].club_id, null, "club", req.user.id);
      await syncLegacyAthletePointer(req.params.athleteId, client);
      await client.query("commit");
      res.json({ ok: true });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (answerMembershipRefusal(res, error)) return;
    next(error);
  }
});

// Archives this athlete's club membership AND, transactionally, every
// currently active TEAM membership of theirs that belongs to THIS club only
// - other clubs, their teams, private-coach relationships, the profile, and
// the login are untouched.
router.delete("/clubs/:clubId/athletes/:athleteId", async (req, res, next) => {
  try {
    if (!can(req.authz, "athletes.remove", clubScope(req.params.clubId))) return res.status(403).json({ error: "Club is outside your access." });
    // An id that is not a UUID is no membership (a platform admin gets here with one).
    if (!UUID_TEXT.test(req.params.clubId) || !UUID_TEXT.test(req.params.athleteId)) {
      return res.status(404).json({ error: "This athlete has no active membership in this club." });
    }
    const client = await pool.connect();
    try {
      await client.query("begin");
      const reason = clean(req.body?.reason) || null;
      const clubMembership = await client.query(
        `update public.athlete_memberships
         set status = 'archived', archived_at = now(), archived_by_user_id = $1, archive_reason = $2, updated_at = now()
         where athlete_id = $3 and club_id = $4 and membership_type = 'club' and status = 'active'
         returning id`,
        [req.user.id, reason, req.params.athleteId, req.params.clubId],
      );
      if (!clubMembership.rows[0]) {
        await client.query("rollback");
        return res.status(404).json({ error: "This athlete has no active membership in this club." });
      }
      await client.query(
        `update public.athlete_memberships
         set status = 'archived', archived_at = now(), archived_by_user_id = $1, archive_reason = $2, updated_at = now()
         where athlete_id = $3 and club_id = $4 and membership_type = 'team' and status = 'active'`,
        [req.user.id, reason, req.params.athleteId, req.params.clubId],
      );
      await syncLegacyAthletePointer(req.params.athleteId, client);
      await client.query("commit");
      res.json({ ok: true });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (answerMembershipRefusal(res, error)) return;
    next(error);
  }
});

// Club-level restore only - it does NOT auto-restore team memberships that
// were cascaded when the club membership was archived (a coach may have
// separately, deliberately archived one of those team memberships for their
// own reason); restore those individually via the team endpoint above.
router.put("/clubs/:clubId/athletes/:athleteId/restore", async (req, res, next) => {
  try {
    if (!can(req.authz, "athletes.manage", clubScope(req.params.clubId))) return res.status(403).json({ error: "Club is outside your access." });
    // An id that is not a UUID is no membership (a platform admin gets here with one).
    if (!UUID_TEXT.test(req.params.clubId) || !UUID_TEXT.test(req.params.athleteId)) {
      return res.status(404).json({ error: "No membership in this club was found." });
    }
    const client = await pool.connect();
    try {
      await client.query("begin");
      // Lock the ONE row for this (athlete, club) identity, regardless of
      // its current status, then branch after the lock is held - see the
      // matching comment on the team restore endpoint for why this is
      // safer under concurrency than two separate status-filtered SELECTs.
      const membership = await client.query(
        `select id, status from public.athlete_memberships
         where athlete_id = $1 and club_id = $2 and membership_type = 'club'
         order by updated_at desc, created_at desc
         limit 1
         for update`,
        [req.params.athleteId, req.params.clubId],
      );
      if (!membership.rows[0]) {
        await client.query("rollback");
        return res.status(404).json({ error: "No membership in this club was found." });
      }
      if (membership.rows[0].status === "active") {
        await client.query("commit");
        return res.json({ ok: true, alreadyActive: true });
      }
      await client.query(
        `update public.athlete_memberships
         set status = 'active', archived_at = null, archived_by_user_id = null, archive_reason = null, updated_at = now()
         where id = $1`,
        [membership.rows[0].id],
      );
      await syncLegacyAthletePointer(req.params.athleteId, client);
      await client.query("commit");
      res.json({ ok: true });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (answerMembershipRefusal(res, error)) return;
    next(error);
  }
});

// Whether an athlete's linked login also holds real coach or administrator
// capability (platform, club, team or independent coach), read from the
// login's own authorization context, never role_hint. The athlete controls
// that write the login's own users row - the login switch and the exercise
// language - refuse such an account, whoever asks. null: no such user.
async function loginHasStaffCapability(userId) {
  const targetUser = await query(`select id, role_hint from public.users where id = $1 limit 1`, [userId]);
  if (!targetUser.rows[0]) return null;
  const targetAuthz = await loadAuthorizationContext(targetUser.rows[0]);
  return targetAuthz.platformRoles.length > 0
    || targetAuthz.clubRoles.length > 0
    || targetAuthz.teamRoles.length > 0
    || targetAuthz.isIndependentCoach;
}

router.put("/athletes/:athleteId/login-status", async (req, res, next) => {
  try {
    if (!(await canManageAthlete(req, req.params.athleteId))) return res.status(403).json({ error: "Athlete is outside your access." });
    const active = Boolean(req.body?.active);
    // Whether this athlete "has a login" comes from athletes.user_id itself,
    // not the linked account's role_hint - a multi-role account (e.g.
    // role_hint="coach" who is also, genuinely, this athlete) must still be
    // recognized.
    const athlete = await query(
      `select a.user_id from public.athletes a where a.id = $1 limit 1`,
      [req.params.athleteId],
    );
    if (!athlete.rows[0]) return res.status(404).json({ error: "Athlete not found." });
    if (!athlete.rows[0].user_id) {
      return res.status(400).json({ error: "This athlete has no login to update." });
    }

    const targetUserId = athlete.rows[0].user_id;
    // This control toggles users.is_active - a GLOBAL account flag, not
    // something scoped to "athlete access". If the linked account also holds
    // any real coach/admin capability (platform, club, team, or independent
    // coach - regardless of who is making this request, including a
    // platform admin), flipping it here would silently kill their staff
    // access too. That is never this endpoint's job; a dedicated, audited
    // account-suspension tool is the right place for that later.
    const targetHasStaffCapability = await loginHasStaffCapability(targetUserId);
    if (targetHasStaffCapability === null) return res.status(400).json({ error: "This athlete has no login to update." });
    if (targetHasStaffCapability) {
      return res.status(409).json({
        error: "MULTI_ROLE_ACCOUNT",
        message: "This user also has coach or administrator access. Their whole account cannot be disabled from the athlete login control.",
      });
    }

    const result = await query(
      `update public.users set is_active = $2, updated_at = now() where id = $1 returning id, is_active`,
      [targetUserId, active],
    );
    if (!active) await destroySessionsForUser(targetUserId);
    res.json({ ok: true, active: result.rows[0]?.is_active });
  } catch (error) {
    next(error);
  }
});

// Scoped role management (Phase 4: security/scoped-role-management).
//
// Only two scoped roles are grantable through these endpoints: club_admin
// and team_coach. club_manager/team_admin/team_trainer have no fully
// defined authorization semantics in authz.js - if they exist in old data
// they are shown read-only elsewhere (loadUsers/loadClubs/loadTeams never
// filter them out), but nothing here ever grants, revokes, or infers
// meaning for them.
//
// canAssignTeamRole is NOT the same check as canManageTeamById (used
// elsewhere for day-to-day team/athlete management) - canManageTeamById
// deliberately also returns true for a team's own team_coach, which is
// correct for managing that team's athletes but would be a privilege
// escalation if reused here: a team_coach must never be able to grant
// themselves or anyone else more team_coach access. Assigning either
// scoped role is always a CLUB-level decision (platform admin, or the
// club_admin of the club that owns the club/team in question) - see
// authz.js's canAssignClubRole/canAssignTeamRole, which can() with
// "staff.assign" answers exactly (permissions.js: the word is in the Club
// admin set and not in the Team coach set).

// Shared lock namespace for the "does this club still have an active
// admin" invariant, scoped per-club via hashtext(clubId) as the second
// advisory-lock key (distinct from PLATFORM_ADMIN_HEADCOUNT_LOCK_KEY's
// single global key - concurrent revokes on two DIFFERENT clubs must not
// block each other). The exact constant carries no meaning beyond "this
// one lock namespace" and must never change or be reused elsewhere.
const CLUB_ADMIN_HEADCOUNT_LOCK_NAMESPACE = 891234567;

async function lockClubAdminHeadcount(client, clubId) {
  await client.query("select pg_advisory_xact_lock($1, hashtext($2::text))", [CLUB_ADMIN_HEADCOUNT_LOCK_NAMESPACE, clubId]);
}

// Must be called AFTER lockClubAdminHeadcount, inside the same open
// transaction - re-reads current state fresh. "Qualifying" means BOTH
// users.is_active = true (can actually log in) AND
// user_club_roles.is_active = true (still holds the role), mirroring the
// same fix already applied to LAST_PLATFORM_ADMIN: a role-active admin
// whose login is disabled cannot actually administer the club, so must
// never count toward "there's still an admin left".
async function loadQualifyingClubAdminUserIds(client, clubId) {
  const result = await client.query(
    `select u.id
     from public.users u
     join public.user_club_roles r on r.user_id = u.id and r.club_id = $1 and r.role = 'club_admin' and r.is_active = true
     where u.is_active = true
     order by u.id
     for update of u, r`,
    [clubId],
  );
  return result.rows.map((row) => row.id);
}

// The login-disable flow of setUserLoginStatus, step 1 of its club part.
// Must be called inside its open transaction, AFTER lockPlatformAdminHeadcount
// and BEFORE any row lock. Finds every ACTIVE club where the target currently
// holds an active club_admin role (an archived club is exempt from the
// LAST_CLUB_ADMIN invariant - it doesn't need to keep an admin forever) and
// takes each one's headcount advisory lock in deterministic (sorted club id)
// order - never any other order - so that two concurrent requests against a
// user who administers multiple clubs can never form a circular wait.
// Returns those club ids in that order.
async function lockClubAdminHeadcountsOfUser(client, targetUserId) {
  const clubRows = await client.query(
    `select r.club_id as "clubId"
     from public.user_club_roles r
     join public.clubs c on c.id = r.club_id
     where r.user_id = $1 and r.role = 'club_admin' and r.is_active = true and coalesce(c.is_active, true) = true
     order by r.club_id`,
    [targetUserId],
  );
  const clubIds = clubRows.rows.map((row) => row.clubId);
  for (const clubId of clubIds) {
    await lockClubAdminHeadcount(client, clubId);
  }
  return clubIds;
}

// The login-disable flow, step 2 (roles R2 contract, section 4.3.1). Must be
// called only AFTER every advisory lock of the flow is held: the set of users
// to lock is read here, never before.
//   1. ONE statement locks the users rows of the whole union - the qualifying
//      platform admins (only when the target is one) and the qualifying
//      admins of every affected club - in user id order. A single id-ordered
//      statement cannot form a circular wait with any other statement that
//      locks users rows in id order (the old revocations, the Roles API's
//      pair statement); several statements, each ordered only inside itself,
//      can.
//   2. Then the role rows, users before role rows, and only the rows the
//      decision counts: the platform_admin rows, then the club_admin rows of
//      the affected clubs, each by user id. Each of these two statements is
//      also the fresh read of its qualifying set ("qualifying" = login active
//      AND role active), taken under the locks.
// No bypass for platform admin actors - exactly as before.
// The last-admin invariants rest on the headcount advisory locks, not on these
// row locks: every writer that LOWERS a count (this switch-off and the old
// platform_admin and club_admin revocations) takes them before it reads the
// count; a writer that only raises a count may skip them. Any new writer that
// lowers a count (the Roles API's revoke, when it can lower a basic role's
// count) must take them too.
async function lockLoginDisableRows(client, { includePlatformAdmins, clubIds }) {
  const platformAdminIds = [];
  const clubAdminIdsByClub = new Map(clubIds.map((clubId) => [String(clubId), []]));
  if (!includePlatformAdmins && clubIds.length === 0) return { platformAdminIds, clubAdminIdsByClub };
  await client.query(
    `select u.id
     from public.users u
     where u.is_active = true
       and (($1::boolean and exists (select 1 from public.user_global_roles g
                                     where g.user_id = u.id and g.role = 'platform_admin' and g.is_active = true))
            or exists (select 1 from public.user_club_roles r
                       where r.user_id = u.id and r.club_id = any($2::uuid[]) and r.role = 'club_admin' and r.is_active = true))
     order by u.id
     for update of u`,
    [includePlatformAdmins, clubIds],
  );
  if (includePlatformAdmins) {
    const result = await client.query(
      `select g.user_id as "userId"
       from public.user_global_roles g
       join public.users u on u.id = g.user_id
       where g.role = 'platform_admin' and g.is_active = true and u.is_active = true
       order by g.user_id
       for update of g`,
    );
    for (const row of result.rows) platformAdminIds.push(row.userId);
  }
  if (clubIds.length > 0) {
    const result = await client.query(
      `select r.user_id as "userId", r.club_id as "clubId"
       from public.user_club_roles r
       join public.users u on u.id = r.user_id
       where r.club_id = any($1::uuid[]) and r.role = 'club_admin' and r.is_active = true and u.is_active = true
       order by r.user_id, r.club_id
       for update of r`,
      [clubIds],
    );
    for (const row of result.rows) clubAdminIdsByClub.get(String(row.clubId))?.push(row.userId);
  }
  return { platformAdminIds, clubAdminIdsByClub };
}

// The decision of the login-disable flow for clubs, over the sets read under
// the locks: the id of the first club (club id order) where the target would
// be left as the last qualifying admin, or null if disabling the login is
// safe for all of them.
function findClubAdminLastAdminBlock(clubIds, clubAdminIdsByClub, targetUserId) {
  for (const clubId of clubIds) {
    const qualifyingIds = clubAdminIdsByClub.get(String(clubId)) || [];
    const targetQualifies = qualifyingIds.some((id) => String(id) === String(targetUserId));
    if (targetQualifies && qualifyingIds.length <= 1) {
      return clubId;
    }
  }
  return null;
}

async function loadClubRolesForUser(userId) {
  const result = await query(
    `select r.club_id as "clubId", c.name as "clubName", r.role, r.is_active as "isActive",
            r.granted_by_user_id as "grantedByUserId", r.revoked_at as "revokedAt", r.revoked_by_user_id as "revokedByUserId",
            r.created_at as "createdAt", r.updated_at as "updatedAt"
     from public.user_club_roles r
     join public.clubs c on c.id = r.club_id
     where r.user_id = $1
     order by c.name`,
    [userId],
  );
  return result.rows;
}

async function loadTeamRolesForUser(userId) {
  const result = await query(
    `select r.team_id as "teamId", t.name as "teamName", t.club_id as "clubId", r.role, r.is_active as "isActive",
            r.granted_by_user_id as "grantedByUserId", r.revoked_at as "revokedAt", r.revoked_by_user_id as "revokedByUserId",
            r.created_at as "createdAt", r.updated_at as "updatedAt"
     from public.user_team_roles r
     join public.teams t on t.id = r.team_id
     where r.user_id = $1
     order by t.name`,
    [userId],
  );
  return result.rows;
}

async function grantClubAdminRole(req, targetUserId, clubId) {
  if (!can(req.authz, "staff.assign", clubScope(clubId))) {
    return { status: 403, body: { error: "Only a platform admin, or this club's own admin, can grant club administrator access." } };
  }
  const client = await pool.connect();
  try {
    await client.query("begin");
    // Users first (LO-2), FOR NO KEY UPDATE (conflicts with FOR SHARE, not with FK key-share checks): a custom-role writer of R4-3 holds the target's users row FOR SHARE while it
    // decides O5 ("a club's admin never narrows another admin"), so a first grant - a new row no row lock can hold back -
    // waits for it, and the writer's O5 check never misses a grant that commits beside it (contract section 18).
    const target = await client.query(`select id from public.users where id = $1 for no key update`, [targetUserId]);
    const club = await client.query(`select id from public.clubs where id = $1 limit 1`, [clubId]);
    if (!club.rows[0]) {
      await client.query("rollback");
      return { status: 404, body: { error: "Club not found." } };
    }
    if (!target.rows[0]) {
      await client.query("rollback");
      return { status: 404, body: { error: "User not found." } };
    }
    // Idempotent: never touches role_hint, login status, or any other
    // global/club/team/athlete role. Reactivating an existing (revoked) row
    // always clears its revoke audit fields.
    await client.query(
      `insert into public.user_club_roles (user_id, club_id, role, is_active, granted_by_user_id, revoked_at, revoked_by_user_id)
       values ($1, $2, 'club_admin', true, $3, null, null)
       on conflict (user_id, club_id, role) do update
         set is_active = true,
             granted_by_user_id = excluded.granted_by_user_id,
             revoked_at = null,
             revoked_by_user_id = null,
             updated_at = now()`,
      [targetUserId, clubId, req.user.id],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return { status: 200, body: { ok: true, clubRoles: await loadClubRolesForUser(targetUserId) } };
}

async function revokeClubAdminRole(req, targetUserId, clubId) {
  if (!can(req.authz, "staff.assign", clubScope(clubId))) {
    return { status: 403, body: { error: "Only a platform admin, or this club's own admin, can remove club administrator access." } };
  }
  const club = await query(`select id, coalesce(is_active, true) as "isActive" from public.clubs where id = $1 limit 1`, [clubId]);
  if (!club.rows[0]) return { status: 404, body: { error: "Club not found." } };
  const clubIsActive = club.rows[0].isActive;

  const client = await pool.connect();
  try {
    await client.query("begin");
    // The LAST_CLUB_ADMIN invariant only protects ACTIVE clubs - an
    // archived club doesn't need to keep an admin forever, so the lock and
    // headcount check are skipped entirely for it. When the club is active,
    // the lock is held for the full decision AND the update below, in one
    // transaction - releasing it early would reopen the exact race this is
    // meant to close. Applies regardless of who the actor is (platform
    // admin included) - there is no bypass for this check.
    if (clubIsActive) {
      await lockClubAdminHeadcount(client, clubId);
      const qualifyingIds = await loadQualifyingClubAdminUserIds(client, clubId);
      const targetQualifies = qualifyingIds.some((id) => String(id) === String(targetUserId));
      if (targetQualifies && qualifyingIds.length <= 1) {
        await client.query("rollback");
        return { status: 409, body: { error: "LAST_CLUB_ADMIN" } };
      }
    }
    // Idempotent: if there's no active row for this (user, club) - already
    // revoked, or never granted - this affects zero rows and the request
    // still succeeds, returning the current (unchanged) role state.
    await client.query(
      `update public.user_club_roles
       set is_active = false, revoked_at = now(), revoked_by_user_id = $1, updated_at = now()
       where user_id = $2 and club_id = $3 and role = 'club_admin' and is_active = true`,
      [req.user.id, targetUserId, clubId],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return { status: 200, body: { ok: true, clubRoles: await loadClubRolesForUser(targetUserId) } };
}

async function grantTeamCoachRole(req, targetUserId, teamId) {
  if (!can(req.authz, "staff.assign", teamScope(teamId))) {
    return { status: 403, body: { error: "Only a platform admin, or this team's club admin, can grant team coach access." } };
  }
  const client = await pool.connect();
  try {
    await client.query("begin");
    // Users first (LO-2), FOR NO KEY UPDATE, as grantClubAdminRole: a grant to a user waits for an R4-3 custom-role writer that
    // holds that user's row FOR SHARE (a new holding row is then seen by the writer's next read, never beside it).
    const target = await client.query(`select id from public.users where id = $1 for no key update`, [targetUserId]);
    if (req.body?.teamContext !== undefined && (!target.rowCount || !await matchesTeamContext(client, req, teamId, targetUserId))) {
      await client.query("rollback");
      return { status: 404, body: { error: "User not found." } };
    }
    const team = await client.query(`select id from public.teams where id = $1 limit 1`, [teamId]);
    if (!team.rows[0]) {
      await client.query("rollback");
      return { status: 404, body: { error: "Team not found." } };
    }
    if (!target.rows[0]) {
      await client.query("rollback");
      return { status: 404, body: { error: "User not found." } };
    }
    await client.query(
      `insert into public.user_team_roles (user_id, team_id, role, is_active, granted_by_user_id, revoked_at, revoked_by_user_id)
       values ($1, $2, 'team_coach', true, $3, null, null)
       on conflict (user_id, team_id, role) do update
         set is_active = true,
             granted_by_user_id = excluded.granted_by_user_id,
             revoked_at = null,
             revoked_by_user_id = null,
             updated_at = now()`,
      [targetUserId, teamId, req.user.id],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  if (req.body?.teamContext !== undefined) return { status: 200, body: { ok: true } };
  return { status: 200, body: { ok: true, teamRoles: await loadTeamRolesForUser(targetUserId) } };
}

// No LAST_CLUB_ADMIN-style protection here on purpose - a team may
// legitimately sit without a coach for a while; only a club losing its
// last administrator is treated as an invariant worth blocking.
async function revokeTeamCoachRole(req, targetUserId, teamId) {
  if (!can(req.authz, "staff.assign", teamScope(teamId))) {
    return { status: 403, body: { error: "Only a platform admin, or this team's club admin, can remove team coach access." } };
  }
  const client = await pool.connect();
  try {
    await client.query("begin");
    const team = await client.query(`select id from public.teams where id = $1 limit 1`, [teamId]);
    if (!team.rows[0]) {
      await client.query("rollback");
      return { status: 404, body: { error: "Team not found." } };
    }
    await client.query(
      `update public.user_team_roles
       set is_active = false, revoked_at = now(), revoked_by_user_id = $1, updated_at = now()
       where user_id = $2 and team_id = $3 and role = 'team_coach' and is_active = true`,
      [req.user.id, targetUserId, teamId],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return { status: 200, body: { ok: true, teamRoles: await loadTeamRolesForUser(targetUserId) } };
}

router.put("/users/:userId/club-roles/:clubId/:role", async (req, res, next) => {
  try {
    if (clean(req.params.role) !== "club_admin") return res.status(400).json({ error: "Unsupported club role." });
    const result = await grantClubAdminRole(req, clean(req.params.userId), clean(req.params.clubId));
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

router.delete("/users/:userId/club-roles/:clubId/:role", async (req, res, next) => {
  try {
    if (clean(req.params.role) !== "club_admin") return res.status(400).json({ error: "Unsupported club role." });
    const result = await revokeClubAdminRole(req, clean(req.params.userId), clean(req.params.clubId));
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

router.put("/users/:userId/team-roles/:teamId/:role", async (req, res, next) => {
  try {
    if (clean(req.params.role) !== "team_coach") return res.status(400).json({ error: "Unsupported team role." });
    const result = await grantTeamCoachRole(req, clean(req.params.userId), clean(req.params.teamId));
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

router.delete("/users/:userId/team-roles/:teamId/:role", async (req, res, next) => {
  try {
    if (clean(req.params.role) !== "team_coach") return res.status(400).json({ error: "Unsupported team role." });
    const result = await revokeTeamCoachRole(req, clean(req.params.userId), clean(req.params.teamId));
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

// Legacy endpoints, kept only because the existing "Add or manage users"
// club/team assignment forms still call them - rewired onto the exact same
// service functions and checks above (no weaker parallel path). New code
// should use the explicit /users/:userId/club-roles|team-roles/:scopeId/:role
// endpoints instead.
router.post("/club-roles", async (req, res, next) => {
  try {
    const userId = clean(req.body?.userId);
    const clubId = clean(req.body?.clubId);
    if (!userId || !clubId) return res.status(400).json({ error: "User and club are required." });
    const result = await grantClubAdminRole(req, userId, clubId);
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

router.post("/team-roles", async (req, res, next) => {
  try {
    const userId = clean(req.body?.userId);
    const teamId = clean(req.body?.teamId);
    if (!userId || !teamId) return res.status(400).json({ error: "User and team are required." });
    const result = await grantTeamCoachRole(req, userId, teamId);
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

// Manual athlete login lets an authenticated coach/admin type a password on
// an athlete's behalf, but that trust only ever covers CREATING a brand-new
// account - it must never be usable to reset the password of an account
// that already exists, no matter whose it is or how the coach found the
// email. There is deliberately no platform-admin bypass for this rule: a
// safe, explicit password-reset process is a separate future feature, not
// this endpoint.
router.post("/athlete-logins", async (req, res, next) => {
  try {
    const athleteId = clean(req.body?.athleteId);
    const email = clean(req.body?.email).toLowerCase();
    const password = String(req.body?.password || "");
    if (!athleteId || !email || !password) return res.status(400).json({ error: "Athlete, email, and password are required." });
    if (!(await canManageAthlete(req, athleteId))) return res.status(403).json({ error: "Athlete is outside your access." });
    if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });

    const athlete = await query(
      `select a.id, a.user_id, coalesce(a.display_name, a.full_name, a.athlete_id) as name
       from public.athletes a
       where a.id = $1
       limit 1`,
      [athleteId],
    );
    if (!athlete.rows[0]) return res.status(404).json({ error: "Athlete not found." });

    // Trust athletes.user_id directly (not the linked account's role_hint),
    // so a multi-role account (e.g. role_hint="coach" who is also, genuinely,
    // this athlete) is still recognized as already linked.
    const currentUserId = athlete.rows[0].user_id || null;
    if (currentUserId) {
      return res.status(409).json({
        error: "This athlete already has a login. This form can no longer reset an existing password - they need to log in directly, or use a dedicated password reset process.",
        requiresLogin: true,
      });
    }

    const emailOwner = await query(`select id from public.users where lower(email) = lower($1) limit 1`, [email]);
    if (emailOwner.rows[0]) {
      return res.status(409).json({
        error: "An account with this email already exists. That user must log in and link this athlete profile themselves via the invite/link process - this form cannot set a password for an existing account.",
        requiresLogin: true,
      });
    }

    const nameParts = splitName(athlete.rows[0].name || email);
    const client = await pool.connect();
    try {
      await client.query("begin");
      const inserted = await client.query(
        `insert into public.users (email, first_name, last_name, password_hash, full_name, display_name, role_hint, created_by_user_id, is_active)
         values ($1, $2, $3, $4, $5, $5, 'athlete', $6, true)
         returning id, email`,
        [email, nameParts.firstName, nameParts.lastName, hashPassword(password), athlete.rows[0].name, req.user.id],
      );
      await client.query(`update public.athletes set user_id = $2 where id = $1`, [athleteId, inserted.rows[0].id]);
      await client.query(
        `insert into public.user_athletes (user_id, athlete_id, relationship_type, is_active)
         values ($1, $2, 'athlete', true)
         on conflict (user_id, athlete_id, relationship_type) do update set is_active = true, updated_at = now()`,
        [inserted.rows[0].id, athleteId],
      );
      await client.query("commit");
      res.status(201).json({ user: inserted.rows[0] });
    } catch (error) {
      await client.query("rollback").catch(() => {});
      if (error?.code === "23505") return res.status(409).json({ error: "An account with this email already exists.", requiresLogin: true });
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

// Branches on the user's REAL scoped roles (req.authz), not role_hint - a
// role_hint of "athlete" must not hide clubs/teams this account genuinely
// administers via an actual user_club_roles/user_team_roles row, and a
// role_hint that merely says "club_admin" with no such row must not see
// every club either.
async function loadClubs(req) {
  const authz = req.authz;
  if (isPlatformAdministrator(authz)) {
    const result = await query(
      `select id, name, short_name, logo_url, city, country
       from public.clubs
       where coalesce(is_active, true)
       order by name`,
    );
    return result.rows;
  }
  if (authz.clubRoles.length) {
    const result = await query(
      `select c.id, c.name, c.short_name, c.logo_url, c.city, c.country
       from public.user_club_roles ucr
       join public.clubs c on c.id = ucr.club_id
       where ucr.user_id = $1 and ucr.is_active = true and coalesce(c.is_active, true)
       order by c.name`,
      [req.user.id],
    );
    return result.rows;
  }
  if (authz.teamRoles.length) {
    const result = await query(
      `select distinct c.id, c.name, c.short_name, c.logo_url, c.city, c.country
       from public.user_team_roles utr
       join public.teams t on t.id = utr.team_id
       join public.clubs c on c.id = t.club_id
       where utr.user_id = $1 and utr.is_active = true and coalesce(c.is_active, true)
       order by c.name`,
      [req.user.id],
    );
    return result.rows;
  }
  return [];
}

// D44: the platform workspace lists every archived team the viewer may
// restore, a club workspace that club's; any other workspace none.
export function archivedTeamsForWorkspace(workspace, archivedTeams) {
  if (workspace?.type === "platform") return archivedTeams;
  if (workspace?.type === "club") return archivedTeams.filter((team) => String(team.club_id) === String(workspace.scopeId));
  return [];
}

// D44: the archived teams the viewer may restore — every one for a platform
// admin, those of the active clubs the viewer administers otherwise; never a
// coach's (restoring is the club's decision). `club_active` is false for a team
// without a club too: the restore route refuses both, so the list offers neither.
export async function loadArchivedTeams(req) {
  const authz = req.authz;
  if (isPlatformAdministrator(authz)) {
    const result = await query(
      `select t.id, t.club_id, t.name, t.short_name, t.logo_url, c.name as club_name,
              (c.id is not null and coalesce(c.is_active, true)) as club_active
       from public.teams t
       left join public.clubs c on c.id = t.club_id
       where not coalesce(t.is_active, true)
       order by c.name nulls last, t.name`,
    );
    return result.rows;
  }
  if (authz.clubRoles.length) {
    const result = await query(
      `select t.id, t.club_id, t.name, t.short_name, t.logo_url, c.name as club_name, true as club_active
       from public.user_club_roles ucr
       join public.teams t on t.club_id = ucr.club_id
       join public.clubs c on c.id = t.club_id
       where ucr.user_id = $1 and ucr.is_active = true and ucr.role = 'club_admin'
         and coalesce(c.is_active, true) and not coalesce(t.is_active, true)
       order by c.name nulls last, t.name`,
      [req.user.id],
    );
    return result.rows;
  }
  return [];
}

async function loadTeams(req, workspacePromise) {
  const authz = req.authz;
  if (isPlatformAdministrator(authz)) {
    const result = await query(
      `select t.id, t.club_id, t.name, t.short_name, t.logo_url, c.name as club_name, coalesce(c.is_active, true) as club_active
       from public.teams t
       left join public.clubs c on c.id = t.club_id
       where coalesce(t.is_active, true)
       order by c.name nulls last, t.name`,
    );
    return result.rows;
  }
  // A club admin may coach in another club. In that team's workspace
  // the club-only branch would drop the very team we need to display.
  const workspace = authz.clubRoles.length && authz.teamRoles.length ? (await workspacePromise).workspace : null;
  const coaching = workspace?.type === "team" && authz.teamRoles.some(
    role => role.role === "team_coach" && String(role.teamId) === String(workspace.scopeId),
  );
  if (authz.clubRoles.length && !coaching) {
    const result = await query(
      `select t.id, t.club_id, t.name, t.short_name, t.logo_url, c.name as club_name, coalesce(c.is_active, true) as club_active
       from public.user_club_roles ucr
       join public.teams t on t.club_id = ucr.club_id
       left join public.clubs c on c.id = t.club_id
       where ucr.user_id = $1 and ucr.is_active = true and coalesce(t.is_active, true)
       order by c.name nulls last, t.name`,
      [req.user.id],
    );
    return result.rows;
  }
  if (authz.teamRoles.length) {
    const result = await query(
      `select t.id, t.club_id, t.name, t.short_name, t.logo_url, c.name as club_name, coalesce(c.is_active, true) as club_active
       from public.user_team_roles utr
       join public.teams t on t.id = utr.team_id
       left join public.clubs c on c.id = t.club_id
       where utr.user_id = $1 and utr.is_active = true and coalesce(t.is_active, true)
         and ($2::uuid is null or (t.id = $2 and utr.role = 'team_coach' and coalesce(c.is_active, true)))
       order by c.name nulls last, t.name`,
      [req.user.id, coaching ? workspace.scopeId : null],
    );
    return result.rows;
  }
  return [];
}

// Returns each visible user's REAL role set - global, club, and team roles
// each as their own structured array (never collapsed into role_hint),
// plus isAthlete and derived capabilities - so a future frontend can render
// the account's full, actual access without guessing from role_hint. role_hint
// itself is still included as legacyDisplayRole (display text only, per the
// existing organization-view.js "role_hint" badge - never read as a real
// role list) alongside the raw role_hint field the current frontend already
// depends on.
// The exact policy setUserLoginStatus enforces (mirrored here, not
// duplicated with different logic): a platform admin can manage anyone;
// anyone else only an account they created, and never a platform admin
// account. Feeds the informational canManageLogin flag GET /organization
// returns per user, so the frontend can decide whether to even offer the
// Enable/Disable login control - the backend endpoint itself remains the
// real enforcement point regardless of what this flag says.
function canManageLoginFor({ actorIsPlatformAdmin, ownsTarget, targetIsPlatformAdmin }) {
  return actorIsPlatformAdmin || (ownsTarget && !targetIsPlatformAdmin);
}

// The owner's decision of 2026-11-22: in its own club's workspace a club's admin sees every account that holds a role in
// that club or in one of its teams. While this is true only an ACTIVE role counts (a former member may belong to another
// club now); setting it to false also shows former members - the one switch, pinned by the club-members test.
const CLUB_MEMBERS_ACTIVE_ROLES_ONLY = true;

// The club whose members this viewer sees as a club's admin: the active club workspace's club, when the viewer is not a
// platform admin (whose branch sees everything already) and holds staff.assign there (the club's admin, a system-role
// word). Anyone else: null, and loadUsers behaves exactly as before.
// Roles R4-2 (contract 5.1 and 11 (a)): the same rule in a club_view workspace - the gate can(staff.assign) is then the
// only thing that keeps the members list from a role holder of org.view alone (who sees only its own account).
function clubMembersViewClubId(req, workspace) {
  if (isPlatformAdministrator(req.authz)) return null;
  if ((workspace?.type !== "club" && workspace?.type !== "club_view") || !workspace.scopeId) return null;
  return can(req.authz, "staff.assign", clubScope(workspace.scopeId)) ? String(workspace.scopeId) : null;
}

// Roles R4-2 (contract 11 (b)): an account with a LIVE new-style assignment in the club or one of its teams (not revoked,
// not expired, its role not archived) is a member too. loadUsers marks such a row with the club's id under this symbol,
// only for the club clubMembersViewClubId named; a symbol key never reaches the JSON answer. Former (revoked or expired)
// assignments never make a member, whatever CLUB_MEMBERS_ACTIVE_ROLES_ONLY says.
const CLUB_ASSIGNMENT_MEMBER = Symbol("clubAssignmentMember");

async function loadClubAssignmentMemberIds(clubId, run = query) {
  const result = await run(
    `select distinct a.user_id
       from public.user_role_assignments a
       join public.permission_roles pr on pr.id = a.role_id and pr.archived_at is null
       left join public.teams t on a.scope_type = 'team' and t.id = a.scope_id
      where a.revoked_at is null and (a.expires_at is null or a.expires_at > now())
        and ((a.scope_type = 'club' and a.scope_id = $1::uuid) or (a.scope_type = 'team' and t.club_id = $1::uuid))`,
    [clubId],
  );
  return result.rows.map((row) => row.user_id);
}

// Whether a club's admin sees this full row in its club's workspace: its own account, an own creation that holds no active
// club or team role anywhere (today's rule, unchanged), or a member of the club - a club role in it or a team role on one of
// its teams, active only while CLUB_MEMBERS_ACTIVE_ROLES_ONLY is true, or a live assignment (CLUB_ASSIGNMENT_MEMBER).
function clubMemberRowVisible(row, clubId, actorUserId) {
  if (String(row.id) === String(actorUserId)) return true;
  if (row[CLUB_ASSIGNMENT_MEMBER] === clubId) return true;
  const counts = (r) => String(r.clubId) === clubId && (r.isActive || !CLUB_MEMBERS_ACTIVE_ROLES_ONLY);
  if ((row.clubRoles || []).some(counts) || (row.teamRoles || []).some(counts)) return true;
  const hasAnyActiveScopedRole = (row.clubRoles || []).some((r) => r.isActive) || (row.teamRoles || []).some((r) => r.isActive);
  return Boolean(row.canManageLogin) && !hasAnyActiveScopedRole;
}

// What a club's admin is shown of an account in its club's workspace: its roles in this club and this club's teams only
// (nothing of another club, active or not), and of its global roles only the word and whether it is active.
function narrowUserRowToClub(row, clubId) {
  return {
    ...row,
    globalRoles: (row.globalRoles || []).map((r) => ({ role: r.role, isActive: r.isActive })),
    clubRoles: (row.clubRoles || []).filter((r) => String(r.clubId) === clubId),
    teamRoles: (row.teamRoles || []).filter((r) => String(r.clubId) === clubId),
  };
}

// Reuse the directory policy for GPS grants, including an account created
// by this admin which lost its last role, and live assignment-only members.
export async function visibleClubGrantUsers(req, workspace, clubId, ids, run = query) {
  if (!clubId || clubMembersViewClubId(req, workspace) !== clubId) return null;
  if (!ids.length) return [];
  const users = await loadUsers(req, { workspace }, run, ids);
  return users.filter(row => row.loginActive && clubMemberRowVisible(row, clubId, req.user.id)).map(row => row.id);
}

async function loadUsers(req, workspacePromise, run = query, targetId = null) {
  const actorIsPlatformAdmin = isPlatformAdministrator(req.authz);
  const { workspace } = await workspacePromise;
  const memberClubId = clubMembersViewClubId(req, workspace);
  const assignmentMemberIds = memberClubId ? await loadClubAssignmentMemberIds(memberClubId, run) : [];
  const assignmentMembers = new Set(assignmentMemberIds.map(String));
  const result = await run(
    `select distinct
       u.id, u.email, coalesce(u.display_name, u.full_name, u.email) as name,
       u.role_hint, u.created_by_user_id,
       u.is_active as login_active,
       exists (select 1 from public.athletes ath where ath.user_id = u.id) as is_athlete,
       coalesce(global_roles.data, '[]'::jsonb) as global_roles,
       coalesce(club_roles.data, '[]'::jsonb) as club_roles,
       coalesce(team_roles.data, '[]'::jsonb) as team_roles
     from public.users u
     left join lateral (
       select jsonb_agg(jsonb_build_object(
         'role', g.role,
         'isActive', g.is_active,
         'grantedByUserId', g.granted_by_user_id,
         'revokedAt', g.revoked_at,
         'revokedByUserId', g.revoked_by_user_id,
         'createdAt', g.created_at,
         'updatedAt', g.updated_at
       ) order by g.role) as data
       from public.user_global_roles g
       where g.user_id = u.id
     ) global_roles on true
     left join lateral (
       select jsonb_agg(jsonb_build_object(
         'clubId', ucr.club_id,
         'clubName', c.name,
         'role', ucr.role,
         'isActive', ucr.is_active
       ) order by c.name) as data
       from public.user_club_roles ucr
       join public.clubs c on c.id = ucr.club_id
       where ucr.user_id = u.id
     ) club_roles on true
     left join lateral (
       select jsonb_agg(jsonb_build_object(
         'teamId', utr.team_id,
         'teamName', t.name,
         'clubId', t.club_id,
         'role', utr.role,
         'isActive', utr.is_active
       ) order by t.name) as data
       from public.user_team_roles utr
       join public.teams t on t.id = utr.team_id
       where utr.user_id = u.id
     ) team_roles on true
     where ($6::uuid[] is null or u.id = any($6::uuid[])) and (
         -- Excludes only accounts whose SOLE real identity is an athlete
         -- profile with no staff-ish role of any kind - never role_hint. A
         -- multi-role athlete+staff account (any active global/club/team
         -- role) must still appear here even if role_hint says "athlete".
         not exists (select 1 from public.athletes ath where ath.user_id = u.id)
         or exists (select 1 from public.user_global_roles ugr where ugr.user_id = u.id and ugr.is_active = true)
         or exists (select 1 from public.user_club_roles ucr2 where ucr2.user_id = u.id and ucr2.is_active = true)
         or exists (select 1 from public.user_team_roles utr2 where utr2.user_id = u.id and utr2.is_active = true)
         -- Roles R4-2: a live assignment is a staff role too (an athlete holding one stays a member), and the viewer
         -- always sees its own account (a view-workspace viewer may be an athlete with nothing but an assignment).
         or u.id = any($5::uuid[])
         or u.id = $1
       )
       and (
         $2::boolean
         or u.id = $1
         or u.created_by_user_id = $1
         or exists (
           select 1
           from public.user_club_roles visible_role
           where visible_role.user_id = u.id
             and visible_role.is_active = true
             and visible_role.club_id in (select club_id from public.user_club_roles where user_id = $1 and is_active = true)
         )
         or exists (
           select 1
           from public.user_team_roles visible_role
           where visible_role.user_id = u.id
             and visible_role.is_active = true
             and visible_role.team_id in (select team_id from public.user_team_roles where user_id = $1 and is_active = true)
         )
         or (
           $3::uuid is not null
           and (
             exists (
               select 1
               from public.user_club_roles member_role
               where member_role.user_id = u.id
                 and member_role.club_id = $3::uuid
                 and (member_role.is_active = true or not $4::boolean)
             )
             or exists (
               select 1
               from public.user_team_roles member_role
               join public.teams member_team on member_team.id = member_role.team_id
               where member_role.user_id = u.id
                 and member_team.club_id = $3::uuid
                 and (member_role.is_active = true or not $4::boolean)
             )
             or u.id = any($5::uuid[])
           )
         )
       )
     order by name`,
    [req.user.id, actorIsPlatformAdmin, memberClubId, CLUB_MEMBERS_ACTIVE_ROLES_ONLY, assignmentMemberIds, targetId == null ? null : [targetId].flat()],
  );
  return result.rows.map((row) => {
    const mapped = mapUserRow(req, actorIsPlatformAdmin, row);
    if (memberClubId && assignmentMembers.has(String(row.id))) mapped[CLUB_ASSIGNMENT_MEMBER] = memberClubId;
    return mapped;
  });
}

function mapUserRow(req, actorIsPlatformAdmin, row) {
  { // (the body of loadUsers' former row mapper, unchanged)
    const activeGlobalRoles = new Set(row.global_roles.filter((r) => r.isActive).map((r) => r.role));
    const hasActiveClubRole = row.club_roles.some((r) => r.isActive);
    const hasActiveTeamRole = row.team_roles.some((r) => r.isActive);
    const platformAdministration = activeGlobalRoles.has("platform_admin");
    const coachWorkspace = platformAdministration || hasActiveClubRole || hasActiveTeamRole || activeGlobalRoles.has("independent_coach");
    const ownsTarget = String(row.created_by_user_id) === String(req.user.id);
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role_hint: row.role_hint,
      legacyDisplayRole: row.role_hint,
      loginActive: row.login_active,
      isAthlete: row.is_athlete,
      globalRoles: row.global_roles,
      clubRoles: row.club_roles,
      teamRoles: row.team_roles,
      canManageLogin: canManageLoginFor({ actorIsPlatformAdmin, ownsTarget, targetIsPlatformAdmin: platformAdministration }),
      capabilities: {
        coachWorkspace,
        athleteWorkspace: row.is_athlete,
        platformAdministration,
      },
    };
  }
}

// Takes the full req (not req.user) - canManageAthlete reads req.authz,
// loaded once per request by attachAuthorizationContext. This previously
// took req.user by mistake, so req.authz was undefined inside
// canManageAthlete and any GET /organization request that actually had a
// pending/decided program-access row to check crashed with a 500 (same
// class of bug as the earlier resolveAthleteClubTeam fix, just in a
// function Phase 3 never touched, so it stayed dormant until production
// data happened to include a matching program_access row).
async function loadProgramAccessRequests(req) {
  const result = await query(
    `select
       pa.id,
       pa.plan_id,
       pa.user_id,
       pa.access_type,
       pa.status,
       pa.created_at,
       pa.updated_at,
       coalesce(p.name, 'Program') as program_name,
       p.library_category,
       a.id as athlete_id,
       a.athlete_id as athlete_code,
       coalesce(a.display_name, a.full_name, a.athlete_id) as athlete_name,
       a.image_url as athlete_image_url,
       u.email as athlete_email
     from library.program_access pa
     join plans.plans p on p.id = pa.plan_id
     join public.users u on u.id = pa.user_id
     join lateral (
       select athlete.*
       from public.athletes athlete
       where athlete.user_id = pa.user_id
          or exists (
          select 1
          from public.user_athletes ua
          where ua.user_id = pa.user_id
            and ua.athlete_id = athlete.id
            and ua.relationship_type = 'athlete'
            and ua.is_active = true
          )
       order by case when athlete.user_id = pa.user_id then 0 else 1 end,
                athlete.updated_at desc nulls last,
                athlete.created_at desc nulls last
       limit 1
     ) a on true
     where pa.status in ('requested', 'rejected', 'accessed', 'used', 'completed')
       and coalesce(a.is_active, true)
     order by
       case pa.status
         when 'requested' then 0
         when 'accessed' then 1
         when 'used' then 2
         when 'completed' then 3
         when 'rejected' then 4
         else 5
       end,
       pa.updated_at desc,
       pa.created_at desc
     limit 100`,
  );
  // Was one canManageAthlete call per row (N extra queries for N rows,
  // worse for repeat rows of the same athlete since each one re-checked the
  // exact same access). canManageAthletes resolves the whole set in a
  // single batch query, then this just filters the already-ordered rows -
  // .filter() preserves relative order, so the existing status/updated_at
  // ordering from the SQL above is untouched.
  const manageableAthleteIds = await canManageAthletes(req, result.rows.map((row) => row.athlete_id));
  return result.rows.filter((row) => manageableAthleteIds.has(String(row.athlete_id)));
}

async function loadProgramAccessRequest(accessId) {
  const result = await query(
    `select distinct
       pa.id,
       pa.status,
       pa.plan_id,
       pa.user_id,
       coalesce(p.name, 'Program') as program_name,
       a.id as athlete_id
     from library.program_access pa
     join plans.plans p on p.id = pa.plan_id
     join public.users u on u.id = pa.user_id
     join public.athletes a on a.user_id = pa.user_id
        or exists (
          select 1
          from public.user_athletes ua
          where ua.user_id = pa.user_id
            and ua.athlete_id = a.id
            and ua.relationship_type = 'athlete'
            and ua.is_active = true
        )
     where pa.id = $1
     limit 1`,
    [accessId],
  );
  return result.rows[0] || null;
}

async function notifyProgramAccessDecision(request, actor, decision) {
  await createNotification({
    recipientUserId: request.user_id,
    actorUserId: actor?.id || null,
    type: decision === "approved" ? "program_access_approved" : "program_access_rejected",
    title: decision === "approved" ? "Program approved" : "Program request rejected",
    body: decision === "approved"
      ? `${request.program_name || "Program"} is now available.`
      : `${request.program_name || "Program"} was not approved.`,
    entityType: "program_access",
    entityId: request.id,
    href: "/athlete",
    metadata: { planId: request.plan_id, status: decision },
  });
}

async function loadManagedAthletes(req) {
  const result = await query(
    `select
       a.id, a.athlete_id, a.source_external_id,
       coalesce(a.display_name, a.full_name, concat_ws(' ', a.first_name, a.last_name), a.athlete_id) as name,
       a.image_url, coalesce(a.is_active, true) as is_active,
       -- Legacy "primary" pointer only - informational display fallback,
       -- never authoritative. An athlete can hold several active club/team
       -- memberships at once; see the memberships array below for the real,
       -- current relationship set (used by team/club-scoped views and by
       -- the archive/restore actions to know exactly which relationship is
       -- being changed).
       a.club_id, c.name as club_name, a.team_id, t.name as team_name, a.user_id,
       case when a.user_id is null then null else coalesce(u.is_active, false) end as login_active,
       coalesce(memberships.data, '[]'::json) as memberships,
       exists (
         select 1 from public.user_athletes ua_mine
         where ua_mine.user_id = $1 and ua_mine.athlete_id = a.id and ua_mine.relationship_type = 'coach' and ua_mine.is_active = true
       ) as has_my_active_coach_relationship,
       exists (
         select 1 from public.user_athletes ua_mine_archived
         where ua_mine_archived.user_id = $1 and ua_mine_archived.athlete_id = a.id and ua_mine_archived.relationship_type = 'coach' and ua_mine_archived.is_active = false
       ) as has_my_archived_coach_relationship,
       -- True only when the viewer has a currently ACTIVE tie to this
       -- athlete (platform admin, is the athlete themselves, an active
       -- private-coach relationship, or an active team/club membership in a
       -- team/club they manage). The row can still be RETURNED by the query
       -- below when only an archived tie remains (so Show archived/Restore
       -- work) - this flag is what the frontend must use to decide whether
       -- the row belongs in the normal active list, never is_active alone.
       -- coalesced to false: a.user_id = $1 is NULL (not false) whenever
       -- a.user_id itself is NULL, and NULL would otherwise propagate through
       -- the ORs and surface as SQL NULL / JS null in the JSON response
       -- instead of a clean boolean (a WHERE clause silently treats NULL as
       -- "no match", but a plain SELECTed column does not get that same
       -- coercion).
       coalesce(
         $2::boolean
         or a.user_id = $1
         or exists (select 1 from public.user_athletes ua_access where ua_access.user_id = $1 and ua_access.athlete_id = a.id and ua_access.is_active = true)
         or exists (
           select 1
           from public.user_team_roles utr_access
           join public.athlete_memberships tm_access
             on tm_access.team_id = utr_access.team_id and tm_access.membership_type = 'team' and tm_access.status = 'active'
           where utr_access.user_id = $1 and utr_access.is_active = true and utr_access.team_id = any($4::uuid[]) and tm_access.athlete_id = a.id
         )
         or exists (
           select 1
           from public.user_club_roles ucr_access
           join public.athlete_memberships cm_access
             on cm_access.club_id = ucr_access.club_id and cm_access.membership_type = 'club' and cm_access.status = 'active'
           where ucr_access.user_id = $1 and ucr_access.is_active = true and ucr_access.club_id = any($3::uuid[]) and cm_access.athlete_id = a.id
         ),
         false
       ) as has_active_access,
       -- True when the linked account also holds any real staff/coach/admin
       -- capability, so the frontend can show a locked "multi-role" state
       -- instead of a plain toggle (see PUT /athletes/:id/login-status,
       -- which independently re-checks this server-side regardless of what
       -- the client renders). Mirrors that same endpoint's targetAuthz check
       -- (platformRoles/isIndependentCoach via user_global_roles, plus
       -- clubRoles/teamRoles) exactly - never role_hint, which can now
       -- disagree with reality in both directions (a role_hint='athlete'
       -- account can genuinely hold a real staff role, and a stale staff
       -- role_hint with no matching row grants nothing).
       case when a.user_id is null then false else (
         exists (select 1 from public.user_global_roles ugr4 where ugr4.user_id = a.user_id and ugr4.is_active = true)
         or exists (select 1 from public.user_club_roles ucr4 where ucr4.user_id = a.user_id and ucr4.is_active = true)
         or exists (select 1 from public.user_team_roles utr4 where utr4.user_id = a.user_id and utr4.is_active = true)
       ) end as login_is_multi_role,
       -- The login's exercise language (owner, 2026-11-03), read through
       -- to_jsonb like GET /api/auth/me, so a database without the column yet
       -- (the local development database) still lists athletes. The jsonb
       -- holds the whole user row: take nothing from it but this one key.
       case when u.id is null then null else coalesce(to_jsonb(u) ->> 'content_language', 'sr') end as content_language,
       coalesce(ala.can_view_coach_library, true) as can_view_coach_library,
       coalesce(ala.can_view_team_library, false) as can_view_team_library,
       coalesce(ala.can_view_club_library, false) as can_view_club_library,
       coalesce(ala.can_view_optimove_library, false) as can_view_optimove_library,
       coalesce(ala.can_view_marketplace, false) as can_view_marketplace,
       coalesce(ala.can_view_coach_profiles, true) as can_view_coach_profiles,
       coalesce(ala.can_view_club_coach_profiles, false) as can_view_club_coach_profiles,
       coalesce(ala.can_view_public_coach_profiles, false) as can_view_public_coach_profiles,
       coalesce(ala.can_contact_visible_coaches, true) as can_contact_visible_coaches,
       coalesce(ala.can_view_assigned_exercises, true) as can_view_assigned_exercises,
       coalesce(ala.can_view_coach_exercise_library, false) as can_view_coach_exercise_library,
       coalesce(ala.can_view_team_exercise_library, false) as can_view_team_exercise_library,
       coalesce(ala.can_view_club_exercise_library, false) as can_view_club_exercise_library,
       coalesce(ala.can_view_optimove_exercise_library, false) as can_view_optimove_exercise_library,
       coalesce(ala.can_view_exercise_groups, false) as can_view_exercise_groups,
       coalesce(ala.free_only, true) as free_only,
       coalesce(ala.require_approval, true) as require_approval,
       coalesce(ala.selected_programs_only, false) as selected_programs_only
     from public.athletes a
     left join public.clubs c on c.id = a.club_id
     left join public.teams t on t.id = a.team_id
     left join public.users u on u.id = a.user_id
     left join public.athlete_library_access ala on ala.athlete_id = a.id
     left join lateral (
       select json_agg(json_build_object(
         'id', m.id,
         'membershipType', m.membership_type,
         'status', m.status,
         'clubId', m.club_id,
         'clubName', mc.name,
         'teamId', m.team_id,
         'teamName', mt.name,
         'archivedAt', m.archived_at,
         'archiveReason', m.archive_reason
       ) order by m.membership_type, mc.name, mt.name) as data
       from public.athlete_memberships m
       left join public.clubs mc on mc.id = m.club_id
       left join public.teams mt on mt.id = m.team_id
       where m.athlete_id = a.id
     ) memberships on true
     where (
         $2::boolean
         or a.user_id = $1
         or exists (select 1 from public.user_athletes ua where ua.user_id = $1 and ua.athlete_id = a.id and ua.is_active = true)
         or exists (
           select 1
           from public.user_team_roles utr
           join public.athlete_memberships tm
             on tm.team_id = utr.team_id and tm.membership_type = 'team' and tm.status = 'active'
           where utr.user_id = $1 and utr.is_active = true and utr.team_id = any($4::uuid[]) and tm.athlete_id = a.id
         )
         or exists (
           select 1
           from public.user_club_roles ucr
           join public.athlete_memberships cm
             on cm.club_id = ucr.club_id and cm.membership_type = 'club' and cm.status = 'active'
           where ucr.user_id = $1 and ucr.is_active = true and ucr.club_id = any($3::uuid[]) and cm.athlete_id = a.id
         )
         -- Also surface a row whose only remaining tie to this viewer is an
         -- ARCHIVED relationship they still own/manage, so "Show archived"
         -- has something to render and Restore has something to act on.
         -- This is visibility only - it never implies active access; every
         -- write endpoint (canManageAthlete and the permission checks)
         -- independently re-checks against ACTIVE rows only.
         or exists (
           select 1 from public.user_athletes ua_archived
           where ua_archived.user_id = $1 and ua_archived.athlete_id = a.id and ua_archived.relationship_type = 'coach' and ua_archived.is_active = false
         )
         or exists (
           select 1
           from public.user_team_roles utr_archived
           join public.athlete_memberships tm_archived
             on tm_archived.team_id = utr_archived.team_id and tm_archived.membership_type = 'team' and tm_archived.status = 'archived'
           where utr_archived.user_id = $1 and utr_archived.is_active = true and utr_archived.team_id = any($4::uuid[]) and tm_archived.athlete_id = a.id
         )
         or exists (
           select 1
           from public.user_club_roles ucr_archived
           join public.athlete_memberships cm_archived
             on cm_archived.club_id = ucr_archived.club_id and cm_archived.membership_type = 'club' and cm_archived.status = 'archived'
           where ucr_archived.user_id = $1 and ucr_archived.is_active = true and ucr_archived.club_id = any($3::uuid[]) and cm_archived.athlete_id = a.id
         )
       )
     order by nullif(regexp_replace(coalesce(a.source_external_id, a.athlete_id), '\\D', '', 'g'), '')::numeric nulls last,
              name`,
    // Roles V-2: every club / team branch also needs athletes.view there ($3 clubs, $4 teams; athleteViewScopes).
    [req.user.id, isPlatformAdministrator(req.authz), ...athleteViewScopeArrays(req)],
  );
  return result.rows;
}

function athleteViewScopeArrays(req) {
  if (isPlatformAdministrator(req.authz)) return [[], []];
  const { clubIds, teamIds } = athleteViewScopes(req);
  return [clubIds, teamIds];
}

async function saveAthleteLibraryAccess(athleteId, managedByUserId, body, { partial = false } = {}) {
  const current = partial
    ? (await query(`select * from public.athlete_library_access where athlete_id = $1 limit 1`, [athleteId])).rows[0] || {}
    : {};
  const value = (bodyKey, dbKey, fallback) => (partial && body[bodyKey] === undefined ? bool(current[dbKey], fallback) : bool(body[bodyKey], fallback));
  const result = await query(
    `insert into public.athlete_library_access (
       athlete_id,
       managed_by_user_id,
       can_view_coach_library,
       can_view_team_library,
       can_view_club_library,
       can_view_optimove_library,
       can_view_marketplace,
       can_view_coach_profiles,
       can_view_club_coach_profiles,
       can_view_public_coach_profiles,
       can_contact_visible_coaches,
       can_view_assigned_exercises,
       can_view_coach_exercise_library,
       can_view_team_exercise_library,
       can_view_club_exercise_library,
       can_view_optimove_exercise_library,
       can_view_exercise_groups,
       free_only,
       require_approval,
       selected_programs_only
     )
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
     on conflict (athlete_id) do update set
       managed_by_user_id = excluded.managed_by_user_id,
       can_view_coach_library = excluded.can_view_coach_library,
       can_view_team_library = excluded.can_view_team_library,
       can_view_club_library = excluded.can_view_club_library,
       can_view_optimove_library = excluded.can_view_optimove_library,
       can_view_marketplace = excluded.can_view_marketplace,
       can_view_coach_profiles = excluded.can_view_coach_profiles,
       can_view_club_coach_profiles = excluded.can_view_club_coach_profiles,
       can_view_public_coach_profiles = excluded.can_view_public_coach_profiles,
       can_contact_visible_coaches = excluded.can_contact_visible_coaches,
       can_view_assigned_exercises = excluded.can_view_assigned_exercises,
       can_view_coach_exercise_library = excluded.can_view_coach_exercise_library,
       can_view_team_exercise_library = excluded.can_view_team_exercise_library,
       can_view_club_exercise_library = excluded.can_view_club_exercise_library,
       can_view_optimove_exercise_library = excluded.can_view_optimove_exercise_library,
       can_view_exercise_groups = excluded.can_view_exercise_groups,
       free_only = excluded.free_only,
       require_approval = excluded.require_approval,
       selected_programs_only = excluded.selected_programs_only,
       updated_at = now()
     returning athlete_id, can_view_coach_library, can_view_team_library, can_view_club_library, can_view_optimove_library,
       can_view_marketplace, can_view_coach_profiles, can_view_club_coach_profiles,
       can_view_public_coach_profiles, can_contact_visible_coaches, can_view_assigned_exercises,
       can_view_coach_exercise_library, can_view_team_exercise_library, can_view_club_exercise_library, can_view_optimove_exercise_library,
       can_view_exercise_groups, free_only, require_approval, selected_programs_only`,
    [
      athleteId,
      managedByUserId,
      value("canViewCoachLibrary", "can_view_coach_library", true),
      value("canViewTeamLibrary", "can_view_team_library", false),
      value("canViewClubLibrary", "can_view_club_library", false),
      value("canViewOptimoveLibrary", "can_view_optimove_library", false),
      value("canViewMarketplace", "can_view_marketplace", false),
      value("canViewCoachProfiles", "can_view_coach_profiles", true),
      value("canViewClubCoachProfiles", "can_view_club_coach_profiles", false),
      value("canViewPublicCoachProfiles", "can_view_public_coach_profiles", false),
      value("canContactVisibleCoaches", "can_contact_visible_coaches", true),
      value("canViewAssignedExercises", "can_view_assigned_exercises", true),
      value("canViewCoachExerciseLibrary", "can_view_coach_exercise_library", false),
      value("canViewTeamExerciseLibrary", "can_view_team_exercise_library", false),
      value("canViewClubExerciseLibrary", "can_view_club_exercise_library", false),
      value("canViewOptimoveExerciseLibrary", "can_view_optimove_exercise_library", false),
      value("canViewExerciseGroups", "can_view_exercise_groups", false),
      value("freeOnly", "free_only", true),
      value("requireApproval", "require_approval", true),
      value("selectedProgramsOnly", "selected_programs_only", false),
    ],
  );
  return result.rows[0];
}

// Platform/club/team scope comes from req.authz (loaded once per request by
// attachAuthorizationContext) - no re-querying user_club_roles/user_team_roles
// here. Athlete-level access still needs one targeted query since a specific
// athlete's own club/team isn't preloaded for every request.
// Uses athlete_memberships (active rows only) for club/team scope, never the
// legacy athletes.club_id/team_id pointer - an athlete can hold several
// active club/team memberships at once, and an archived membership must
// never grant management access again.
async function canManageAthlete(req, athleteId) {
  if (isPlatformAdministrator(req.authz)) return true;
  const result = await query(
    `select 1
     from public.athletes a
     where a.id = $2
       and (
         a.user_id = $1
         or exists (select 1 from public.user_athletes ua where ua.user_id = $1 and ua.athlete_id = a.id and ua.is_active = true)
         or exists (
           select 1
           from public.user_team_roles utr
           join public.athlete_memberships tm
             on tm.team_id = utr.team_id and tm.membership_type = 'team' and tm.status = 'active'
           where utr.user_id = $1 and utr.is_active = true and tm.athlete_id = a.id
         )
         or exists (
           select 1
           from public.user_club_roles ucr
           join public.athlete_memberships cm
             on cm.club_id = ucr.club_id and cm.membership_type = 'club' and cm.status = 'active'
           where ucr.user_id = $1 and ucr.is_active = true and cm.athlete_id = a.id
         )
       )
     limit 1`,
    [req.user.id, athleteId],
  );
  return result.rowCount > 0;
}

// perf/program-access-batch-authorization: batch equivalent of
// canManageAthlete, for call sites (loadProgramAccessRequests) that need the
// same decision for a whole list of athlete ids without N separate queries.
// Mirrors canManageAthlete's own branches exactly - see that function for
// the source of truth this was derived from - just restructured so each
// branch runs once for the whole set instead of once per athlete:
//   - a.user_id = $1 (an athlete managing their own profile row): resolved
//     from req.authz.athleteId (already loaded once per request by
//     loadAuthorizationContext - selecting the exact same
//     `public.athletes where user_id = $1` row), no extra query.
//   - the user_athletes existence check (deliberately NOT filtered by
//     relationship_type, matching canManageAthlete precisely) and both
//     athlete_memberships checks (club/team) are folded into one UNION
//     query, since club_admin/team_coach role ids are already sitting in
//     req.authz.clubRoles/teamRoles (loaded with the identical
//     is_active = true filter canManageAthlete's own EXISTS joins use) and
//     don't need re-querying user_club_roles/user_team_roles at all.
// A platform admin short-circuits with no query at all, same as
// canManageAthlete. An empty athleteIds list also short-circuits with no
// query - there is nothing to authorize.
// `executor` defaults to the real pooled `query`; tests pass a wrapping
// executor to count real SQL calls without relying on wall-clock timing.
async function canManageAthletes(req, athleteIds, executor = { query }) {
  const uniqueIds = [...new Set((athleteIds || []).filter(Boolean).map(String))];
  if (!uniqueIds.length) return new Set();
  if (isPlatformAdministrator(req.authz)) return new Set(uniqueIds);

  const manageable = new Set();
  const ownAthleteId = req.authz?.athleteId ? String(req.authz.athleteId) : null;
  if (ownAthleteId && uniqueIds.includes(ownAthleteId)) manageable.add(ownAthleteId);

  const adminClubIds = (req.authz?.clubRoles || []).filter((r) => r.role === "club_admin").map((r) => r.clubId);
  const coachTeamIds = (req.authz?.teamRoles || []).filter((r) => r.role === "team_coach").map((r) => r.teamId);

  const result = await executor.query(
    `select distinct athlete_id
     from (
       select ua.athlete_id
       from public.user_athletes ua
       where ua.user_id = $1
         and ua.athlete_id = any($2::uuid[])
         and ua.is_active = true
       union
       select tm.athlete_id
       from public.athlete_memberships tm
       where tm.membership_type = 'team'
         and tm.status = 'active'
         and tm.team_id = any($3::uuid[])
         and tm.athlete_id = any($2::uuid[])
       union
       select cm.athlete_id
       from public.athlete_memberships cm
       where cm.membership_type = 'club'
         and cm.status = 'active'
         and cm.club_id = any($4::uuid[])
         and cm.athlete_id = any($2::uuid[])
     ) matched`,
    [req.user.id, uniqueIds, coachTeamIds, adminClubIds],
  );
  for (const row of result.rows) manageable.add(String(row.athlete_id));
  return manageable;
}


// Takes the full req (not req.user) - the can() checks read
// req.authz, loaded once per request by attachAuthorizationContext. This
// previously took req.user by mistake, which meant req.authz was undefined
// inside those checks and any create/edit athlete request that actually
// supplied a clubId or teamId crashed with a 500 (found while touching this
// code for Phase 3's membership changes; fixed here since it's the same line).
async function resolveAthleteClubTeam(req, requestedClubId, requestedTeamId) {
  let clubId = clean(requestedClubId) || null;
  const teamId = clean(requestedTeamId) || null;
  if (clubId && !can(req.authz, "athletes.manage", clubScope(clubId))) {
    const error = new Error("Club is outside your access.");
    error.status = 403;
    throw error;
  }
  if (!teamId) return { clubId, teamId: null };
  if (!can(req.authz, "athletes.manage", teamScope(teamId))) {
    const error = new Error("Team is outside your access.");
    error.status = 403;
    throw error;
  }
  const result = await query(`select id, club_id, coalesce(is_active, true) as active from public.teams where id = $1 limit 1`, [teamId]);
  const team = result.rows[0];
  if (!team) {
    const error = new Error("Team not found.");
    error.status = 404;
    throw error;
  }
  // D45: an archived team is told apart from a missing one (the rights above
  // were decided first, so this reveals nothing).
  if (!team.active) throw Object.assign(new Error(TEAM_ARCHIVED.message), { status: 409, code: TEAM_ARCHIVED.error });
  if (clubId && String(clubId) !== String(team.club_id)) {
    const error = new Error("Selected team does not belong to the selected club.");
    error.status = 400;
    throw error;
  }
  return { clubId: team.club_id, teamId: team.id };
}

// Creates a new active athlete_memberships row unless an identical active one
// already exists (an athlete may hold several DIFFERENT active club/team
// memberships at once - this only guards against an exact duplicate, per the
// partial unique indexes in the athlete_memberships migration). teamId is
// null for a club-only membership.
// A (athlete, club, team, membership_type) combination identifies ONE
// membership across its whole lifecycle - reactivating it always reuses the
// same row (status flips active <-> archived) instead of inserting a new
// one. Inserting a fresh row every time an archived membership was re-added
// used to leave several archived rows behind after repeated
// archive/add/archive cycles, which then made a later "restore" (a single
// UPDATE ... WHERE status = 'archived') match more than one row at once and
// collide with the partial unique "one active row" index.
// Must be called with a real client already inside a transaction (this
// function takes a row lock via FOR UPDATE, which only holds meaningfully
// inside an explicit transaction) - never a bare pool/query.
async function ensureActiveMembership(client, athleteId, clubId, teamId, membershipType, createdByUserId) {
  if (membershipType === "team") await requireActiveTeam(client, teamId);
  const existing = await client.query(
    `select id, status from public.athlete_memberships
     where athlete_id = $1 and club_id = $2 and membership_type = $3
       and team_id is not distinct from $4
     order by created_at desc
     limit 1
     for update`,
    [athleteId, clubId, membershipType, teamId],
  );
  if (existing.rows[0]) {
    if (existing.rows[0].status !== "active") {
      await client.query(
        `update public.athlete_memberships
         set status = 'active', archived_at = null, archived_by_user_id = null, archive_reason = null, updated_at = now()
         where id = $1`,
        [existing.rows[0].id],
      );
    }
    return existing.rows[0].id;
  }
  const inserted = await client.query(
    `insert into public.athlete_memberships (athlete_id, club_id, team_id, membership_type, status, created_by_user_id)
     values ($1, $2, $3, $4, 'active', $5)
     returning id`,
    [athleteId, clubId, teamId, membershipType, createdByUserId],
  );
  return inserted.rows[0].id;
}

// D45: an archived team takes no member. Locks the active team row FOR SHARE
// (the team archive's lock waits for it, and it waits for the archive), so a
// team membership never becomes active in an archived team. Null when the team
// is archived or missing. Inside a transaction only.
async function lockActiveTeam(client, teamId) {
  return (await client.query(
    `select id, club_id from public.teams where id = $1 and coalesce(is_active, true) for share`,
    [teamId],
  )).rows[0] || null;
}

// The first lock of a transaction that makes a team membership active (D45):
// the active team, or the TEAM_ARCHIVED refusal (409), so the team comes
// before the club membership, the team membership and the athlete.
async function requireActiveTeam(client, teamId) {
  const team = await lockActiveTeam(client, teamId);
  if (!team) throw Object.assign(new Error(TEAM_ARCHIVED.message), { status: 409, code: TEAM_ARCHIVED.error });
  return team;
}

// The one way a team membership ends: Remove from team (one athlete) and the
// team archive (every athlete, D45, named by wholeTeam so a missing athlete id
// can never end a whole team). Active team memberships of the team get the
// archived status and its fields (the v25 trigger closes each membership's
// period at archived_at, the time of this statement, after any wait), then each
// athlete's legacy pointer is re-pointed, in athlete order, so two archives
// that share athletes take their rows in the same order. Inside a transaction
// only; returns the ended rows.
async function archiveTeamMemberships(client, { teamId, athleteId = null, wholeTeam = false, userId, reason = null }) {
  if (!athleteId === !wholeTeam) throw new Error("archiveTeamMemberships: one athlete or the whole team");
  const result = await client.query(
    `update public.athlete_memberships
     set status = 'archived', archived_at = clock_timestamp(), archived_by_user_id = $1, archive_reason = $2, updated_at = now()
     where team_id = $3 and membership_type = 'team' and status = 'active' and ($4::uuid is null or athlete_id = $4::uuid)
     returning id, athlete_id`,
    [userId, reason, teamId, athleteId],
  );
  const athleteIds = [...new Set(result.rows.map((row) => String(row.athlete_id)))].sort();
  for (const id of athleteIds) await syncLegacyAthletePointer(id, client);
  return result.rows;
}

// Re-points the legacy athletes.club_id/team_id "primary" pointer only when
// it has gone stale (no longer matches any of the athlete's remaining active
// memberships of that type) - archiving or restoring a membership never
// churns the pointer if it's still valid. Deterministic choice when a nudge
// IS needed: the most recently created remaining active membership, or NULL
// if none remain. Authorization never reads this pointer (see
// athleteAccessPredicate/canManageAthlete/loadManagedAthletes) - it exists
// only for old call sites and simple display.
async function syncLegacyAthletePointer(athleteId, client = { query }) {
  await client.query(
    `update public.athletes a
     set club_id = (
       select m.club_id from public.athlete_memberships m
       where m.athlete_id = a.id and m.membership_type = 'club' and m.status = 'active'
       order by m.created_at desc, m.id desc limit 1
     ),
     updated_at = now()
     where a.id = $1
       and (
         a.club_id is null
         or not exists (
           select 1 from public.athlete_memberships m2
           where m2.athlete_id = a.id and m2.membership_type = 'club' and m2.status = 'active' and m2.club_id = a.club_id
         )
       )`,
    [athleteId],
  );
  await client.query(
    `update public.athletes a
     set team_id = (
       select m.team_id from public.athlete_memberships m
       where m.athlete_id = a.id and m.membership_type = 'team' and m.status = 'active'
       order by m.created_at desc, m.id desc limit 1
     ),
     updated_at = now()
     where a.id = $1
       and (
         a.team_id is null
         or not exists (
           select 1 from public.athlete_memberships m2
           where m2.athlete_id = a.id and m2.membership_type = 'team' and m2.status = 'active' and m2.team_id = a.team_id
         )
       )`,
    [athleteId],
  );
}

// Only a platform admin can ever hand out role_hint="platform_admin" here -
// a club admin's allowed set deliberately excludes it, and this is now keyed
// off req.authz's real scoped roles rather than the role_hint string, so a
// role_hint that merely SAYS "club_admin" with no actual user_club_roles row
// gets no more than the generic-user default.
function allowedUserRole(authz, requestedRole) {
  const role = clean(requestedRole).toLowerCase();
  const platformRoles = new Set(["platform_admin", "club_admin", "team_coach", "coach", "athlete"]);
  const clubRoles = new Set(["club_admin", "team_coach", "coach", "athlete"]);
  if (isPlatformAdministrator(authz)) return platformRoles.has(role) ? role : "coach";
  if (authz.clubRoles.length > 0) return clubRoles.has(role) ? role : "team_coach";
  return "athlete";
}

// Backed by public.athlete_generated_id_seq (see
// migrations/20260808_athlete_id_sequence.sql) - a real DB sequence, not a
// SELECT MAX(...) + 1 read outside any transaction. nextval() is atomic
// regardless of which connection/transaction calls it, so two callers
// (concurrent POST /athletes calls, or two join-application approvals in
// separate transactions - see POST .../athlete-join-applications/:id/approve)
// can never be handed the same value, closing the race the old MAX-based
// approach had. Format is unchanged (a bare digit string) - only the
// generation mechanism changed, so this is a drop-in replacement for every
// existing caller.
async function nextAthleteId() {
  const result = await query(`select nextval('public.athlete_generated_id_seq')::text as next_id`);
  return result.rows[0].next_id;
}

function clean(value) {
  return String(value || "").trim();
}

function bool(value, fallback = false) {
  if (value === true || value === "true" || value === "on" || value === "1") return true;
  if (value === false || value === "false" || value === "0" || value === "") return false;
  return fallback;
}

function hashInviteToken(token) {
  return crypto.createHash("sha256").update(String(token || "")).digest("base64url");
}

// Delegates to the shared backend/src/appOrigin.js so this and auth.js's
// email-verification links are never derived two different ways.
const appOrigin = resolveAppOrigin;

function splitName(value) {
  const parts = clean(value).split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] || "User",
    lastName: parts.slice(1).join(" "),
  };
}

// Exported purely for direct unit/equivalence testing (see
// program-access-batch-authorization.test.mjs) - every real call site still
// goes through the default router export below.
export { canManageAthlete, canManageAthletes };

export default router;
