// Settings -> Source connections (F3c3): events and mutations.
//
// Rules that hold everywhere here: opening a form or typing sends nothing;
// every write goes through a form or a confirmation that names what it
// touches; a username and a password are read from the form on submit, sent
// once and retained nowhere by this code (not in state, a dataset, a URL,
// storage or a log); a second click while a write runs does nothing; Cancel
// only clears the screen; a lost answer is never resent blindly.
import {
  sourceHostProfile,
  activeClubId,
  clubGpsTeams,
  gpsBindingAllowed,
  importSourceEntry,
  selectedGpsTeam,
  selectedGpsTeamId,
  ACCOUNT_LABEL_MAX,
  startSourceCreation,
  UNBIND_REASON_MAX,
  acknowledgeQuestion,
  acknowledgeUncertainty,
  approvePair,
  bindTeam,
  pairableTeams,
  canAcknowledgeUncertainty,
  checkUnconfirmed,
  connectionById,
  createConnection,
  loadSourceConnections,
  newRequestKey,
  readCurrentState,
  resetSourceConnectionsForms,
  selectSourceConnectionsClub,
  sourceConnectionsAdminContext,
  submitCredentials,
  testConnection,
  unbindTeam,
  writeInFlight,
} from "./source-connections-data.js";
import { validateFilterableSelects } from "./organization-select.js";
import { cancelZoneForm, checkZone, handleZoneInput, loadTeamZones, openZoneForm, retryZone, saveZone, zoneFormOpen } from "./source-connections-timezone.js";
import { state } from "./state.js";

function sc() {
  return state.sourceConnections;
}

// A refusal the screen can answer on its own, in the same shape the server's
// refusals arrive in, so one mapping renders both.
function localError(code) {
  return { status: 400, code, message: "" };
}

function clearNotice(d) {
  d.notice = "";
  d.noticeFor = "";
  d.ended = null;
}

// The bound teams can change with a write (a bind, an Unbind, a Test or Reconnect answer): a team that has no session time
// zone line yet gets its read then (code review).
export async function handleSourceConnectionsAction(action, ctx = {}) {
  const handled = await handleSourceConnectionsActionInner(action, ctx);
  if (handled && !String(action?.dataset?.action || "").startsWith("source-connections-zone-") && state.sourceConnections.connections && ctx.render) await loadTeamZones(ctx.render, { onlyMissing: true });
  return handled;
}

export function handleSourceConnectionsInput(target) {
  if (target?.name === "hostKey" && target.closest?.('[data-source-connections-form="create"]')) {
    const profile = sourceHostProfile(target.value);
    const message = !target.value.trim() ? "Enter your GPEXE server."
      : profile ? "" : "Unknown server. Choose a supported GPEXE server before signing in.";
    target.setCustomValidity(message);
    target.setAttribute("aria-invalid", String(Boolean(message)));
    const hint = target.form?.querySelector(".gps-host-hint");
    if (hint) hint.textContent = message || "Server selected · " + profile.hostname;
    return true;
  }
  if (target?.name === "accountLabel") {
    const summary = target.closest?.(".gps-account-label")?.querySelector("summary strong");
    if (summary) {
      summary.textContent = target.value.trim();
      return true;
    }
  }
  return handleZoneInput(target);
}

