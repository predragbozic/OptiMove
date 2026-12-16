// Settings -> GPS systems. Club grants and platform administration.
//
// An administrative screen, not a technical panel: one primary action per
// section, plain language, and every error code hidden inside "Technical
// details". The only technical value shown in the open is the GPEXE Team ID
// itself, because the admin has to type it.
//
// Carbon informs the structure (one card per source, status first, the
// destructive step behind a named confirmation) - it is a design reference
// only, nothing from Carbon runs here.
import { sourceConnectionsAdminContext } from "./source-connections-data.js";
import { gpsBusy } from "./gps-coach-actions.js";
import { approvalMode, approvalName, revokeTarget, canManageCoaches, coachUsers, dataSourcesTeamOptions, SETTINGS_HISTORY_LIMIT, selectedTeam, teamCoachOptions, timezoneOptions } from "./data-sources-data.js";
import { renderFilterableSelect } from "./organization-select.js";
import { state } from "./state.js";
import { escapeAttr, escapeHtml } from "./utils.js";

// What each refusal means for the admin who is reading it. The server's own
// message is kept for "Technical details"; this is the sentence that says
// what happened and what to do next. Nothing here promises a function that
// does not exist: there is no in-app way to move imported results to another
// GPEXE team.
export function adminMessage(info) {
  if (!info) return "";
  const code = info.code || "";
  if (code === "gpexe_team_change_blocked") {
    return "This team has already used its current GPEXE team - a check has run, an athlete is linked, or sessions are imported - so the connection stays as it is. A GPEXE athlete number and a session id mean something only inside one GPEXE team, so moving this team to another one is not supported: not here, and not for a platform administrator either. If the number is wrong, stop before any further import and decide with the owner what happens to what is already there. Technical details says what exactly is in the way.";
  }
  if (code === "gpexe_orphan_data") {
    return "This team already carries GPEXE data, but no connection is recorded. Connecting it now would read that data as the new team's own, so it is refused. There is no procedure for clearing it yet - it has to be decided with the owner before this team is connected.";
  }
  if (code === "gpexe_team_taken") return "That GPEXE team already feeds another OptiMove team. Check the number - one GPEXE team feeds one OptiMove team.";
  if (code === "gpexe_change_busy") return "A check or an import is running for this team. Try again when it has finished.";
  if (code === "invalid_gpexe_team_id") return "A GPEXE Team ID is a number of up to 12 digits.";
  if (code === "change_reason_required") return "Changing a connection that already exists needs a reason.";
  if (code === "change_reason_too_long") return "The reason is too long (at most 500 characters).";
  if (code === "reason_required") return "A reason is required.";
  if (code === "team_access_changed") return "GPS settings changed. Refresh team access.";
  if (code === "invalid_timezone") return "Choose a time zone from the list.";
  if (code === "timezone_unchanged") return "That is already the team's session time zone. Nothing to save.";
  if (code === "already_granted") return "This coach already has approval rights for this team.";
  if (code === "grantee_not_team_coach") return "Only an active coach of this team can be given approval rights.";
  if (info.status === 403) return "This needs platform admin access, which this account does not have (any more). Reload the app before trying again.";
  // A grant that is already gone answers the same 404 as a team that is not
  // there - the team is fine, so it must not say "choose a team again".
  if (info.status === 404 && info.scope === "grant") return "This right no longer exists. The list below is up to date.";
  if (info.status === 404) return "This team is not available in your workspace any more. Choose a team again.";
  if (info.status === 0) return "We can't tell whether the change was made. Reload this screen and check the state before trying again.";
  return "That did not work. Nothing was changed.";
}

