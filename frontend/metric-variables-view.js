// Training Load -> Data configuration -> Variables: the markup. Every text that
// came from the server or the coach is escaped; ids live only in data-
// attributes and under Technical details.
import {
  AGGREGATIONS, CALCULATED_TEXT, CALCULATION_MAX, CALCULATION_MIN, CHANGE_MODES, CONDITION_KINDS, LEVELS, LIMITS, OPERATORS, UNIT_SUGGESTIONS, displayVariableUnit,
  aggregationLabel, CALCULATION_KINDS, conditionNoteFor, conditionSummary, inputCandidates, levelLabel, rangeSummary, ratioUnit, readinessText, variablesContext, variablesState,
} from "./metric-variables-data.js";
import { escapeAttr, escapeHtml } from "./utils.js";
import { isSystemMode } from "./system-variables-data.js";
import { renderHiddenFilterHtml, renderMoveHtml, renderSystemActionsHtml, renderSystemFormHtml, renderSystemNotesHtml, statusChipsHtml } from "./system-variables-view.js";
import { iconPickerOpenFor, renderIconPickerHtml } from "./icon-picker.js";
import { HOME_BACK, variableTileHtml } from "./data-config-tiles.js";
import { renderDataConfigHomeHtml } from "./data-config-home-view.js";
import { isClassificationMode } from "./metric-classification-data.js";
import {
  renderClassificationFormHtml, renderClassificationHtml, renderFilterHtml, renderFilterNoteHtml, renderVariableClassificationHtml,
} from "./metric-classification-view.js";

const fmtDate = (iso) => {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" }).replaceAll("/", ".");
};
const cut = (item, text) => `${escapeHtml(text || "")}${item?.truncated ? "…" : ""}`;

// S: opened from the drag-and-drop board's "New variable" - one click back to that team's board, read again.
function boardReturnHtml(r) {
  return `<p class="metric-variables-board-return"><button type="button" class="om-btn" data-action="training-load-section" data-section="board" data-mb-team-id="${escapeAttr(r.teamId)}" data-mb-board-return>← Back to Map by drag and drop${r.teamName ? ` · ${escapeHtml(r.teamName)}` : ""}</button></p>`;
}

export function renderVariablesHtml() {
  const ctx = variablesContext();
  if (!ctx) return `<section class="metric-variables"><p class="empty">Variables are available in the platform workspace, in a club workspace and in a team workspace of a club.</p></section>`;
  const s = variablesState();
  return `
    <section class="metric-variables" aria-labelledby="metric-variables-title">
      ${!s.form && s.boardReturn ? boardReturnHtml(s.boardReturn) : ""}
      ${s.form ? (isClassificationMode(s.form.mode) ? renderClassificationFormHtml(s, ctx) : renderFormHtml(s, ctx))
        : s.view === "home" ? renderDataConfigHomeHtml(s, ctx)
        : s.view === "domains" || s.view === "categories" ? renderClassificationHtml(s, ctx)
        : s.detail.id ? renderDetailHtml(s, ctx) : renderListHtml(s, ctx)}
      ${iconPickerOpenFor("metric-variables") ? renderIconPickerHtml() : ""}
    </section>
  `;
}

function scopeIntro(s, ctx) {
  if (ctx.owner === "system") return "System variables: shared by all clubs. A platform administrator can map any club's source data to them.";
  if (s.scope === "system") {
    return ctx.view === "coach" ? "OptiMove's ready-made variables, shared by all clubs and changed only by OptiMove. Your club's administrator chooses which ones your teams use."
      : "OptiMove's ready-made variables. Use one as it is if it measures what you need. Copy it only if your club wants its own name and to decide itself when it changes. Hide the ones you don't need.";
  }
  // Roles V-1: a view workspace only reads (the server offers it no action).
  if (ctx.readOnly) return "Variables of this club, shared by all its teams. You can look at them here; an administrator of the club creates and changes them.";
  if (ctx.view === "coach") return "Variables of this team's club, shared by all its teams. As a coach of the team you can rename, archive and restore them; each change applies to every team of the club. An administrator of the club creates them and changes how they are measured.";
  return `Variables of ${escapeHtml(ctx.clubName || "this club")}: this club's own source data can be mapped to them.`;
}

function renderListHtml(s, ctx) {
  const list = s.list;
  const canCreate = ctx.view !== "coach" && (ctx.owner === "system" || s.scope === "own");
  return `
    ${HOME_BACK}
    <div class="metric-variables-head">
      <div>
        <h2 id="metric-variables-title" tabindex="-1">Variables</h2>
        <p class="muted">${scopeIntro(s, ctx)}</p>
      </div>
      ${canCreate ? `<button class="plain-button data-sources-primary" type="button" data-action="metric-variables-create-open">New variable</button>` : ""}
    </div>
    ${s.notice ? `<p class="metric-variables-notice" role="status">${escapeHtml(s.notice)}</p>` : ""}
    <div class="metric-variables-controls">
      ${ctx.owner === "club" ? `
        <div class="metric-variables-segmented" role="group" aria-label="Whose variables">
          <button type="button" class="plain-button compact-button ${s.scope === "own" ? "is-active" : ""}" aria-pressed="${s.scope === "own"}" data-action="metric-variables-scope" data-scope="own">This club</button>
          <button type="button" class="plain-button compact-button ${s.scope === "system" ? "is-active" : ""}" aria-pressed="${s.scope === "system"}" data-action="metric-variables-scope" data-scope="system">From OptiMove</button>
        </div>` : ""}
      <label class="search-field metric-variables-state"><span>Show</span>
        <select data-metric-variables-filter="state">
          ${[["active", "Active"], ["archived", "Archived"], ["all", "Active and archived"]].map(([value, label]) => `<option value="${value}" ${s.stateFilter === value ? "selected" : ""}>${label}</option>`).join("")}
        </select>
      </label>
      ${ctx.owner === "club" && ctx.view !== "coach" && s.scope === "system" ? renderHiddenFilterHtml(s) : ""}
      ${renderFilterHtml(s)}
    </div>
    ${renderFilterNoteHtml(s, ctx)}
    ${list.loading && !list.loaded ? `<p class="muted" role="status">Loading variables...</p>` : ""}
    ${list.error ? `<div class="error" role="alert"><p>${escapeHtml(list.error)}</p><button class="plain-button" type="button" data-action="metric-variables-reload">Try again</button></div>` : ""}
    ${list.loaded && !list.items.length && !list.error ? `<p class="empty">${emptyListText(s, ctx, canCreate)}</p>` : ""}
    ${list.items.length ? `<ul class="metric-variables-list">${list.items.map((item) => renderListItemHtml(item, ctx)).join("")}</ul>` : ""}
    ${list.nextCursor ? `<button class="plain-button" type="button" data-action="metric-variables-more" ${list.loadingMore ? "disabled" : ""}>${list.loadingMore ? "Loading..." : "Show more"}</button>` : ""}
  `;
}

