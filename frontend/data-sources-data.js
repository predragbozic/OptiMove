// Settings -> Data sources, the data side (phase F3b). One administrative
// screen for connecting an OptiMove team to the system its data comes from,
// and for deciding who may approve what that system sends. Today the only
// source is GPEXE.
//
// Every call goes to the existing F1/F2/F3a routes under
// /api/training-load/gpexe/teams/:teamId, plus one read-only history route
// added with this phase. Nothing here decides who may do what - the server
// does, again, on every request. A club admin may grant one coach access.
// The database refuses a change of a connection something
// already depends on (migration v24).
//
// The teams and the coaches come from the Settings data the screen already
// has (GET /api/organization), so this phase adds no second source of teams.
import { api } from "./api.js";
import { activeClubId, clubGpsTeams, sourceConnectionsAdminContext } from "./source-connections-data.js";
import { state } from "./state.js";

const BASE = "/api/training-load/gpexe/teams";
// The same page size the route applies (SETTINGS_HISTORY_LIMIT in
// backend/src/gpexeImportService.js): a full page may have older values
// behind it, and the screen says so instead of implying it is everything.
export const SETTINGS_HISTORY_LIMIT = 50;

function ds() {
  return state.dataSources;
}

function teamPath(teamId, rest = "") {
  return `${BASE}/${encodeURIComponent(teamId)}${rest}`;
}

export function errorInfo(error) {
  return {
    status: error?.status ?? 0,
    code: error?.data?.error || error?.message || "error",
    message: error?.data?.message || "",
  };
}

// The teams a platform admin may pick from: the ones Settings already
// loaded. The server still answers 404 for a team outside the caller's
// rights or active workspace, so this list is a convenience, not the rule.
export function dataSourcesTeamOptions() {
  const teams = state.organization?.data?.teams || [];
  return teams.filter(team => !ds().gpsClubId || (
    ds().gpsClubId === activeClubId() && String(team.club_id ?? team.clubId) === ds().gpsClubId
    && team.is_active !== false && team.isActive !== false
  )).map((team) => ({
    value: String(team.id),
    label: team.club_name ? `${team.name} (${team.club_name})` : team.name,
    name: team.name,
    clubName: team.club_name || "",
  }));
}

export function selectedTeam() {
  const teamId = ds().teamId;
  if (!teamId) return null;
  return dataSourcesTeamOptions().find((team) => team.value === String(teamId)) || null;
}

export function teamContext() {
  return { actor: String(state.currentUser.id), type: state.currentUser.activeWorkspace.type, clubId: ds().gpsClubId, teamId: ds().teamId };
}

export function approvalMode(status) {
  const team = status?.teamImportSwitch;
  if (!["team", "pilot"].includes(team?.mode) || typeof team.enabled !== "boolean"
      || typeof status?.importSwitch?.enabled !== "boolean" || ![null, undefined, "ended"].includes(status.gpsBlock)) return "";
  return [team.mode, team.enabled, status.importSwitch.enabled, status.gpsBlock || ""].join("/");
}

export function approvalName(row) {
  const users = state.organization.data?.users || [];
  const person = users.find(user => String(user.id) === String(row.userId));
  return [person?.name || row.userName, person?.email].filter(Boolean).join(" · ");
}

export function revokeTarget(grantId) {
  const active = (ds().approvers || []).filter(row => row.active);
  const row = active.find(row => String(row.id) === grantId);
  if (!row) return null;
  const name = approvalName(row);
  if (!name || active.some(other => other !== row && approvalName(other) === name)) return null;
  const target = { grantId, userName: name, reason: "" };
  if (!state.organization.data?.isPlatformAdmin) {
    const coachId = String(row.userId);
    if (!canGrantImports() || !row.id || coachId === String(state.currentUser.id)) return null;
    const onTeam = coachUsers(true).some(user => user.value === coachId);
    if (!onTeam && !coachUsers(false).some(user => user.value === coachId)) return null;
    Object.assign(target, { coachId, onTeam, teamMode: ds().status?.teamImportSwitch?.mode === "team" });
  }
  return target;
}

