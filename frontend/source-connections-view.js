// Settings -> Source connections (F3c3): what an administrator sees.
//
// One card per source connection of the club (today GPEXE on the approved
// server3 profile): its state first, then the facts, then one primary action
// at a time - Connect account, Test connection, Approve and bind, Reconnect,
// Unbind - each behind a form or a confirmation that names what it touches.
// Plain administrator language in the open; every code inside "Technical
// details". Never a credential part, never the source's own answer, never a
// team the server did not present. Carbon informs the structure (status
// first, the destructive step behind a named confirmation); nothing from
// Carbon runs here.
import {
  ACCOUNT_LABEL_MAX,
  HOST_PROFILES,
  SOURCE_NAME,
  SOURCE_SYSTEM,
  sourceHostProfile,
  UNBIND_REASON_MAX,
  activeClubId,
  clubNameOf,
  clubOptions,
  fmtDateTime,
  hostLabelOf,
  importSourceEntry,
  teamNameOf,
  pairableTeams,
  clubGpsTeams,
  selectedGpsTeam,
  canCheckPending,
  loadedForActiveClub,
  sourceConnectionsAdminContext,
  writeInFlight,
} from "./source-connections-data.js";
import { TIMEZONE_REASON_MAX, teamZone, zoneFormOpen } from "./source-connections-timezone.js";
import { timezoneOptions } from "./data-sources-data.js";
import { renderFilterableSelect } from "./organization-select.js";
import { state } from "./state.js";
import { escapeAttr, escapeHtml, formatDate } from "./utils.js";

import { sourceIdentityHtml } from "./gps-source-ui.js";

const source = { key: SOURCE_SYSTEM, name: SOURCE_NAME };

// What each refusal means for the administrator reading it, and the one
// thing to do next. The server's own sentence stays in "Technical details".
export function connectionMessage(info, context = "") {
  if (!info) return "";
  const code = info.code || "";
  // The one code whose meaning depends on where it is read: in the Connect /
  // Reconnect form it is the pair just typed; anywhere else the stored one.
  if (code === "source_auth_rejected" && context === "credential") {
    return `${SOURCE_NAME} refused this username and password. Nothing was stored; check them and try once more (every attempt counts toward 5 in 15 minutes).`;
  }
  if (code === "request_key_reused" && context === "create") {
    return "This attempt could not be repeated. Press Connect and test again.";
  }
  const BY_CODE = {
    try_again: "OptiMove is busy right now: another change of this connection or of one of its teams may be running (a test, a reconnect, a bind, an unbind, a check or an import), or the server is under load. Nothing was changed. Try again in a moment.",
    rights_changed: "Your administrator rights changed while the request ran. Nothing was stored. Reload the app.",
    team_setting_missing: "That OptiMove team has no approved GPEXE Team ID yet. A platform admin sets the pair under Settings > GPS systems first.",
    team_setting_mismatch: "The chosen GPEXE team is not the one approved for that OptiMove team under GPS systems. Nothing was bound.",
    team_already_bound: "This team already has a GPS system. Refresh the club and review its existing assignment first.",
    source_team_already_bound: "That GPEXE team already feeds another OptiMove team. One GPEXE team feeds one OptiMove team.",
    host_not_allowed: "That source host is not approved for new connections.",
    binding_refused: "The database refused the binding. Nothing was bound; reload and try again.",
    binding_already_ended: "This binding had already ended (another administrator may have ended it); the connection was read again and the list below is current.",
    network_budget_exhausted: "The source did not answer within the time allowed, so nothing was stored or bound. Try again later.",
    attempt_not_sent: "The attempt stopped before its first request reached the source; nothing was stored or bound. Try again later.",
    outcome_unknown: "The server did not confirm the result in time. Use Check result before trying again.",
    key_missing: "The server has no key to protect the credential with, so nothing was stored. This needs the platform operator.",
    internal_error: "The request failed on the server. Nothing was changed.",
    attempt_not_recorded: "The source answered, but the result could not be stored. Reload and check the state before trying again.",
    source_auth_throttled: `Too many attempts reached ${SOURCE_NAME} for this connection in a short time (connect, test and bind all count). Wait about 15 minutes before trying again.`,
    credential_unreadable: "The stored credential can no longer be read. Reconnect to store a new one.",
    request_key_reused: "This confirmation was already used for a different request. Start the Unbind again.",
    not_connected: "This connection has no stored credential yet. Connect the account first.",
    exchange_not_supported: "That host has no confirmed sign-in exchange.",
    credential_kind_unsupported: "Only a token obtained with a username and password is supported.",
    connection_not_verified: "The connection must be verified before a team is bound. Test it first.",
    confirmation_mismatch: "The connection changed since this screen was loaded (its owner or its bound teams); it was read again. Open Reconnect again to confirm the current facts.",
    binding_mismatch: "This binding changed since the screen was loaded; the connection was read again. Start the Unbind again if the binding is still listed.",
    already_connected: "This connection already has a stored credential. Use Reconnect to replace it.",
    owner_scope_unsupported: "The request was not accepted as sent. Reload the app and try again.",
    adapter_not_available: "OptiMove has no read adapter for that host yet.",
    invalid_body: "The request was not accepted as sent. Reload the app and try again.",
    jsonRequired: "The request was not accepted as sent. Reload the app and try again.",
    source_auth_rejected: context === "bind"
      ? `${SOURCE_NAME} refused the stored credential, so nothing was bound and the connection now needs a reconnect. Reconnect with a working username and password, then bind the team.`
      : `${SOURCE_NAME} refused the stored credential. Nothing was changed or bound; reconnect with a working username and password.`,
    source_team_not_visible: `${SOURCE_NAME} does not show that team to this account (a bound team, or the one chosen). Nothing was bound.`,
    source_unavailable: "The source did not answer. Nothing was changed; try again later.",
    source_answer_unexpected: "The source answered in a way OptiMove does not understand. Nothing was changed.",
    reason_required: "A reason is required.",
    reason_too_long: `The reason is too long (at most ${UNBIND_REASON_MAX} characters).`,
    account_label_required: "Name the account (one line, so it can be told apart later).",
    account_label_too_long: `The account name is too long (at most ${ACCOUNT_LABEL_MAX} characters).`,
    credentials_required: "Enter the username and the password.",
    no_answer: "We can't tell whether the change was made. Use Read current state (for a binding or an Unbind, Check result) before trying again.",
  };
  if (BY_CODE[code]) return info.readAgainFailed ? `${BY_CODE[code].replace(/; the connection was read again and the list below is current\.|; it was read again\.|; the connection was read again\./, ".")} The connection could not be read again, so the list may be out of date; open the tab again.` : BY_CODE[code];
  if (info.status === 404) return "This connection, club or team is not available in your workspace (any more).";
  if (info.status === 403) return "This needs an administrator right your account does not hold (any more). Reload the app.";
  return "That did not work. Nothing was changed.";
}

export function stateBadge(value) {
  switch (value) {
    case "verified": return { label: "Verified", cls: "is-on" };
    case "linked_untested": return { label: "Connected, not tested", cls: "is-pending" };
    case "needs_reconnect": return { label: "Needs reconnect", cls: "is-warn" };
    case "source_unavailable": return { label: "Source unavailable", cls: "is-warn" };
    default: return { label: "Not connected", cls: "is-off" };
  }
}

function lastProblemText(code) {
  if (code === "source_auth_rejected") return `${SOURCE_NAME} refused the stored credential`;
  if (code === "source_unavailable") return `${SOURCE_NAME} did not answer`;
  if (code === "source_answer_unexpected") return `${SOURCE_NAME} answered in a way OptiMove does not understand`;
  if (code === "source_team_not_visible") return `A bound ${SOURCE_NAME} team is no longer visible to this account`;
  if (code === "network_budget_exhausted" || code === "attempt_not_sent") return `The attempt ran out of time before ${SOURCE_NAME} answered`;
  if (code === "attempt_not_recorded") return "A result could not be stored";
  if (code === "credential_unreadable") return "The stored credential can no longer be read";
  return code ? "A problem was recorded" : "";
}

