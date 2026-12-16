// Settings -> Data sources (phase F3b): events and mutations.
//
// Two rules hold everywhere here: opening a form, choosing a coach or typing
// a number sends nothing, and every write goes through a confirmation that
// names both sides first. Cancel only clears the screen.
import {
  approvalMode,
  dataSourcesTeamOptions,
  revokeTarget,
  teamContext,
  canManageCoaches,
  canGrantImports,
  coachUsers,
  grantApprover,
  teamCoachOptions,
  loadDataSourcesTeam,
  resetDataSourcesForms,
  revokeApprover,
  saveGpexeConnection,
  saveTeamTimezone,
  selectDataSourcesTeam,
} from "./data-sources-data.js";
import { addTeamCoach, gpsBusy, openCoachTeam, verifyCoachStep } from "./gps-coach-actions.js";
import { validateFilterableSelects } from "./organization-select.js";
import { state } from "./state.js";

function ds() {
  return state.dataSources;
}

// A refusal the screen can answer on its own, in the same shape the server's
// refusals arrive in, so one mapping renders both.
function localError(code) {
  return { status: 400, code, message: "" };
}

export async function handleDataSourcesAction(action, { render, refresh }) {
  const type = action.dataset.action;
  if (!type || !type.startsWith("data-sources-")) return false;
  const d = ds();

  if (state.workspaceConflict || state.workspaceSwitcher.pending) return true;
  if (type === "data-sources-coaches") {
    if (!gpsBusy(d)) await openCoachTeam(action.dataset.teamId, render);
    return true;
  }
  if (d.gpsClubId && (gpsBusy(d) || d.loading || state.organization.section !== "dataSources")) return true;
  if (type === "data-sources-reload" && d.gpsClubId) {
    await verifyCoachStep("reload", { render, refresh });
    return true;
  }
  if (d.gpsClubId && (d.reviewRequired || d.error)) return true;
  if (d.pairingOnly && /-(coach|grant|revoke)-/.test(type)) return true;
  if (type === "data-sources-coach-open") {
    if (!canManageCoaches() || !approvalMode(d.status)) return true;
    resetDataSourcesForms();
    d.coachOpen = true;
    d.notice = "";
    render();
    return true;
  }
  if (type === "data-sources-new-coach") {
    if (d.coachOpen === true && canManageCoaches() && state.organization.data.canCreateUser) {
      d.coachOpen = "new";
      render();
    }
    return true;
  }
  if (type !== "data-sources-cancel" && !state.organization.data?.isPlatformAdmin
      && !(type === "data-sources-revoke-open" && canGrantImports())
      && !(["data-sources-grant-open", "data-sources-grant-save"].includes(type) && canGrantImports()
        && approvalMode(d.status) && d.status.teamImportSwitch.mode === "pilot")) return true;
  if (type === "data-sources-connect-open") {
    resetDataSourcesForms();
    d.connectOpen = true;
    d.notice = "";
    d.noticeFor = "";
    render();
    return true;
  }
  if (type === "data-sources-tz-open") {
    resetDataSourcesForms();
    d.tzOpen = true;
    d.tzDraft = { timezone: d.timezone?.current?.timezone || "", reason: "" };
    d.notice = "";
    d.noticeFor = "";
    render();
    return true;
  }
  if (type === "data-sources-grant-open") {
    resetDataSourcesForms();
    d.grantOpen = true;
    d.notice = "";
    d.noticeFor = "";
    render();
    return true;
  }
  if (type === "data-sources-revoke-open") {
    resetDataSourcesForms();
    d.revokeConfirm = revokeTarget(action.dataset.grantId || "");
    if (d.gpsClubId && d.revokeConfirm) d.revokeConfirm.context = teamContext();
    d.notice = "";
    d.noticeFor = "";
    render();
    if (d.revokeConfirm && typeof document !== "undefined") {
      const heading = document.querySelector?.('[data-data-sources-form="revoke"] .data-sources-confirm-line');
      heading?.focus({ preventScroll: true });
      heading?.closest("form")?.scrollIntoView({ block: "center" });
    }
    return true;
  }
  if (type === "data-sources-cancel") {
    const grantId = d.revokeConfirm?.grantId;
    resetDataSourcesForms();
    render();
    if (grantId && typeof document !== "undefined") {
      const buttons = document.querySelectorAll?.('[data-action="data-sources-revoke-open"]') || [];
      Array.from(buttons).find(button => button.dataset.grantId === grantId)?.focus();
    }
    return true;
  }
  if (type === "data-sources-toggle-history") {
    d.historyOpen = !d.historyOpen;
    render();
    return true;
  }
  if (type === "data-sources-reload") {
    await loadDataSourcesTeam(render);
    return true;
  }
  if (type === "data-sources-connect-save") {
    if (!d.gpsClubId || await verifyCoachStep("connect", { render, refresh })) await saveGpexeConnection(render);
    return true;
  }
  if (type === "data-sources-grant-save") {
    if (!d.grantConfirm) return true;
    if (!d.gpsClubId || await verifyCoachStep("grant", { render, refresh })) await grantApprover(render);
    return true;
  }
  return false;
}