function emptyListText(s, ctx, canCreate) {
  if (s.filter) {
    if (s.stateFilter === "archived") return "No archived variables here.";
    if (ctx.owner === "club" && s.scope === "own") return "No variables of this club here. OptiMove's ready-made variables are under From OptiMove.";
    return ctx.owner === "club" ? "No OptiMove variables here." : "No variables here yet.";
  }
  if (s.stateFilter === "archived") return "No archived variables.";
  if (ctx.owner === "club" && s.scope === "system") return s.hidden === "only" ? "Your club has hidden none of OptiMove's variables." : "There are no OptiMove variables here yet.";
  if (ctx.view === "coach") return "This club has no variables of its own yet. An administrator of the club creates them.";
  if (ctx.owner === "club") return "This club has no variables of its own yet. Look in From OptiMove first: use one as it is, or copy it. Create one here only for a measure that list does not have.";
  return canCreate ? "No variables yet. Create the first one with New variable." : "No variables yet.";
}

function renderListItemHtml(item, ctx) {
  const current = item.currentVersion || {};
  const facts = [
    current.unit ? escapeHtml(displayVariableUnit(current.unit)) : "",
    (item.levels || []).map(levelLabel).map(escapeHtml).join(" and "),
    current.calculation ? escapeHtml(calculationText(current.calculation)) : current.dailyAggregationMethod ? `per day: ${escapeHtml(aggregationLabel(current.dailyAggregationMethod))}` : "",
    current.condition ? escapeHtml(conditionSummary(current.condition)) + (conditionNoteFor(current) ? " (stated, not checked)" : "") : "",
    current.versionNumber ? `version ${escapeHtml(String(current.versionNumber))}` : "",
  ].filter(Boolean).join(" · ");
  return `
    <li>
      <button type="button" class="metric-variables-item dc-item" data-action="metric-variables-open" data-variable-id="${escapeAttr(item.id)}">
        ${variableTileHtml(item)}
        <span class="metric-variables-item-name">${cut(item, item.label)}${item.shortLabel ? ` <span class="muted">(${escapeHtml(item.shortLabel)})</span>` : ""}</span>
        <span class="metric-variables-item-facts muted">${facts}</span>
        ${item.state === "archived" ? `<span class="item-badge">Archived</span>` : ""}
        ${ctx?.owner === "club" ? statusChipsHtml(item) : ""}
      </button>
    </li>
  `;
}

