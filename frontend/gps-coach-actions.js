// GPS systems -> one team. The role and the individual grant are two
// different capabilities. Each confirmation authorizes exactly one of them.
import { api } from "./api.js";
import { state } from "./state.js";
import { workspaceRevision } from "./workspace-sync.js";
import { markRolesUsersStale } from "./roles-data.js";
import { activeClubId, clubGpsTeams, importSourceEntry, sourceConnectionsAdminContext, writeInFlight } from "./source-connections-data.js";
import { approvalMode, canGrantImports, canManageCoaches, coachUsers, revokeTarget, teamContext, loadDataSourcesTeam, resetDataSourcesForms, resetGpsTeam, selectedTeam, teamCoachOptions } from "./data-sources-data.js";

export function gpsBusy(d) {
  return d.coachBusy || d.verifying || d.grantBusy || d.revokeBusy || d.tzBusy || d.connectBusy;
}

function current(d, generation) {
  return d.generation === generation && state.activeTab === "organization" && state.organization.section === "dataSources"
    && !state.workspaceConflict && !state.workspaceSwitcher.pending && d.gpsClubId === activeClubId() && selectedTeam();
}

function notice(d, message, check = false) {
  resetDataSourcesForms();
  d.notice = message;
  d.noticeFor = "approvers";
  d.reviewRequired = check;
}

export async function openCoachTeam(id, render) {
  const team = clubGpsTeams().find(row => row.id === id);
  if (!team || team.other || writeInFlight() || importSourceEntry() || state.sourceConnections.loading
      || state.workspaceConflict || state.workspaceSwitcher.pending || state.organization.section !== "sourceConnections"
      || !sourceConnectionsAdminContext()) return;
  resetGpsTeam(id, activeClubId());
  if (!state.organization.data.isPlatformAdmin && !canManageCoaches()) return;
  state.organization.section = "dataSources";
  await loadDataSourcesTeam(render);
  if (typeof document !== "undefined" && state.dataSources.teamId === id && state.activeTab === "organization" && state.organization.section === "dataSources") {
    const heading = document.querySelector(".gps-access-header h3");
    heading?.focus({ preventScroll: true });
    if (heading && heading.getBoundingClientRect().top < 0) heading.scrollIntoView({ block: "center" });
  }
}

// Re-read the named team’s roster and active grants
// before acting. Never let a late response pick a different team or user.
export async function verifyCoachStep(kind, { render, refresh }) {
  const d = state.dataSources;
  const generation = d.generation;
  if (!current(d, generation) || !refresh || gpsBusy(d) || d.loading) return false;
  const revision = workspaceRevision();
  d.verifying = true;
  render();
  try {
    const command = { coach: d.coachConfirm, grant: d.grantConfirm, revoke: d.revokeConfirm }[kind];
    const platform = state.organization.data.isPlatformAdmin;
    await refresh();
    if (!current(d, generation)) return false;
    if (platform !== state.organization.data.isPlatformAdmin
        || !clubGpsTeams().some(team => team.id === d.teamId && !team.other)) {
      notice(d, "Team access changed. Reopen GPS systems.", true);
      return false;
    }
    await loadDataSourcesTeam(render);
    if (!current(d, generation) || d.error || revision !== workspaceRevision()) return false;
    if (["coach", "grant", "revoke"].includes(kind)) {
      if (!command || JSON.stringify(command.context) !== JSON.stringify(teamContext())) {
        notice(d, "Account or team changed. Refresh team access.", true);
        return false;
      }
      if (kind !== "revoke" && (!approvalMode(d.status) || command.mode !== approvalMode(d.status))) {
        notice(d, "GPS or approval settings changed. Refresh team access.", true);
        return false;
      }
    }
    if (kind === "reload") {
      notice(d, "Team access refreshed. Review the list before making changes.");
      return true;
    }
    const target = d.coachConfirm;
    const grant = d.grantConfirm;
    if (target?.email && state.organization.data.users.some(user => user.email?.toLowerCase() === target.email)) {
      notice(d, "This email already has an account. Use the existing account instead.");
      return false;
    }
    const removal = kind === "revoke" ? revokeTarget(command.grantId) : null;
    const valid = kind === "coach"
      ? canManageCoaches() && target && (target.email ? state.organization.data.canCreateUser
        : coachUsers(false).some(person => person.value === target.userId && person.label === target.userName))
        && target.teamMode === (d.status?.teamImportSwitch?.mode === "team")
        && target.previousRight === Boolean(d.approvers?.some(row => row.active && String(row.userId) === target.userId))
      : (kind === "grant" || kind === "revoke" ? canGrantImports() : platform) && (kind !== "grant" || (grant && d.status?.teamImportSwitch?.mode !== "team"
        && teamCoachOptions().some(person => person.value === grant.userId && person.label === grant.userName)))
        && (kind !== "revoke" || (removal && removal.userName === command.userName
          && removal.coachId === command.coachId && removal.onTeam === command.onTeam && removal.teamMode === command.teamMode));
    if (!valid) notice(d, "Team access changed. Review the updated list first.");
    return Boolean(valid);
  } catch {
    if (generation === d.generation) notice(d, "Could not verify this team. No change was sent.", true);
    return false;
  } finally {
    if (generation === d.generation) {
      d.verifying = false;
      render();
    }
  }
}

