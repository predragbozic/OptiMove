// Training Load -> Data configuration -> Variables (M3a, decisions C80-C88):
// the administrator's screen over the canonical-variable admin API of M3-0
// (/api/training-load/sources/metrics/variables, J3). A canonical variable is a
// Metrics Core definition the source data is later mapped to; this screen
// lists them, shows one with its versions, creates one and adds a new
// immutable semantic version. It never sends an owner, an actor or a basis:
// the server derives the owner from the active workspace (the platform
// workspace: the system variables; a club workspace: that club's own) and
// answers everyone else with the same 404.
import { api } from "./api.js";
import { state } from "./state.js";
import { isLibraryKey } from "./icon-render.js";
import { viewModuleOpen } from "./view-modules.js";

const BASE = "/api/training-load/sources/metrics/variables";

// The unit tokens the screen suggests (C85); any unit token is accepted.
export const UNIT_SUGGESTIONS = Object.freeze(["s", "min", "m", "km", "m/s", "m/min", "km/h", "m/s²", "count", "count/min", "W/kg"]);
export const displayVariableUnit = (unit) => unit === "m/s2" ? "m/s²" : unit;

function unitToken(value, savedValue) {
  const unit = String(value ?? "").trim();
  if (unit === "m/s²" || unit === "m/s2") return savedValue === "m/s²" ? savedValue : "m/s2";
  return unit;
}

export const AGGREGATIONS = Object.freeze([
  { value: "sum", label: "Sum" },
  { value: "avg", label: "Average" },
  { value: "max", label: "Highest" },
  { value: "min", label: "Lowest" },
  { value: "last", label: "Latest" },
  { value: "none", label: "Keep each value (no day value)" },
]);
export const OPERATORS = Object.freeze([
  { value: ">=", label: "at least (≥)" },
  { value: ">", label: "more than (>)" },
  { value: "<=", label: "at most (≤)" },
  { value: "<", label: "less than (<)" },
]);
export const CONDITION_KINDS = Object.freeze([
  { value: "none", label: "No condition" },
  { value: "zone_between", label: "Zone between two levels" },
  { value: "zone_one_sided", label: "Zone above or below one level" },
  { value: "event_threshold", label: "Effort past a threshold (event)" },
]);
export const LEVELS = Object.freeze([
  { value: "session", label: "Session" },
  { value: "drill", label: "Drill" },
]);
// The admin API's input limits (C86).
export const LIMITS = Object.freeze({ label: 80, shortLabel: 20, description: 500, key: 63, unit: 30, reason: 500 });