function renderDetailHtml(s, ctx) {
  const d = s.detail;
  const item = d.variable;
  const back = `<button class="plain-button ghost metric-variables-back" type="button" data-action="metric-variables-back">← All variables</button>`;
  if (d.loading && !item) return `${back}<p class="muted" role="status">Loading the variable...</p>`;
  if (d.error && !item) return `${back}<div class="error" role="alert"><p>${escapeHtml(d.error)}</p><button class="plain-button" type="button" data-action="metric-variables-open" data-variable-id="${escapeAttr(d.id)}">Try again</button></div>`;
  if (!item) return back;
  const current = item.currentVersion || {};
  // What this caller may do now is the server's answer (`actions`, J3b.2),
  // never worked out here from a role.
  // v79: the form makes and versions a sum only; a ratio's or a difference's new version waits for its own screen.
  const kind = item.currentVersion?.calculation?.kind;
  const actions = (item.actions || []).filter((a) => a !== "newVersion" || !kind || kind === "sum");
  const reduced = ctx.view === "coach";
  // OptiMove's own variable seen from a club's administrator: its acts are the
  // server's `club` block and `actions` (7i-B2), not the platform's.
  const clubSystem = ctx.owner === "club" && item.ownerScope === "system";
  return `
    ${back}
    <div class="metric-variables-head">
      <div class="dc-title">
        ${variableTileHtml(item, { size: "lg" })}
        <div>
          <h2 id="metric-variables-title" tabindex="-1">${cut(item, item.label)}</h2>
          ${item.shortLabel ? `<p class="muted">Short name: ${escapeHtml(item.shortLabel)}</p>` : ""}
        </div>
      </div>
      ${clubSystem ? renderSystemActionsHtml(item, actions, s.sys.mappings) : renderActionsHtml(actions)}
    </div>
    ${s.notice ? `<p class="metric-variables-notice" role="status">${escapeHtml(s.notice)}</p>` : ""}
    ${renderSystemNotesHtml(item, actions, s.sys.mappings)}
    ${ctx.owner === "club" && ctx.view !== "coach" && item.ownerScope === "club" ? renderMoveHtml(s.sys.move, item) : ""}
    ${item.state === "archived" ? `<p class="muted">${reduced
      ? "Archived: kept with its recorded values and its history; no new values can be entered for it until it is restored."
      : "Archived: kept with its recorded values and its history; until it is restored, no new values can be entered for it, it gets no new version and no new mapping can use it."}</p>` : ""}
    ${actionsNoteHtml(item, actions, ctx)}
    ${item.description ? `<p>${escapeHtml(item.description)}</p>` : ""}
    ${reduced ? `${renderVariableClassificationHtml(item, ctx, s.classification)}${renderReducedTechHtml(item)}` : `
    <dl class="metric-variables-facts">
      <div><dt>Unit</dt><dd>${escapeHtml(displayVariableUnit(current.unit) || "")}</dd></div>
      <div><dt>Recorded for</dt><dd>${(item.levels || []).map(levelLabel).map(escapeHtml).join(" and ")}</dd></div>
      ${current.calculation ? `
      <div><dt>Calculated</dt><dd>${escapeHtml(capitalized(calculationText(current.calculation)))}.<br><span class="muted">${escapeHtml(CALCULATED_TEXT.fromNow)} ${escapeHtml(CALCULATED_TEXT.perTeam)} ${escapeHtml(CALCULATED_TEXT.athletes)}</span></dd></div>` : `
      <div><dt>Per day</dt><dd>${escapeHtml(aggregationLabel(current.dailyAggregationMethod))}</dd></div>
      <div><dt>Allowed values</dt><dd>${escapeHtml(rangeSummary(current))}</dd></div>`}
      <div><dt>Condition</dt><dd>${escapeHtml(conditionSummary(current.condition))}${conditionNoteFor(current) ? `<br><span class="muted">${escapeHtml(conditionNoteFor(current))}</span>` : ""}</dd></div>
      <div><dt>Mapping</dt><dd>${escapeHtml(readinessText(item.mappingTarget))}</dd></div>
    </dl>
    ${renderVariableClassificationHtml(item, ctx, s.classification)}
    ${d.error ? `<p class="error" role="alert">${escapeHtml(d.error)}</p>` : ""}
    <h3>Versions</h3>
    <ol class="metric-variables-versions">
      ${(item.versions || []).map((version) => renderVersionHtml(version)).join("")}
    </ol>
    ${d.nextCursor ? `<button class="plain-button" type="button" data-action="metric-variables-more-versions" ${d.loadingMore ? "disabled" : ""}>${d.loadingMore ? "Loading..." : "Show older versions"}</button>` : ""}
    <details class="data-sources-tech"><summary>Technical details</summary><dl>
      <div><dt>Key</dt><dd>${cut({ truncated: false }, item.key)}</dd></div>
      <div><dt>Owner</dt><dd>${escapeHtml(item.ownerScope || "")}</dd></div>
      <div><dt>Variable id</dt><dd>${escapeHtml(item.id)}</dd></div>
      <div><dt>Current version id</dt><dd>${escapeHtml(current.id || "")}</dd></div>
      <div><dt>Created</dt><dd>${escapeHtml(fmtDate(item.createdAt))}</dd></div>
    </dl></details>`}
  `;
}

const ACTION_BUTTONS = [
  ["rename", "metric-variables-rename-open", "Rename"],
  ["newVersion", "metric-variables-version-open", "New version"],
  ["icon", "metric-variables-icon-change-open", "Change icon"],
  ["archive", "metric-variables-archive-open", "Archive"],
  ["restore", "metric-variables-restore-open", "Restore"],
];
function renderActionsHtml(actions) {
  const buttons = ACTION_BUTTONS.filter(([name]) => actions.includes(name));
  if (!buttons.length) return "";
  // The first action offered is the primary one; Archive is never primary.
  return `<div class="metric-variables-actions">${buttons.map(([name, action, label], index) => `<button class="plain-button ${index === 0 && name !== "archive" ? "data-sources-primary" : "ghost"}" type="button" data-action="${action}">${label}</button>`).join("")}</div>`;
}

// Why an action this caller might expect is not offered (from the answer only).
function actionsNoteHtml(item, actions, ctx) {
  const coach = ctx.view === "coach";
  if (item.editable === false) {
    if (item.state !== "active") return "";
    return `<p class="muted">${coach ? "Read only: system variables are shared by all clubs and changed only by a platform administrator." : ctx.owner === "club" ? "OptiMove changes this variable; your club cannot edit it." : "Read only here: system variables are changed in the platform workspace."}</p>`;
  }
  // Only an active mapping takes Archive away from an active variable (J3b.2).
  if (item.state === "active" && !actions.includes("archive")) {
    if (!coach) return `<p class="muted">An active mapping uses this variable, so it cannot get a new version or be archived now.</p>`;
    return `<p class="muted">A data source is mapped to this variable (an active mapping), so it cannot be archived now${actions.includes("rename") ? "" : ", and only an administrator of the club can rename it"}.</p>`;
  }
  if (item.state === "archived" && !actions.includes("restore")) {
    return `<p class="muted">An administrator archived this variable, so only an administrator can restore it.</p>`;
  }
  return "";
}

// The reduced view of a team workspace (Q7): no versions, levels or mapping
// readiness, which the server does not send there.
function renderReducedTechHtml(item) {
  return `${item.calculated ? `<p class="muted">Calculated by OptiMove from other variables. ${escapeHtml(CALCULATED_TEXT.fromNow)}</p>` : ""}
    <details class="data-sources-tech"><summary>Technical details</summary><dl>
      <div><dt>Key</dt><dd>${escapeHtml(item.key || "")}</dd></div>
      <div><dt>Owner</dt><dd>${escapeHtml(item.ownerScope || "")}</dd></div>
      <div><dt>Variable id</dt><dd>${escapeHtml(item.id)}</dd></div>
    </dl></details>`;
}