export async function addTeamCoach(handlers, password) {
  const d = state.dataSources;
  const generation = d.generation;
  const target = d.coachConfirm;
  if (!target || !await verifyCoachStep("coach", handlers) || !current(d, generation) || target !== d.coachConfirm) return;
  const { userName, fullName, email } = target;
  let userId = target.userId;
  const context = target.context;
  d.coachBusy = true;
  handlers.render();
  try {
    try {
      if (email) {
        const result = await api("/api/organization/users", {
          method: "POST",
          body: JSON.stringify({ email, fullName, password, scopeType: "team", scopeId: d.teamId, roleHint: "team_coach", teamContext: context }),
        });
        userId = String(result.user.id);
      } else {
        await api(`/api/organization/users/${encodeURIComponent(userId)}/team-roles/${encodeURIComponent(d.teamId)}/team_coach`,
          { method: "PUT", body: JSON.stringify({ teamContext: context }) });
      }
    } catch (error) {
      if (!current(d, generation)) return;
      if (error.status >= 400 && error.status < 500 && error.status !== 408) {
        if (email && error.status === 409) notice(d, "This account already exists. Use the existing account or ask a platform admin.");
        else notice(d, "Could not add this coach. Check your team access.", true);
        return;
      }
      // Lost response: check once by reading. Never replay a write.
    }
    if (!current(d, generation)) return;
    markRolesUsersStale();
    await handlers.refresh();
    if (!current(d, generation)) return;
    if (!userId || !coachUsers(true).some(row => row.value === userId)) {
      notice(d, "Coach assignment not confirmed. Check the team before trying again.", true);
      return;
    }
    notice(d, "Coach added. No individual right was granted.");
    if (!canGrantImports() || (!state.organization.data.isPlatformAdmin && userId === String(state.currentUser.id))) return;
    await loadDataSourcesTeam(handlers.render);
    if (!current(d, generation) || d.error) return;
    if (!approvalMode(d.status) || approvalMode(d.status) !== target.mode) {
      notice(d, "Coach added. Review the updated GPS settings before assigning rights.", true);
    } else if (d.status?.teamImportSwitch?.mode === "team") {
      d.notice = `${userName} is a team coach. Team approval rules apply.`;
    } else if (teamCoachOptions().some(row => row.value === userId)) {
      d.addedCoachId = userId;
      d.grantOpen = true;
    } else {
      d.notice = `${userName} is a team coach and already has an individual right.`;
    }
  } catch {
    if (generation === d.generation) notice(d, "Coach assignment not confirmed. Refresh team access before trying again.", true);
  } finally {
    if (generation === d.generation) {
      d.coachBusy = false;
      handlers.render();
    }
  }
}