async function handleSourceConnectionsActionInner(action, { render, openDataSources } = {}) {
  const type = action.dataset.action;
  if (!type || !type.startsWith("source-connections-")) return false;
  const d = sc();
  const connectionId = action.dataset.connectionId || "";
  const entry = importSourceEntry();
  if (entry && !d.unconfirmed && !d.staleAfterWrite && type !== "source-connections-reload") {
    const target = selectedGpsTeam();
    if (!target || target.other || type === "source-connections-gps-team" || type === "source-connections-gps-all") return true;
    if (action.dataset.teamId && action.dataset.teamId !== entry.teamId) return true;
  }

  // The session time zone of a bound team (source-connections-timezone.js; the server decides on every request).
  if (type === "source-connections-zone-change" || type === "source-connections-zone-clear") {
    // One form at a time on the whole screen: not while another connection's form is open either (code review).
    if (writeInFlight() || d.createOpen || d.credentialOpen || d.bindReview || d.pairReview || d.unbindOpen) return true;
    if (openZoneForm(action.dataset.teamId, type === "source-connections-zone-clear" ? "clear" : "change")) render();
    return true;
  }
  if (type === "source-connections-zone-cancel") {
    if (cancelZoneForm(action.dataset.teamId)) render();
    return true;
  }
  if (type === "source-connections-zone-check") {
    await checkZone(String(action.dataset.teamId), render);
    return true;
  }
  if (type === "source-connections-zone-retry") {
    await retryZone(action.dataset.teamId, render);
    return true;
  }
  if (type === "source-connections-gps-team" || type === "source-connections-gps-all") {
    if (writeInFlight() || d.loading || zoneFormOpen() || d.createOpen || d.credentialOpen || d.pairReview || d.bindReview || d.unbindOpen) return true;
    const team = clubGpsTeams().find(t => t.id === action.dataset.teamId);
    if (type === "source-connections-gps-team" && (!team || team.other)) return true;
    d.gpsTeamId = type === "source-connections-gps-team" ? team.id : "";
    // Returning to the overview keeps verified names without expanding every account.
    if (!d.gpsTeamId) {
      for (const attempt of Object.values(d.lastAttempt)) attempt.reviewed = true;
    }
    clearNotice(d);
    if (d.gpsTeamId && !d.connections.length) startSourceCreation();
    render();
    const target = globalThis.document?.querySelector?.(d.gpsTeamId ? ".gps-team-selected" : ".gps-team-overview");
    target?.focus?.();
    return true;
  }
  if (type === "source-connections-create-open") {
    if (writeInFlight()) return true;
    resetSourceConnectionsForms();
    clearNotice(d);
    startSourceCreation();
    render();
    return true;
  }
  if (type === "source-connections-connect-open" || type === "source-connections-reconnect-open") {
    if (writeInFlight() || !connectionById(connectionId)) return true;
    resetSourceConnectionsForms();
    clearNotice(d);
    d.credentialOpen = { connectionId, action: type === "source-connections-reconnect-open" ? "reconnect" : "connect" };
    render();
    return true;
  }
  if (type === "source-connections-test") {
    if (writeInFlight()) return true;
    resetSourceConnectionsForms();
    clearNotice(d);
    await testConnection(render, connectionId);
    return true;
  }
  if (type === "source-connections-toggle-teams") {
    d.teamsOpen = d.teamsOpen === connectionId ? "" : connectionId;
    if (d.lastAttempt[connectionId]) d.lastAttempt[connectionId].reviewed = false;
    render();
    return true;
  }
  if (type === "source-connections-bind-open") {
    if (writeInFlight() || !connectionById(connectionId)) return true;
    const teamId = action.dataset.teamId || "";
    const sourceTeamId = action.dataset.sourceTeamId || "";
    if (!teamId || !sourceTeamId || !gpsBindingAllowed(connectionId, teamId, sourceTeamId)) return true;
    resetSourceConnectionsForms();
    clearNotice(d);
    d.bindReview = { connectionId, teamId, teamName: action.dataset.teamName || "the OptiMove team", sourceTeamId, sourceTeamName: action.dataset.sourceTeamName || "" };
    render();
    return true;
  }
  if (type === "source-connections-pair-open") {
    // Club admin only (the server decides again): approve a pair for a GPEXE team the club's own account sees.
    if (writeInFlight() || !connectionById(connectionId) || sourceConnectionsAdminContext()?.basis !== "club_admin") return true;
    const sourceTeamId = action.dataset.sourceTeamId || "";
    if (!sourceTeamId) return true;
    resetSourceConnectionsForms();
    clearNotice(d);
    const selected = selectedGpsTeamId();
    const target = pairableTeams(connectionById(connectionId)).find(t => String(t.id) === selected);
    d.pairReview = { connectionId, sourceTeamId, sourceTeamName: action.dataset.sourceTeamName || "", teamId: target ? String(target.id) : "" };
    render();
    return true;
  }
  if (type === "source-connections-pair-team") {
    // Choosing a team sends nothing.
    if (d.pairReview && !d.pairBusy) d.pairReview = { ...d.pairReview, teamId: action.value || "" };
    render();
    return true;
  }
  if (type === "source-connections-pair-confirm") {
    await approvePair(render);
    return true;
  }
  if (type === "source-connections-bind-confirm") {
    await bindTeam(render);
    globalThis.document?.querySelector?.(".gps-import-next")?.focus?.();
    return true;
  }
  if (type === "source-connections-unbind-open") {
    if (writeInFlight() || !connectionById(connectionId)) return true;
    resetSourceConnectionsForms();
    clearNotice(d);
    // One key per Unbind attempt: a lost answer is checked with the same
    // key, a fresh form gets a fresh one.
    d.unbindOpen = {
      connectionId, bindingId: action.dataset.bindingId || "", teamId: action.dataset.teamId || "", teamName: action.dataset.teamName || "the team",
      sourceTeamId: action.dataset.sourceTeamId || "", reason: "", requestKey: newRequestKey(),
    };
    render();
    return true;
  }
  if (type === "source-connections-check-result") {
    // Read back a bind. Only Create and Unbind may replay a request key.
    await checkUnconfirmed(render);
    globalThis.document?.querySelector?.(".gps-import-next")?.focus?.();
    return true;
  }
  if (type === "source-connections-read-state") {
    // Connect / Reconnect / Test / create: a read that keeps the marker.
    await readCurrentState(render);
    return true;
  }
  if (type === "source-connections-acknowledge") {
    // Local only: no fetch; asked first, declined (or no way to ask) changes
    // nothing. Never asked while a read runs or for another club's marker.
    if (!canAcknowledgeUncertainty()) return true;
    const ask = globalThis.window?.confirm;
    const confirmed = typeof ask === "function" ? ask(acknowledgeQuestion(d.unconfirmed)) : false;
    if (!confirmed) return true;
    acknowledgeUncertainty();
    render();
    return true;
  }
  if (type === "source-connections-cancel") {
    // Closing a form never unlocks a write that is still running.
    if (d.createOpen && !entry) d.gpsTeamId = "";
    resetSourceConnectionsForms();
    render();
    return true;
  }
  if (type === "source-connections-reload") {
    if (writeInFlight()) return true;
    await loadSourceConnections(render);
    return true;
  }
  if (type === "source-connections-open-pair") {
    // The approved pair is set through the existing Data sources contract
    // (platform admin only); this only switches the tab - behind the same
    // question as any other exit while a write runs.
    if (sourceConnectionsAdminContext()?.basis !== "platform_admin") return true;
    if (!confirmLeaveSourceConnections()) return true;
    // The list of GPEXE teams was read before the pair changes: it is dropped,
    // so the card asks for a new Test on return instead of showing a stale
    // "No approved OptiMove team yet".
    if (connectionId) delete d.lastAttempt[connectionId];
    d.teamsOpen = "";
    if (typeof openDataSources === "function") openDataSources(activeClubId(), selectedGpsTeamId());
    return true;
  }
  return false;
}