// Reads one named field of the form. `form.elements` is what a browser
// gives; the suites drive these handlers with the same shape instead of a
// whole document.
function fieldValue(form, name) {
  const field = form.elements?.[name] ?? form.querySelector?.(`[name="${name}"]`) ?? null;
  return String(field?.value ?? "").trim();
}

export async function submitDataSourcesForm(form, { render, refresh }) {
  const kind = form.dataset.dataSourcesForm;
  const d = ds();
  const value = (name) => fieldValue(form, name);

  if (state.workspaceConflict || state.workspaceSwitcher.pending) return;
  if (d.pairingOnly && !["team", "connect", "timezone"].includes(kind)) return;
  if (d.gpsClubId && ((kind === "team" && !d.pairingOnly) || gpsBusy(d) || d.loading || d.error || d.reviewRequired || state.organization.section !== "dataSources")) return;
  if (kind === "save-coach") {
    if (!d.coachConfirm || !canManageCoaches()) return;
    const password = form.elements.password;
    const secret = password?.value;
    if (d.coachConfirm.email && (!secret || secret.length < 8)) return;
    if (password) password.value = "";
    await addTeamCoach({ render, refresh }, secret);
    return;
  }
  if (kind === "coach" || kind === "new-coach") {
    const creating = kind === "new-coach";
    if (d.coachOpen !== (creating ? "new" : true) || !canManageCoaches()) return;
    const userId = creating ? "" : value("userId");
    const email = creating ? value("email").toLowerCase() : "";
    const fullName = creating ? value("fullName") : "";
    if (creating && (!state.organization.data.canCreateUser || !email || !fullName)) return;
    const person = creating ? { label: fullName + " · " + email } : coachUsers(false).find(row => row.value === userId);
    if (!person) return;
    d.coachOpen = false;
    d.coachConfirm = {
      userId, userName: person.label, email, fullName, context: teamContext(), mode: approvalMode(d.status),
      previousRight: Boolean(d.approvers?.some(row => row.active && String(row.userId) === userId)),
      teamMode: d.status?.teamImportSwitch?.mode === "team",
    };
    render();
    return;
  }
  if (!state.organization.data?.isPlatformAdmin
      && !(kind === "revoke" && canGrantImports() && d.revokeConfirm?.coachId)
      && !(kind === "grant" && canGrantImports() && d.grantOpen && approvalMode(d.status)
        && d.status.teamImportSwitch.mode === "pilot")) return;

  if (kind === "team") {
    if (form.querySelectorAll && !validateFilterableSelects(form)) return;
    if (d.pairingOnly && !dataSourcesTeamOptions().some(team => team.value === value("teamId"))) return;
    await selectDataSourcesTeam(value("teamId"), render);
    return;
  }

  if (kind === "connect") {
    const gpexeTeamId = value("gpexeTeamId");
    const reason = value("reason");
    const connected = Boolean(d.status?.settings);
    d.connectDraft = { gpexeTeamId, reason };
    if (!/^[0-9]{1,12}$/.test(gpexeTeamId)) {
      d.connectError = localError("invalid_gpexe_team_id");
      render();
      return;
    }
    if (connected && !reason) {
      d.connectError = localError("change_reason_required");
      render();
      return;
    }
    d.connectError = null;
    d.connectOpen = false;
    d.connectConfirm = { gpexeTeamId, reason };
    render();
    return;
  }

  if (kind === "timezone") {
    const timezone = value("timezone");
    const reason = value("reason");
    d.tzDraft = { timezone, reason };
    if (!reason) {
      d.tzError = localError("reason_required");
      render();
      return;
    }
    if ((d.timezone?.current?.timezone || "") === timezone) {
      d.tzError = localError("timezone_unchanged");
      render();
      return;
    }
    d.tzError = null;
    if (!d.gpsClubId || await verifyCoachStep("timezone", { render, refresh })) await saveTeamTimezone(render);
    return;
  }

  if (kind === "grant") {
    const userId = value("userId");
    const reason = value("reason");
    if (!userId || (d.addedCoachId && d.addedCoachId !== userId)) {
      d.grantError = localError("grantee_not_team_coach");
      render();
      return;
    }
    if (!reason) {
      d.grantError = localError("reason_required");
      render();
      return;
    }
    // The name comes from the same list that built the options, so the
    // confirmation can never name somebody the list does not offer.
    const coach = teamCoachOptions().find((row) => row.value === userId);
    if (!coach) {
      d.grantError = localError("grantee_not_team_coach");
      render();
      return;
    }
    d.grantError = null;
    d.grantOpen = false;
    d.grantConfirm = { userId, userName: coach.label, reason };
    if (d.gpsClubId) Object.assign(d.grantConfirm, { context: teamContext(), mode: approvalMode(d.status) });
    render();
    return;
  }

  if (kind === "revoke") {
    const reason = value("reason");
    if (!d.revokeConfirm) return;
    d.revokeConfirm = { ...d.revokeConfirm, reason };
    if (!reason) {
      d.revokeError = localError("reason_required");
      render();
      return;
    }
    d.revokeError = null;
    if (!d.gpsClubId || await verifyCoachStep("revoke", { render, refresh })) await revokeApprover(render);
  }
}