function renderVersionHtml(version) {
  return `
    <li class="metric-variables-version">
      <p><strong>Version ${escapeHtml(String(version.versionNumber))}</strong>${version.current ? ` <span class="item-badge">Current</span>` : ""} <span class="muted">${escapeHtml(fmtDate(version.createdAt))}</span></p>
      <p class="muted">${[
        escapeHtml(displayVariableUnit(version.unit) || ""),
        version.calculation ? escapeHtml(calculationText(version.calculation)) : version.dailyAggregationMethod ? `per day: ${escapeHtml(aggregationLabel(version.dailyAggregationMethod))}` : "",
        version.calculation ? "" : escapeHtml(rangeSummary(version)),
        version.condition ? escapeHtml(conditionSummary(version.condition)) : "",
      ].filter(Boolean).join(" · ")}</p>
      ${conditionNoteFor(version) ? `<p class="muted">${escapeHtml(conditionNoteFor(version))}</p>` : ""}
      ${version.reason ? `<p>Reason: ${escapeHtml(version.reason)}</p>` : ""}
    </li>
  `;
}

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------
const fieldError = (form, field) => (form.errors[field] ? `<span class="metric-variables-field-error" id="mv-err-${field}">${escapeHtml(form.errors[field])}</span>` : "");
const described = (form, field, hint = "", note = "") => {
  const ids = [note ? `mv-note-${field}` : "", hint ? `mv-hint-${field}` : "", form.errors[field] ? `mv-err-${field}` : ""].filter(Boolean).join(" ");
  return ids ? ` aria-describedby="${ids}"` : "";
};
const invalid = (form, field) => (form.errors[field] ? ` aria-invalid="true"` : "");

// A token (a unit, a key) is case-sensitive: a phone must not capitalise or
// correct it.
const TOKEN_ATTRS = ` autocapitalize="none" autocorrect="off" spellcheck="false"`;
// `note`: what the coach must not miss (what replacing loses, a name saved
// meanwhile), shown above the ordinary hint and read first. `wide`: the field
// takes the whole row of its grid.
function textInput(form, field, label, { max, required = false, hint = "", note = "", list = "", token = false, wide = false } = {}) {
  const locked = form.busy || form.unconfirmed;
  return `
    <label class="search-field${wide ? " metric-variables-wide" : ""}"><span>${escapeHtml(label)}${required ? "" : ` <span class="muted">(optional)</span>`}</span>
      <input type="text" data-mv-field="${field}" value="${escapeAttr((list === "mv-unit-suggestions" ? displayVariableUnit(form.draft[field]) : form.draft[field]) ?? "")}" ${max ? `maxlength="${max}"` : ""} ${list ? `list="${list}"` : ""} autocomplete="off"${token ? TOKEN_ATTRS : ""} ${locked ? "disabled" : ""}${described(form, field, hint, note)}${invalid(form, field)}>
      ${note ? `<span class="metric-variables-field-note" id="mv-note-${field}">${escapeHtml(note)}</span>` : ""}
      ${hint ? `<span class="muted" id="mv-hint-${field}">${escapeHtml(hint)}</span>` : ""}
      ${fieldError(form, field)}
    </label>
  `;
}
// A phone's decimal pad has no minus sign, so only a value that can never be
// negative (the seconds of an effort) gets it.
function decimalInput(form, field, label, { required = false, unsigned = false } = {}) {
  const locked = form.busy || form.unconfirmed;
  return `
    <label class="search-field"><span>${escapeHtml(label)}${required ? "" : ` <span class="muted">(optional)</span>`}</span>
      <input type="text" ${unsigned ? `inputmode="decimal"` : ""}${TOKEN_ATTRS} data-mv-field="${field}" value="${escapeAttr(form.draft[field] ?? "")}" autocomplete="off" ${locked ? "disabled" : ""}${described(form, field)}${invalid(form, field)}>
      ${fieldError(form, field)}
    </label>
  `;
}
function selectInput(form, field, label, options, { placeholder = "", structural = false, hint = "" } = {}) {
  const locked = form.busy || form.unconfirmed;
  return `
    <label class="search-field"><span>${escapeHtml(label)}</span>
      <select data-mv-field="${field}" ${structural ? "data-mv-structural" : ""} ${locked ? "disabled" : ""}${described(form, field, hint)}${invalid(form, field)}>
        ${placeholder ? `<option value="" ${form.draft[field] ? "" : "selected"}>${escapeHtml(placeholder)}</option>` : ""}
        ${options.map((o) => `<option value="${escapeAttr(o.value)}" ${form.draft[field] === o.value ? "selected" : ""}>${escapeHtml(o.label)}</option>`).join("")}
      </select>
      ${hint ? `<span class="muted" id="mv-hint-${field}">${escapeHtml(hint)}</span>` : ""}
      ${fieldError(form, field)}
    </label>
  `;
}

// The icon of a new variable (PR-1) or of an existing one (I1, J3b.11): chosen
// in the shared picker, sent as iconKey.
function renderIconFieldHtml(form) {
  const locked = form.busy || form.unconfirmed;
  const key = form.draft.iconKey;
  const change = form.mode === "icon";
  const saved = change ? form.expectedIconKey : null;
  const savedText = !change || (key || null) === saved ? "" : saved ? `Saved now: ${escapeHtml(saved)}.` : "Saved now: no icon.";
  return `
    <fieldset class="metric-variables-fieldset"><legend>Icon${change ? "" : ` <span class="muted">(optional)</span>`}</legend>
      <div class="dc-icon-choice">
        ${variableTileHtml({ icon: key }, { size: "lg" })}
        <span class="dc-icon-choice-text" id="mv-icon-choice">${key ? `Chosen: <strong>${escapeHtml(key)}</strong>` : "No icon"}${savedText ? ` <span class="muted dc-icon-choice-saved">${savedText}</span>` : ""}</span>
        <button class="plain-button" type="button" data-action="metric-variables-icon-open" aria-describedby="mv-icon-choice mv-hint-iconKey" ${locked ? "disabled" : ""}>${key ? "Change icon" : "Choose icon"}</button>
        ${key ? `<button class="plain-button ghost" type="button" data-action="metric-variables-icon-clear" ${locked ? "disabled" : ""}>Remove icon</button>` : ""}
      </div>
      <span class="muted" id="mv-hint-iconKey">Shown beside the variable in lists.${change ? "" : " You can change it later."}</span>
      ${fieldError(form, "iconKey")}
    </fieldset>`;
}