// Reads one named field of the form. `form.elements` is what a browser
// gives; the suites drive these handlers with the same shape.
function field(form, name) {
  return form.elements?.[name] ?? form.querySelector?.(`[name="${name}"]`) ?? null;
}
function fieldValue(form, name, { trim = true } = {}) {
  const value = String(field(form, name)?.value ?? "");
  return trim ? value.trim() : value;
}
function clearField(form, name) {
  const element = field(form, name);
  if (element && "value" in element) {
    try { element.value = ""; } catch { /* a read-only test double */ }
  }
}

export async function submitSourceConnectionsForm(form, { render }) {
  await submitSourceConnectionsFormInner(form, { render });
  if (form?.dataset?.sourceConnectionsForm !== "zone" && state.sourceConnections.connections) await loadTeamZones(render, { onlyMissing: true });
}

async function submitSourceConnectionsFormInner(form, { render }) {
  const kind = form.dataset.sourceConnectionsForm;
  const d = sc();
  if (importSourceEntry()) {
    const target = selectedGpsTeam();
    if (!target || target.other || kind === "club") return;
  }

  if (kind === "club") {
    if (form.querySelectorAll && !validateFilterableSelects(form)) return;
    if (writeInFlight()) return;
    await selectSourceConnectionsClub(fieldValue(form, "clubId"), render);
    return;
  }

  if (kind === "create") {
    // S2, "Connect and test": the label and host go to Create (with its own request key); the pair lives in these two
    // locals only, for the one Connect that follows a confirmed Create - never in state, never in the Create request.
    if (writeInFlight()) return;
    const hostKey = sourceHostProfile(fieldValue(form, "hostKey"))?.hostKey || "";
    const accountLabel = fieldValue(form, "accountLabel");
    let username = fieldValue(form, "username");
    let password = fieldValue(form, "password", { trim: false });
    d.createDraft = { hostKey, accountLabel };
    let refusal = null;
    if (!hostKey) refusal = "host_not_allowed";
    else if (!accountLabel) refusal = "account_label_required";
    else if (accountLabel.length > ACCOUNT_LABEL_MAX) refusal = "account_label_too_long";
    else if (!username || !password) refusal = "credentials_required";
    if (refusal) {
      username = password = "";
      d.createError = localError(refusal);
      render();
      return;
    }
    d.createError = null;
    // The password field is blanked only once a request is going (a local refusal keeps what was typed).
    clearField(form, "password");
    try {
      await createConnection(render, { pair: { username, password } });
    } finally {
      username = password = "";
    }
    return;
  }

  if (kind === "credential") {
    if (!d.credentialOpen || d.credentialBusy) return;
    // The pair lives in these two locals for the length of one request.
    // The password is not trimmed (it may begin or end with a space).
    let username = fieldValue(form, "username");
    let password = fieldValue(form, "password", { trim: false });
    clearField(form, "password");
    if (!username || !password) {
      username = password = "";
      d.credentialError = localError("credentials_required");
      render();
      return;
    }
    d.credentialError = null;
    try {
      await submitCredentials(render, { username, password });
    } finally {
      username = password = "";
    }
    return;
  }

  if (kind === "zone") {
    // One write at a time: never while another write of this screen runs or waits for its check (code review).
    if (writeInFlight()) return;
    await saveZone(String(form.dataset.teamId), { timezone: fieldValue(form, "timezone"), reason: fieldValue(form, "reason") }, render);
    return;
  }

  if (kind === "unbind") {
    if (!d.unbindOpen) return;
    const reason = fieldValue(form, "reason");
    d.unbindOpen = { ...d.unbindOpen, reason };
    if (!reason) {
      d.unbindError = localError("reason_required");
      render();
      return;
    }
    if (reason.length > UNBIND_REASON_MAX) {
      d.unbindError = localError("reason_too_long");
      render();
      return;
    }
    d.unbindError = null;
    await unbindTeam(render);
  }
}

// Leaving the screen while a write runs, or while its answer is not
// confirmed, would lose the only view of that outcome: ask first. Declined
// changes nothing.
export function confirmLeaveSourceConnections() {
  if (!writeInFlight()) return true;
  const ask = globalThis.window?.confirm;
  return typeof ask === "function"
    ? ask("A source connection change is still running or its result is not confirmed. Leave this screen anyway?")
    : true;
}

export function handleSourceConnectionsBeforeUnload(event) {
  if (!writeInFlight()) return;
  event.preventDefault();
  event.returnValue = "";
}