// The same rules the server applies (J3), checked here first so a coach sees
// the problem at the field; the server checks them again.
const DECIMAL = /^-?(0|[1-9][0-9]{0,11})(\.[0-9]{1,9})?$/;
const KEY = /^[a-z][a-z0-9_]{0,62}$/;
// Copies of the server's lists (backend/src/metricTextRules.js, Q10); a
// backend test checks they hold the same characters. A text made only of
// blanks needs no list here: oneLine() removes every blank first.
export const UNIT_FORBIDDEN = /[\s|=\u0000-\u001f\u007f-\u009f\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/u;
export const TEXT_FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/u;

export function emptyVariablesState() {
  return {
    // Bumped on every reset: an answer for an older view is dropped.
    generation: 0,
    scope: "own",
    stateFilter: "active",
    // From OptiMove (a club workspace): "exclude" shows the variables the
    // club has not hidden, "only" the hidden ones, "include" both (7i-B2).
    hidden: "exclude",
    // The start screen and its screens (layout C, PR-1): "home", "variables",
    // "domains", "categories"; the list's filter by one domain or category
    // ({ kind, id }); the domain or category open.
    view: "home",
    filter: null,
    node: null,
    classification: { tree: null, loaded: false, loading: false, error: null },
    list: { items: [], nextCursor: null, loaded: false, loading: false, loadingMore: false, error: null },
    // 7i-B2: what the From OptiMove screens read besides the variable itself -
    // the system mappings of the open system variable ("Use for your teams"),
    // and for a copy the teams still on OptiMove's variable ("Move your teams").
    sys: { mappings: { variableId: null, state: "idle", rows: [] }, move: null },
    detail: { id: null, variable: null, nextCursor: null, loading: false, loadingMore: false, error: null },
    form: null,
    notice: "",
  };
}

function v() {
  if (!state.trainingLoad.variables) state.trainingLoad.variables = emptyVariablesState();
  return state.trainingLoad.variables;
}
export { v as variablesState };

// Who is looking, from the active workspace the client already holds (/me).
// The platform workspace is a platform admin's; a club workspace is its club
// admin's or a platform admin's for support (C80). A team workspace of a club
// is its coach's (R2, C99): the club's variables in the reduced view (Q7),
// renamed, archived and restored, never created or versioned. The server
// decides again on every request and answers anyone else with the same 404.
export function variablesContext(user = state.currentUser) {
  const ws = user?.activeWorkspace || null;
  if (!ws) return null;
  if (ws.type === "platform") return { owner: "system", clubId: null, clubName: "", view: "admin" };
  if (ws.type === "club" && ws.scopeId) return { owner: "club", clubId: String(ws.scopeId), clubName: ws.label || "", view: "admin" };
  if (ws.type === "team" && ws.scopeId && ws.clubId) {
    const clubId = String(ws.clubId);
    return { owner: "club", clubId, clubName: "", view: "coach", teamName: ws.label || "", basis: teamBasis(user, clubId) };
  }
  // Roles V-1: a view workspace with variables.view reads the club's and the system variables in the reduced view, read
  // only (the server offers no action and refuses every write; nothing here offers one either).
  if (viewModuleOpen("data_configuration", user) && ws.scopeId) {
    const clubId = ws.type === "club_view" ? String(ws.scopeId) : (ws.clubId ? String(ws.clubId) : "");
    if (!clubId) return null;
    return {
      owner: "club", clubId, clubName: ws.type === "club_view" ? ws.label || "" : "", view: "coach", readOnly: true,
      teamName: ws.type === "team_view" ? ws.label || "" : "", basis: null,
    };
  }
  return null;
}
// The basis the server writes for this user's changes in a team workspace
// (J3b.3: the strongest role the user holds there - platform admin, then the
// club's admin, then the team's coach), from the same facts /me gives: a
// platform workspace, or this club's own workspace. It decides only what the
// archive form promises about a later restore (Q8); null when /me does not say.
function teamBasis(user, clubId) {
  const available = user?.availableWorkspaces;
  if (!Array.isArray(available)) return null;
  if (available.some((w) => w?.type === "platform")) return "platform_admin";
  if (available.some((w) => w?.type === "club" && String(w.scopeId || "") === clubId)) return "club_admin";
  return "team_coach";
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------
export function listUrl({ scope, stateFilter, hidden = "exclude", filter = null, cursor = null }) {
  const params = new URLSearchParams({ scope, state: stateFilter });
  // The server accepts `hidden` only on the system scope of a club (or a team
  // of a club); anywhere else it is a 400.
  if (scope === "system") params.set("hidden", hidden);
  // C6: at most one of a domain (directly or through its categories) and a category.
  if (filter) params.set(filter.kind === "domain" ? "domainId" : "categoryId", filter.id);
  if (cursor) params.set("cursor", cursor);
  return `${BASE}?${params.toString()}`;
}
export const detailUrl = (id, cursor = null) => `${BASE}/${encodeURIComponent(id)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`;
export const keySuggestionUrl = (label) => `${BASE}/key-suggestion?label=${encodeURIComponent(label)}`;

export const fetchVariables = (query) => api(listUrl(query));
export const fetchVariable = (id, cursor) => api(detailUrl(id, cursor));
export const fetchKeySuggestion = (label) => api(keySuggestionUrl(label));

// ---------------------------------------------------------------------------
// Writes: every write carries a request key, so a lost answer is checked by
// sending the very same request again (the server replays it, never writes
// twice).
// ---------------------------------------------------------------------------
export function newRequestKey() {
  return globalThis.crypto.randomUUID();
}
// A write still open after this bound is a lost answer, never a refusal. The
// server's own worst case is under it: the pool checkout (5 s), the user lock
// (5 s), a few statements (10 s each), the bounded COMMIT (15 s), its check
// (5 s) and the answer's read (8 s).
export const WRITE_BOUND_MS = 90_000;
function write(path, body) {
  const signal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(WRITE_BOUND_MS) : undefined;
  return api(path, { method: "POST", body: JSON.stringify(body), ...(signal ? { signal } : {}) });
}
export const createVariable = (body) => write(BASE, body);
export const createVersion = (id, body) => write(`${BASE}/${encodeURIComponent(id)}/versions`, body);
// R2 (J3b.2): a new name, an archive, a restore of an existing variable.
export const renameVariable = (id, body) => write(`${BASE}/${encodeURIComponent(id)}/rename`, body);
export const archiveVariable = (id, body) => write(`${BASE}/${encodeURIComponent(id)}/archive`, body);
export const restoreVariable = (id, body) => write(`${BASE}/${encodeURIComponent(id)}/restore`, body);
// I1 (J3b.11): a new icon of the library, or none.
export const changeVariableIcon = (id, body) => write(`${BASE}/${encodeURIComponent(id)}/icon`, body);

export function errorInfo(error) {
  const data = error?.data && typeof error.data === "object" ? error.data : null;
  const status = Number(error?.status) || 0;
  return {
    status,
    // No answer (the network, a lost connection) is its own code: the screen
    // never claims a write failed when it cannot know.
    code: data?.error || (status ? "error" : "no_answer"),
    message: typeof data?.message === "string" ? data.message : "",
    current: data?.current || null,
  };
}

// The 5xx answers the service writes itself with a stated outcome; any other
// 5xx (a proxy, a restart, a body that is not JSON) or no answer says nothing
// about whether the write landed.
export function outcomeUnknown(info) {
  if (info.code === "no_answer" || info.code === "outcome_unknown") return true;
  return info.status >= 500 && info.code !== "internal_error";
}

// Check result sends the same request again. Only these answers settle what
// happened to the first one: the server gives them after its request record
// showed that no write was saved under the key, or for the body itself, which
// is the same as the first time. Every other answer (busy, a server error, no
// access, signed out) comes before that record is read, so the first write
// stays not confirmed.
const SETTLED_ON_CHECK = new Set([
  "invalid_body", "invalid_unit", "invalid_condition", "key_required", "key_taken",
  "current_version_changed", "variable_not_active", "variable_pinned", "version_unchanged",
  // R2's refusals come after the request record too (J3b.2, step 6).
  "variable_changed", "rename_unchanged", "variable_active", "restore_by_admin",
  // And I1's (J3b.11).
  "icon_unchanged",
]);
export const checkSettles = (info) => SETTLED_ON_CHECK.has(info.code);
export function checkNoteText(info) {
  if (outcomeUnknown(info)) return "No answer again. The result is still not confirmed.";
  if (info.status === 401) return "The check could not be done: you are signed out. Sign in again in a new tab, then Check result here. If you sign in on this page, look for it in the list afterwards.";
  // A save under this request is stored with other values: no check can settle it.
  if (info.code === "request_key_reused") return "The check could not be done: a save under this request is already stored with other values. Close without checking and look for it in the list.";
  if (info.code === "notFound") return "The check could not be done: this workspace has no access to variables now. The result is still not confirmed.";
  if (info.code === "try_again") return "The check could not be done: the server was busy. The result is still not confirmed; Check result again in a moment.";
  return "The check could not be done. The result is still not confirmed; Check result again in a moment.";
}

const CODE_TEXT = {
  notFound: "Variables are not available in this workspace.",
  invalid_unit: "The unit must be 1-30 characters, without spaces, '|' or '='.",
  invalid_condition: "The condition is not complete. Check its values and unit.",
  key_required: "No key can be made from this name (a key uses only the letters a-z, digits and underscores). Enter a custom key under Technical details, starting with a letter.",
  key_taken: "Another variable here already uses this key (an archived one counts too). Change the key under Technical details, or the name.",
  try_again: "The server was busy. Nothing was saved. Try again.",
  internal_error: "The server could not save it. Nothing was saved. Try again.",
  current_version_changed: "A new version was saved in the meantime (perhaps your own earlier one). Your changes were not saved: check the versions below, then open New version again.",
  variable_not_active: "This variable is archived, so it cannot get a new version.",
  variable_pinned: "An active mapping uses the current version, so it cannot be replaced now.",
  version_unchanged: "Nothing changed: these values are the same as the current version's.",
  request_key_reused: "An earlier save of this form may already be stored. Cancel and check the list before saving again.",
  invalid_query: "The list could not be read with these settings. Reload.",
  variable_changed: "Someone changed this variable in the meantime, so your change was not saved. This is how it is now; make your change again if it is still needed.",
  rename_unchanged: "Nothing changed: these names are the ones already saved.",
  variable_active: "This variable is active (perhaps restored in the meantime), so there is nothing to restore.",
  restore_by_admin: "An administrator archived this variable, so only an administrator can restore it.",
  icon_unchanged: "Nothing changed: this icon is the one already saved.",
  // v77 (J21).
  calculation_input_unavailable: "One of the chosen variables can no longer be added up here (archived, or not available to this workspace). Choose again.",
  calculation_input_calculated: "One of the chosen variables is calculated itself. Choose ordinary variables.",
  calculation_unit_mismatch: "Every chosen variable must have this variable's unit.",
  calculation_level_mismatch: "Every chosen variable must be recorded for each level this variable is recorded for.",
  calculation_kind_fixed: "A variable stays calculated, or not, from its first version.",
  variable_used_by_calculation: "A calculated variable adds this one up, so its unit cannot change.",
};
// v78 (J21): the server's sentence names the variable in plain words; it is shown as it is.
const SERVER_SENTENCE = new Set([
  "calculation_input_not_additive", "calculated_day_rule_fixed", "calculation_input_day_rule_in_use",
  "calculation_input_archive_in_use", "calculation_input_not_active",
]);
// The same code means a different thing in each form (R2, J3b.2).
const MODE_TEXT = {
  rename: {
    variable_not_active: "This variable is archived now, so it cannot be renamed. Nothing was saved.",
    // Only a coach is refused this (J3b.2).
    variable_pinned: "A data source is now mapped to this variable (an active mapping), so only an administrator of the club can rename it. Nothing was saved.",
  },
  archive: {
    variable_not_active: "This variable is already archived.",
    variable_pinned: "A data source is now mapped to this variable (an active mapping), so it cannot be archived now. Nothing was saved.",
  },
  restore: {
    variable_pinned: "A data source is now mapped to this variable (an active mapping), so it cannot be restored now. Nothing was saved.",
  },
  icon: {
    variable_not_active: "This variable is archived now, so its icon cannot be changed. Nothing was saved.",
    variable_changed: "Someone changed this variable's icon in the meantime, so your choice was not saved. This is its icon now; choose again if it is still needed.",
  },
};
export function codeText(info, mode = "") {
  // The server's own sentence names API fields; the form says it in its words.
  if (info.code === "invalid_body") return "Not saved: the server refused a value. Check the fields and save again.";
  if (SERVER_SENTENCE.has(info.code) && info.message) return `${info.message} Nothing was saved.`;
  return MODE_TEXT[mode]?.[info.code] || CODE_TEXT[info.code] || (info.status ? "Something went wrong. Nothing was saved." : "No answer from the server.");
}

const READINESS_TEXT = {
  target_not_active: "Archived, so no mapping can use it.",
  target_scope_mismatch: "A system variable: source data is mapped to it only in the platform workspace.",
  canonical_not_numeric: "Not numeric, so no mapping can use it.",
  canonical_unit_missing: "It has no unit, so no mapping can use it.",
  canonical_unit_not_a_token: "Its unit is not a unit token, so no mapping can use it.",
  canonical_calculated: "Calculated by OptiMove from other variables, so no mapping can use it.",
};
export function readinessText(target) {
  if (!target) return "";
  if (target.ready) return "Ready to be the target of a mapping.";
  return READINESS_TEXT[target.notReadyCode] || "Not ready to be the target of a mapping.";
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------
// v79: a ratio's own day rule is never offered in the form (the server sets it), but it reads in plain words.
export const aggregationLabel = (value) => (value === "ratio" ? "Ratio (the day's totals divided)" : AGGREGATIONS.find((a) => a.value === value)?.label || value || "");
export const levelLabel = (value) => LEVELS.find((l) => l.value === value)?.label || value;
const OPERATOR_SIGN = { ">=": "≥", ">": ">", "<=": "≤", "<": "<" };

// v77 (J21): a calculated variable's condition is the maker's statement; OptiMove does not check it against the
// variables it adds up yet (the Rukovodilac, 2026-11-18).
export const CALCULATED_CONDITION_NOTE = "Stated by the person who made this variable. OptiMove does not check it against the variables it adds up yet.";
export const conditionNoteFor = (version) => (version?.calculation && version?.condition ? CALCULATED_CONDITION_NOTE : "");

export { CALCULATED_TEXT } from "./calculated-text.js";
// The variables a calculated variable may add up, from the lists the workspace reads (its own and, in a club, OptiMove's):
// every active variable but the one being edited, each with the reason it cannot be added, if any - listed, never hidden
// (the Rukovodilac, 2026-11-18). The server checks again on Save.
const NOT_AN_AMOUNT = {
  max: "a highest value, not an amount",
  min: "a lowest value, not an amount",
  avg: "an average, not an amount",
  last: "the last value, not an amount",
  none: "not combined by day, not an amount",
};
export function inputCandidates(form) {
  const d = form.draft;
  const unit = unitToken(d.unit, form.savedUnit);
  const rows = form.candidates?.rows || [];
  const available = [];
  const unavailable = [];
  for (const row of rows) {
    if (row.id === form.variableId || row.state !== "active") continue;
    const v = row.currentVersion || {};
    const levels = row.levels || [];
    let reason = "";
    if (v.calculation && (!d.calculationKind || d.calculationKind === "sum" || v.calculation.kind !== "sum")) reason = "This calculation cannot use that calculated variable.";
    else if (v.valueType && v.valueType !== "numeric") reason = "Not a number.";
    else if (v.dailyAggregationMethod !== "sum") reason = `It is ${NOT_AN_AMOUNT[v.dailyAggregationMethod] || "not an amount"}, so it cannot be added up.`;
    else if (d.calculationKind !== "ratio" && !unit) reason = "Enter the unit first.";
    else if (d.calculationKind !== "ratio" && v.unit !== unit) reason = `In ${v.unit || "no unit"}, not ${unit}.`;
    else {
      const lacking = (d.levels || []).filter((level) => !levels.includes(level));
      if (lacking.length) reason = `Not recorded for ${lacking.map(levelLabel).map((l) => l.toLowerCase()).join(" and ")}.`;
    }
    (reason ? unavailable : available).push({ id: row.id, label: row.label, unit: v.unit || "", ownerScope: row.ownerScope, reason });
  }
  const byLabel = (a, b) => String(a.label).localeCompare(String(b.label));
  return { available: available.sort(byLabel), unavailable: unavailable.sort(byLabel) };
}
export const CALCULATION_MIN = 2;
export const CALCULATION_MAX = 10;
export const CALCULATION_KINDS = [
  { value: "sum", label: "Add (+)" },
  { value: "difference", label: "Subtract (−)" },
  { value: "ratio", label: "Divide (÷)" },
];

export function ratioUnit(form) {
  const { inputs, calculationScale } = form.draft;
  const rows = form.candidates?.rows || [];
  const units = inputs.map(id => rows.find(row => row.id === id)?.currentVersion?.unit);
  if (units.length !== 2 || units.some(unit => !unit)) return "";
  return calculationScale === "100" ? (units[0] === units[1] ? "%" : "") : units.join("/");
}
export function conditionSummary(condition) {
  if (!condition) return "None";
  if (condition.kind === "zone" && condition.operator === "between") return `Zone ${condition.lower}–${condition.upper} ${condition.unit}`;
  if (condition.kind === "zone") return `Zone ${OPERATOR_SIGN[condition.operator] || condition.operator} ${condition.value} ${condition.unit}`;
  if (condition.kind === "event_threshold") {
    return `Effort ${OPERATOR_SIGN[condition.operator] || condition.operator} ${condition.value} ${condition.unit} for at least ${condition.durationSeconds} s`;
  }
  return "Stored in a format this screen cannot show";
}

export function rangeSummary(version) {
  const min = version?.minValue ?? null;
  const max = version?.maxValue ?? null;
  if (min === null && max === null) return "Any value";
  if (min !== null && max !== null) return `${min} to ${max}`;
  return min !== null ? `At least ${min}` : `At most ${max}`;
}

// ---------------------------------------------------------------------------
// The form: a create or a new version, kept in state so a repaint (a
// condition kind or level change) never loses what was typed.
// ---------------------------------------------------------------------------
export function emptyDraft() {
  return {
    label: "", shortLabel: "", description: "", key: "",
    // An icon of the built-in library (PR-1), chosen in the shared picker; "" for none.
    iconKey: "",
    unit: "", levels: ["session"], dailyAggregationMethod: "",
    minValue: "", maxValue: "",
    conditionKind: "none", conditionOperator: ">=", conditionLower: "", conditionUpper: "", conditionValue: "", conditionDuration: "", conditionUnit: "",
    reason: "",
    // J21 (C150): "measured" (a source fills it) or "calculated" (OptiMove adds up `inputs`, ids in the order chosen).
    kind: "measured", calculationKind: "sum", calculationScale: "1", inputs: [],
  };
}

// A new version starts from the current version's whole semantics: the API
// replaces every field, so what is not sent is cleared (J3).
export function draftFromVersion(version) {
  const draft = emptyDraft();
  draft.unit = version?.unit || "";
  draft.dailyAggregationMethod = version?.dailyAggregationMethod || "";
  draft.minValue = version?.minValue ?? "";
  draft.maxValue = version?.maxValue ?? "";
  const c = version?.condition || null;
  if (!c) draft.conditionKind = "none";
  else if (c.kind === "zone" && c.operator === "between") Object.assign(draft, { conditionKind: "zone_between", conditionLower: c.lower, conditionUpper: c.upper, conditionUnit: c.unit });
  else if (c.kind === "zone") Object.assign(draft, { conditionKind: "zone_one_sided", conditionOperator: c.operator, conditionValue: c.value, conditionUnit: c.unit });
  else if (c.kind === "event_threshold") Object.assign(draft, { conditionKind: "event_threshold", conditionOperator: c.operator, conditionValue: c.value, conditionDuration: c.durationSeconds, conditionUnit: c.unit });
  // A condition stored in another shape: the coach chooses it again, it is
  // never cleared silently.
  else draft.conditionKind = "unsupported";
  // A calculated variable stays calculated (calculation_kind_fixed): a new version starts from its inputs.
  if (version?.calculation) {
    draft.kind = "calculated";
    draft.inputs = (version.calculation.inputs || []).map((i) => String(i.id ?? i));
    draft.calculationKind = version.calculation.kind || "sum";
    draft.calculationScale = String(version.calculation.scale ?? 1);
    draft.dailyAggregationMethod = draft.calculationKind === "ratio" ? "ratio" : "sum";
  }
  return draft;
}

// The R2 forms (J3b.2) and the icon (I1, J3b.11) never change how a variable
// is measured.
export const CHANGE_MODES = Object.freeze(["rename", "archive", "restore", "icon"]);

// The names a rename edits. A name the form cannot show exactly as it is saved
// is "locked": read only, and never sent, until the coach chooses to replace
// it. Why, in this order: the read may have cut it at its limit ("cut":
// `truncated` says that some text was cut, not which, so every name at its
// limit counts), it holds a line break ("lines"), or spacing a field would tidy
// ("spaces": a double space, a space at an end, a non-breaking space).
export const NAME_FIELDS = Object.freeze(["label", "shortLabel", "description"]);
const LINE_BREAK = /[\n\r\v\f\u0085\u2028\u2029]/;
function nameLock(value, field, truncated) {
  if (!value) return false;
  if (truncated && [...value].length >= LIMITS[field]) return "cut";
  if (LINE_BREAK.test(value)) return "lines";
  return value !== oneLine(value) ? "spaces" : false;
}
function readNames(variable) {
  const names = {};
  const locked = {};
  for (const field of NAME_FIELDS) {
    names[field] = variable?.[field] || "";
    locked[field] = nameLock(names[field], field, variable?.truncated === true);
  }
  return { names, locked };
}

export function openForm(mode, { variable = null } = {}) {
  const current = variable?.currentVersion || null;
  const change = CHANGE_MODES.includes(mode);
  // A rename starts from the names as read; a name goes into the request only
  // when what the coach typed differs from what its field showed: the saved
  // name, as one line.
  const read = mode === "rename" ? readNames(variable) : null;
  return {
    mode,
    variableId: variable?.id || null,
    variableLabel: variable?.label || "",
    expectedCurrentVersionId: current?.id || null,
    savedUnit: current?.unit ?? null,
    savedConditionUnit: current?.condition?.unit ?? null,
    labelsToken: change ? variable?.labelsToken || null : null,
    // The icon the coach saw (a library key, or null): the server refuses the
    // change when another one is saved meanwhile (J3b.11).
    expectedIconKey: mode === "icon" ? variable?.icon || null : null,
    original: read ? read.names : null,
    locked: read ? read.locked : null,
    // A locked name the coach chose to replace: saving replaces the whole saved text.
    replacing: read ? { label: false, shortLabel: false, description: false } : null,
    // Set by a 409 variable_changed: the names someone else saved meanwhile.
    conflict: null,
    draft: mode === "version" ? { ...draftFromVersion(current), levels: [...(variable?.levels || ["session"])] } : read ? { ...emptyDraft(), ...read.names }
      : mode === "icon" ? { ...emptyDraft(), iconKey: variable?.icon || "" } : emptyDraft(),
    dirty: false,
    requestKey: newRequestKey(),
    busy: false,
    unconfirmed: false,
    // Why the last Check result did not settle the outcome.
    checkNote: "",
    errors: {},
    error: "",
    keyHint: { key: "", taken: false, required: false, loading: false, label: "" },
    // J21: the variables a calculated one may add up, read when the form needs them.
    candidates: { state: "idle", rows: [], error: "" },
  };
}

const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const decimalText = (value) => String(value ?? "").trim().replace(",", ".");

function textError(value, max, { required = false } = {}) {
  if (!value) return required ? "Required." : "";
  if ([...value].length > max) return `At most ${max} characters.`;
  if (TEXT_FORBIDDEN.test(value)) return "Contains a character that cannot be saved.";
  return "";
}
export function unitError(value) {
  if (!value) return "Required.";
  if ([...value].length > LIMITS.unit) return `At most ${LIMITS.unit} characters.`;
  if (UNIT_FORBIDDEN.test(value)) return "No spaces, '|', '=' or hidden characters.";
  return "";
}
function decimalError(value) {
  if (!value) return "";
  return DECIMAL.test(value) ? "" : "A number such as 12 or 7.5 (at most 9 decimals).";
}
// Two valid decimals compared exactly (at most 12 + 9 digits, more than a
// binary float holds): as integers of the ninth decimal.
function decimalCompare(a, b) {
  const scaled = (text) => {
    const negative = text.startsWith("-");
    const [whole, fraction = ""] = (negative ? text.slice(1) : text).split(".");
    const value = BigInt(whole + fraction.padEnd(9, "0"));
    return negative ? -value : value;
  };
  const x = scaled(a);
  const y = scaled(b);
  return x === y ? 0 : x > y ? 1 : -1;
}

// The body of a rename, an archive, a restore (J3b.2) or an icon change
// (J3b.11) and its field errors; `body` is null while a field is wrong or, for
// a rename or an icon, nothing changed (`unchanged`).
function buildChangeRequest(form) {
  const d = form.draft;
  const errors = {};
  if (form.mode === "rename") {
    const changed = {};
    for (const [field, max, required] of [["label", LIMITS.label, true], ["shortLabel", LIMITS.shortLabel, false], ["description", LIMITS.description, false]]) {
      // A locked name is never sent: the saved text is kept whole.
      if (form.locked?.[field]) continue;
      const value = oneLine(d[field]);
      // Only a name the coach changed from what its field showed (the saved
      // name, as one line) is checked and sent: a stored one the server would
      // refuse today is kept as it is (Q10, J3b.9).
      if (value === oneLine(form.original?.[field])) continue;
      const message = textError(value, max, { required });
      if (message) errors[field] = message;
      else changed[field] = value || null;
    }
    if (Object.keys(errors).length) return { body: null, errors };
    if (!Object.keys(changed).length) return { body: null, errors, unchanged: true };
    return { errors, body: { requestKey: form.requestKey, labelsToken: form.labelsToken, ...changed } };
  }
  if (form.mode === "icon") {
    const iconKey = d.iconKey || null;
    if (iconKey === form.expectedIconKey) return { body: null, errors, unchanged: true };
    return { errors, body: { requestKey: form.requestKey, expectedIconKey: form.expectedIconKey, iconKey } };
  }
  const reason = oneLine(d.reason);
  const message = textError(reason, LIMITS.reason, { required: form.mode === "archive" });
  if (message) return { body: null, errors: { reason: message } };
  return { errors, body: { requestKey: form.requestKey, ...(reason ? { reason } : {}) } };
}

// "Replace": the coach chooses to type over a locked name. The field starts
// from the text shown, as one line; saving replaces the whole saved text.
// What replacing a locked name loses: its lock reason, and for a name that may
// be cut, whether its line breaks are joined too ("cut_lines").
const replaceReason = (lock, value) => (lock === "cut" && LINE_BREAK.test(value) ? "cut_lines" : lock);
export function replaceName(form, field) {
  if (form?.mode !== "rename" || !form.locked?.[field]) return false;
  // Why it was locked stays known, so the field can say what replacing loses.
  form.replacing[field] = replaceReason(form.locked[field], form.original[field]);
  form.locked[field] = false;
  form.draft[field] = oneLine(form.original[field]);
  return true;
}

// A 409 variable_changed (J3b.2) answers with the variable as it is saved now
// (`current`, with its new token). The form stays open on it: a name the coach
// changed keeps the coach's text, every other name shows the saved value, and
// the coach saves again - a new attempt, so a new request key. `conflict` holds
// each name someone else changed. False when `current` cannot be renamed by
// this user any more (the form is then closed instead).
export function rebaseRename(form, current) {
  if (form?.mode !== "rename" || !current || typeof current.labelsToken !== "string" || !(current.actions || []).includes("rename")) return false;
  const read = readNames(current);
  const conflict = {};
  for (const field of NAME_FIELDS) {
    const edited = !form.locked[field] && oneLine(form.draft[field]) !== oneLine(form.original[field]);
    if (edited) {
      // The coach's text stays and replaces whatever is saved now.
      form.locked[field] = false;
      form.replacing[field] = read.locked[field] ? replaceReason(read.locked[field], read.names[field]) : false;
    } else {
      form.locked[field] = read.locked[field];
      form.replacing[field] = false;
      form.draft[field] = read.names[field];
    }
    if (read.names[field] !== form.original[field]) {
      conflict[field] = { now: read.names[field], edited, same: edited && oneLine(form.draft[field]) === oneLine(read.names[field]) };
    }
  }
  form.original = read.names;
  form.labelsToken = current.labelsToken;
  form.variableLabel = current.label || form.variableLabel;
  form.conflict = conflict;
  form.requestKey = newRequestKey();
  form.errors = {};
  form.error = "";
  return true;
}

// The request body of the draft and its field errors; `body` is null while any
// field is wrong. Numbers stay exact decimal text, never a binary float.
export function buildRequest(form) {
  if (CHANGE_MODES.includes(form.mode)) return buildChangeRequest(form);
  const d = form.draft;
  const errors = {};
  const isCreate = form.mode === "create";
  const label = oneLine(d.label);
  const shortLabel = oneLine(d.shortLabel);
  const description = oneLine(d.description);
  const key = String(d.key ?? "").trim();
  const ratio = d.kind === "calculated" && d.calculationKind === "ratio";
  const unit = ratio ? ratioUnit(form) : unitToken(d.unit, form.savedUnit);
  const minValue = decimalText(d.minValue);
  const maxValue = decimalText(d.maxValue);
  const reason = oneLine(d.reason);
  if (isCreate) {
    const set = (field, message) => { if (message) errors[field] = message; };
    set("label", textError(label, LIMITS.label, { required: true }));
    set("shortLabel", textError(shortLabel, LIMITS.shortLabel));
    set("description", textError(description, LIMITS.description));
    if (key && !KEY.test(key)) errors.key = "Lower-case letters, digits and underscores, starting with a letter, at most 63.";
    if (d.iconKey && !isLibraryKey(d.iconKey)) errors.iconKey = "Choose the icon again.";
    if (!LEVELS.some((level) => d.levels.includes(level.value))) errors.levels = "Choose at least one.";
  } else {
    const message = textError(reason, LIMITS.reason);
    if (message) errors.reason = message;
  }
  const unitMessage = unitError(unit);
  if (unitMessage && !ratio) errors.unit = unitMessage;
  const calculated = d.kind === "calculated";
  let calculation = null;
  if (calculated) {
    // J21: a day's values are added up and there are no allowed values; the inputs are chosen by name.
    const { available } = inputCandidates(form);
    const offered = new Set(available.map((a) => a.id));
    const inputs = (d.inputs || []).filter((id, i, all) => all.indexOf(id) === i);
    const kind = d.calculationKind || "sum";
    if (kind !== "sum" && inputs.length !== 2) errors.inputs = "Choose exactly two variables.";
    else if (inputs.length < CALCULATION_MIN) errors.inputs = `Choose at least ${CALCULATION_MIN} variables to add up.`;
    else if (inputs.length > CALCULATION_MAX) errors.inputs = `Choose at most ${CALCULATION_MAX}.`;
    else if (inputs.some((id) => !offered.has(id))) errors.inputs = kind === "sum" ? "One of the chosen variables cannot be added up now (see why below). Untick it." : "One of the chosen variables is unavailable. Untick it.";
    else if (ratio && unitMessage) errors.inputs = unit ? unitMessage : "A percentage needs two variables with the same unit.";
    calculation = ratio ? { kind, inputs, scale: Number(d.calculationScale) } : { kind, inputs };
  } else {
    if (!AGGREGATIONS.some((a) => a.value === d.dailyAggregationMethod)) errors.dailyAggregationMethod = "Choose one.";
    if (decimalError(minValue)) errors.minValue = decimalError(minValue);
    if (decimalError(maxValue)) errors.maxValue = decimalError(maxValue);
    if (!errors.minValue && !errors.maxValue && minValue && maxValue && decimalCompare(minValue, maxValue) > 0) errors.maxValue = "Not below the minimum.";
  }

  let condition = null;
  const cUnit = unitToken(d.conditionUnit, form.savedConditionUnit);
  const need = (field, value) => {
    const message = value ? decimalError(value) : "Required.";
    if (message) errors[field] = message;
    return value;
  };
  if (d.conditionKind === "unsupported") errors.conditionKind = "Choose the condition again.";
  else if (d.conditionKind !== "none") {
    const unitMsg = unitError(cUnit);
    if (unitMsg) errors.conditionUnit = unitMsg;
    if (!OPERATORS.some((op) => op.value === d.conditionOperator) && d.conditionKind !== "zone_between") errors.conditionOperator = "Choose one.";
    if (d.conditionKind === "zone_between") {
      const lower = need("conditionLower", decimalText(d.conditionLower));
      const upper = need("conditionUpper", decimalText(d.conditionUpper));
      if (!errors.conditionLower && !errors.conditionUpper && decimalCompare(lower, upper) >= 0) errors.conditionUpper = "Above the lower value.";
      condition = { kind: "zone", operator: "between", lower, upper, unit: cUnit };
    } else if (d.conditionKind === "zone_one_sided") {
      condition = { kind: "zone", operator: d.conditionOperator, value: need("conditionValue", decimalText(d.conditionValue)), unit: cUnit };
    } else if (d.conditionKind === "event_threshold") {
      let durationSeconds = need("conditionDuration", decimalText(d.conditionDuration));
      // "-0" is zero, as the server reads it; any other negative value is refused.
      if (!errors.conditionDuration && durationSeconds.startsWith("-")) {
        if (decimalCompare(durationSeconds, "0") === 0) durationSeconds = durationSeconds.slice(1);
        else errors.conditionDuration = "Zero or more.";
      }
      condition = { kind: "event_threshold", operator: d.conditionOperator, value: need("conditionValue", decimalText(d.conditionValue)), durationSeconds, unit: cUnit };
    } else {
      errors.conditionKind = "Choose one.";
    }
  }
  if (Object.keys(errors).length) return { body: null, errors };

  const semantics = calculated
    ? { unit, dailyAggregationMethod: ratio ? "ratio" : "sum", ...(condition ? { condition } : {}), calculation }
    : { unit, dailyAggregationMethod: d.dailyAggregationMethod, ...(minValue ? { minValue } : {}), ...(maxValue ? { maxValue } : {}), ...(condition ? { condition } : {}) };
  if (isCreate) {
    return {
      errors,
      body: {
        requestKey: form.requestKey,
        label,
        ...(shortLabel ? { shortLabel } : {}),
        ...(description ? { description } : {}),
        ...(key ? { key } : {}),
        // Sent only when one is chosen: a create without an icon is the same
        // request as before icons existed.
        ...(d.iconKey ? { iconKey: d.iconKey } : {}),
        levels: LEVELS.map((level) => level.value).filter((level) => d.levels.includes(level)),
        ...semantics,
      },
    };
  }
  return {
    errors,
    body: { requestKey: form.requestKey, expectedCurrentVersionId: form.expectedCurrentVersionId, ...semantics, ...(reason ? { reason } : {}) },
  };
}