const CONDITION_HINT = {
  zone_between: "The variable measures what happens while the value is inside the zone, for example the distance run at 19.8-25.2 km/h.",
  zone_one_sided: "The variable measures what happens while the value is above (or below) the level, for example the distance run above 25.2 km/h.",
  event_threshold: "The variable counts efforts past the threshold that last at least the given time, for example accelerations of at least 3 m/s2 for at least 0.5 s.",
};
function renderConditionHtml(form) {
  const d = form.draft;
  const kinds = d.conditionKind === "unsupported" ? [{ value: "unsupported", label: "Choose again: stored in another format" }, ...CONDITION_KINDS] : CONDITION_KINDS;
  const event = d.conditionKind === "event_threshold";
  const parts = [selectInput(form, "conditionKind", "Type", kinds, { structural: true, hint: CONDITION_HINT[d.conditionKind] || "" })];
  if (d.conditionKind === "zone_between") {
    parts.push(decimalInput(form, "conditionLower", "From (level)", { required: true }), decimalInput(form, "conditionUpper", "To (level)", { required: true }));
  } else if (d.conditionKind === "zone_one_sided" || event) {
    parts.push(selectInput(form, "conditionOperator", event ? "Counted when the value is" : "Inside the zone when the value is", OPERATORS), decimalInput(form, "conditionValue", event ? "Threshold" : "Level", { required: true }));
    if (event) parts.push(decimalInput(form, "conditionDuration", "For at least (seconds)", { required: true, unsigned: true }));
  }
  if (["zone_between", "zone_one_sided", "event_threshold"].includes(d.conditionKind)) {
    parts.push(textInput(form, "conditionUnit", event ? "Unit of the threshold" : "Unit of the levels", { max: LIMITS.unit, required: true, list: "mv-unit-suggestions", token: true, hint: event ? "Usually not the variable's unit: m/s² for a count of accelerations." : "Usually not the variable's unit: km/h for a distance zone measured in m." }));
  }
  return `<fieldset class="metric-variables-fieldset"><legend>Condition</legend><p class="muted">Optional: a zone the value is measured in, or an effort the variable counts.${d.kind === "calculated" ? " Usually none for a calculated variable." : ""}</p><div class="metric-variables-grid">${parts.join("")}</div></fieldset>`;
}

// What a calculation does, in its order: "adds up A + B + C"; since v79 "divides A by B" (", as a percentage") and
// "A minus B". The screen that makes a ratio or a difference is the next pull request; these read one correctly meanwhile.
function calculationText(calculation) {
  const names = (calculation?.inputs || []).map((i) => i?.label || i?.key || "");
  if (calculation?.kind === "ratio") return `divides ${names[0]} by ${names[1]}${calculation.scale === 100 ? ", as a percentage" : ""}`;
  if (calculation?.kind === "difference") return `${names[0]} minus ${names[1]}`;
  return `adds up ${names.filter(Boolean).join(" + ")}`;
}
const capitalized = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// J21 (C150): what fills a new variable - a source, or OptiMove's sum of other variables. No formula syntax.
function renderKindHtml(form) {
  const locked = form.busy || form.unconfirmed;
  const option = (value, label, hint) => `
    <label class="checkbox-row"><input type="radio" name="mv-kind" value="${value}" data-mv-kind ${form.draft.kind === value ? "checked" : ""} ${locked ? "disabled" : ""}>
      <span><strong>${label}</strong><br><span class="muted">${hint}</span></span></label>`;
  return `<fieldset class="metric-variables-fieldset metric-variables-kind"><legend>What fills it</legend>
    ${option("measured", "Measured", "A data source or a coach records its values.")}
    ${option("calculated", "Calculated by OptiMove", "Combine values from other variables.")}
  </fieldset>`;
}