function techHtml(entries) {
  const rows = entries.filter(([, value]) => value !== undefined && value !== null && value !== "");
  if (!rows.length) return "";
  return `<details class="data-sources-tech"><summary>Technical details</summary><dl>${rows
    .map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(String(value))}</dd>`)
    .join("")}</dl></details>`;
}

function errorHtml(info) {
  if (!info) return "";
  return `
    <div class="data-sources-error" role="alert">
      <p>${escapeHtml(adminMessage(info))}</p>
      ${techHtml([["HTTP status", info.status || "no answer"], ["Code", info.code], ["Server message", info.message]])}
    </div>
  `;
}

function fmtDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const two = (n) => String(n).padStart(2, "0");
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${date.getFullYear()} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function renderDataSourcesPanelHtml() {
  const d = state.dataSources;
  const team = selectedTeam();
  return `
    <section class="panel data-sources gps-access" aria-busy="${Boolean(gpsBusy(d))}">
      <header class="gps-access-header">
      ${sourceConnectionsAdminContext() ? `<button type="button" class="plain-button ghost gps-access-back" data-action="organization-section" data-section="sourceConnections" ${gpsBusy(d) ? "disabled" : ""}>← GPS systems</button>` : ""}
      <div class="data-sources-head">
        ${d.gpsClubId && team ? `<p class="eyebrow">${escapeHtml(team.clubName)}</p><h3 tabindex="-1">${escapeHtml(team.name)}</h3>` : "<h3>GPS systems</h3>"}
      </div>
      </header>
      ${d.gpsClubId && !(d.pairingOnly && !team) ? "" : renderTeamPickerHtml(d, team)}
      ${team ? renderTeamHtml(d, team) : d.gpsClubId && d.teamId ? '<p role="alert">Team no longer available. Reopen GPS systems.</p>' : ""}
    </section>
  `;
}

function renderTeamPickerHtml(d, team) {
  const options = dataSourcesTeamOptions();
  return `
    <form class="data-sources-team-form" data-data-sources-form="team">
      ${renderFilterableSelect({ name: "teamId", label: "Team", options, value: d.teamId, required: true, placeholder: "Type a team name" })}
      <button class="plain-button" type="submit" ${options.length ? "" : "disabled"}>Open team</button>
      ${options.length ? "" : `<p class="muted">No team is available in this workspace yet. Add one under Settings &gt; Teams first.</p>`}
    </form>
    ${team
      ? `<p class="data-sources-team">${escapeHtml(team.clubName ? `${team.clubName} · ${team.name}` : team.name)}</p>`
      : `<p class="muted data-sources-empty">Choose a team above to see its data sources.</p>`}
  `;
}

function renderTeamHtml(d, team) {
  if (d.loading && !d.status && !d.coachBusy) return `<p class="muted">Loading...</p>`;
  // A read that failed says exactly that. If a write had just succeeded,
  // its answer stays on screen and the sentence says what is stale - a
  // change that was saved must never be reported as "nothing was changed".
  if (d.error || d.reviewRequired) {
    if (d.gpsClubId) return `<div class="data-sources-error" role="alert"><p>${escapeHtml(d.notice || "Could not load team access.")}</p><button type="button" class="plain-button" data-action="data-sources-reload">Refresh team access</button></div>`;
    return `
      <div class="data-sources-error" role="alert">
        <p>${d.notice
          ? `${escapeHtml(d.notice)} That change was saved, but this team could not be read again afterwards, so what is on screen is not up to date. Open the team again before making another change.`
          : "This team's data sources could not be loaded, so nothing is shown yet. Nothing was changed."}</p>
        ${techHtml([["HTTP status", d.error.status || "no answer"], ["Code", d.error.code], ["Server message", d.error.message]])}
        <button class="plain-button data-sources-primary" type="button" data-action="data-sources-reload">Try again</button>
      </div>
    `;
  }
  if (d.gpsClubId && !state.organization.data?.isPlatformAdmin) return canManageCoaches() ? renderApproversCardHtml(d, team) : "";
  if (!d.status) return "";
  return `
    ${d.pairingOnly ? "" : renderApproversCardHtml(d, team)}
    <details class="gps-advanced" ${d.pairingOnly || !d.gpsClubId || d.tzOpen || d.connectOpen || d.connectConfirm || d.historyOpen || ["timezone", "connect"].includes(d.noticeFor) ? "open" : ""}>
      <summary>GPEXE team ID &amp; time zone</summary>
      ${renderGpexeCardHtml(d, team)}
    </details>
  `;
}

// ---------------------------------------------------------------------------
// GPEXE - the connection
// ---------------------------------------------------------------------------

function renderGpexeCardHtml(d, team) {
  const settings = d.status?.settings || null;
  const connected = Boolean(settings);
  return `
    <section class="data-sources-card">
      <div class="data-sources-card-head">
        <h4>GPEXE</h4>
        <span class="data-sources-state ${connected ? "is-on" : "is-off"}">${connected ? "Connected" : "Not connected"}</span>
      </div>
      ${d.notice && d.noticeFor === "connect" ? `<p class="data-sources-notice" role="status">${escapeHtml(d.notice)}</p>` : ""}
      ${d.status?.importSwitch?.enabled ? "" : `<p class="muted data-sources-switch">Import writing is off in this environment: coaches can check for sessions and review them, but nothing is written until it is turned on.</p>`}
      ${connected ? `
        <dl class="data-sources-facts">
          <dt>GPEXE Team ID</dt><dd>${escapeHtml(settings.gpexeTeamId)}</dd>
          <dt>Connected</dt><dd>${escapeHtml(fmtDateTime(settings.configuredAt))}</dd>
          ${settings.configuredByName ? `<dt>By</dt><dd>${escapeHtml(settings.configuredByName)}</dd>` : ""}
          ${settings.changeReason ? `<dt>Why it was set</dt><dd>${escapeHtml(settings.changeReason)}</dd>` : ""}
        </dl>
      ` : `<p class="muted">This team is not reading from GPEXE yet. Its coaches see no sessions until it is connected.</p>`}
      ${d.connectConfirm ? renderConnectConfirmHtml(d, team, connected) : d.connectOpen ? renderConnectFormHtml(d, connected) : (connected && d.status?.lastCheck
        ? `<p class="data-sources-warn">A check has already been started for this team, so its GPEXE team is final and cannot be changed any more - not here, and not for a platform administrator either.</p>`
        : `<button class="plain-button data-sources-primary" type="button" data-action="data-sources-connect-open">${connected ? "Change GPEXE team" : "Connect GPEXE"}</button>`)}
      ${!d.connectConfirm && !d.connectOpen ? errorHtml(d.connectError) : ""}
      ${renderHistoryHtml(d)}
      ${renderTimezoneHtml(d)}
    </section>
  `;
}

// v62 (mixed_timezones (b)): the team's session time zone, next to the pair. Used only for a session whose GPS units report
// different time zones; a session whose units agree keeps its own zone (an away match keeps its local time).
function renderTimezoneHtml(d) {
  const tz = d.timezone;
  if (!tz) return "";
  const current = tz.current?.timezone || "";
  const earlier = (tz.history || []).slice(1);
  return `
    <div class="data-sources-timezone">
      <p class="data-sources-form-title">Session time zone</p>
      ${tz.error ? `<div class="data-sources-warn" role="alert"><p>The session time zone could not be read. Nothing was changed.</p><button class="plain-button" type="button" data-action="data-sources-reload">Try again</button></div>` : `
        <dl class="data-sources-facts">
          <dt>Time zone</dt><dd>${current ? escapeHtml(current) : "Not set"}</dd>
          ${current && tz.current?.setByName ? `<dt>Set by</dt><dd>${escapeHtml(tz.current.setByName)} · ${escapeHtml(fmtDateTime(tz.current.setAt))}</dd>` : ""}
          ${current && tz.current?.reason ? `<dt>Why</dt><dd>${escapeHtml(tz.current.reason)}</dd>` : ""}
        </dl>
        <p class="muted">Used only when the GPS units of one session report different time zones; the session's date and time are then read in this zone. A session whose units agree keeps its own zone, so an away match keeps its local time.${current ? "" : " Until it is set, such a session cannot be imported."}</p>
        ${d.notice && d.noticeFor === "timezone" ? `<p class="data-sources-notice" role="status">${escapeHtml(d.notice)}</p>` : ""}
        ${d.tzOpen ? renderTimezoneFormHtml(d, current) : `<button class="plain-button" type="button" data-action="data-sources-tz-open">${current ? "Change time zone" : "Set time zone"}</button>`}
        ${earlier.length ? `
          <details class="data-sources-history">
            <summary>Earlier time zones (${earlier.length})</summary>
            <ul>${earlier.map((row) => `
              <li>
                <strong>${row.timezone ? escapeHtml(row.timezone) : "Cleared"}</strong>
                <span class="muted">${escapeHtml(fmtDateTime(row.setAt))}${row.setByName ? ` · ${escapeHtml(row.setByName)}` : ""}</span>
                ${row.reason ? `<span class="data-sources-history-reason">${escapeHtml(row.reason)}</span>` : ""}
              </li>`).join("")}
            </ul>
          </details>` : ""}
      `}
    </div>
  `;
}

function renderTimezoneFormHtml(d, current) {
  const draft = d.tzDraft || { timezone: current, reason: "" };
  // The zone in force is always offered, even when this browser's list does not name it (an alias, an older name):
  // otherwise the form would open on "None" and a Save would clear it without anyone choosing that.
  const listed = timezoneOptions();
  const zones = [current, draft.timezone].filter((z) => z && !listed.includes(z)).concat(listed);
  const options = [`<option value=""${draft.timezone ? "" : " selected"}>${current ? "None (clear the time zone)" : "Choose a time zone"}</option>`]
    .concat(zones.map((z) => `<option value="${escapeAttr(z)}"${z === draft.timezone ? " selected" : ""}>${escapeHtml(z)}</option>`));
  return `
    <form class="data-sources-form" data-data-sources-form="timezone">
      <label class="search-field"><span>Time zone</span>
        <select name="timezone" class="data-sources-select">${options.join("")}</select>
      </label>
      <label class="search-field"><span>Why?</span>
        <textarea name="reason" required maxlength="500" rows="2" placeholder="Short note for the record">${escapeHtml(draft.reason)}</textarea>
      </label>
      <p class="muted">Sessions already imported keep the date and time they were imported with. The zone is used for sessions found from now on.${current ? " If you clear it, sessions whose GPS units report different time zones are not imported until a zone is set again. If you change it, a session imported through the old zone that GPEXE sends again will need review." : ""}</p>
      ${errorHtml(d.tzError)}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary" type="submit" ${d.tzBusy ? "disabled" : ""}>${d.tzBusy ? "Saving..." : "Save"}</button>
        <button class="plain-button ghost" type="button" data-action="data-sources-cancel" ${d.tzBusy ? "disabled" : ""}>Cancel</button>
      </div>
    </form>
  `;
}

function renderConnectFormHtml(d, connected) {
  const draft = d.connectDraft || { gpexeTeamId: "", reason: "" };
  return `
    <form class="data-sources-form" data-data-sources-form="connect">
      <p class="data-sources-form-title">${connected ? "Change the GPEXE team" : "Connect this team to GPEXE"}</p>
      <label class="search-field"><span>GPEXE Team ID</span>
        <input name="gpexeTeamId" inputmode="numeric" pattern="[0-9]{1,12}" required autocomplete="off" value="${escapeAttr(draft.gpexeTeamId)}" placeholder="e.g. 1473">
      </label>
      <p class="muted">The number GPEXE uses for that team. It is not checked against GPEXE here, and a wrong number can only be corrected before the first check runs.</p>
      ${connected ? `
        <label class="search-field"><span>Why is it changing?</span>
          <textarea name="reason" required maxlength="500" rows="2" placeholder="Short note for the record">${escapeHtml(draft.reason)}</textarea>
        </label>
        <p class="data-sources-warn">A GPEXE athlete number and session id mean something only inside one GPEXE team. Once a check has been started for this team, or an athlete is linked, its GPEXE team is final - not here, and not for a platform administrator either.</p>
      ` : `
        <label class="search-field"><span>Note (optional)</span>
          <textarea name="reason" maxlength="500" rows="2" placeholder="Kept with the record">${escapeHtml(draft.reason)}</textarea>
        </label>
        <p class="data-sources-warn">Check the number before you confirm. There is no Disconnect, and as soon as a check has been started for this team its GPEXE team is final - not here, and not for a platform administrator either.</p>
      `}
      ${errorHtml(d.connectError)}
      <div class="data-sources-form-actions">
        <button class="plain-button" type="submit">Review</button>
        <button class="plain-button ghost" type="button" data-action="data-sources-cancel">Cancel</button>
      </div>
    </form>
  `;
}

// Both sides named, and what it means, before anything is written.
function renderConnectConfirmHtml(d, team, connected) {
  const confirm = d.connectConfirm;
  const current = d.status?.settings?.gpexeTeamId || "";
  const teamName = team.clubName ? `${team.clubName} · ${team.name}` : team.name;
  const sameValue = current && String(current) === String(confirm.gpexeTeamId);
  return `
    <div class="data-sources-confirm">
      <p class="data-sources-confirm-line"><strong>GPEXE team ${escapeHtml(confirm.gpexeTeamId)}</strong> → <strong>${escapeHtml(teamName)}</strong></p>
      <p>${sameValue
        ? "This is the team's current GPEXE team, so nothing will change."
        : connected
          ? `From now on this team reads its sessions from GPEXE team ${escapeHtml(confirm.gpexeTeamId)} instead of ${escapeHtml(String(current))}. A change is only accepted while nothing has been read from GPEXE for this team, so it may still be refused - the server decides. Once it is accepted, its GPEXE team is final.`
          : "From now on this team's sessions and athlete numbers are read from that GPEXE team. Nothing is imported by this step, and there is no Disconnect: once a check has been started, its GPEXE team is final - not here, and not for a platform administrator either."}</p>
      ${confirm.reason ? `<p class="muted">Reason: ${escapeHtml(confirm.reason)}</p>` : ""}
      ${errorHtml(d.connectError)}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary" type="button" data-action="data-sources-connect-save" ${d.connectBusy ? "disabled" : ""}>${d.connectBusy ? "Saving..." : "Confirm"}</button>
        <button class="plain-button ghost" type="button" data-action="data-sources-cancel" ${d.connectBusy ? "disabled" : ""}>Cancel</button>
      </div>
    </div>
  `;
}

function renderHistoryHtml(d) {
  // Every write appends a row, the newest of which is the value shown above
  // ("Connected"), so only the ones before it are earlier values.
  const current = d.status?.settings?.configuredAt;
  const page = d.history || [];
  const rows = page.filter((row) => !current || String(row.configuredAt) !== String(current));
  if (!rows.length) return "";
  return `
    <details class="data-sources-history" ${d.historyOpen ? "open" : ""}>
      <summary data-action="data-sources-toggle-history">Earlier values (${page.length >= SETTINGS_HISTORY_LIMIT ? `${rows.length} most recent` : rows.length})</summary>
      <ul>
        ${rows.map((row) => `
          <li>
            <strong>GPEXE team ${escapeHtml(row.gpexeTeamId)}</strong>
            <span class="muted">${escapeHtml(fmtDateTime(row.configuredAt))}${row.configuredByName ? ` · ${escapeHtml(row.configuredByName)}` : ""}</span>
            ${row.changeReason ? `<span class="data-sources-history-reason">${escapeHtml(row.changeReason)}</span>` : ""}
          </li>
        `).join("")}
      </ul>
    </details>
  `;
}

// ---------------------------------------------------------------------------
// Who may approve an import
// ---------------------------------------------------------------------------

function coachEditorHtml(d, team, coaches, teamMode) {
  if (d.coachOpen || d.coachConfirm) return '<div data-gps-coach>Loading coach form…</div>';
  if (d.revokeConfirm) return renderRevokeConfirmHtml(d, team);
  if (!teamMode && d.grantConfirm) return renderGrantConfirmHtml(d, team);
  if (!teamMode && d.grantOpen) return renderGrantFormHtml(d, coaches);
  return `<div class="gps-coach-buttons">
    ${!teamMode && coaches.length ? '<button class="plain-button data-sources-primary" type="button" data-action="data-sources-grant-open">Give import rights</button>' : ""}
    ${canManageCoaches() ? `<button type="button" class="plain-button ${!teamMode && coaches.length ? "ghost" : "data-sources-primary"}" data-action="data-sources-coach-open">
      <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="9" cy="7" r="3.5"/><path d="M2 20v-2a7 6 0 0 1 14 0v2M19 8v6m-3-3h6"/></svg>
      Add coach to ${escapeHtml(team.name)}</button>` : ""}
  </div>${errorHtml(d.grantError)}${errorHtml(d.revokeError)}`;
}

function renderApproversCardHtml(d, team) {
  const platform = Boolean(state.organization.data?.isPlatformAdmin);
  const rows = d.approvers || [];
  const staff = new Set(coachUsers(true).map(row => row.value));
  const visible = new Set([...staff, ...coachUsers(false).map(row => row.value)]);
  const active = rows.filter(row => row.active && (platform || visible.has(String(row.userId))));
  const past = platform ? rows.filter(row => !row.active) : [];
  const coaches = teamCoachOptions();
  const listed = platform ? coaches : coachUsers(true).filter(person => !active.some(row => String(row.userId) === person.value));
  const teamMode = d.status?.teamImportSwitch?.mode === "team";
  const paused = d.status?.teamImportSwitch?.enabled === false || d.status?.importSwitch?.enabled === false;
  const info = teamMode ? "Approval by role · Team coaches and club admins. Club rules also apply."
    : "Choose who can approve GPEXE imports for this team.";
  const unavailable = d.gpsClubId && !approvalMode(d.status);
  const editing = d.revokeConfirm || (!unavailable && (d.coachOpen || d.coachConfirm || d.grantOpen || d.grantConfirm));
  return `
    <section class="data-sources-card gps-team-rights">
      <h4>Import rights</h4>
      ${unavailable ? `<p role="alert">${d.status?.gpsBlock === "other_gps" ? "This team now uses another GPS system." : "Could not confirm the team’s GPS settings."}</p>
        <button type="button" class="plain-button" data-action="data-sources-reload">Refresh team access</button>` : !editing || teamMode ? `<p class="muted">${info}</p>` : ""}
      ${paused ? '<p class="data-sources-warn">Imports are off. Changing rights will not turn them on.</p>' : ""}
      ${d.notice && d.noticeFor === "approvers" ? `<p class="data-sources-notice" role="status">${escapeHtml(d.notice)}</p>` : ""}
      ${!editing ? `
        ${platform && active.length > 1 ? `<span class="muted">Individual grants · ${active.length}</span>` : ""}
        <ul class="data-sources-people">
          ${active.map(row => `<li>
            <div><strong>${escapeHtml(approvalName(row))}</strong>
              <span class="muted">${d.gpsClubId && !staff.has(String(row.userId))
                ? "Individual right · No active team role" : "Individual import right"}</span>
            </div>
            ${platform ? `<details><summary>Details</summary>
              <p class="muted">${escapeHtml(fmtDateTime(row.grantedAt))} ${escapeHtml(row.grantReason || "")}</p>
              ${revokeTarget(String(row.id)) ? `<button class="plain-button ghost" type="button" data-action="data-sources-revoke-open" data-grant-id="${escapeAttr(row.id)}">Remove rights</button>` : '<p>Confirm the account in Users before removing rights.</p>'}
            </details>` : revokeTarget(String(row.id)) ? `
              <button class="plain-button ghost gps-remove-right" type="button" data-action="data-sources-revoke-open"
                data-grant-id="${escapeAttr(row.id)}" aria-label="Remove import right for ${escapeAttr(approvalName(row))}">
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>
                Remove right</button>` : ""}
          </li>`).join("")}
          ${listed.map(person => `<li><div><strong>${escapeHtml(person.label)}</strong><span class="muted">${teamMode ? "Team coach · By role" : "Team coach · No individual right"}</span></div></li>`).join("")}
        </ul>
        ${!active.length && !listed.length ? '<p class="muted">No active coaches listed for this team.</p>' : ""}` : ""}
      ${gpsBusy(d) ? '<p role="status">Checking team access…</p>' : unavailable && !d.revokeConfirm ? "" : coachEditorHtml(d, team, coaches, teamMode)}
      ${past.length ? `
        <details class="data-sources-history">
          <summary>Rights removed earlier (${past.length})</summary>
          <ul>
            ${past.map((row) => `
              <li>
                <strong>${escapeHtml(row.userName)}</strong>
                <span class="muted">${escapeHtml(fmtDateTime(row.grantedAt))} - ${escapeHtml(fmtDateTime(row.revokedAt))}</span>
                ${row.revokeReason ? `<span class="data-sources-history-reason">${escapeHtml(row.revokeReason)}</span>` : ""}
              </li>
            `).join("")}
          </ul>
        </details>
      ` : ""}
    </section>
  `;
}

function importRightReasonHtml(reason = "") {
  return `
    <label class="search-field">
      <span id="gps-reason-label">Why?</span>
      <small id="gps-reason-visibility">Authorized coaches on this team can see this reason.</small>
      <textarea name="reason" required maxlength="500" rows="2" aria-labelledby="gps-reason-label"
        aria-describedby="gps-reason-visibility" placeholder="Short note for the record">${escapeHtml(reason)}</textarea>
    </label>
  `;
}

// Starting from the team directory requires a choice. Continuing a named
// assignment offers only the coach whose membership was just verified.
function renderGrantFormHtml(d, coaches) {
  return `
    <form class="data-sources-form" data-data-sources-form="grant">
      <p class="data-sources-form-title">Give import rights</p>
      <label class="search-field"><span>Coach</span>
        <select name="userId" required>
          <option value="">Choose a coach</option>
          ${coaches.filter(coach => !d.addedCoachId || coach.value === d.addedCoachId).map((coach) => `<option value="${escapeAttr(coach.value)}"${coach.value === d.addedCoachId ? " selected" : ""}>${escapeHtml(coach.label)}</option>`).join("")}
        </select>
      </label>
      ${importRightReasonHtml()}
      ${errorHtml(d.grantError)}
      <div class="data-sources-form-actions">
        <button class="plain-button" type="submit">Review</button>
        <button class="plain-button ghost" type="button" data-action="data-sources-cancel">Cancel</button>
      </div>
    </form>
  `;
}

function renderGrantConfirmHtml(d, team) {
  const confirm = d.grantConfirm;
  const teamName = team.clubName ? `${team.clubName} · ${team.name}` : team.name;
  return `
    <div class="data-sources-confirm">
      <p class="data-sources-confirm-line"><strong>${escapeHtml(confirm.userName)}</strong> → <strong>${escapeHtml(teamName)}</strong></p>
      <p>Allow GPEXE imports for this team only. Club rules still apply.</p>
      <p>Existing Undo permission can also take effect when imports are off.</p>
      <p class="muted">Reason: ${escapeHtml(confirm.reason)}</p>
      ${errorHtml(d.grantError)}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary" type="button" data-action="data-sources-grant-save" ${d.grantBusy ? "disabled" : ""}>${d.grantBusy ? "Saving..." : "Confirm"}</button>
        <button class="plain-button ghost" type="button" data-action="data-sources-cancel" ${d.grantBusy ? "disabled" : ""}>Cancel</button>
      </div>
    </div>
  `;
}

function renderRevokeConfirmHtml(d, team) {
  const confirm = d.revokeConfirm;
  const teamName = team.clubName ? `${team.clubName} · ${team.name}` : team.name;
  return `
    <form class="data-sources-confirm" data-data-sources-form="revoke">
      <p class="data-sources-confirm-line" tabindex="-1">Remove approval rights from <strong>${escapeHtml(confirm.userName)}</strong> for <strong>${escapeHtml(teamName)}</strong></p>
      <p>Only the individual right is removed. The coach’s role and imported sessions stay unchanged.</p>
      ${confirm.onTeam === false ? '<p>This right will no longer take effect if the coach returns.</p>' : ""}
      ${d.status?.teamImportSwitch?.mode === "team" ? '<p class="data-sources-warn">Team rules may still allow imports and Undo.</p>'
        : '<p class="muted">Any access through other roles still applies.</p>'}
      ${importRightReasonHtml(confirm.reason || "")}
      ${errorHtml(d.revokeError)}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary" type="submit" ${d.revokeBusy ? "disabled" : ""}>${d.revokeBusy ? "Removing..." : "Remove rights"}</button>
        <button class="plain-button ghost" type="button" data-action="data-sources-cancel" ${d.revokeBusy ? "disabled" : ""}>Cancel</button>
      </div>
    </form>
  `;
}
