import { state } from "./state.js";

export function roleLabel(user = state.currentUser) {
  const role = String(user?.role || user?.role_hint || "").toLowerCase();
  const labels = {
    platform_admin: "Platform admin",
    general_admin: "Platform admin",
    admin: "Platform admin",
    club_admin: "Club admin",
    team_admin: "Team admin",
    team_coach: "Team coach",
    coach: "Coach",
    athlete: "Athlete",
  };
  return labels[role] || labels[user?.accessScope] || "User";
}

// Once GET /api/auth/me has resolved (loadSession() has run at least once),
// `activeWorkspace` is always present on state.currentUser - even a null
// value means "resolved, but no real workspace at all", which is itself
// meaningful (never falls back to role_hint). Only the bare shape returned
// directly by /login or /invites/:token/accept (before that follow-up /me
// call completes) lacks the key entirely - that brief window is the ONLY
// place the accessScope/role_hint-derived fallback below may still apply.
function hasResolvedWorkspace(user) {
  return Boolean(user) && Object.prototype.hasOwnProperty.call(user, "activeWorkspace");
}

// The workspace types that put an account in a staff context right now -
// never role_hint, and never merely "holds a staff-capable role somewhere"
// (that's req.authz's job) - this is specifically "what is the CURRENTLY
// active workspace showing".
const STAFF_WORKSPACE_TYPES = new Set(["platform", "private_coach", "club", "team"]);

// Roles R4 (docs/ai/roles-r4-contract.md 5.2): the way into a club or a team for an account that holds only a new-style
// role there. A view workspace is never a staff one: it reaches only what the words of /me let through (today the
// Settings sections Overview, Clubs and Teams, `org.view`), and every module that does not know it stays hidden.
export const VIEW_WORKSPACE_TYPES = new Set(["club_view", "team_view"]);

export function isViewWorkspace(user = state.currentUser) {
  return VIEW_WORKSPACE_TYPES.has(user?.activeWorkspace?.type);
}

// The held words of /me as a set, or null without a usable list (read here, not from permission-nav.js, to keep
// access.js free of a circular import).
function heldWords(user) {
  if (!user || user.permissionsUnavailable === true || !Array.isArray(user.permissions)) return null;
  return new Set(user.permissions.filter((word) => typeof word === "string"));
}

export function accessScopeLabel(user = state.currentUser) {
  const workspace = user?.activeWorkspace;
  if (workspace) {
    if (workspace.type === "platform") return "All platform data";
    if (workspace.type === "private_coach") return "Private coaching";
    if (workspace.type === "club" || workspace.type === "club_view") return workspace.label || "Club workspace";
    if (workspace.type === "team" || workspace.type === "team_view") return workspace.label || "Team workspace";
    if (workspace.type === "athlete") return "Athlete view";
  }
  if (hasResolvedWorkspace(user)) return "Workspace";
  // Legacy fallback - only before /me has resolved activeWorkspace.
  const scope = String(user?.accessScope || "").toLowerCase();
  return (
    {
      platform: "All platform data",
      club: "Club workspace",
      team: "Team workspace",
      coach: "Private coach workspace",
      athlete: "Athlete view",
    }[scope] || "Workspace"
  );
}

export function hasOrganizationAccess(user = state.currentUser) {
  if (!user) return false;
  if (hasResolvedWorkspace(user)) {
    // A view workspace reaches Settings only while /me says it holds org.view there (never without a word list).
    if (isViewWorkspace(user)) return Boolean(heldWords(user)?.has("org.view"));
    return STAFF_WORKSPACE_TYPES.has(user.activeWorkspace?.type);
  }
  // Legacy fallback - only before /me has resolved activeWorkspace.
  return String(user?.accessScope || "").toLowerCase() !== "athlete";
}

export function canManageCoachProfile(user = state.currentUser) {
  if (!user || isAthleteMode()) return false;
  if (hasResolvedWorkspace(user)) return STAFF_WORKSPACE_TYPES.has(user.activeWorkspace?.type);
  // Legacy fallback - only before /me has resolved activeWorkspace.
  const role = String(user.role || user.role_hint || "").toLowerCase();
  return (
    ["coach", "team_coach", "team_admin", "club_admin", "platform_admin", "general_admin", "admin"].includes(role) ||
    ["coach", "team", "club", "platform"].includes(String(user.accessScope || "").toLowerCase())
  );
}

export function isAthleteMode() {
  return document.body.classList.contains("athlete-mode");
}

// perf/main-navigation-cache: the account id + active workspace (type and,
// where relevant, scope id) is the part of a view-cache context key that
// every cached view shares - Coaches/Organization/Program Library/Exercise
// Library/Builder drafts all differ per account and per active workspace,
// on top of whatever view-specific filters they add themselves (see
// view-cache.js's buildContextKey). Centralized here so every call site
// derives it the exact same way, rather than five slightly different
// inline reads of state.currentUser.
export function dashboardUsesOrganizationFilter(user = state.currentUser) {
  return ["platform", "club"].includes(user?.activeWorkspace?.type);
}

export function dashboardOrganizationFilterLabel(user = state.currentUser) {
  return user?.activeWorkspace?.type === "platform" ? "Clubs & Teams" : "Teams";
}

export function currentUserWorkspaceContextParts(user = state.currentUser) {
  return [user?.id, user?.activeWorkspace?.type, user?.activeWorkspace?.scopeId];
}