// The variables a calculated one adds up: those that can be, ticked by name; the rest listed with the reason.
function renderInputsHtml(form) {
  const locked = form.busy || form.unconfirmed;
  const kind = form.draft.calculationKind || "sum";
  const c = form.candidates || { state: "idle" };
  let body;
  if (c.state === "loading" || c.state === "idle") body = `<p class="muted" role="status">Reading the variables...</p>`;
  else if (c.state === "error") body = `<p class="error" role="alert">${escapeHtml(c.error)}</p>`;
  else {
    const { available, unavailable } = inputCandidates(form);
    const chosen = form.draft.inputs || [];
    const order = (id) => chosen.indexOf(id) + 1;
    const row = (a) => {
      const selected = chosen.includes(a.id);
      const disabled = locked || (!selected && kind !== "sum" && chosen.length >= 2);
      return `<label class="checkbox-row"><input type="checkbox" data-mv-input="${escapeAttr(a.id)}" ${selected ? "checked" : ""} ${disabled ? "disabled" : ""}> ${escapeHtml(a.label)} <span class="muted">${escapeHtml(displayVariableUnit(a.unit))}${a.ownerScope === "system" && form.candidates.rows.some((r) => r.ownerScope === "club") ? " · OptiMove" : ""}</span>${selected ? ` <span class="item-badge">${order(a.id)}</span>` : ""}</label>`;
    };
    const stale = chosen.filter((id) => !available.some((a) => a.id === id));
    body = `
      ${available.length ? `<div class="metric-variables-inputs" role="group" aria-labelledby="mv-inputs-label"${form.errors.inputs ? ` aria-describedby="mv-err-inputs"` : ""}>${available.map(row).join("")}</div>`
        : `<p class="muted">${kind === "ratio" || form.draft.unit ? "No eligible variables for these settings." : "Enter the unit above to see matching variables."}</p>`}
      ${stale.length ? `<p class="error">Some selected variables are unavailable (see below).</p>` : ""}
      ${fieldError(form, "inputs")}
      ${unavailable.length ? `<details class="metric-variables-unavailable"><summary>Unavailable variables (${unavailable.length})</summary>
        <ul>${unavailable.map((u) => `<li>${escapeHtml(u.label)}${chosen.includes(u.id) ? ` <label class="checkbox-row"><input type="checkbox" data-mv-input="${escapeAttr(u.id)}" checked ${locked ? "disabled" : ""}> chosen</label>` : ""} <span class="muted">${escapeHtml(u.reason)}</span></li>`).join("")}</ul>
      </details>` : ""}`;
  }
  const guidance = kind === "sum" ? `Choose ${CALCULATION_MIN} to ${CALCULATION_MAX} variables.`
    : kind === "ratio" ? "Select the numerator first, then the denominator (1 ÷ 2)."
    : "Select the starting value first, then the value to subtract (1 − 2).";
  return `<fieldset class="metric-variables-fieldset"><legend id="mv-inputs-label">Formula variables</legend>
    <p class="muted">${guidance} ${escapeHtml(CALCULATED_TEXT.missing)}</p>
    ${body}
    ${kind === "sum" ? `<p class="muted">${escapeHtml(CALCULATED_TEXT.overlap)}</p>` : ""}
  </fieldset>`;
}

function renderFormHtml(s, ctx) {
  const form = s.form;
  if (isSystemMode(form.mode)) return renderSystemFormHtml(form);
  if (CHANGE_MODES.includes(form.mode)) return renderChangeFormHtml(form, ctx);
  const create = form.mode === "create";
  const calculated = form.draft.kind === "calculated";
  const ratio = calculated && form.draft.calculationKind === "ratio";
  const locked = form.busy || form.unconfirmed;
  const title = create ? (ctx.owner === "system" ? "New system variable" : "New variable for this club") : `New version of ${escapeHtml(form.variableLabel)}`;
  const hint = form.keyHint;
  const keyLine = hint.loading ? "Making the key..." : hint.required ? "No key can be made from this name (a key uses only the letters a-z, digits and underscores): enter one below."
    : hint.key ? `Key: ${escapeHtml(hint.key)}${hint.taken ? " - already used here; enter another key below." : ""}` : "The key is made from the name.";
  return `
    <form class="data-sources-form metric-variables-form" data-metric-variables-form="${create ? "create" : "version"}" novalidate autocomplete="off"${iconPickerOpenFor("metric-variables") ? " inert" : ""}>
      <h2 id="metric-variables-title">${title}</h2>
      ${create ? "" : `<p class="muted">A new version replaces how the variable is measured from now on; earlier values keep the version they were recorded with. Every field below is saved as shown. The name and Recorded for stay as they are.</p>`}
      <p class="muted">Do not enter athlete names, ids, dates of birth or measured values.</p>
      <datalist id="mv-unit-suggestions">${UNIT_SUGGESTIONS.map((unit) => `<option value="${escapeAttr(unit)}"></option>`).join("")}</datalist>
      ${create ? `
        <fieldset class="metric-variables-fieldset"><legend>Name</legend><div class="metric-variables-grid">
          ${textInput(form, "label", "Name", { max: LIMITS.label, required: true })}
          ${textInput(form, "shortLabel", "Short name", { max: LIMITS.shortLabel, hint: "Shown where space is short, for example TotDist." })}
          ${textInput(form, "description", "Description", { max: LIMITS.description })}
        </div></fieldset>
        ${renderIconFieldHtml(form)}
        ${renderKindHtml(form)}` : ""}
      <fieldset class="metric-variables-fieldset"><legend>Measurement</legend><div class="metric-variables-grid">
        ${calculated ? (create ? selectInput(form, "calculationKind", "Operation", CALCULATION_KINDS, { structural: true })
          : `<div>Operation <output>${escapeHtml(CALCULATION_KINDS.find(option => option.value === form.draft.calculationKind)?.label || "")}</output></div>`) : ""}
        ${ratio ? `${selectInput(form, "calculationScale", "Show result as", [{ value: "1", label: "Ratio" }, { value: "100", label: "Percentage" }], { structural: true })}
          <div>Result unit <output>${escapeHtml(displayVariableUnit(ratioUnit(form)) || "—")}</output></div>`
          : textInput(form, "unit", "Unit", { max: LIMITS.unit, required: true, list: "mv-unit-suggestions", token: true, hint: calculated ? "Use the same unit as both inputs when subtracting, or all inputs when adding." : "A short unit without spaces, for example m, km/h, m/s² or count." })}
        ${calculated ? "" : `
        ${selectInput(form, "dailyAggregationMethod", "Combine a day's values", AGGREGATIONS, { placeholder: "Choose...", hint: "When an athlete has several values on one day: Use Highest for top speed and Lowest for the strongest deceleration recorded as a negative value." })}
        ${decimalInput(form, "minValue", "Lowest allowed value")}
        ${decimalInput(form, "maxValue", "Highest allowed value")}`}
      </div>
      <p class="muted">${ratio ? "The day's total for the first variable is divided by the day's total for the second." : calculated ? escapeHtml(CALCULATED_TEXT.dayRule) : "A value outside the allowed values is refused. Leave them empty for no limit."}</p>
      ${create ? `
        <div class="metric-variables-levels" role="group" aria-labelledby="mv-levels-label"${form.errors.levels ? ` aria-describedby="mv-err-levels"` : ""}>
          <span id="mv-levels-label">Recorded for</span>
          ${LEVELS.map((level) => `<label class="checkbox-row"><input type="checkbox" data-mv-level="${level.value}" ${form.draft.levels.includes(level.value) ? "checked" : ""} ${locked ? "disabled" : ""}> ${escapeHtml(level.label)}</label>`).join("")}
          ${fieldError(form, "levels")}
          <span class="muted">Session: one value for the whole session. Drill: one value for each drill; choose it if drill values will be mapped to it.</span>
        </div>` : ""}
      </fieldset>
      ${calculated ? renderInputsHtml(form) : ""}
      ${renderConditionHtml(form)}
      ${calculated ? `<p class="muted">${escapeHtml(CALCULATED_TEXT.fromNow)} ${escapeHtml(CALCULATED_TEXT.perTeam)} ${escapeHtml(CALCULATED_TEXT.athletes)}</p>` : ""}
      ${create ? "" : textInput(form, "reason", "Reason for the new version", { max: LIMITS.reason })}
      ${create ? `
        <details class="data-sources-tech" ${form.errors.key || hint.required || hint.taken ? "open" : ""}><summary>Technical details</summary>
          <p class="muted" data-mv-key-hint aria-live="polite">${keyLine}</p>
          ${textInput(form, "key", "Custom key", { max: LIMITS.key, token: true, hint: "Leave empty to use the key made from the name. It cannot be changed later." })}
        </details>` : ""}
      ${create && !form.unconfirmed ? `<p class="muted">After you create it, the name, short name, description, key and Recorded for cannot be changed, and the variable cannot be deleted. ${calculated
        ? "The operation stays fixed. The formula variables and its condition can be changed later with a new version."
        : "Unit, how a day's values are combined, allowed values and condition can be changed later with a new version."}</p>` : ""}
      ${form.error ? `<p class="error" role="alert">${escapeHtml(form.error)}</p>` : ""}
      ${form.unconfirmed ? `
        <div class="metric-variables-unconfirmed" role="alert">
          <p><strong>Result not confirmed.</strong> No confirmation arrived, so it is not known whether it was saved. Check result sends the same request again: it is never saved twice.</p>
          ${form.checkNote ? `<p>${escapeHtml(form.checkNote)}</p>` : ""}
          <div class="data-sources-form-actions">
            <button class="plain-button data-sources-primary" type="button" data-action="metric-variables-check-result" ${form.busy ? "disabled" : ""}>${form.busy ? "Checking..." : "Check result"}</button>
            <button class="plain-button ghost" type="button" data-action="metric-variables-cancel" ${form.busy ? "disabled" : ""}>Close without checking</button>
          </div>
        </div>` : `
        <div class="data-sources-form-actions">
          <button class="plain-button data-sources-primary" type="submit" ${form.busy ? "disabled" : ""}>${form.busy ? "Saving..." : create ? "Create variable" : "Save new version"}</button>
          <button class="plain-button ghost" type="button" data-action="metric-variables-cancel" ${form.busy ? "disabled" : ""}>Cancel</button>
        </div>`}
    </form>
  `;
}