function techHtml(entries) {
  const rows = entries.filter(([, value]) => value !== undefined && value !== null && value !== "");
  if (!rows.length) return "";
  return `<details class="data-sources-tech"><summary>Technical details</summary><dl>${rows
    .map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(String(value))}</dd>`)
    .join("")}</dl></details>`;
}

function errorHtml(info, context = "") {
  if (!info) return "";
  return `
    <div class="data-sources-error" role="alert">
      <p>${escapeHtml(connectionMessage(info, context))}</p>
      ${techHtml([["HTTP status", info.status || "no answer"], ["Code", info.code], ["Server message", info.message]])}
    </div>
  `;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function renderSourceConnectionsPanelHtml() {
  const ctx = sourceConnectionsAdminContext();
  if (!ctx) return "";
  const d = state.sourceConnections;
  const clubId = activeClubId();
  const clubName = clubNameOf(clubId);
  const entry = importSourceEntry();
  const target = selectedGpsTeam();
  const overview = !entry && !d.loading && !writeInFlight() && !d.staleAfterWrite && !gpsEditing(d) && !target
    ? clubGpsTeams() : [];
  return `
    <section class="panel data-sources source-connections${overview.length ? " gps-home" : ""}" ${writeInFlight() ? 'aria-busy="true"' : ""}>
      ${entry ? `<button class="plain-button gps-import-return" data-tab="training-load" type="button" ${writeInFlight() ? "disabled" : ""}>← Back to Imports${teamNameOf(entry.teamId) ? " · " + escapeHtml(teamNameOf(entry.teamId)) : ""}</button>` : ""}
      ${entry || target ? `<p class="gps-source-club">${escapeHtml(clubName || "Club")}</p>` : `<div class="data-sources-head">
        <p class="eyebrow">${escapeHtml(ctx.workspaceType === "platform" ? "Platform" : clubName || "Club")}</p>
        ${overview.length ? "<h3>GPS systems</h3>" : `<h3>GPS systems</h3>
        <p class="muted">Connect your club account, check access and match each team. No sessions are imported here.</p>`}
      </div>`}
      ${ctx.workspaceType === "platform" ? renderClubPickerHtml(d, clubId, clubName) : ""}
      ${clubId ? renderClubHtml(d, ctx, clubId, clubName, overview) : ""}
    </section>
  `;
}

function renderClubPickerHtml(d, clubId, clubName) {
  const options = clubOptions();
  return `
    <form class="data-sources-team-form" data-source-connections-form="club">
      ${renderFilterableSelect({ name: "clubId", label: "Club", options, value: clubId, required: true, placeholder: "Type a club name" })}
      <button class="plain-button" type="submit" ${options.length ? "" : "disabled"}>Open club</button>
      ${options.length ? "" : `<p class="muted">No club is available yet. Add one under Settings &gt; Clubs first.</p>`}
    </form>
    ${clubId ? `<p class="data-sources-team">${escapeHtml(clubName || "Club")}</p>` : `<p class="muted data-sources-empty">Choose a club above to see its source connections.</p>`}
  `;
}

// Match the roster shown in Settings > Teams. Count visible, active profiles once
// per team, never an archived membership or a legacy single-team field.
function rosterCounts() {
  const athletes = state.organization?.data?.athletes;
  if (!Array.isArray(athletes)) return null;
  const counts = new Map();
  for (const athlete of athletes) {
    if (athlete.is_active === false || !athlete.has_active_access) continue;
    const seen = new Set();
    for (const membership of athlete.memberships || []) {
      if (membership.status !== "active" || !membership.teamId) continue;
      const id = String(membership.teamId);
      if (!seen.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
      seen.add(id);
    }
  }
  return counts;
}

// The list API gives the provider team ID, not its name. Use the name only
// if the latest successful check of this very account confirms the binding.
function gpsSquadName(d, team) {
  if (team.state !== "verified") return "";
  const connection = d.connections.find(c => String(c.id) === team.connectionId);
  const binding = connection?.boundTeams?.find(b => b.state === "active" && String(b.teamId) === team.id);
  const result = d.lastAttempt?.[team.connectionId]?.result;
  if (!binding || result?.outcome !== "ok") return "";
  return result.sourceTeams?.find(t => String(t.approvedTeamId) === team.id
    && String(t.sourceTeamId) === String(binding.sourceTeamId))?.name || "";
}

function gpsAccountHtml(d, connection, content) {
  const id = String(connection.id);
  const count = (connection.boundTeams || []).filter(b => b.state === "active" && b.teamActive !== false).length;
  const badge = stateBadge(connection.state);
  const attempt = d.lastAttempt?.[id];
  const zoneResult = (connection.boundTeams || []).some(b => {
    const zone = teamZone(String(b.teamId));
    return b.teamActive !== false && (zone?.notice || ["lost", "unknown", "checking"].includes(zone?.step));
  });
  const showResult = zoneResult || (attempt && !attempt.reviewed) || d.noticeFor === id
    || d.testError?.connectionId === id || d.unbindError?.connectionId === id;
  return `<details class="gps-club-account" ${showResult ? "open" : ""}>
    <summary>
      <span class="gps-account-info">
        ${sourceIdentityHtml(source, { compact: true })}
        <span>${escapeHtml(connection.accountLabel || SOURCE_NAME)}</span>
        <small>${escapeHtml(badge.label)} · ${escapeHtml(plural(count, "team", "teams"))}</small>
      </span>
      <span class="gps-details-label">Details</span>
    </summary>
    ${content}
  </details>`;
}

function gpsDashboardHtml(d, ctx, clubName, teams) {
  const counts = rosterCounts();
  const rows = teams.map(team => ({
    id: team.id, name: team.name, provider: team.provider, other: team.other,
    access: !team.other && (ctx.basis === "platform_admin"
      || state.organization.data.manageableTeamIds?.some(id => String(id) === team.id)) ? "Import rights" : "",
    athletes: counts ? counts.get(team.id) || 0 : null,
    squad: gpsSquadName(d, team),
    warning: team.state && team.state !== "verified" ? stateBadge(team.state).label : "",
  }));
  return `<div class="gps-dashboard">
    <section class="gps-team-overview" tabindex="-1" aria-label="GPS by team" data-gps-teams="${escapeAttr(JSON.stringify(rows))}"></section>
    <section class="gps-club-accounts">
      <h4>Club GPS accounts</h4>
      <p>${escapeHtml(clubName || "Club")}</p>
      ${d.connections.length ? d.connections.map(c => gpsAccountHtml(d, c, renderConnectionCardHtml(d, ctx, c, clubName))).join("") : renderEmptyHtml(d, clubName)}
    </section>
  </div>`;
}

function gpsEditing(d) {
  return zoneFormOpen() || d.createOpen || d.credentialOpen || d.bindReview || d.pairReview || d.unbindOpen;
}

function selectedTeamHtml(d) {
  if (d.loading || writeInFlight() || d.staleAfterWrite || importSourceEntry()) return "";
  const editing = gpsEditing(d);
  const target = selectedGpsTeam();
  if (target) {
    return `<div class="gps-team-selected" tabindex="-1">
      <strong>GPS · ${escapeHtml(target.name)}</strong>
      ${editing ? "" : '<button type="button" class="plain-button ghost" data-action="source-connections-gps-all">All teams</button>'}
    </div>`;
  }
  return "";
}

function renderClubHtml(d, ctx, clubId, clubName, overview) {
  // After a workspace switch the loaded list may belong to the previous club:
  // nothing of it is shown, and the panel's one-shot read brings this club's -
  // once an outcome of the previous club that is not confirmed yet has been
  // checked (that block is the one thing of it that stays reachable).
  if (!loadedForActiveClub() || (d.loading && !d.connections)) {
    if (!loadedForActiveClub() && writeInFlight()) {
      const previous = clubNameOf(d.clubId) || "the previous club";
      // A bind / Unbind can be checked there; a lost Connect, Reconnect, Test
      // or create can only be read or acknowledged there - never "checked".
      const reloadExit = " If you can no longer open that workspace, reloading the page removes this warning; the outcome stays unknown.";
      return d.unconfirmed
        ? `<p class="data-sources-warn" role="status">A change made for ${escapeHtml(previous)} is not confirmed yet. ${canCheckPending(d.unconfirmed)
          ? `Open ${escapeHtml(previous)}'s workspace to check its result (from here the server answers only for this club); this club is read after that.`
          : `Open ${escapeHtml(previous)}'s workspace to read the current state or acknowledge the uncertainty there (a read cannot confirm whether that change went through; from here the server answers only for this club); this club is read after that.`}${reloadExit}</p>`
        : `<p class="muted" role="status">A change for ${escapeHtml(previous)} is still running; this club is read when it has finished.</p>`;
    }
    return `<p class="muted" role="status">Loading...</p>`;
  }
  if (d.error) {
    // A 404 is the same for a club outside the caller's rights and for one
    // that does not exist: the sentence says neither.
    if (d.error.status === 404) {
      return `<div class="data-sources-error" role="alert"><p>No source connections are available in this workspace.</p></div>`;
    }
    return `
      <div class="data-sources-error" role="alert">
        <p>${d.notice
          ? `${escapeHtml(d.notice)} That change was made, but the club could not be read again afterwards, so what is on screen is not up to date. Reload before making another change.`
          : "The club's source connections could not be loaded, so nothing is shown yet. Nothing was changed."}</p>
        ${techHtml([["HTTP status", d.error.status || "no answer"], ["Code", d.error.code], ["Server message", d.error.message]])}
        <button class="plain-button data-sources-primary" type="button" data-action="source-connections-reload">Try again</button>
      </div>
    `;
  }
  if (!d.connections) return "";
  const pending = d.unconfirmed;
  if (pending?.action === "create") {
    return sourceIdentityHtml(source, { host: sourceHostProfile(pending.draft?.hostKey)?.hostname || "" })
      + renderUnconfirmedHtml(d, pending);
  }
  // On the way back to Imports, keep the confirmation about this team only.
  const selected = selectedGpsTeam();
  const entry = importSourceEntry();
  if (entry && !pending && !d.staleAfterWrite && (!selected || selected.other)) {
    const message = selected?.other
      ? "This team already uses another GPS system."
      : "This team is no longer available in this club.";
    return `<p class="data-sources-notice" role="status">${message} Return to Imports to review the team.</p>`;
  }
  const success = entry?.bound && !writeInFlight() && !d.staleAfterWrite && !zoneFormOpen()
    && d.connections.find(c => String(c.id) === entry.bound.connectionId);
  const next = success && continueToImportsHtml(success);
  if (next) {
    return `<section class="data-sources-card source-connection" data-connection-id="${escapeAttr(success.id)}">
      ${sourceIdentityHtml(source, { host: sourceHostProfile(success.hostKey)?.hostname || hostLabelOf(success) })}
      <h4>${escapeHtml(success.accountLabel || SOURCE_NAME)}</h4>
      ${next}
    </section>`;
  }
  return `
    ${d.notice && !d.noticeFor ? `<p class="data-sources-notice" role="status">${escapeHtml(d.notice)}</p>` : ""}
    ${selectedTeamHtml(d)}
    ${overview.length ? gpsDashboardHtml(d, ctx, clubName, overview) : d.connections.length ? d.connections.filter(c => {
      return !selected?.connectionId || selected.connectionId === String(c.id) || d.unconfirmed?.connectionId === String(c.id);
    }).map((connection) => renderConnectionCardHtml(d, ctx, connection, clubName)).join("") : renderEmptyHtml(d, clubName)}
  `;
}

// No connection yet: one card with the create form behind one button.
function renderEmptyHtml(d, clubName) {
  return `
    <section class="data-sources-card">
      ${sourceIdentityHtml(source, { host: !d.createOpen && HOST_PROFILES.length === 1 ? HOST_PROFILES[0].hostname : "", step: d.createOpen && !d.unconfirmed ? "Account" : "" })}
      ${d.createOpen ? "" : `<div class="data-sources-card-head">
        <h4>${escapeHtml(SOURCE_NAME)}</h4>
        <span class="data-sources-state is-off">${d.unconfirmed ? "Result not confirmed" : "Not connected"}</span>
      </div>
      ${d.unconfirmed ? "" : `<p class="muted">${escapeHtml(clubName || "This club")} has no ${escapeHtml(SOURCE_NAME)} connection yet.</p>`}`}
      ${d.createOpen ? renderCreateFormHtml(d) : `<button class="plain-button data-sources-primary" type="button" data-action="source-connections-create-open" ${writeInFlight() ? "disabled" : ""}>Connect and test</button>`}
      ${d.createOpen ? "" : errorHtml(d.createError, "create")}
    </section>
  `;
}

// S2: one form, "Connect and test". The label and host profile create the connection (with its own request key); the
// username and password go only with the Connect that follows, which also tests the account and reads its teams.
function renderCreateFormHtml(d) {
  const draft = d.createDraft || { hostKey: HOST_PROFILES[0].hostKey, accountLabel: "" };
  return `
    <form class="data-sources-form source-connections-credential" data-source-connections-form="create" method="post" action="#" autocomplete="off">
      ${importSourceEntry() ? "" : `<p class="data-sources-form-title">Connect and test ${escapeHtml(SOURCE_NAME)}</p>`}
      <label class="search-field gps-server"><span>GPEXE server</span>
        <input name="hostKey" type="text" list="gps-approved-servers" inputmode="url" autocomplete="off"
          spellcheck="false" autocapitalize="off" autocorrect="off" required maxlength="255"
          aria-describedby="gps-host-hint" value="${escapeAttr(sourceHostProfile(draft.hostKey)?.hostname || "")}">
      </label>
      <datalist id="gps-approved-servers">
        ${HOST_PROFILES.map((host) => `<option value="${escapeAttr(host.hostKey)}">${escapeHtml(host.hostname)}</option>`).join("")}
      </datalist>
      <small class="gps-host-hint" id="gps-host-hint" aria-live="polite">Use the server from your GPEXE sign-in page.</small>
      <label class="search-field"><span>${escapeHtml(SOURCE_NAME)} username</span>
        <input name="username" type="text" required maxlength="254" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" inputmode="email" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other">
      </label>
      <label class="search-field"><span>${escapeHtml(SOURCE_NAME)} password</span>
        <input name="password" type="password" required maxlength="512" autocomplete="current-password" autocapitalize="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other">
      </label>
      <details class="gps-account-label" ${!draft.accountLabel || d.createError?.code?.startsWith("account_label") ? "open" : ""}>
        <summary>Account name <strong>${escapeHtml(draft.accountLabel)}</strong></summary>
        <label class="search-field"><span>Label in OptiMove</span>
          <input name="accountLabel" type="text" required maxlength="${ACCOUNT_LABEL_MAX}" autocomplete="off" value="${escapeAttr(draft.accountLabel)}" placeholder="e.g. Club GPEXE account">
        </label>
      </details>
      <p class="source-connections-check">Use your club’s ${escapeHtml(SOURCE_NAME)} sign-in. Clear any autofilled OptiMove credentials.</p>
      <details class="gps-account-info"><summary>How your sign-in is used</summary>
      <p class="source-connections-note source-connections-check">Before you press Connect and test, check that both fields hold the ${escapeHtml(SOURCE_NAME)} account's username and password, not your OptiMove sign-in. If your browser filled either field, clear both and type the ${escapeHtml(SOURCE_NAME)} username and password yourself.</p>
      <p class="muted source-connections-note">OptiMove uses the password once to get an access key from ${escapeHtml(SOURCE_NAME)} and keeps only that key, encrypted. OptiMove does not retain the username or password after this request. Your browser or password manager may handle them according to its own settings. ${escapeHtml(SOURCE_NAME)} is then read once to check the account and list its teams; nothing is imported.</p>
      </details>
      ${errorHtml(d.createError, "create")}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary" type="submit" ${d.createBusy ? "disabled" : ""}>${d.createBusy ? "Connecting and testing..." : "Connect and test"}</button>
        <button class="plain-button ghost" type="button" data-action="source-connections-cancel" ${d.createBusy ? "disabled" : ""}>Cancel</button>
      </div>
    </form>
  `;
}

function continueToImportsHtml(connection) {
  const entry = importSourceEntry();
  if (!entry?.bound || entry.bound.connectionId !== String(connection.id) || connection.state !== "verified"
      || !connection.boundTeams?.some((b) => b.state === "active" && String(b.teamId) === entry.teamId
        && String(b.sourceTeamId) === entry.bound.sourceTeamId)) return "";
  const { from, to } = state.trainingLoad.gpexe.period || {};
  const dates = from && to ? formatDate(from) + (from === to ? "" : " – " + formatDate(to)) : "";
  return `<p class="data-sources-notice" role="status">${escapeHtml(teamNameOf(entry.teamId) || "Your team")} is connected. No sessions were imported during setup.</p>
    <button class="plain-button data-sources-primary gps-import-next" data-tab="training-load" type="button">Continue to Imports${dates ? " · " + escapeHtml(dates) : ""}</button>`;
}

function renderConnectionCardHtml(d, ctx, connection, clubName) {
  const id = String(connection.id);
  const badge = stateBadge(connection.state);
  const bound = connection.boundTeams || [];
  const attempt = d.lastAttempt?.[id] || null;
  const pending = d.unconfirmed && String(d.unconfirmed.connectionId) === id ? d.unconfirmed : null;
  const writing = writeInFlight();
  // An open zone form disables the screen's other writes; it hides nothing on the cards (code review).
  const busy = writing || zoneFormOpen();
  if (d.staleAfterWrite === id && !pending) {
    return `<section class="data-sources-card source-connection" data-connection-id="${escapeAttr(id)}">
      ${sourceIdentityHtml(source, { host: sourceHostProfile(connection.hostKey)?.hostname || hostLabelOf(connection) })}
      <h4>${escapeHtml(connection.accountLabel || SOURCE_NAME)}</h4>
      ${d.notice && d.noticeFor === id ? `<p class="data-sources-notice" role="status">${escapeHtml(d.notice)}</p>` : ""}
      <p class="data-sources-warn" role="status">The request finished. Refresh to see the current connection before making another change.</p>
      <button class="plain-button data-sources-primary" type="button" data-action="source-connections-reload" ${busy || d.loading ? "disabled" : ""}>${d.loading ? "Refreshing..." : "Refresh connection"}</button>
    </section>`;
  }
  const formOpen = (d.credentialOpen && String(d.credentialOpen.connectionId) === id) || (d.bindReview && String(d.bindReview.connectionId) === id) || (d.pairReview && String(d.pairReview.connectionId) === id) || (d.unbindOpen && String(d.unbindOpen.connectionId) === id);
  return `
    <section class="data-sources-card source-connection" data-connection-id="${escapeAttr(id)}">
      ${sourceIdentityHtml(source, {
        host: sourceHostProfile(connection.hostKey)?.hostname || hostLabelOf(connection),
        step: pending || d.unbindOpen?.connectionId === id ? ""
          : d.credentialOpen?.connectionId === id || connection.state !== "verified" ? "Account"
          : d.bindReview?.connectionId === id ? "Confirm"
          : !bound.length || d.pairReview?.connectionId === id ? "Team" : "",
      })}
      <div class="data-sources-card-head">
        <h4>${escapeHtml(connection.accountLabel || SOURCE_NAME)}</h4>
        <span class="data-sources-state ${pending ? "is-pending" : badge.cls}">${pending ? "Result not confirmed" : escapeHtml(badge.label)}</span>
      </div>
      ${d.notice && d.noticeFor === id && !pending ? `<p class="data-sources-notice" role="status">${escapeHtml(d.notice)}</p>` : ""}
      ${connection.state === "needs_reconnect" && !formOpen && !pending ? `<p class="muted">Reconnect with your club’s ${escapeHtml(SOURCE_NAME)} sign-in to restore access.</p>` : ""}
      <details class="gps-account-info" ${connection.lastErrorCode && connection.state !== "needs_reconnect" && !formOpen ? "open" : ""}>
        <summary>Account details</summary>
      <dl class="data-sources-facts">
        <dt>Account</dt><dd>${escapeHtml(connection.accountLabel || "")}</dd>
        <dt>Server</dt><dd>${escapeHtml(sourceHostProfile(connection.hostKey)?.hostname || hostLabelOf(connection))}</dd>
        <dt>Credential</dt><dd>${connection.hasCredential ? "Access token stored, encrypted. It is never shown." : "None stored yet."}</dd>
        <dt>Last verified</dt><dd>${connection.lastVerifiedAt ? escapeHtml(fmtDateTime(connection.lastVerifiedAt)) : "Never"}</dd>
        ${connection.lastErrorCode ? `<dt>Last problem</dt><dd>${escapeHtml(lastProblemText(connection.lastErrorCode))}${connection.lastErrorAt ? ` (${escapeHtml(fmtDateTime(connection.lastErrorAt))})` : ""}</dd>` : ""}
        <dt>Bound teams</dt><dd>${bound.length ? escapeHtml(plural(bound.length, "team", "teams")) : "None yet"}</dd>
      </dl></details>
      ${pending ? renderUnconfirmedHtml(d, pending) : ""}
      ${d.credentialOpen && String(d.credentialOpen.connectionId) === id ? renderCredentialFormHtml(d, connection, clubName) : ""}
      ${d.pairReview && String(d.pairReview.connectionId) === id ? renderPairReviewHtml(d, connection, clubName) : ""}
      ${d.bindReview && String(d.bindReview.connectionId) === id ? renderBindReviewHtml(d, connection, clubName) : ""}
      ${d.unbindOpen && String(d.unbindOpen.connectionId) === id ? renderUnbindFormHtml(d, connection) : ""}
      ${!formOpen && d.testError && String(d.testError.connectionId) === id ? errorHtml(d.testError, d.testError.context || "") : ""}
      ${!formOpen && d.unbindError && String(d.unbindError.connectionId) === id ? errorHtml(d.unbindError) : ""}
      ${attempt && !formOpen && !pending ? renderAttemptHtml(d, ctx, connection, attempt, busy) : ""}
      ${formOpen || pending ? "" : renderActionsHtml(d, connection, attempt, busy)}
      ${renderBoundTeamsHtml(d, connection, busy, formOpen, writing)}
      ${d.ended && d.noticeFor === id ? renderEndedHtml(d.ended) : ""}
    </section>
  `;
}

function renderActionsHtml(d, connection, attempt, busy) {
  const id = String(connection.id);
  const hasCredential = connection.hasCredential === true;
  const testing = d.testBusy === id;
  const target = selectedGpsTeam();
  const chooseTeam = target && !target.provider && !attempt && connection.state === "verified";
  return `
    <div class="data-sources-form-actions source-connections-actions">
      ${hasCredential ? `
        <button class="plain-button ${connection.state === "needs_reconnect" ? "" : "data-sources-primary"}" type="button" data-action="source-connections-test" data-connection-id="${escapeAttr(id)}" ${busy ? "disabled" : ""}>${testing ? "Testing..." : chooseTeam ? "Find GPEXE teams" : "Test connection"}</button>
        <button class="plain-button ${connection.state === "needs_reconnect" ? "data-sources-primary" : ""}" type="button" data-action="source-connections-reconnect-open" data-connection-id="${escapeAttr(id)}" ${busy ? "disabled" : ""}>Reconnect</button>
        ${attempt?.result?.sourceTeams && connection.state === "verified" ? `<button class="plain-button" type="button" data-action="source-connections-toggle-teams" data-connection-id="${escapeAttr(id)}" aria-expanded="${d.teamsOpen === id ? "true" : "false"}" aria-controls="source-connections-teams-${escapeAttr(id)}">${d.teamsOpen === id ? `Hide ${escapeHtml(SOURCE_NAME)} teams` : `Show ${escapeHtml(SOURCE_NAME)} teams`}</button>` : ""}
      ` : `
        <button class="plain-button data-sources-primary" type="button" data-action="source-connections-connect-open" data-connection-id="${escapeAttr(id)}" ${busy ? "disabled" : ""}>Connect account</button>
      `}
    </div>
    ${hasCredential && !attempt && !chooseTeam ? `<p class="muted">Test the connection to list the ${escapeHtml(SOURCE_NAME)} teams this account can see; a team is bound from that list.</p>` : ""}
  `;
}

// The username and the password: one form, one request, nothing retained by
// OptiMove. autocomplete="current-password" on the password field names what
// it is - the existing password of a third-party account - so a browser
// treats it as a sign-in field and does not offer to generate a new one (the
// offer new-password invites); it is a hint only, and no value stops a
// browser or a password manager from offering to fill or save, which the
// sentence beside the form says. The username field is plain text with
// autocomplete off, to discourage a stored OptiMove login being offered as
// the pair; because a browser may fill both fields anyway, the form asks the
// administrator to check both before pressing Connect.
function renderCredentialFormHtml(d, connection, clubName) {
  const reconnect = d.credentialOpen.action === "reconnect";
  const bound = (connection.boundTeams || []).length;
  return `
    <form class="data-sources-form source-connections-credential" data-source-connections-form="credential" method="post" action="#" autocomplete="off">
      <p class="data-sources-form-title">${reconnect ? `Reconnect the ${escapeHtml(SOURCE_NAME)} account` : `Connect the ${escapeHtml(SOURCE_NAME)} account`}</p>
      ${reconnect ? `
        <p class="data-sources-warn">This replaces the stored credential of the <strong>${escapeHtml(SOURCE_NAME)}</strong> connection of <strong>${escapeHtml(clubName || "this club")}</strong> (${escapeHtml(connection.accountLabel || "")} on ${escapeHtml(hostLabelOf(connection))}). ${bound ? `<strong>${escapeHtml(plural(bound, "bound team", "bound teams"))}</strong> will read through the new one.` : "<strong>No team is bound yet.</strong>"} The old credential is never shown and cannot be recovered. If ${escapeHtml(SOURCE_NAME)} refuses the new username and password, the stored credential stays as it is.</p>
      ` : `
        <p class="muted">${escapeHtml(connection.accountLabel || "")} on ${escapeHtml(hostLabelOf(connection))}.</p>
      `}
      <label class="search-field"><span>${escapeHtml(SOURCE_NAME)} username</span>
        <input name="username" type="text" required maxlength="254" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" inputmode="email" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other">
      </label>
      <label class="search-field"><span>${escapeHtml(SOURCE_NAME)} password</span>
        <input name="password" type="password" required maxlength="512" autocomplete="current-password" autocapitalize="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other">
      </label>
      <p class="source-connections-check">Use your club’s ${escapeHtml(SOURCE_NAME)} sign-in. Clear any autofilled OptiMove credentials.</p>
      <details class="gps-account-info"><summary>How your sign-in is used</summary>
      <p class="source-connections-note source-connections-check">Before you press ${reconnect ? "Reconnect" : "Connect"}, check that both fields hold the ${escapeHtml(SOURCE_NAME)} account's username and password, not your OptiMove sign-in. If your browser filled either field, clear both and type the ${escapeHtml(SOURCE_NAME)} username and password yourself.</p>
      <p class="muted source-connections-note">The password is exchanged for an access token right away; OptiMove stores only that token, encrypted. OptiMove does not retain the username or password after this request. Your browser or password manager may handle them according to its own settings. ${escapeHtml(SOURCE_NAME)} is read once to check the token${bound ? " and every bound team" : ""}; nothing is imported.</p>
      </details>
      ${errorHtml(d.credentialError, "credential")}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary" type="submit" ${d.credentialBusy ? "disabled" : ""}>${d.credentialBusy ? (reconnect ? "Reconnecting..." : "Connecting and testing...") : (reconnect ? "Reconnect" : "Connect")}</button>
        <button class="plain-button ghost" type="button" data-action="source-connections-cancel" ${d.credentialBusy ? "disabled" : ""}>Cancel</button>
      </div>
    </form>
  `;
}

// Unbind and Create have replay keys. A lost bind is read back. For a
// Connect, Reconnect or Test a read refreshes the view but keeps the
// marker until the administrator acknowledges the uncertainty.
function unconfirmedTextHtml(pending) {
  const name = pending.action === "reconnect" ? "Reconnect" : "Connect";
  const tail = "Other changes stay locked so that none crosses it.";
  if (pending.action === "test") {
    return `<strong>Result not confirmed.</strong> The answer to Test connection was lost, so this screen cannot tell whether the test went through; the server may still be finishing it. ${tail} <strong>Read current state</strong> shows the connection as it is now (it sends nothing again) but cannot show whether the test went through. <strong>Acknowledge uncertainty and continue</strong> unlocks the other changes.`;
  }
  return `<strong>Result not confirmed.</strong> The answer to ${name} was lost, so this screen cannot tell whether it went through; the server may still be finishing it. ${tail} <strong>Read current state</strong> shows the connection as it is now (it sends nothing again, not the username or password) but cannot show whether the ${name} went through. <strong>Acknowledge uncertainty and continue</strong> unlocks the other changes.`;
}

function renderUnconfirmedHtml(d, pending) {
  const checkable = canCheckPending(pending);
  const what = pending.action === "unbind" ? "Unbind" : pending.action === "create" ? "creation of the connection" : "binding";
  // The result of the last read / check is shown here, beside the buttons
  // that produced it (the card's own notice line is left out meanwhile).
  const noticeHere = d.notice && (pending.action === "create" ? !d.noticeFor : d.noticeFor === String(pending.connectionId))
    ? `<p class="data-sources-notice" role="status">${escapeHtml(d.notice)}</p>`
    : "";
  if (checkable) {
    return `
      <div class="data-sources-error source-connections-unconfirmed" role="alert">
        <p>${pending.action === "create"
          ? `<strong>Result not confirmed.</strong> No reply arrived. Check the same request without creating a duplicate. Your ${escapeHtml(SOURCE_NAME)} password was not saved. Sign in again once the connection is confirmed.`
          : pending.action === "bind"
          ? `<strong>Result not confirmed.</strong> Check whether ${escapeHtml(pending.teamName)} is linked to GPEXE team ${escapeHtml(pending.body.sourceTeamId)}. Checking only reads the current link.`
          : `<strong>Result not confirmed.</strong> The answer to the ${escapeHtml(what)} was lost, so this screen cannot say whether it was made. Check result asks the server for the same request again - it is never done twice.`}</p>
        ${noticeHere}
        <div class="data-sources-form-actions">
          <button class="plain-button data-sources-primary" type="button" data-action="source-connections-check-result" ${d.checkBusy ? "disabled" : ""}>${d.checkBusy ? "Checking..." : "Check result"}</button>
          ${pending.action === "bind" && pending.noMatch ? `<button class="plain-button ghost" type="button" data-action="source-connections-acknowledge" ${d.checkBusy ? "disabled" : ""}>Close without binding</button>` : ""}
        </div>
      </div>
    `;
  }
  return `
    <div class="data-sources-error source-connections-unconfirmed" role="alert">
      <p>${unconfirmedTextHtml(pending)}</p>
      ${noticeHere}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary" type="button" data-action="source-connections-read-state" ${d.checkBusy ? "disabled" : ""}>${d.checkBusy ? "Reading..." : "Read current state"}</button>
        <button class="plain-button ghost" type="button" data-action="source-connections-acknowledge" ${d.checkBusy ? "disabled" : ""}>Acknowledge uncertainty and continue</button>
      </div>
    </div>
  `;
}

function renderAttemptHtml(d, ctx, connection, attempt, busy) {
  const id = String(connection.id);
  const result = attempt.result || {};
  const target = selectedGpsTeam();
  const available = Array.isArray(result.sourceTeams) ? result.sourceTeams : null;
  const approved = target && available?.find(t => String(t.approvedTeamId) === target.id);
  const occupied = new Set(clubGpsTeams().filter(t => t.provider).map(t => t.id));
  const teams = !target ? available : approved ? [approved] : available?.filter(t => !t.approvedTeamId && !target.provider);
  const bound = connection.boundTeams || [];
  const open = d.teamsOpen === id;
  const verb = attempt.action === "test" ? "test" : attempt.action === "reconnect" ? "reconnect" : "connect";
  const stamp = `The last ${verb} (${fmtDateTime(attempt.at)})`;
  const outcomeText = result.outcome === "ok"
    ? `${stamp} succeeded${result.boundTeamsChecked ? `; ${plural(result.boundTeamsChecked, "bound team was", "bound teams were")} read` : ""}.`
    : result.outcome === "refused"
      ? `${stamp} was refused by ${SOURCE_NAME}: the stored credential does not work. Reconnect with a working username and password.`
      : result.state === "linked_untested" && verb !== "test"
        ? `${stamp} stored the access token, but the check read did not succeed (${lastProblemText(result.code) || "no answer"}). Test the connection.`
        : `${stamp} did not succeed: ${connectionMessage({ code: result.code })}`;
  return `
    <div class="source-connections-attempt">
      ${result.outcome === "ok" && connection.state === "verified" && !d.unconfirmed && d.staleAfterWrite !== id
        ? `<strong class="gps-verified">${!bound.length || (target && !target.provider) ? "Choose the matching team" : escapeHtml(plural(bound.length, "team bound", "teams bound"))}</strong>` : ""}
      <p class="${result.outcome === "ok" ? "muted" : "data-sources-warn"}">${escapeHtml(outcomeText)}</p>
      ${teams && open ? `
        <div class="source-connections-teams" id="source-connections-teams-${escapeAttr(id)}">
          <p class="data-sources-form-title">${target ? "Match " + escapeHtml(target.name) + " to GPEXE" : escapeHtml(SOURCE_NAME) + " teams this account can see"}${!target && typeof result.sourceTeamCount === "number" ? ` (${result.sourceTeamCount})` : ""}${result.sourceTeamsTruncated ? " - first page only" : ""}</p>
          <p class="muted">${target ? "Review the matching team before binding. Previous imports stay unchanged." : ctx.basis === "platform_admin"
            ? "Every team the account sees, with the approved OptiMove team where a pair exists under GPS systems. Nothing is preselected; a team is bound only from here, after a review."
            : "Every team your club's own GPEXE account sees. Approve the match, then press Bind. Nothing is preselected."}</p>
          ${teams.length ? `
            <ul class="source-connections-team-list">
              ${teams.map((team) => {
                const sourceTeamId = String(team.sourceTeamId);
                const boundRow = bound.find((b) => String(b.sourceTeamId) === sourceTeamId || (team.approvedTeamId && String(b.teamId) === String(team.approvedTeamId)));
                return `
                  <li>
                    <div>
                      ${ctx.basis === "club_admin"
                        ? `<strong>${team.name ? escapeHtml(team.name) : `Unnamed ${escapeHtml(SOURCE_NAME)} team`}</strong> <span class="muted">${escapeHtml(SOURCE_NAME)} team number ${escapeHtml(sourceTeamId)}</span>`
                        : `<strong>${escapeHtml(SOURCE_NAME)} team ${escapeHtml(sourceTeamId)}</strong>${team.name ? ` <span class="muted">${escapeHtml(team.name)}</span>` : ""}`}
                      <span class="muted">${team.approvedTeamId ? `Approved for ${escapeHtml(team.approvedTeamName || "an OptiMove team")}` : "No approved OptiMove team yet"}</span>
                    </div>
                    ${boundRow
                      ? `<span class="data-sources-state is-on">Bound${boundRow.teamName ? ` · ${escapeHtml(boundRow.teamName)}` : ""}</span>`
                      : team.approvedTeamId && occupied.has(String(team.approvedTeamId))
                        ? '<span class="data-sources-state">GPS already assigned</span>'
                      : team.approvedTeamId
                        ? `<button class="plain-button" type="button" data-action="source-connections-bind-open" data-connection-id="${escapeAttr(id)}" data-team-id="${escapeAttr(String(team.approvedTeamId))}" data-team-name="${escapeAttr(team.approvedTeamName || "")}" data-source-team-id="${escapeAttr(sourceTeamId)}" data-source-team-name="${escapeAttr(team.name || "")}" ${busy || connection.state !== "verified" ? "disabled" : ""}>Bind</button>`
                        : ctx.basis === "platform_admin"
                          ? `<button class="plain-button ghost" type="button" data-action="source-connections-open-pair" data-connection-id="${escapeAttr(id)}" ${busy ? "disabled" : ""}>Set the pair for ${escapeHtml(SOURCE_NAME)} team ${escapeHtml(sourceTeamId)} in GPS systems</button>`
                          : ctx.basis === "club_admin"
                            ? `<button class="plain-button" type="button" data-action="source-connections-pair-open" data-connection-id="${escapeAttr(id)}" data-source-team-id="${escapeAttr(sourceTeamId)}" data-source-team-name="${escapeAttr(team.name || "")}" ${busy || connection.state !== "verified" ? "disabled" : ""}>Review pair</button>`
                            : ""}
                  </li>
                `;
              }).join("")}
            </ul>
          ` : `<p class="muted">${target ? "No matching team is available here. Check the club account or ask a platform administrator." : ctx.basis === "platform_admin" ? "The account sees no team." : "This GPEXE account sees no team. Check with GPEXE that the account has access to your teams, then run Test connection again."}</p>`}
          <p class="muted">${ctx.basis === "club_admin" ? "If the list looks out of date, run Test connection again." : "After a pair is set or changed under GPS systems, run Test connection again to refresh this list."}</p>
        </div>
      ` : ""}
      ${result.sourceTeamsUnavailable ? `<p class="data-sources-warn">The ${escapeHtml(SOURCE_NAME)} team list is withheld right now: the approved pairs under GPS systems name the same ${escapeHtml(SOURCE_NAME)} team twice. A platform admin has to settle that first.</p>` : ""}
    </div>
  `;
}

// J19 U2a: the club admin names the OptiMove team a GPEXE team belongs to; one confirmation, both sides named.
const PAIR_ERRORS = {
  team_already_bound: "This team already has a GPS system. Review its existing assignment first.",
  pair_change_requires_platform_admin: "This team already has an approved GPEXE team. Changing it is done by a platform administrator under Settings > GPS systems. Nothing was changed.",
  gpexe_team_taken: "This GPEXE team is already connected to another OptiMove team. A platform administrator can look into it under Settings > GPS systems. Nothing was changed.",
  source_connection_required: "Your club has no verified GPEXE connection. Connect and test it first. Nothing was changed.",
  pair_not_available: "This pair could not be approved. Ask a platform administrator. Nothing was changed.",
  gpexe_team_bound: "This team is bound to its GPEXE team; end the binding first. Nothing was changed.",
  notFound: "That team is not available any more. Reload the page. Nothing was changed.",
};
// Only a coded 4xx refusal says "nothing was changed"; no answer, an uncoded 5xx or the service's own 500 say
// nothing about whether the write landed, and the same approval is safe to send again (the PUT is idempotent).
function pairErrorText(info) {
  if (PAIR_ERRORS[info.code]) return PAIR_ERRORS[info.code];
  const refused = info.status >= 400 && info.status < 500;
  if (refused) return "The pair could not be approved. Nothing was changed.";
  return "No confirmed answer. The pair may have been saved. Send the same approval again; it is safe.";
}
function renderPairReviewHtml(d, connection, clubName) {
  const review = d.pairReview;
  const teams = pairableTeams(connection);
  const chosen = teams.find((t) => String(t.id) === String(review.teamId));
  const info = d.pairError;
  const named = Boolean(review.sourceTeamName);
  const sourceLabel = named ? `${review.sourceTeamName}` : `unnamed ${SOURCE_NAME} team`;
  return `
    <div class="data-sources-confirm">
      <p class="data-sources-form-title">Approve the pair</p>
      <label class="data-sources-field"><span>OptiMove team</span>
        <select data-action="source-connections-pair-team" ${d.pairBusy || chosen && selectedGpsTeam() ? "disabled" : ""}>
          <option value="">Choose a team</option>
          ${teams.map((t) => `<option value="${escapeAttr(String(t.id))}" ${String(t.id) === String(review.teamId) ? "selected" : ""}>${escapeHtml(t.name || "Team")}</option>`).join("")}
        </select>
      </label>
      ${teams.length ? "" : `<p class="data-sources-warn">No active team is available for this match. Check existing assignments or ask a platform administrator.</p>`}
      <p class="data-sources-confirm-line"><strong>${escapeHtml(chosen?.name || "OptiMove team")}</strong> ↔ <strong>${escapeHtml(sourceLabel)}</strong> <span class="muted">${escapeHtml(SOURCE_NAME)} team number ${escapeHtml(review.sourceTeamId)}</span></p>
      ${named ? "" : `<p class="data-sources-warn">This GPEXE team has no name, so you cannot check what you are approving. Ask your GPEXE administrator to name it, then run Test connection again.</p>`}
      ${selectedGpsTeam() ? "<p>Check both team names. Only a platform administrator can change this match later. Bind the team in the next step.</p>" : `<p>This says which ${escapeHtml(SOURCE_NAME)} team belongs to which OptiMove team of ${escapeHtml(clubName || "your club")}. It does not import anything and binds nothing yet; you bind the pair next. <strong>Check the name: you cannot undo this yourself</strong> - only a platform administrator can change it afterwards.</p>`}
      ${info ? `<p class="data-sources-warn" role="alert">${escapeHtml(pairErrorText(info))}</p>` : ""}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary" type="button" data-action="source-connections-pair-confirm" ${d.pairBusy || !chosen || !named ? "disabled" : ""}>${d.pairBusy ? "Approving..." : "Approve pair"}</button>
        <button class="plain-button ghost" type="button" data-action="source-connections-cancel" ${d.pairBusy ? "disabled" : ""}>Cancel</button>
      </div>
    </div>
  `;
}

// Both sides and every fact named, before anything is written.
function renderBindReviewHtml(d, connection, clubName) {
  const review = d.bindReview;
  return `
    <div class="data-sources-confirm">
      <p class="data-sources-form-title">Review the binding</p>
      <p class="data-sources-confirm-line"><strong>${escapeHtml(review.teamName)}</strong> ↔ <strong>${escapeHtml(SOURCE_NAME)} team ${escapeHtml(review.sourceTeamId)}</strong></p>
      <dl class="data-sources-facts">
        <dt>Source</dt><dd>${escapeHtml(SOURCE_NAME)}</dd>
        <dt>Host</dt><dd>${escapeHtml(hostLabelOf(connection))}</dd>
        <dt>Club</dt><dd>${escapeHtml(clubName || "")}</dd>
        <dt>OptiMove team</dt><dd>${escapeHtml(review.teamName)}</dd>
        <dt>${escapeHtml(SOURCE_NAME)} team</dt><dd>${escapeHtml(review.sourceTeamId)}${review.sourceTeamName ? ` · ${escapeHtml(review.sourceTeamName)}` : ""}</dd>
      </dl>
      <p>From now on ${escapeHtml(review.teamName)}'s checks read ${escapeHtml(SOURCE_NAME)} team ${escapeHtml(review.sourceTeamId)} through this connection's stored token. The older server-wide ${escapeHtml(SOURCE_NAME)} access (the environment token) is never used for this team again - not even after an Unbind. The server reads that team once more before anything is stored, and nothing is imported by this step.</p>
      ${errorHtml(d.bindError)}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary" type="button" data-action="source-connections-bind-confirm" ${d.bindBusy ? "disabled" : ""}>${d.bindBusy ? "Binding..." : "Confirm binding"}</button>
        <button class="plain-button ghost" type="button" data-action="source-connections-cancel" ${d.bindBusy ? "disabled" : ""}>Cancel</button>
      </div>
    </div>
  `;
}

function renderBoundTeamsHtml(d, connection, busy, formOpen, writing = busy) {
  // Reconnect affects every linked team. Keep the complete impact visible.
  const target = d.credentialOpen ? null : selectedGpsTeam();
  const bound = (connection.boundTeams || []).filter(b => !target || String(b.teamId) === target.id);
  if (!bound.length) return "";
  return `
    <div class="source-connections-bound">
      <p class="data-sources-form-title">Bound teams</p>
      <ul class="data-sources-people source-connections-bound-list">
        ${bound.map((b) => `
          <li>
            <div>
              <strong>${escapeHtml(b.teamName || "Team")}${b.teamActive === false ? " (archived)" : ""}</strong>
              <span class="muted">${escapeHtml(SOURCE_NAME)} team ${escapeHtml(String(b.sourceTeamId))} · since ${escapeHtml(fmtDateTime(b.boundAt))}</span>
              ${renderTeamZoneHtml(b, busy || formOpen, writing)}
            </div>
            <button class="plain-button ghost" type="button" data-action="source-connections-unbind-open" data-connection-id="${escapeAttr(String(connection.id))}" data-binding-id="${escapeAttr(String(b.bindingId))}" data-team-id="${escapeAttr(String(b.teamId))}" data-team-name="${escapeAttr(b.teamName || "Team")}" data-source-team-id="${escapeAttr(String(b.sourceTeamId))}" ${busy || formOpen ? "disabled" : ""}>Unbind</button>
          </li>
        `).join("")}
      </ul>
    </div>
  `;
}

function renderUnbindFormHtml(d, connection) {
  const open = d.unbindOpen;
  return `
    <form class="data-sources-confirm" data-source-connections-form="unbind">
      <p class="data-sources-confirm-line">End the binding of <strong>${escapeHtml(open.teamName)}</strong> to <strong>${escapeHtml(SOURCE_NAME)} team ${escapeHtml(open.sourceTeamId)}</strong></p>
      <p class="data-sources-warn">After this, ${escapeHtml(open.teamName)} reads nothing from ${escapeHtml(SOURCE_NAME)} until it is bound again. <strong>It does not fall back to the older server-wide ${escapeHtml(SOURCE_NAME)} access (the environment token).</strong> The ended binding stays recorded on the server (this screen lists active bindings only); sessions already imported stay as they are. ${escapeHtml(SOURCE_NAME)} is not contacted by this step.</p>
      <label class="search-field"><span>Reason (kept in the record)</span>
        <textarea name="reason" required maxlength="${UNBIND_REASON_MAX}" rows="2" placeholder="Short note for the record">${escapeHtml(open.reason || "")}</textarea>
      </label>
      ${errorHtml(d.unbindError)}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary source-connections-danger" type="submit" ${d.unbindBusy ? "disabled" : ""}>${d.unbindBusy ? "Ending..." : "End the binding"}</button>
        <button class="plain-button ghost" type="button" data-action="source-connections-cancel" ${d.unbindBusy ? "disabled" : ""}>Cancel</button>
      </div>
    </form>
  `;
}

function renderEndedHtml(ended) {
  return `
    <details class="data-sources-history" open>
      <summary>Ended just now</summary>
      <ul>
        <li>
          <strong>${escapeHtml(ended.teamName || "Team")} · ${escapeHtml(SOURCE_NAME)} team ${escapeHtml(String(ended.sourceTeamId))}</strong>
          <span class="muted">bound ${escapeHtml(fmtDateTime(ended.boundAt))} - ended ${escapeHtml(fmtDateTime(ended.endedAt))}</span>
          ${ended.endReason ? `<span class="data-sources-history-reason">${escapeHtml(ended.endReason)}</span>` : ""}
        </li>
      </ul>
    </details>
  `;
}

// The team's session time zone (manager, 2026-11-17, after PR #587): shown only when the server lets this viewer read it.
function zoneErrorSentence(error, z) {
  if (!error) return "";
  if (error.code === "not_saved_after_check") {
    return z.target ? `It was not saved: the team's time zone is ${z.current ? `still ${z.current}` : "still not set"}. Save it again.` : `It was not cleared: the team's time zone is still ${z.current}. Clear it again.`;
  }
  if (error.code === "reason_required") return "Write why, for the record. Nothing was saved.";
  if (error.code === "invalid_timezone") return "Choose a time zone from the list. Nothing was saved.";
  if (error.code === "gpexe_change_busy") return "A search or an import is running for this team. Try again when it has finished. Nothing was saved.";
  if (error.code === "database_busy") return "OptiMove is busy right now. Try again in a moment. Nothing was saved.";
  if (error.status === 403) return error.message || "Your account can no longer set this team's time zone. Nothing was saved.";
  if (error.status === 404) return "This team is no longer available in this workspace. Nothing was saved.";
  return "That did not work. Nothing was saved.";
}

function renderTeamZoneHtml(b, locked = false, writing = false) {
  const teamId = String(b.teamId);
  const z = teamZone(teamId);
  if (!z || z.step === "hidden" || b.teamActive === false) return "";
  const id = escapeAttr(teamId);
  if (z.step === "loading") return `<p class="source-connections-zone muted">Session time zone: reading...</p>`;
  if (z.step === "readFailed") {
    return `<div class="source-connections-zone"><p class="data-sources-warn" role="alert">The session time zone could not be read.</p><button class="plain-button" type="button" data-action="source-connections-zone-retry" data-team-id="${id}">Try again</button></div>`;
  }
  if (z.step === "lost") {
    return `<div class="source-connections-zone"><p class="data-sources-warn" role="alert">Your account can no longer read this team's time zone, so OptiMove can't tell whether the change was made. Ask a platform administrator.</p></div>`;
  }
  if (z.step === "unknown" || z.step === "checking") {
    const busy = z.step === "checking";
    return `<div class="source-connections-zone"><p class="data-sources-warn" role="alert">We can't tell whether the time zone was ${z.target ? "saved" : "cleared"}. Check before trying again.</p><button class="plain-button data-sources-primary" type="button" data-action="source-connections-zone-check" data-team-id="${id}" ${busy ? "disabled" : ""}>${busy ? "Checking..." : `Check whether it was ${z.target ? "saved" : "cleared"}`}</button></div>`;
  }
  const line = `<p class="source-connections-zone-line"><span>Session time zone:</span> <strong>${z.current ? escapeHtml(z.current) : "Not set"}</strong></p>`;
  const notice = z.notice ? `<p class="data-sources-notice" role="status">${escapeHtml(z.notice)}</p>` : "";
  if (z.step === "shown") {
    return `
      <div class="source-connections-zone">
        ${line}
        ${notice}
        <p class="muted">Used only for a session whose GPS units report different time zones: its date and time are read in this zone.${z.current ? "" : " Until it is set, such sessions are not imported."}</p>
        <div class="data-sources-form-actions">
          <button class="plain-button" type="button" data-action="source-connections-zone-change" data-team-id="${id}" ${locked ? "disabled" : ""}>${z.current ? "Change" : "Set the time zone"}</button>
          ${z.current ? `<button class="plain-button ghost" type="button" data-action="source-connections-zone-clear" data-team-id="${id}" ${locked ? "disabled" : ""}>Clear</button>` : ""}
        </div>
      </div>`;
  }
  // The form (open or saving).
  const saving = z.step === "saving";
  const problem = z.problem || zoneErrorSentence(z.error, z);
  const clear = z.mode === "clear";
  let zoneField = "";
  if (!clear) {
    const listed = timezoneOptions();
    const options = [`<option value=""${z.timezone ? "" : " selected"}>Choose a time zone</option>`]
      .concat([...new Set([z.current, z.timezone].filter((x) => x && !listed.includes(x)).concat(listed))].map((x) => `<option value="${escapeAttr(x)}"${x === z.timezone ? " selected" : ""}>${escapeHtml(x)}</option>`));
    zoneField = `<label class="search-field"><span>Time zone</span><select name="timezone" class="data-sources-select" ${saving ? "disabled" : ""}>${options.join("")}</select></label>`;
  }
  return `
    <div class="source-connections-zone">
      ${line}
      <form class="data-sources-form" data-source-connections-form="zone" data-team-id="${id}">
        <p class="data-sources-form-title">${clear ? "Clear the session time zone" : z.current ? "Change the session time zone" : "Set the session time zone"}</p>
        ${clear ? `<p class="data-sources-warn">After this, sessions whose GPS units report different time zones are not imported until a time zone is set again. Sessions already imported keep their date and time.</p>` : `<p class="muted">Used only for sessions whose GPS units report different time zones. Sessions already imported keep their date and time.</p>`}
        ${zoneField}
        <label class="search-field"><span>Reason (kept in the record)</span>
          <textarea name="reason" rows="2" maxlength="${TIMEZONE_REASON_MAX}" placeholder="For example: the team trains in Sarajevo" ${saving ? "disabled" : ""}>${escapeHtml(z.reason || "")}</textarea>
        </label>
        ${problem ? `<p class="data-sources-error" role="alert">${escapeHtml(problem)}</p>` : ""}
        <div class="data-sources-form-actions">
          <button class="plain-button data-sources-primary${clear ? " source-connections-danger" : ""}" type="submit" ${saving || writing ? "disabled" : ""}>${saving ? (clear ? "Clearing..." : "Saving...") : clear ? "Clear the time zone" : "Save the time zone"}</button>
          <button class="plain-button ghost" type="button" data-action="source-connections-zone-cancel" data-team-id="${id}" ${saving ? "disabled" : ""}>Cancel</button>
        </div>
      </form>
    </div>`;
}