export function canManageCoaches() {
  const d = ds();
  return Boolean(!d.pairingOnly && d.gpsClubId && selectedTeam() && sourceConnectionsAdminContext()
    && clubGpsTeams().some(t => t.id === d.teamId && !t.other)
    && state.organization.data?.manageableTeamIds?.some(id => String(id) === d.teamId));
}

export function canGrantImports() {
  if (state.organization.data?.isPlatformAdmin) return true;
  const ctx = sourceConnectionsAdminContext();
  return canManageCoaches() && ctx?.basis === "club_admin" && ctx.clubId === ds().gpsClubId;
}

export function coachUsers(onTeam) {
  const d = ds();
  return (state.organization.data?.users || [])
    .filter(user => onTeam || state.organization.data.isPlatformAdmin || String(user.id) !== String(state.currentUser.id))
    .filter(user => user.id && user.loginActive === true && (user.teamRoles || []).some(role =>
      role.role === "team_coach" && role.isActive && String(role.teamId) === d.teamId) === onTeam)
    .map(user => ({ value: String(user.id), label: [user.name, user.email].filter(Boolean).join(" · ") || "Coach" }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

// Who may be given approval rights. Every condition the database itself
// checks on the grant (v22 validate_gpexe_import_approver: an ACTIVE
// team_coach role for THIS team and an ACTIVE account), plus the ones the
// route answers 409 for (a right already held), so the list never offers a
// name the server would refuse.
export function teamCoachOptions() {
  const teamId = String(ds().teamId || "");
  if (!teamId) return [];
  const granted = new Set((ds().approvers || []).filter((row) => row.active).map((row) => String(row.userId)));
  if (ds().gpsClubId) return coachUsers(true).filter(user => !granted.has(user.value)
    && (state.organization.data?.isPlatformAdmin || user.value !== String(state.currentUser.id)));
  return (state.organization?.data?.users || [])
    .filter((user) => !granted.has(String(user.id)))
    .filter((user) => user.loginActive !== false)
    .filter((user) => (user.teamRoles || []).some((role) => String(role.teamId) === teamId && role.role === "team_coach" && role.isActive))
    .map((user) => ({ value: String(user.id), label: user.name || user.email || "Coach" }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function resetDataSourcesForms() {
  const d = ds();
  d.coachOpen = false;
  d.coachConfirm = null;
  d.addedCoachId = "";
  d.connectOpen = false;
  d.connectConfirm = null;
  d.connectError = null;
  d.connectDraft = { gpexeTeamId: "", reason: "" };
  d.grantOpen = false;
  d.grantConfirm = null;
  d.grantError = null;
  d.revokeConfirm = null;
  d.revokeError = null;
  d.historyOpen = false;
  d.tzOpen = false;
  d.tzError = null;
  d.tzDraft = { timezone: "", reason: "" };
}

export function resetGpsTeam(teamId = "", clubId = "", pairingOnly = false) {
  ds().pairingOnly = pairingOnly;
  ds().gpsClubId = clubId;
  resetTeamState(teamId);
}

function resetTeamState(teamId) {
  const d = ds();
  d.generation += 1;
  d.coachBusy = false;
  d.loading = false;
  d.verifying = false;
  d.reviewRequired = false;
  // A write in flight when the team changes never gets to clear its own
  // flag (its finally below belongs to the old generation), and a stuck one
  // would disable the screen's primary action for good, so the context
  // change clears all three here. Closing a form does not: that would unlock
  // a write that is still running.
  d.connectBusy = false;
  d.tzBusy = false;
  d.timezone = null;
  d.grantBusy = false;
  d.revokeBusy = false;
  d.teamId = String(teamId || "");
  d.status = null;
  d.history = null;
  d.approvers = null;
  d.error = null;
  d.notice = "";
  d.noticeFor = "";
  resetDataSourcesForms();
}

// The Data sources tab was opened: the team on screen is read again, because
// another admin (or another tab) may have changed its connection or a grant
// since it was last read. Dropping the loaded status is what makes the lazy
// load in app.js run again; it cannot loop, because nothing clears the status
// once that load has filled it.
export function enterDataSourcesSection() {
  ds().status = null;
  // app.js only reads again when nothing is loaded AND nothing failed, so a
  // failed read has to be cleared here as well. The guard itself must keep
  // the error check: without it a failing read would retry forever.
  ds().error = null;
}

export async function selectDataSourcesTeam(teamId, render) {
  if (String(teamId || "") === ds().teamId) return;
  resetTeamState(teamId);
  await loadDataSourcesTeam(render);
}

// Entering the tab. Without a chosen team nothing is loaded: the screen
// asks for one first.
export async function loadDataSources(render) {
  const d = ds();
  const options = dataSourcesTeamOptions();
  if (d.teamId && !options.some((team) => team.value === d.teamId)) resetTeamState("");
  if (!d.teamId) {
    d.loading = false;
    return;
  }
  await loadDataSourcesTeam(render);
}

// A response for a team the admin has since switched away from is dropped
// (generation guard), so an older answer never paints over a newer team.
export async function loadDataSourcesTeam(render, checkGrantId = "") {
  const d = ds();
  if (!d.teamId) return;
  const platform = state.organization.data?.isPlatformAdmin;
  if (!platform && !canManageCoaches()) return;
  const generation = d.generation;
  const teamId = d.teamId;
  d.loading = true;
  d.error = null;
  render();
  try {
    if (!platform) {
      // No audit notes or history in the club flow. Never treat an incomplete
      // membership response as an empty set of rights.
      const check = checkGrantId ? `&checkGrantId=${encodeURIComponent(checkGrantId)}` : "";
      const [status, rights] = await Promise.all([
        api(teamPath(teamId, "/status")), api(teamPath(teamId, "/approvers?view=team" + check)),
      ]);
      if (generation === d.generation) {
        if (!Array.isArray(rights?.approvers) || rights.approvers.some(row =>
          row?.active !== true || !row.userId || !row.id)) throw new Error("Missing team rights");
        d.status = { teamImportSwitch: status.teamImportSwitch, importSwitch: status.importSwitch, gpsBlock: status.gpsBlock };
        d.approvers = rights.approvers.map(({ id, userId }) => ({ id, userId, active: true }));
        d.history = null;
        return rights.removed;
      }
      return;
    }
    const [status, history, approvers, timezone] = await Promise.all([
      api(teamPath(teamId, "/status")),
      api(teamPath(teamId, "/settings/history")),
      d.pairingOnly ? { approvers: [] } : api(teamPath(teamId, "/approvers")),
      // v62: a helper read - its failure only marks the time zone as unreadable, never the whole team.
      api(teamPath(teamId, "/session-timezone")).then((r) => r.sessionTimezone || { current: null, history: [] }, (error) => ({ error: errorInfo(error) })),
    ]);
    if (generation !== d.generation) return;
    if (!Array.isArray(approvers?.approvers)) throw new Error("Missing approval list");
    d.status = status;
    d.history = history.history || [];
    d.approvers = approvers.approvers || [];
    d.timezone = timezone;
  } catch (error) {
    if (generation !== d.generation) return;
    d.error = errorInfo(error);
  } finally {
    if (generation === d.generation) {
      d.loading = false;
      render();
    }
  }
}

// ---------------------------------------------------------------------------
// The GPEXE connection
// ---------------------------------------------------------------------------

// Only called from "Confirm": opening the form or typing sends nothing.
export async function saveGpexeConnection(render) {
  const d = ds();
  const confirm = d.connectConfirm;
  if (!confirm || d.connectBusy) return;
  const generation = d.generation;
  const wasConnected = Boolean(d.status?.settings);
  const sameValue = String(d.status?.settings?.gpexeTeamId || "") === String(confirm.gpexeTeamId);
  d.connectBusy = true;
  d.connectError = null;
  render();
  try {
    const body = { gpexeTeamId: confirm.gpexeTeamId };
    if (confirm.reason) body.reason = confirm.reason;
    await api(teamPath(d.teamId, "/settings"), { method: "PUT", body: JSON.stringify(body) });
    if (generation !== d.generation) return;
    resetDataSourcesForms();
    d.noticeFor = "connect";
    d.notice = sameValue
      ? "Nothing changed: this team was already connected to that GPEXE team."
      : wasConnected
        ? "The GPEXE team is changed."
        : "The team is connected to GPEXE.";
  } catch (error) {
    if (generation !== d.generation) return;
    d.connectError = errorInfo(error);
  } finally {
    // Only the generation that started this write may end it: a late answer
    // for a team the admin has left must not unlock the team on screen now.
    if (generation === d.generation) {
      d.connectBusy = false;
      render();
    }
  }
  if (generation === d.generation) await loadDataSourcesTeam(render);
}

// ---------------------------------------------------------------------------
// Who may approve an import
// ---------------------------------------------------------------------------

// v62: the time zones a browser knows, for the picker; the server checks the choice again.
export function timezoneOptions() {
  try {
    if (typeof Intl.supportedValuesOf === "function") return Intl.supportedValuesOf("timeZone");
  } catch {
    // fall through
  }
  return ["Europe/Sarajevo", "Europe/Belgrade", "Europe/Zagreb", "Europe/London", "Europe/Stockholm", "UTC"];
}

// Sets, changes or (timezone null) clears the team's session time zone, with a reason.
export async function saveTeamTimezone(render) {
  const d = ds();
  if (d.tzBusy) return;
  const generation = d.generation;
  const draft = d.tzDraft;
  d.tzBusy = true;
  d.tzError = null;
  render();
  try {
    const answer = await api(teamPath(d.teamId, "/session-timezone"), { method: "PUT", body: JSON.stringify({ timezone: draft.timezone || null, reason: draft.reason }) });
    if (generation !== d.generation) return;
    resetDataSourcesForms();
    d.timezone = answer.sessionTimezone || d.timezone;
    d.noticeFor = "timezone";
    d.notice = (draft.timezone ? `The team's session time zone is ${draft.timezone}.` : "The team's session time zone is cleared.")
      + (answer.sessionTimezone?.readError ? " It was saved, but the details below could not be read again; open the team again to see them." : "");
  } catch (error) {
    if (generation !== d.generation) return;
    d.tzError = errorInfo(error);
  } finally {
    if (generation === d.generation) {
      d.tzBusy = false;
      render();
    }
  }
}

// A lost response is not a refusal. Check the right once by reading the
// team's grants. The original confirmation is never submitted again.
async function reconcileRight(d, generation, confirm, render) {
  const assigning = Boolean(confirm.userId);
  const prior = d.addedCoachId ? "Coach added. " : "";
  resetDataSourcesForms();
  d.noticeFor = "approvers";
  d.notice = prior + "Change not confirmed. Check team access before trying again.";
  d.reviewRequired = true;
  const removed = await loadDataSourcesTeam(render, confirm.coachId ? confirm.grantId : "");
  if (generation !== d.generation || d.error) return;
  if (confirm.coachId) {
    if (removed?.id === confirm.grantId && removed.userId === confirm.coachId
        && !d.approvers?.some(row => row.id === confirm.grantId)) {
      d.notice = removalNotice(confirm, d);
      d.reviewRequired = false;
    }
    render();
    return;
  }
  const verified = d.approvers?.some(row => assigning
    ? row.active && String(row.userId) === confirm.userId
    : !row.active && row.id === confirm.grantId);
  if (verified) {
    d.notice = prior + `Individual import right ${assigning ? "confirmed" : "removed"} for ${confirm.userName}.`;
    d.reviewRequired = false;
  }
}

export async function grantApprover(render) {
  const d = ds();
  const confirm = d.grantConfirm;
  if (!confirm || d.grantBusy || !canGrantImports()) return;
  const generation = d.generation;
  d.grantBusy = true;
  d.grantError = null;
  render();
  try {
    await api(teamPath(d.teamId, "/approvers"), { method: "POST", body: JSON.stringify({ userId: confirm.userId, reason: confirm.reason, teamContext: confirm.context }) });
    if (generation !== d.generation) return;
    resetDataSourcesForms();
    d.noticeFor = "approvers";
    d.notice = `Individual import right saved for ${confirm.userName}.`;
  } catch (error) {
    if (generation !== d.generation) return;
    if (d.gpsClubId && (!error.status || error.status === 408 || error.status >= 500)) return await reconcileRight(d, generation, confirm, render);
    if (d.gpsClubId && [401, 403, 404, 409].includes(error.status)) {
      const prefix = d.addedCoachId ? "Coach added. " : "";
      resetDataSourcesForms();
      const code = errorInfo(error).code;
      if (code === "already_granted") d.notice = prefix + "This coach already has an individual import right. Refresh team access.";
      else if (code === "gpexe_change_busy") d.notice = prefix + "The team is busy. Refresh team access in a moment.";
      else if (code === "team_access_changed") d.notice = prefix + "GPS or approval settings changed. Refresh team access.";
      else if (code === "coach_approval_unavailable") d.notice = prefix + "This coach’s team permissions do not allow import approval. No right was added.";
      else d.notice = prefix + "Approval was refused. Refresh team access before trying again.";
      d.reviewRequired = true;
    } else d.grantError = errorInfo(error);
  } finally {
    if (generation === d.generation) {
      d.grantBusy = false;
      render();
    }
  }
  if (generation === d.generation) await loadDataSourcesTeam(render);
}

function removalNotice(confirm, d) {
  const message = `Individual import right removed for ${confirm.userName}.`;
  if (!confirm.coachId) return message;
  if (d.approvers?.some(row => row.active && String(row.userId) === confirm.coachId && row.id !== confirm.grantId)) {
    return message + " A new individual right is active.";
  }
  if (d.status?.teamImportSwitch?.mode === "team") {
    return message + " Team rules may still allow imports.";
  }
  return message;
}

export async function revokeApprover(render) {
  const d = ds();
  const confirm = d.revokeConfirm;
  if (!confirm || d.revokeBusy || !canGrantImports()) return;
  let saved = false;
  const generation = d.generation;
  d.revokeBusy = true;
  d.revokeError = null;
  render();
  try {
    await api(teamPath(d.teamId, `/approvers/${encodeURIComponent(confirm.grantId)}/revoke`), { method: "POST", body: JSON.stringify({
      reason: confirm.reason, teamContext: confirm.context, coachId: confirm.coachId, onTeam: confirm.onTeam,
    }) });
    if (generation !== d.generation) return;
    resetDataSourcesForms();
    d.noticeFor = "approvers";
    d.notice = removalNotice(confirm, d);
    saved = true;
  } catch (error) {
    if (generation !== d.generation) return;
    if (d.gpsClubId && (!error.status || error.status === 408 || error.status >= 500)) return await reconcileRight(d, generation, confirm, render);
    if (d.gpsClubId && [401, 403, 404, 409].includes(error.status)) {
      resetDataSourcesForms();
      d.notice = errorInfo(error).code === "gpexe_change_busy"
        ? "Team busy. No right was removed. Refresh team access."
        : "Removal was refused. Refresh team access before trying again.";
      d.reviewRequired = true;
    } else d.revokeError = { ...errorInfo(error), scope: "grant" };
  } finally {
    if (generation === d.generation) {
      d.revokeBusy = false;
      render();
    }
  }
  if (generation === d.generation) await loadDataSourcesTeam(render);
  if (saved && generation === d.generation && confirm.coachId && !d.error) {
    d.notice = removalNotice(confirm, d);
    render();
  }
}