// ---------------------------------------------------------------------------
// The R2 forms: a new name, an archive, a restore (J3b.2)
// ---------------------------------------------------------------------------
function unconfirmedHtml(form) {
  return `
    <div class="metric-variables-unconfirmed" role="alert">
      <p><strong>Result not confirmed.</strong> No confirmation arrived, so it is not known whether it was saved. Check result sends the same request again: it is never saved twice.</p>
      ${form.checkNote ? `<p>${escapeHtml(form.checkNote)}</p>` : ""}
      <div class="data-sources-form-actions">
        <button class="plain-button data-sources-primary" type="button" data-action="metric-variables-check-result" ${form.busy ? "disabled" : ""}>${form.busy ? "Checking..." : "Check result"}</button>
        <button class="plain-button ghost" type="button" data-action="metric-variables-cancel" ${form.busy ? "disabled" : ""}>Close without checking</button>
      </div>
    </div>`;
}

const CHANGE_TITLE = { rename: "Rename", archive: "Archive", restore: "Restore", icon: "Change the icon of" };
const CHANGE_SUBMIT = {
  rename: ["Save names", "Saving..."], archive: ["Archive variable", "Archiving..."], restore: ["Restore variable", "Restoring..."], icon: ["Save icon", "Saving..."],
};

// One name of a rename. A locked name (one the form cannot show exactly as
// saved: cut by the read, or on several lines) is read only and is never sent
// until the coach chooses to replace it; a name someone else changed meanwhile
// (a 409 variable_changed) says so.
const NAME_NOUN = { label: "name", shortLabel: "short name", description: "description" };
const LOCK_WHY = {
  cut: (noun, max) => `The saved ${noun} may be longer than the ${max} characters shown here. It stays as it is unless you replace it.`,
  lines: (noun) => `The saved ${noun} is on several lines. It stays as it is unless you replace it with one line.`,
  spaces: (noun) => `The saved ${noun} has spacing the form cannot keep (such as two spaces in a row). It stays as it is unless you replace it.`,
};
const REPLACE_NOTE = {
  cut: (noun, max) => `This field holds only the first ${max} characters; if the saved ${noun} is longer, the rest is not in it. Saving replaces the whole saved ${noun}, any hidden part too, with what you type here.`,
  cut_lines: (noun, max) => `This field holds only the first ${max} characters; if the saved ${noun} is longer, the rest is not in it, and its lines are joined into one here. Saving replaces the whole saved ${noun}, any hidden part too, with what you type here.`,
  lines: (noun) => `The lines are joined into one here. Saving replaces the whole saved ${noun} with what you type here.`,
  spaces: (noun) => `The spacing is tidied here. Saving replaces the whole saved ${noun} with what you type here.`,
};
function nameField(form, field, label, { max, required = false, hint = "", wide = false }) {
  const noun = NAME_NOUN[field];
  const conflict = form.conflict?.[field];
  const conflictText = !conflict ? ""
    : conflict.same ? "Saved now: the same as your text."
    : conflict.edited ? `Saved now: ${conflict.now ? `"${conflict.now}"` : "empty"}. Your text replaces it when you save.`
    : "Changed meanwhile: this is the saved value now.";
  const lock = form.locked?.[field];
  if (lock) {
    const off = form.busy || form.unconfirmed;
    return `
      <div class="search-field metric-variables-locked${wide ? " metric-variables-wide" : ""}" role="group" aria-labelledby="mv-label-${field}">
        <span id="mv-label-${field}">${escapeHtml(label)}${required ? "" : ` <span class="muted">(optional)</span>`}</span>
        <p class="metric-variables-locked-text" id="mv-locked-${field}">${escapeHtml(form.original[field])}${lock === "cut" ? "…" : ""}</p>
        ${conflictText ? `<span class="metric-variables-field-note">${escapeHtml(conflictText)}</span>` : ""}
        <span class="metric-variables-field-note" id="mv-why-${field}">${escapeHtml(LOCK_WHY[lock](noun, max))}</span>
        <button class="plain-button ghost" type="button" data-action="metric-variables-name-replace" data-mv-name="${field}" aria-describedby="mv-why-${field}" ${off ? "disabled" : ""}>Replace ${noun}</button>
      </div>`;
  }
  const replacing = form.replacing?.[field] ? REPLACE_NOTE[form.replacing[field]](noun, max) : "";
  return textInput(form, field, label, { max, required, hint, wide, note: [conflictText, replacing].filter(Boolean).join(" ") });
}
// What the archive form promises about a later restore (Q8): a coach may undo
// only a coach's archive, and the archive's basis is the strongest role the
// user holds (J3b.3). Unknown roles: both cases are said.
function restorePromise(ctx) {
  if (ctx.view !== "coach" || ctx.basis === "club_admin" || ctx.basis === "platform_admin") return "Only an administrator can restore it later; a coach cannot.";
  if (ctx.basis === "team_coach") return "A coach of this club's teams or an administrator can restore it later.";
  return "Archived by a coach, it can be restored by a coach of this club's teams or an administrator; archived by an administrator of the club, only by an administrator.";
}

function renderChangeFormHtml(form, ctx) {
  const coach = ctx.view === "coach";
  const [submitLabel, busyLabel] = CHANGE_SUBMIT[form.mode];
  let body = "";
  // Who a change reaches: every team of the club, or every club for a system variable.
  const reach = ctx.owner === "system" ? "every club" : "every team of the club";
  if (form.mode === "rename") {
    body = `
      <p class="muted">Only the names change, for ${reach}. The key, how the variable is measured and every recorded value stay as they are. Dashboards and lists show the new name.</p>
      ${form.conflict ? `<p class="metric-variables-conflict" role="alert" tabindex="-1">Someone changed this variable while you were editing, so nothing was saved. The changes you made are kept; every other name below is the one saved now. Check them and save again.</p>` : ""}
      <fieldset class="metric-variables-fieldset"><legend>Names</legend><div class="metric-variables-grid">
        ${nameField(form, "label", "Name", { max: LIMITS.label, required: true })}
        ${nameField(form, "shortLabel", "Short name", { max: LIMITS.shortLabel, hint: "Shown where space is short. Leave it empty to remove it." })}
        ${nameField(form, "description", "Description", { max: LIMITS.description, hint: "Leave it empty to remove it.", wide: true })}
      </div></fieldset>`;
  } else if (form.mode === "archive") {
    body = `
      <p class="metric-variables-field-note">Archiving affects ${reach}: until it is restored, no new values can be entered for it and it cannot be added to a dashboard. Values already recorded, its history and the dashboards that already show it stay as they are.${coach ? "" : " It also gets no new version, and no new mapping can use it."}</p>
      <p class="muted">${restorePromise(ctx)}</p>
      ${textInput(form, "reason", "Reason", { max: LIMITS.reason, required: true, hint: "Saved with the change, for example: replaced by the drill variable." })}`;
  } else if (form.mode === "icon") {
    body = `
      <p class="muted">Only the icon changes, for ${reach}. The name, how the variable is measured and every recorded value stay as they are. Lists and dashboards show the new icon.</p>
      ${renderIconFieldHtml(form)}`;
  } else {
    body = `
      <p class="metric-variables-field-note">The variable becomes active again for ${reach}: new values can be entered for it and it can be added to dashboards.${coach ? "" : " It can get new versions and be used by mappings again."}</p>
      ${textInput(form, "reason", "Reason", { max: LIMITS.reason })}`;
  }
  return `
    <form class="data-sources-form metric-variables-form" data-metric-variables-form="${form.mode}" novalidate autocomplete="off"${iconPickerOpenFor("metric-variables") ? " inert" : ""}>
      <h2 id="metric-variables-title">${CHANGE_TITLE[form.mode]} ${escapeHtml(form.variableLabel)}</h2>
      ${form.mode === "icon" ? "" : `<p class="muted">Do not enter athlete names, ids, dates of birth or measured values.</p>`}
      ${body}
      ${form.error ? `<p class="error" role="alert">${escapeHtml(form.error)}</p>` : ""}
      ${form.unconfirmed ? unconfirmedHtml(form) : `
        <div class="data-sources-form-actions">
          <button class="plain-button data-sources-primary" type="submit" ${form.busy ? "disabled" : ""}>${form.busy ? busyLabel : submitLabel}</button>
          <button class="plain-button ghost" type="button" data-action="metric-variables-cancel" ${form.busy ? "disabled" : ""}>Cancel</button>
        </div>`}
    </form>
  `;
}
