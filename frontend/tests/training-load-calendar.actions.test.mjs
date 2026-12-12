// Training Load Frontend 3A — Calendar → Activity → Results. Same minimal-
// DOM-double pattern as training-load.actions.test.mjs (this feature's own
// sibling suite for the OLD Today/Schedule/Results tabs) — a real
// module-level view-cache shared across every test in this file, cleared
// via resetState() between tests exactly the same way.
import { test } from "node:test";
import assert from "node:assert/strict";

let queried = {};
globalThis.document = {
  querySelector: (sel) => queried[sel] || null,
  querySelectorAll: () => [],
  body: { classList: { contains: () => false } },
};
globalThis.window = { confirm: () => true, matchMedia: () => ({ matches: false }) };

let fetchCalls;
function installFetchMock(responder) {
  fetchCalls = [];
  globalThis.fetch = async (url, options = {}) => {
    const call = { url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : undefined };
    fetchCalls.push(call);
    const result = await responder(call);
    return { ok: result.status < 300, status: result.status, json: async () => result.body };
  };
}

// Matches by URL substring; anything unmatched gets a harmless empty-rows
// 200 — most tests only care about the calendar/activity endpoint they're
// actually exercising, not the background metric-catalog fetches
// select-activity also fires.
function rulesResponder(rules) {
  return async (call) => {
    const rule = rules.find((r) => call.url.includes(r[0]));
    if (rule) return { status: rule[2] || 200, body: rule[1] };
    return { status: 200, body: { rows: [] } };
  };
}

// Deferred-resolution mock, same shape as training-load.actions.test.mjs's
// own installDeferredFetchMock — for deterministic fast-switching race
// tests (rapid week/month/activity navigation).
function installDeferredFetchMock() {
  const deferreds = [];
  fetchCalls = [];
  globalThis.fetch = (url, options = {}) => {
    const call = { url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : undefined };
    fetchCalls.push(call);
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    deferreds.push({ call, resolve: (result) => resolve({ ok: result.status < 300, status: result.status, json: async () => result.body }) });
    return promise;
  };
  return deferreds;
}

const { handleTrainingLoadAction, resetTrainingLoadForWorkspaceChange } = await import("../training-load-actions.js");
const {
  loadTrainingLoadCalendarWeek,
  loadTrainingLoadCalendarMonth,
  loadActivityDetail,
  captureTrainingLoadCalendarMutationContext,
  invalidateTrainingLoadCalendarContext,
} = await import("../training-load-calendar-data.js");
const { renderTrainingLoadCalendarHtml } = await import("../training-load-calendar-view.js");
const { addDaysIso, weekMondayIso, monthStartIso } = await import("../utils.js");
const { emptyTrainingLoadState, state } = await import("../state.js");
const { clearAllViewCache } = await import("../view-cache.js");

function resetState() {
  clearAllViewCache();
  state.currentUser = { id: "coach-1", activeWorkspace: { type: "club", scopeId: "club-1" } };
  state.trainingLoad = emptyTrainingLoadState();
  state.athletes = [];
  queried = {};
}

let renderCount;
function renderTrainingLoad() {
  renderCount += 1;
}

function fakeAction(dataset, value) {
  return { dataset, value };
}

// ------------------------------------------------------------
// Fixtures
// ------------------------------------------------------------

function activityItem(overrides = {}) {
  return {
    kind: "activity",
    activityId: "act-1",
    name: "Morning Strength",
    activityTypeKey: "training_session",
    occurredLocalDate: "2026-09-09",
    startedAt: "2026-09-09T09:00:00.000Z",
    timezoneSnapshot: "Europe/Belgrade",
    origin: "planned_session",
    lifecycleState: "confirmed",
    participantCount: 1,
    rpe: { requested: 1, rated: 1 },
    metrics: { total: 1, withData: 1 },
    conflictCount: 0,
    openSuggestionCount: 0,
    ...overrides,
  };
}
function plannedItem(overrides = {}) {
  return {
    kind: "planned", sessionId: "sess-1", logicalSessionId: "log-1", planId: "plan-1",
    sessionName: "Recovery Run", sessionTime: "09:00:00", rpeEnabled: true,
    athleteId: "ath-3", athleteName: "Petra Z", ...overrides,
  };
}
function externalItem(overrides = {}) {
  return {
    kind: "external", externalAssignmentId: "ext-1", scheduleId: "sch-1", eventName: "Camp",
    scheduleStatus: "active", assignmentStatus: "pending", opensAt: "2026-09-09T07:00:00.000Z",
    closesAt: null, athleteId: "ath-4", athleteName: "Marko M", ...overrides,
  };
}
function calendarPayload(weekStart, itemsByDate = {}) {
  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const date = addDaysIso(weekStart, i);
    days.push({ date, items: itemsByDate[date] || [] });
  }
  return { dateFrom: weekStart, dateTo: addDaysIso(weekStart, 6), days };
}
function monthGridPayload(gridStart, gridEnd, itemsByDate = {}) {
  const days = [];
  let d = gridStart;
  while (d <= gridEnd) {
    days.push({ date: d, items: itemsByDate[d] || [] });
    d = addDaysIso(d, 1);
  }
  return { dateFrom: gridStart, dateTo: gridEnd, days };
}
function rpeFact(athleteId, overrides = {}) {
  return { canonicalActivityId: "act-1", canonicalParticipantId: `p-${athleteId}`, athleteId, factKind: "rpe", detail: { sessionFeedbackId: "fb-1", rpe: 7, durationMinutes: 60, srpe: 420, source: "planned", ...overrides } };
}
function metricValueFact(athleteId, overrides = {}) {
  return {
    canonicalActivityId: "act-1", canonicalParticipantId: `p-${athleteId}`, athleteId, factKind: "metric_value",
    detail: {
      occasionId: "occ-1", sourceIdentityId: null, entryMethod: "manual", metricDefinitionId: "def-distance",
      metricDefinitionVersionId: "defv-1", valueNumeric: 5000, valueBoolean: null, valueText: null,
      unitAtCapture: "m", aggregationRole: "standalone", coverage: "full", isDerived: false, computedByRef: null,
      segmentId: null, ...overrides,
    },
  };
}
function componentLinkFact(componentId, segmentId) {
  return { canonicalActivityId: "act-1", canonicalParticipantId: null, athleteId: null, factKind: "component_metric_segment_link", detail: { componentId, metricEventSegmentId: segmentId, linkStatus: "confirmed" } };
}
function activityDetailPayload(overrides = {}) {
  return { canonicalActivityId: "act-1", facts: [], athleteNamesById: {}, components: [], ...overrides };
}
function withActivitySelected(cal, { weekStart = "2026-09-07", selectedDate = "2026-09-09", item = activityItem(), detail = activityDetailPayload() } = {}) {
  cal.weekStart = weekStart;
  cal.selectedDate = selectedDate;
  cal.data = calendarPayload(weekStart, { [selectedDate]: [item] });
  cal.selectedActivityId = item.activityId;
  cal.activityDetail = { activityId: item.activityId, data: detail, loading: false, error: "" };
}

// ------------------------------------------------------------
// 1. Week/month expand-collapse — selection is never touched by presentation
// ------------------------------------------------------------

test("toggle-month expands to month view, fetches the month grid, and preserves the current selection", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.selectedActivityId = "act-1";
  installFetchMock(rulesResponder([["/api/training-load/calendar", monthGridPayload("2026-08-31", "2026-10-11")]]));
  renderCount = 0;
  const handled = await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-toggle-month" }), { renderTrainingLoad });
  assert.equal(handled, true);
  assert.equal(cal.monthMode, true);
  assert.equal(cal.monthCursor, "2026-09-01");
  assert.equal(cal.selectedDate, "2026-09-09", "expanding must never change the selected date");
  assert.equal(cal.selectedActivityId, "act-1", "expanding must never clear the selected activity");
  assert.ok(cal.monthData, "month grid data was fetched");
});

test("collapsing back to week view keeps the same selection and does not re-fetch week data", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.selectedActivityId = "act-1";
  cal.monthMode = true;
  cal.monthCursor = "2026-09-01";
  installFetchMock(rulesResponder([]));
  const handled = await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-toggle-month" }), { renderTrainingLoad });
  assert.equal(handled, true);
  assert.equal(cal.monthMode, false);
  assert.equal(cal.selectedDate, "2026-09-09");
  assert.equal(cal.selectedActivityId, "act-1");
  assert.equal(fetchCalls.length, 0, "collapsing to week view must not trigger any network request");
});

// ------------------------------------------------------------
// 2. Prev/next/Today, and no UTC drift
// ------------------------------------------------------------

test("next/prev in week mode shift weekStart and selectedDate by exactly 7 days, including across a DST boundary", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  // 2026-10-25 is the last Sunday of October — Central European DST ends
  // that night. Crossing it must still land on exactly the right date.
  cal.weekStart = "2026-10-19";
  cal.selectedDate = "2026-10-25";
  installFetchMock(rulesResponder([["/api/training-load/calendar", calendarPayload("2026-10-26")]]));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-next" }), { renderTrainingLoad });
  assert.equal(cal.weekStart, "2026-10-26");
  assert.equal(cal.selectedDate, "2026-11-01");

  installFetchMock(rulesResponder([["/api/training-load/calendar", calendarPayload("2026-10-19")]]));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-prev" }), { renderTrainingLoad });
  assert.equal(cal.weekStart, "2026-10-19");
  assert.equal(cal.selectedDate, "2026-10-25");
});

test("next/prev in month mode shift monthCursor by exactly one calendar month and never touch weekStart/selectedDate", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.monthMode = true;
  cal.monthCursor = "2026-09-01";
  installFetchMock(rulesResponder([["/api/training-load/calendar", monthGridPayload("2026-09-28", "2026-11-08")]]));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-next" }), { renderTrainingLoad });
  assert.equal(cal.monthCursor, "2026-10-01");
  assert.equal(cal.weekStart, "2026-09-07");
  assert.equal(cal.selectedDate, "2026-09-09");
});

test("today resets to the current week/date and clears any activity selection", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2020-01-06";
  cal.selectedDate = "2020-01-08";
  cal.selectedActivityId = "act-1";
  cal.selectedComponentId = "comp-1";
  installFetchMock(rulesResponder([["/api/training-load/calendar", calendarPayload(weekMondayIso(new Date().toISOString().slice(0, 10)))]]));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-today" }), { renderTrainingLoad });
  assert.equal(cal.selectedActivityId, null);
  assert.equal(cal.selectedComponentId, null);
  assert.equal(cal.weekStart, weekMondayIso(cal.selectedDate));
});

// ------------------------------------------------------------
// 3. Date selection: same-week vs. cross-week, no UTC drift, and clearing
//    a stale activity/component selection from a different day.
// ------------------------------------------------------------

test("selecting a day within the already-loaded week does not re-fetch", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.data = calendarPayload("2026-09-07");
  installFetchMock(rulesResponder([]));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-day", date: "2026-09-11" }), { renderTrainingLoad });
  assert.equal(cal.selectedDate, "2026-09-11");
  assert.equal(cal.weekStart, "2026-09-07");
  assert.equal(fetchCalls.length, 0);
});

test("selecting a day in a different week updates weekStart and refetches, exactly (no off-by-one)", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.data = calendarPayload("2026-09-07");
  cal.selectedActivityId = "act-old";
  cal.selectedComponentId = "comp-old";
  installFetchMock(rulesResponder([["/api/training-load/calendar", calendarPayload("2026-09-14")]]));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-day", date: "2026-09-16" }), { renderTrainingLoad });
  assert.equal(cal.selectedDate, "2026-09-16");
  assert.equal(cal.weekStart, "2026-09-14", "Monday of the week containing 2026-09-16");
  assert.equal(cal.selectedActivityId, null, "a day on a different week must clear the stale activity selection");
  assert.equal(cal.selectedComponentId, null);
  assert.equal(fetchCalls.length, 1);
});

// ------------------------------------------------------------
// 4. Activity selection and returning to whole day
// ------------------------------------------------------------

test("selecting an activity narrows the context, loads its detail, and resets per-activity view state", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.data = calendarPayload("2026-09-07", { "2026-09-09": [activityItem()] });
  cal.selectedComponentId = "stale-comp";
  cal.activityDetailTab = "sources";
  cal.metricPicker.selectedIds = ["stale"];
  cal.resultsSort = { column: "rpe", direction: "desc" };
  installFetchMock(rulesResponder([["/api/training-activity/act-1", activityDetailPayload({ facts: [rpeFact("ath-1")] })]]));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-activity", activityId: "act-1" }), { renderTrainingLoad });
  assert.equal(cal.selectedActivityId, "act-1");
  assert.equal(cal.selectedComponentId, null);
  assert.equal(cal.activityDetailTab, "overview");
  assert.equal(cal.metricPicker.selectedIds, null);
  assert.deepEqual(cal.resultsSort, { column: "athlete", direction: "asc" });
  assert.equal(cal.activityDetail.data.canonicalActivityId, "act-1");
  assert.ok(fetchCalls.some((c) => c.url.includes("/api/training-activity/act-1")));
});

test("'All activities that day' clears the activity selection and returns to the day agenda", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal);
  cal.selectedComponentId = "comp-1";
  const handled = await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-clear-activity" }), { renderTrainingLoad });
  assert.equal(handled, true);
  assert.equal(cal.selectedActivityId, null);
  assert.equal(cal.selectedComponentId, null);
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(!html.includes("All activities that day"), "the clear-activity command itself only shows when an activity IS selected");
  assert.ok(html.includes("tl-agenda-list") || html.includes("training-load-empty"), "back to the whole-day agenda");
});

// ------------------------------------------------------------
// 5. Reserved-attribute regression: the detail tab switch must use its own
//    data attribute, never the app-wide reserved "data-tab".
// ------------------------------------------------------------

test("select-detail-tab reads its OWN dataset key (tlCalendarDetailTab), not the reserved app-wide 'tab' key", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-detail-tab", tlCalendarDetailTab: "components" }), { renderTrainingLoad });
  assert.equal(cal.activityDetailTab, "components");
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(!html.includes('data-tab='), "must never emit a bare data-tab attribute anywhere in the calendar markup — see project_reserved_data_tab_attribute");
  assert.doesNotMatch(html, /data-tl-calendar-detail-tab/);
});

// ------------------------------------------------------------
// 6. Whole-session / component filtering
// ------------------------------------------------------------

test("selecting a component filters results to that component, hides session-level RPE, and 'Whole session' returns the session-level view", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, {
    detail: activityDetailPayload({
      components: [{ id: "comp-main", name: "Main Set", componentTypeKey: "block", sortOrder: 1, plannedDurationSeconds: null, actualDurationSeconds: null }],
      facts: [
        rpeFact("ath-1"),
        metricValueFact("ath-1", { segmentId: "seg-1" }),
        componentLinkFact("comp-main", "seg-1"),
      ],
    }),
  });
  let html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes(">RPE<"), "whole-session view shows session-level RPE");
  assert.ok(html.includes("Recorded metrics"), "Phase C: 'Session results' renamed to 'Recorded metrics'");
  assert.ok(html.includes("Whole session"), "whole-session scope is named, not just implied");

  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-component", componentId: "comp-main" }), { renderTrainingLoad });
  html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Recorded metrics"), "Phase C: 'Component results' also renamed to 'Recorded metrics'");
  assert.ok(html.includes("Main Set"), "Phase C: the actual component name is shown, never just a generic 'Component results' label");
  assert.ok(!html.includes(">RPE<"), "component view must never falsely attribute session-level RPE to one component");
  assert.ok(html.includes("5000"), "the component-linked metric value still shows");

  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-component", componentId: "" }), { renderTrainingLoad });
  assert.equal(cal.selectedComponentId, null);
  html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Recorded metrics"));
  assert.ok(html.includes("Whole session"));
  assert.ok(html.includes(">RPE<"), "back to whole session restores RPE");
});

// ------------------------------------------------------------
// 7. RPE + metric values in the same table
// ------------------------------------------------------------

test("RPE/sRPE/duration and a metric value render together in one results row", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: activityDetailPayload({ facts: [rpeFact("ath-1"), metricValueFact("ath-1")], athleteNamesById: { "ath-1": "Ana Zzzqa" } }) });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Ana Zzzqa"));
  assert.ok(html.includes(">7<"), "RPE value");
  assert.ok(html.includes("60 min"), "duration");
  assert.ok(html.includes("5000"), "metric value");
});

// ------------------------------------------------------------
// 8. Conflict from two sources — never silently picked
// ------------------------------------------------------------

test("two effective values for the same athlete/metric render a conflict indicator, never an auto-picked single value", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, {
    detail: activityDetailPayload({
      facts: [
        metricValueFact("ath-1", { occasionId: "occ-a", valueNumeric: 4800 }),
        metricValueFact("ath-1", { occasionId: "occ-b", valueNumeric: 5100 }),
      ],
    }),
  });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("2 values"));
  assert.ok(html.includes('data-action="training-load-calendar-view-conflict"'));
  assert.ok(!html.includes(">4800<") && !html.includes(">5100<"), "the results cell itself must show the conflict button, never one of the two raw numbers picked silently");

  const handled = handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-view-conflict", values: JSON.stringify([{ valueNumeric: 4800, unitAtCapture: "m", entryMethod: "manual" }, { valueNumeric: 5100, unitAtCapture: "m", entryMethod: "manual" }]) }), { renderTrainingLoad });
  return handled.then(() => {
    const panel = renderTrainingLoadCalendarHtml();
    assert.ok(panel.includes("4800") && panel.includes("5100"), "the conflict panel shows BOTH values");
    assert.ok(panel.includes("Nothing is chosen automatically"));
  });
});

test("closing the conflict panel clears it", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal);
  cal.conflictValues = [{ valueNumeric: 1, entryMethod: "manual" }];
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-conflict-close" }), { renderTrainingLoad });
  assert.equal(cal.conflictValues, null);
});

// ------------------------------------------------------------
// 9. Metric picker — search, domain grouping, icon fallback
// ------------------------------------------------------------

test("metric picker groups by domain, shows an icon or a fallback, and search filters by label", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal);
  cal.metricPicker.open = true;
  cal.metricPicker.definitions = [
    { id: "def-distance", label: "Total Distance", shortLabel: "Distance", unit: "m", iconUrl: "https://example.test/distance.png", domainLabel: "Speed" },
    { id: "def-hr", label: "Heart Rate Avg", shortLabel: "HR Avg", unit: "bpm", iconUrl: null, domainLabel: null },
  ];
  let html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Speed"), "definitions with a domain label are grouped under it");
  assert.ok(html.includes("Other"), "a definition with no domain/category label falls back to 'Other'");
  assert.ok(html.includes('<img src="https://example.test/distance.png"'), "a definition with an icon renders it");
  assert.ok(html.includes("tl-metric-icon-fallback"), "a definition with no icon renders the fallback glyph");

  cal.metricPicker.search = "heart";
  html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Heart Rate Avg"));
  assert.ok(!html.includes("Total Distance"), "search narrows to matching definitions only");
});

test("toggling a metric in the picker materializes the smart default and then adds/removes explicitly", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: activityDetailPayload({ facts: [metricValueFact("ath-1", { metricDefinitionId: "def-a" })] }) });
  cal.metricPicker.open = true;
  cal.metricPicker.definitions = [{ id: "def-a", label: "A", shortLabel: "A", unit: "", iconUrl: null, domainLabel: null }, { id: "def-b", label: "B", shortLabel: "B", unit: "", iconUrl: null, domainLabel: null }];
  assert.equal(cal.metricPicker.selectedIds, null);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-metric-toggle", metricId: "def-b" }), { renderTrainingLoad });
  assert.ok(cal.metricPicker.selectedIds.includes("def-a"), "materializing the smart default preserves what was already implicitly shown");
  assert.ok(cal.metricPicker.selectedIds.includes("def-b"));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-metric-toggle", metricId: "def-a" }), { renderTrainingLoad });
  assert.ok(!cal.metricPicker.selectedIds.includes("def-a"));
});

test("7i-B2: the Choose metrics picker leaves out what the club hides, but a hidden one already shown can still be unchecked", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: activityDetailPayload({ facts: [metricValueFact("ath-1", { metricDefinitionId: "def-hidden" })] }) });
  cal.metricPicker.open = true;
  cal.metricPicker.definitions = [
    { id: "def-hidden", label: "Hidden one", shortLabel: "H", unit: "", iconUrl: null, domainLabel: null, ownerScope: "system", hiddenInClub: true },
    { id: "def-other-hidden", label: "Other hidden", shortLabel: "O", unit: "", iconUrl: null, domainLabel: null, ownerScope: "system", hiddenInClub: true },
    { id: "def-shown", label: "Shown one", shortLabel: "S", unit: "", iconUrl: null, domainLabel: null, ownerScope: "system", hiddenInClub: false },
  ];
  cal.metricPicker.selectedIds = ["def-hidden"];
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Hidden one"), "a hidden variable that is checked stays, so it can be unchecked");
  assert.ok(!html.includes("Other hidden"), "a hidden variable that is not checked is not offered");
  assert.ok(html.includes("Shown one"));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-metric-toggle", metricId: "def-other-hidden" }), { renderTrainingLoad });
  assert.ok(!cal.metricPicker.selectedIds.includes("def-other-hidden"), "a hidden variable is not added");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-metric-toggle", metricId: "def-hidden" }), { renderTrainingLoad });
  assert.ok(!cal.metricPicker.selectedIds.includes("def-hidden"), "a hidden variable already shown is removed");
});

test("7i-B2: before anything is picked, a hidden column shown by default is listed (checked-able); a hidden one with no value is not", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: activityDetailPayload({ facts: [metricValueFact("ath-1", { metricDefinitionId: "def-hidden" })] }) });
  cal.metricPicker.open = true;
  cal.metricPicker.definitions = [
    { id: "def-hidden", label: "Hidden one", shortLabel: "H", unit: "", iconUrl: null, domainLabel: null, ownerScope: "system", hiddenInClub: true },
    { id: "def-other-hidden", label: "Other hidden", shortLabel: "O", unit: "", iconUrl: null, domainLabel: null, ownerScope: "system", hiddenInClub: true },
    { id: "def-shown", label: "Shown one", shortLabel: "S", unit: "", iconUrl: null, domainLabel: null, ownerScope: "system", hiddenInClub: false },
  ];
  assert.equal(cal.metricPicker.selectedIds, null);
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Hidden one"));
  assert.ok(!html.includes("Other hidden"));
});

// ------------------------------------------------------------
// 10. A large number of metrics — never rendered all at once by default
// ------------------------------------------------------------

test("more than 4 distinct metrics on one activity start with NO metric columns shown by default", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const facts = [rpeFact("ath-1")];
  for (let i = 0; i < 5; i += 1) facts.push(metricValueFact("ath-1", { occasionId: `occ-${i}`, metricDefinitionId: `def-${i}`, valueNumeric: 100 + i }));
  withActivitySelected(cal, { detail: activityDetailPayload({ facts }) });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes(">RPE<"), "RPE/sRPE/duration always show");
  for (let i = 0; i < 5; i += 1) assert.ok(!html.includes(`>10${i}<`), `metric def-${i}'s value must not render until explicitly picked`);
});

test("4 or fewer distinct metrics on one activity show all of them by default", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const facts = [rpeFact("ath-1"), metricValueFact("ath-1", { metricDefinitionId: "def-only", valueNumeric: 4242, unitAtCapture: "m" })];
  withActivitySelected(cal, { detail: activityDetailPayload({ facts }) });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("4242"));
});

// ------------------------------------------------------------
// 11. Multiple activities the same day
// ------------------------------------------------------------

test("Activities separates one recorded match from seven plans and filters on real requests", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  const plans = Array.from({ length: 7 }, (_, i) => plannedItem({ logicalSessionId: "p" + i,
    athleteName: "Player " + i, status: i ? "workspace_off" : "tracked_rpe_off", actionable: false, rated: false }));
  cal.data = calendarPayload(cal.weekStart, { [cal.selectedDate]: [
    activityItem({ startedAt: "2026-09-09T19:57Z", timezoneSnapshot: "UTC", rpe: null, hasGps: true, attendance: { needsState: 10 } }), ...plans,
  ] });
  const html = renderTrainingLoadCalendarHtml();
  assert.match(html, /1 activity · 7 planned/);
  assert.match(html, /Planned training \(7\)/);
  assert.match(html, /19:57 UTC/);
  assert.match(html, /Check attendance · 10/);
  assert.match(html, /Workspace automatic RPE off/);
  assert.doesNotMatch(html, /RPE requested|8 activities/);
  cal.rpeOnly = true;
  assert.doesNotMatch(renderTrainingLoadCalendarHtml(), /Planned training|Player 0/);
  Object.assign(cal.data.days.find(d => d.date === cal.selectedDate).items[1], { rated: true });
  Object.assign(cal.data.days.find(d => d.date === cal.selectedDate).items[2], { actionable: true, status: "tracked_rpe_on" });
  const requests = renderTrainingLoadCalendarHtml();
  assert.match(requests, /RPE 1\/2 answered/);
  assert.match(requests, /RPE received/);
  assert.match(requests, /RPE requested/);
  assert.doesNotMatch(requests, /Player 6/);
});

test("narrow weeks and months distinguish activity counts and plans, including plans alone", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const dates = {
    "2026-09-09": [activityItem(), plannedItem()],
    "2026-09-10": Array.from({ length: 7 }, (_, i) => plannedItem({ logicalSessionId: "p" + i })),
  };
  Object.assign(cal, { weekStart: "2026-09-07", selectedDate: "2026-09-09",
    data: calendarPayload("2026-09-07", dates), monthCursor: "2026-09-01",
    monthData: monthGridPayload("2026-08-31", "2026-10-11", dates) });
  for (const monthMode of [false, true]) {
    cal.monthMode = monthMode;
    const html = renderTrainingLoadCalendarHtml();
    assert.equal(html.match(/tl-month-count--activity/g)?.length, 1);
    assert.match(html, /tl-month-count--activity">A 1</);
    assert.match(html, /tl-month-count--planned">P 1</);
    assert.match(html, /tl-month-count--planned">P 7</);
    assert.match(html, /10, 7 planned/);
  }
});

test("multiple activities/planned/external items on the same day each render their own card with only known facts", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.data = calendarPayload("2026-09-07", {
    "2026-09-09": [
      activityItem({ activityId: "act-1", name: "Morning Strength" }),
      activityItem({ activityId: "act-2", name: "Gym Session", rpe: null, metrics: { total: 1, withData: 1 }, conflictCount: 0 }),
      plannedItem({ sessionName: "Recovery Run" }),
    ],
  });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Morning Strength"));
  assert.ok(html.includes("Gym Session"));
  assert.ok(html.includes("Recovery Run"));
  assert.ok(html.includes("No data yet"), "the untracked/no-submission planned item shows 'No data yet', never a fabricated status");
  assert.equal((html.match(/tl-agenda-card/g) || []).length >= 3, true);
});

// ------------------------------------------------------------
// 12. Day/session/component — never double-summed
// ------------------------------------------------------------

test("the day view with no activity selected lists each activity separately and never sums metrics across them", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.selectedActivityId = null;
  cal.data = calendarPayload("2026-09-07", {
    "2026-09-09": [activityItem({ activityId: "act-1" }), activityItem({ activityId: "act-2", name: "Gym Session" })],
  });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(!/total/i.test(html), "no ad-hoc daily total anywhere in this phase");
  assert.ok(html.includes("Morning Strength") && html.includes("Gym Session"));
});

// ------------------------------------------------------------
// 13. Provisional / needs-review state
// ------------------------------------------------------------

test("a provisional activity with open suggestions is marked 'Needs review' and shows its suggestion count", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.data = calendarPayload("2026-09-07", {
    "2026-09-09": [activityItem({ lifecycleState: "provisional", openSuggestionCount: 2, rpe: null, metrics: null })],
  });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Needs review"));
  assert.ok(html.includes("2 to review") || html.includes("2 candidate"));
});

// ------------------------------------------------------------
// 14. Canonical alias activity — one item, one canonical id, never a
//     frontend-invented identity.
// ------------------------------------------------------------

test("a canonical (possibly merged/alias) activity renders exactly once, keyed by its real activityId", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.data = calendarPayload("2026-09-07", { "2026-09-09": [activityItem({ activityId: "act-canonical", participantCount: 2 })] });
  const html = renderTrainingLoadCalendarHtml();
  const occurrences = (html.match(/data-activity-id="act-canonical"/g) || []).length;
  assert.equal(occurrences, 1, "one canonical activity must render exactly one agenda card, however many sources/participants merged into it");
});

// ------------------------------------------------------------
// 15. Accessibility of the 7 summarized days
// ------------------------------------------------------------

test("the summarized week strip is a real tablist with aria-selected reflecting the current selection", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.data = calendarPayload("2026-09-07", { "2026-09-09": [activityItem(), activityItem({ activityId: "act-2" })] });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes('role="tablist"'));
  assert.ok(html.includes('role="tab"'));
  assert.ok(html.includes('data-date="2026-09-09"') && html.includes('aria-selected="true"'));
  assert.ok(html.includes("2 activities") || html.includes(", 2 activit"), "a day's own item count is exposed in its accessible label");
});

// ------------------------------------------------------------
// 16. Month grid — at most 2 labels then "+N"
// ------------------------------------------------------------

test("a month-grid day with more than 2 items shows only the first 2 labels plus a '+N' overflow badge", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.monthMode = true;
  cal.monthCursor = "2026-09-01";
  cal.data = calendarPayload("2026-09-07");
  cal.monthData = monthGridPayload("2026-08-31", "2026-10-11", {
    "2026-09-09": [
      activityItem({ activityId: "act-1", name: "First" }),
      activityItem({ activityId: "act-2", name: "Second" }),
      activityItem({ activityId: "act-3", name: "Third" }),
      activityItem({ activityId: "act-4", name: "Fourth" }),
    ],
  });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("First"));
  assert.ok(html.includes("Second"));
  assert.ok(!html.includes("Third"), "only the first 2 labels render as text badges");
  assert.ok(html.includes("+2"), "the remaining 2 items collapse into a '+N' badge");
});

// ------------------------------------------------------------
// 17. Fast-switching / stale-response races
// ------------------------------------------------------------

test("a stale week response that resolves AFTER a newer week request never overwrites the newer context", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  const deferreds = installDeferredFetchMock();

  const first = loadTrainingLoadCalendarWeek(renderTrainingLoad); // fetches week of 2026-09-07
  await Promise.resolve();
  cal.weekStart = "2026-09-14";
  cal.selectedDate = "2026-09-16";
  const second = loadTrainingLoadCalendarWeek(renderTrainingLoad); // fetches week of 2026-09-14
  await Promise.resolve();

  assert.equal(deferreds.length, 2);
  // Resolve the OLDER (first) request LAST — after the newer one already landed.
  deferreds[1].resolve({ status: 200, body: calendarPayload("2026-09-14") });
  await second;
  deferreds[0].resolve({ status: 200, body: calendarPayload("2026-09-07") });
  await first;

  assert.equal(cal.data.dateFrom, "2026-09-14", "the stale, later-arriving response for the OLD week must never win over the newer context");
});

test("a stale month response never overwrites a newer month context", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.monthCursor = "2026-09-01";
  const deferreds = installDeferredFetchMock();

  const first = loadTrainingLoadCalendarMonth(renderTrainingLoad);
  await Promise.resolve();
  cal.monthCursor = "2026-10-01";
  const second = loadTrainingLoadCalendarMonth(renderTrainingLoad);
  await Promise.resolve();

  assert.equal(deferreds.length, 2);
  deferreds[1].resolve({ status: 200, body: monthGridPayload("2026-09-28", "2026-11-08") });
  await second;
  deferreds[0].resolve({ status: 200, body: monthGridPayload("2026-08-31", "2026-10-11") });
  await first;

  assert.equal(cal.monthData.dateFrom, "2026-09-28", "the stale month response must never win over the newer one");
});

test("a stale activity-detail response never overwrites a newer, DIFFERENT activity's detail", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const deferreds = installDeferredFetchMock();

  const first = loadActivityDetail("act-1", renderTrainingLoad);
  await Promise.resolve();
  const second = loadActivityDetail("act-2", renderTrainingLoad);
  await Promise.resolve();

  assert.equal(deferreds.length, 2);
  deferreds[1].resolve({ status: 200, body: activityDetailPayload({ canonicalActivityId: "act-2" }) });
  await second;
  deferreds[0].resolve({ status: 200, body: activityDetailPayload({ canonicalActivityId: "act-1" }) });
  await first;

  assert.equal(cal.activityDetail.activityId, "act-2");
  assert.equal(cal.activityDetail.data.canonicalActivityId, "act-2", "a stale response for the PREVIOUS activity must never land on top of the one now open");
});

// ------------------------------------------------------------
// 18. Invalidation after a relevant mutation
// ------------------------------------------------------------

test("invalidating the captured mutation context forces the next week load to refetch instead of serving stale cache", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  installFetchMock(rulesResponder([["/api/training-load/calendar", calendarPayload("2026-09-07")]]));
  await loadTrainingLoadCalendarWeek(renderTrainingLoad);
  assert.equal(fetchCalls.length, 1);

  await loadTrainingLoadCalendarWeek(renderTrainingLoad);
  assert.equal(fetchCalls.length, 1, "second load within the freshness window is served from cache");

  const mutationContext = captureTrainingLoadCalendarMutationContext();
  assert.ok(mutationContext);
  invalidateTrainingLoadCalendarContext(mutationContext);

  await loadTrainingLoadCalendarWeek(renderTrainingLoad);
  assert.equal(fetchCalls.length, 2, "after invalidation, the same week must be refetched rather than served stale");
});

// ------------------------------------------------------------
// 19. Workspace switch resets the whole calendar slice
// ------------------------------------------------------------

test("resetTrainingLoadForWorkspaceChange clears every calendar field, including selection and activity detail", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.data = calendarPayload("2026-09-07");
  cal.monthMode = true;
  cal.monthData = monthGridPayload("2026-08-31", "2026-10-11");
  cal.selectedActivityId = "act-1";
  cal.selectedComponentId = "comp-1";
  cal.selectedResultsAthleteId = "ath-1";
  cal.activityDetail = { activityId: "act-1", data: activityDetailPayload(), loading: false, error: "" };
  cal.metricPicker = { open: true, search: "x", selectedIds: ["a"], definitions: [{ id: "a" }], loading: false, error: "" };

  resetTrainingLoadForWorkspaceChange();

  assert.equal(cal.data, null);
  assert.equal(cal.monthMode, false);
  assert.equal(cal.monthData, null);
  assert.equal(cal.selectedActivityId, null);
  assert.equal(cal.selectedComponentId, null);
  assert.equal(cal.selectedResultsAthleteId, null);
  assert.equal(cal.activityDetail.activityId, null);
  assert.equal(cal.metricPicker.open, false);
  assert.equal(cal.metricPicker.selectedIds, null);
});

// ------------------------------------------------------------
// 20. Athlete drawer keeps date/activity/component context
// ------------------------------------------------------------

// ------------------------------------------------------------
// Whole session and its parts are shown separately (GPEXE drills)
// ------------------------------------------------------------

function gpexeLikeDetail() {
  // One athlete, one metric: a whole-session total plus the same metric for
  // each of two drills — the shape an imported GPEXE session has.
  return activityDetailPayload({
    athleteNamesById: { "ath-1": "Ana Zzzqa" },
    components: [
      { id: "comp-d2", name: "Drill 2", componentTypeKey: "drill", sortOrder: 2, plannedDurationSeconds: null, actualDurationSeconds: null },
      { id: "comp-d1", name: "Drill 1", componentTypeKey: "drill", sortOrder: 1, plannedDurationSeconds: null, actualDurationSeconds: null },
    ],
    facts: [
      metricValueFact("ath-1", { occasionId: "occ-full", valueNumeric: 5737, aggregationRole: "source_rollup", coverage: "complete" }),
      metricValueFact("ath-1", { occasionId: "occ-d1", valueNumeric: 2100, segmentId: "seg-1" }),
      metricValueFact("ath-1", { occasionId: "occ-d2", valueNumeric: 3637, segmentId: "seg-2" }),
      componentLinkFact("comp-d1", "seg-1"),
      componentLinkFact("comp-d2", "seg-2"),
    ],
  });
}

test("the whole-session view shows the session total alone, never as a conflict with its own drills", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: gpexeLikeDetail() });
  cal.metricPicker.definitions = [{ id: "def-distance", label: "TotDist", unit: "m" }];
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("5737"), "the whole-session value is shown");
  assert.ok(!html.includes("tl-cell-conflict"), "a session total and its drills are not a conflict");
  assert.ok(!html.includes("3 values"));
  assert.ok(!html.includes("2100") && !html.includes("3637"), "drill values are not mixed into the whole-session table");
  assert.ok(!html.includes("7837") && !html.includes("11474"), "nothing is summed");
  assert.match(html, /2 parts of this session have their own values \(Drill 1, Drill 2\)/, "the parts are named, in their own order");
});

test("choosing a drill shows that drill's value only", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: gpexeLikeDetail() });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-component", componentId: "comp-d2" }), { renderTrainingLoad });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("3637"), "the selected drill's value");
  assert.ok(!html.includes("5737") && !html.includes("2100"), "neither the session total nor the other drill");
  assert.ok(!html.includes("parts of this session have their own values"), "the hint belongs to the whole-session view");
});

test("a session with values only in its parts says so instead of showing an empty table", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const detail = gpexeLikeDetail();
  detail.facts = detail.facts.filter((f) => f.detail.occasionId !== "occ-full");
  withActivitySelected(cal, { detail });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("No whole-session values recorded yet"));
  assert.ok(html.includes("2 parts of this session have their own values"));
});

test("a real conflict between two whole-session values is still shown as a conflict", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, {
    detail: activityDetailPayload({
      facts: [
        metricValueFact("ath-1", { occasionId: "occ-a", valueNumeric: 4800 }),
        metricValueFact("ath-1", { occasionId: "occ-b", valueNumeric: 5100 }),
        metricValueFact("ath-1", { occasionId: "occ-c", valueNumeric: 900, segmentId: "seg-1" }),
        componentLinkFact("comp-main", "seg-1"),
      ],
      components: [{ id: "comp-main", name: "Main Set", componentTypeKey: "block", sortOrder: 1, plannedDurationSeconds: null, actualDurationSeconds: null }],
    }),
  });
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("2 values"), "two session-level sources still conflict, and the drill value is not counted in");
});

test("the athlete drawer names each metric and separates the whole session from each part", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: gpexeLikeDetail() });
  cal.metricPicker.definitions = [{ id: "def-distance", label: "TotDist", unit: "m" }];
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-athlete", athleteId: "ath-1" }), { renderTrainingLoad });
  const html = renderTrainingLoadCalendarHtml();
  const drawer = html.slice(html.indexOf("tl-athlete-drawer-overlay"));
  assert.ok(drawer.includes("TotDist"), "the metric's own name, not a bare number");
  const whole = drawer.indexOf("Whole session");
  const d1 = drawer.indexOf("Drill 1");
  const d2 = drawer.indexOf("Drill 2");
  assert.ok(whole >= 0 && d1 > whole && d2 > d1, "whole session first, then the parts in their own order");
  assert.ok(drawer.indexOf("5737") > whole && drawer.indexOf("5737") < d1, "the total sits under Whole session");
  assert.ok(drawer.indexOf("3637") > d2, "each drill value sits under its drill");
});

test("the athlete drawer marks two whole-session values of one metric as a conflict, like the table", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, {
    detail: activityDetailPayload({
      athleteNamesById: { "ath-1": "Ana Zzzqa" },
      facts: [
        metricValueFact("ath-1", { occasionId: "occ-a", valueNumeric: 4800 }),
        metricValueFact("ath-1", { occasionId: "occ-b", valueNumeric: 5100 }),
      ],
    }),
  });
  cal.metricPicker.definitions = [{ id: "def-distance", label: "TotDist", unit: "m" }];
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-athlete", athleteId: "ath-1" }), { renderTrainingLoad });
  const drawer = renderTrainingLoadCalendarHtml().split("tl-athlete-drawer-overlay")[1] || "";
  assert.equal((drawer.match(/<dt>TotDist<\/dt>/g) || []).length, 1, "one row for the metric, not two unrelated rows");
  assert.match(drawer, /2 values: 4800/);
  assert.match(drawer, /5100/);
  assert.match(drawer, /is-conflict/);
});

test("6b-C1: an estimated value shows est. and its label in the results table, the athlete drawer and the sources list; a measured value is unchanged", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const estimate = { method: "team_average", athleteCount: 4, estimatedBy: "Mira Coach", estimatedAt: "2026-09-09T10:00:00Z" };
  withActivitySelected(cal, {
    detail: activityDetailPayload({
      athleteNamesById: { "ath-1": "Ana Zzzqa", "ath-2": "Bo Zzzqb" },
      facts: [
        { ...metricValueFact("ath-1", { occasionId: "occ-e", entryMethod: "estimate", valueNumeric: 3500 }), estimate },
        metricValueFact("ath-2", { occasionId: "occ-m", entryMethod: "api_import", sourceIdentityId: "si-1", valueNumeric: 5100 }),
      ],
    }),
  });
  cal.metricPicker.definitions = [{ id: "def-distance", label: "TotDist", unit: "m" }];
  const label = "Estimate · team average (4 athletes) · Mira Coach, 09.09.2026";
  let page = renderTrainingLoadCalendarHtml();
  assert.match(page, new RegExp(`tl-cell-value is-estimate" title="${label.replace(/[().]/g, "\\$&")}">3500`), "the table cell");
  assert.match(page, /<span class="tl-cell-value">5100/, "a measured cell is unchanged");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-athlete", athleteId: "ath-1" }), { renderTrainingLoad });
  page = renderTrainingLoadCalendarHtml();
  const drawer = page.split("tl-athlete-drawer-overlay")[1] || "";
  assert.match(drawer, /3500 <span class="tl-cell-unit">m<\/span> <small class="tl-roster-est">est\.<\/small>/);
  assert.ok(drawer.includes(label), "the drawer names the estimate");
});

test("segment-to-component resolution is linear in the number of facts", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const components = [];
  const facts = [];
  for (let i = 0; i < 2000; i += 1) {
    facts.push(metricValueFact(`ath-${i % 25}`, { occasionId: `occ-${i}`, valueNumeric: i, segmentId: i % 3 === 0 ? null : `seg-${i % 5}`, metricDefinitionId: `def-${i % 10}` }));
  }
  // Links last: the worst case for a per-value scan, which has to walk past
  // every metric fact to reach them.
  for (let c = 0; c < 5; c += 1) {
    components.push({ id: `comp-${c}`, name: `Drill ${c + 1}`, componentTypeKey: "drill", sortOrder: c + 1, plannedDurationSeconds: null, actualDurationSeconds: null });
    facts.push(componentLinkFact(`comp-${c}`, `seg-${c}`));
  }
  // Count every indexed read of the facts array while rendering.
  let reads = 0;
  const counted = new Proxy(facts, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && /^\d+$/.test(prop)) reads += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  withActivitySelected(cal, { detail: activityDetailPayload({ components, facts: counted }) });
  cal.selectedResultsAthleteId = "ath-1";
  renderTrainingLoadCalendarHtml();
  assert.ok(reads < 20 * facts.length, `${reads} reads for ${facts.length} facts — a per-value scan would be millions`);
});

test("opening the athlete drawer never loses the current date/activity/component context", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: activityDetailPayload({ facts: [rpeFact("ath-1")], athleteNamesById: { "ath-1": "Ana Zzzqa" } }) });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-athlete", athleteId: "ath-1" }), { renderTrainingLoad });
  assert.equal(cal.selectedResultsAthleteId, "ath-1");
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Ana Zzzqa"));
  assert.equal(cal.selectedActivityId, "act-1", "the drawer is an overlay, not a navigation away from the activity");
  assert.equal(cal.selectedDate, "2026-09-09");

  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-close-athlete" }), { renderTrainingLoad });
  assert.equal(cal.selectedResultsAthleteId, null);
  assert.equal(cal.selectedActivityId, "act-1", "closing the drawer keeps the activity context");
});

// ------------------------------------------------------------
// 21. Sort toggling
// ------------------------------------------------------------

test("clicking a sortable column toggles asc/desc, and a different column resets to asc", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-sort", column: "rpe" }), { renderTrainingLoad });
  assert.deepEqual(cal.resultsSort, { column: "rpe", direction: "asc" });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-sort", column: "rpe" }), { renderTrainingLoad });
  assert.deepEqual(cal.resultsSort, { column: "rpe", direction: "desc" });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-sort", column: "athlete" }), { renderTrainingLoad });
  assert.deepEqual(cal.resultsSort, { column: "athlete", direction: "asc" });
});

// ------------------------------------------------------------
// 22. Components tab: full activity component hierarchy shows regardless
//     of performance/link facts (the backend's additive `components` field)
// ------------------------------------------------------------

test("the Components tab lists every component from the activity's own hierarchy, even one with no performance or metric link at all", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, {
    detail: activityDetailPayload({
      components: [
        { id: "comp-warmup", name: "Warm-up", componentTypeKey: "block", sortOrder: 1, plannedDurationSeconds: null, actualDurationSeconds: null },
        { id: "comp-main", name: "Main Set", componentTypeKey: "block", sortOrder: 2, plannedDurationSeconds: null, actualDurationSeconds: 600 },
      ],
      facts: [componentLinkFact("comp-main", "seg-1")],
    }),
  });
  cal.activityDetailTab = "components";
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("Warm-up"), "a component with neither performance nor a metric link still shows, from the activity's own hierarchy");
  assert.ok(html.includes("Main Set"));
  assert.ok(html.includes("10 min"), "a component's own duration renders when present");
});

// ------------------------------------------------------------
// 3B3 UX slice: Analysis "Choose activity" hands off to this EXISTING
// Calendar -> activity detail flow instead of asking for a raw activity/
// component UUID. Phase F: Activities and Dashboards are two sub-views of
// the same Data & Analysis space, so "Show in reports" is now an
// intra-space hand-off available for ANY open activity whose detail has
// loaded - picking mode (Dashboards' own "Choose activity") still works but
// is no longer a precondition. The button must still never appear before
// the activity's own detail (components) has actually loaded.
// ------------------------------------------------------------

test("Show in reports appears for any open activity once its detail has loaded - picking mode is no longer a precondition, and unloaded detail still never offers it", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const openInAnalysisAction = 'data-action="training-load-analysis-open-in-analysis"';
  withActivitySelected(cal, { detail: activityDetailPayload({ components: [{ id: "comp-main", name: "Main Set" }] }) });

  let html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes(openInAnalysisAction), "Phase F: ordinary Activities browsing offers the intra-space hand-off for an open, loaded activity");
  assert.match(html, />Show in reports</);

  state.trainingLoad.analysis.pickingActivity = true;
  html = renderTrainingLoadCalendarHtml();
  assert.ok(!html.includes(openInAnalysisAction), "picker uses a separate confirmation");
  assert.match(html, /Use this activity/);

  cal.activityDetail = { activityId: cal.selectedActivityId, data: null, loading: true, error: "" };
  html = renderTrainingLoadCalendarHtml();
  assert.ok(!html.includes(openInAnalysisAction), "must not offer the hand-off before the activity's own detail (components) has actually loaded");
});

test("the picking banner with its Cancel-back-to-Analysis button only shows while pickingActivity is true", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.data = calendarPayload("2026-09-07");
  let html = renderTrainingLoadCalendarHtml();
  assert.ok(!html.includes("training-load-analysis-cancel-choose-activity"));

  state.trainingLoad.analysis.pickingActivity = true;
  html = renderTrainingLoadCalendarHtml();
  assert.ok(html.includes("training-load-analysis-cancel-choose-activity"));
});

test("Show in reports captures the activity's real name/date and its components, never a raw id, and returns to the Dashboards tab", async () => {
  resetState();
  state.trainingLoad.section = "today";
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, {
    item: activityItem({ activityId: "act-9", name: "Evening Recovery" }),
    detail: activityDetailPayload({ canonicalActivityId: "act-9", components: [{ id: "comp-a", name: "Warm-up" }, { id: "comp-b", name: "Main Set" }] }),
  });
  installFetchMock(rulesResponder([]));

  const handled = await handleTrainingLoadAction(fakeAction({ action: "training-load-analysis-open-in-analysis" }), { renderTrainingLoad });
  assert.equal(handled, true);
  assert.equal(state.trainingLoad.section, "analysis");
  assert.equal(state.trainingLoad.analysis.pickingActivity, false);
  assert.equal(state.trainingLoad.analysis.runtimeFilter.activityId, "act-9");
  assert.equal(state.trainingLoad.analysis.runtimeFilter.componentId, "");
  assert.deepEqual(state.trainingLoad.analysis.selectedActivity, { id: "act-9", name: "Evening Recovery", typeLabel: "Training session", date: "2026-09-09" });
  assert.deepEqual(state.trainingLoad.analysis.componentOptions, [{ id: "comp-a", name: "Warm-up" }, { id: "comp-b", name: "Main Set" }]);
});

test("Show in reports is a no-op if the activity's own detail has not actually loaded yet", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.selectedActivityId = "act-1";
  cal.activityDetail = { activityId: "act-1", data: null, loading: true, error: "" };
  state.trainingLoad.analysis.pickingActivity = true;
  const handled = await handleTrainingLoadAction(fakeAction({ action: "training-load-analysis-open-in-analysis" }), { renderTrainingLoad });
  assert.equal(handled, true);
  assert.equal(state.trainingLoad.analysis.runtimeFilter.activityId, "", "nothing to hand off yet - must never set a filter from incomplete detail");
  assert.equal(state.trainingLoad.analysis.pickingActivity, true, "still picking, since the hand-off never completed");
});

test("Cancel choose-activity returns to Analysis without setting any activity filter", async () => {
  resetState();
  state.trainingLoad.section = "today";
  state.trainingLoad.analysis.pickingActivity = true;
  installFetchMock(rulesResponder([]));
  const handled = await handleTrainingLoadAction(fakeAction({ action: "training-load-analysis-cancel-choose-activity" }), { renderTrainingLoad });
  assert.equal(handled, true);
  assert.equal(state.trainingLoad.section, "analysis");
  assert.equal(state.trainingLoad.analysis.pickingActivity, false);
  assert.equal(state.trainingLoad.analysis.runtimeFilter.activityId, "");
});

// ------------------------------------------------------------
// Phase C — Activities identity, detail-tabs accessibility, Carbon pass
// ------------------------------------------------------------

// code-reviewer finding: the scope label's stale/deleted-component fallback
// (nav.selectedComponentId no longer matching anything in detail.components -
// e.g. deleted server-side, or stale after switching activities) had no
// regression lock, so a future refactor removing either `|| []` guard could
// silently break it without failing any test.
test("recordedMetricsScopeLabel falls back safely when selectedComponentId matches no component in the current detail", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: activityDetailPayload({ components: [{ id: "comp-other", name: "Other Block" }], facts: [] }) });
  cal.selectedComponentId = "comp-deleted";
  const html = renderTrainingLoadCalendarHtml();
  assert.match(html, /Recorded metrics/);
  assert.doesNotMatch(html, /undefined/);
});

test("the Activities view identifies itself as showing canonical activities, distinct from Athletes' own RPE-based Results", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.data = calendarPayload(cal.weekStart, {});
  const html = renderTrainingLoadCalendarHtml();
  assert.match(html, /tl-calendar-subtitle/, "a persistent, muted subtitle explains what this view shows");
  assert.match(html, /Training sessions recorded each day/);
});

test("activity detail has one results table and places extra session information in a collapsed disclosure", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal);
  const html = renderTrainingLoadCalendarHtml();
  assert.doesNotMatch(html, /class="tl-activity-detail-tabs"/);
  assert.match(html, /<details class="tl-session-summary">\s*<summary>Session details<\/summary>/);
  assert.equal((html.match(/class="tl-results-section"/g) || []).length, 1);
});

test("a loading activity shows a real loading-state marker, and an error is announced via role=alert", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  cal.data = calendarPayload(cal.weekStart, { "2026-09-09": [activityItem()] });
  cal.selectedActivityId = "act-1";
  cal.activityDetail = { activityId: "act-1", data: null, loading: true, error: "" };
  let html = renderTrainingLoadCalendarHtml();
  assert.match(html, /tl-calendar-loading/, "loading state gets the real spinner class, not a bare <p>");

  cal.activityDetail = { activityId: "act-1", data: null, loading: false, error: "Could not load this activity." };
  html = renderTrainingLoadCalendarHtml();
  assert.match(html, /class="builder-error" role="alert"/);
});

// ------------------------------------------------------------
// 7h-V (C127): a club variable's name and unit from the activity's own
// `variableNamesById`, behind the catalog, on the three places that name a
// result's variable (the results header, the athlete drawer, the column
// picker) - never written into the catalog list.
// ------------------------------------------------------------

const CLUB_NAMES = { "def-club": { label: "Club Sprint Distance", shortLabel: "Club Sprint", unit: "m" } };
function clubDetail(overrides = {}) {
  return activityDetailPayload({
    facts: [rpeFact("ath-1"), metricValueFact("ath-1", { metricDefinitionId: "def-club", valueNumeric: 321, unitAtCapture: "m" })],
    athleteNamesById: { "ath-1": "Ana Zzzqa" },
    variableNamesById: CLUB_NAMES,
    ...overrides,
  });
}

test("7h-V: the results header names a club variable from the activity's own names when the catalog lacks it, with its unit", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: clubDetail() });
  cal.metricPicker.definitions = [];
  const html = renderTrainingLoadCalendarHtml();
  assert.match(html, /data-column="def-club">Club Sprint <span class="tl-col-unit">\(m\)<\/span>/);
  assert.doesNotMatch(html, />Metric</, "never the nameless fallback when the server named it");
  assert.equal(cal.metricPicker.definitions.length, 0, "nothing is written into the catalog list");
});

test("7h-V: the athlete drawer names the club variable too, with the captured unit", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: clubDetail() });
  cal.metricPicker.definitions = [];
  cal.selectedResultsAthleteId = "ath-1";
  const html = renderTrainingLoadCalendarHtml();
  assert.match(html, /<dt>Club Sprint<\/dt>/);
  assert.match(html, /321/);
});

test("7h-V: the catalog wins over the activity's names; an activity without names keeps the nameless fallback", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: clubDetail() });
  cal.metricPicker.definitions = [{ id: "def-club", label: "Catalog Name", shortLabel: "Catalog", unit: "km", iconUrl: null, domainLabel: null }];
  let html = renderTrainingLoadCalendarHtml();
  assert.match(html, /data-column="def-club">Catalog <span class="tl-col-unit">\(km\)<\/span>/);
  assert.doesNotMatch(html, /Club Sprint/);

  resetState();
  withActivitySelected(state.trainingLoad.calendar, { detail: clubDetail({ variableNamesById: {} }) });
  html = renderTrainingLoadCalendarHtml();
  assert.match(html, /data-column="def-club">Metric</);
  resetState();
  withActivitySelected(state.trainingLoad.calendar, { detail: clubDetail({ variableNamesById: undefined }) });
  assert.match(renderTrainingLoadCalendarHtml(), /data-column="def-club">Metric</, "an older answer without the field reads as before");
});

test("7h-V: the column picker offers the open activity's club variable (so it can be chosen when the activity has more than 4), without writing it into the catalog; another activity does not offer it", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const facts = [rpeFact("ath-1")];
  for (let i = 0; i < 4; i += 1) facts.push(metricValueFact("ath-1", { occasionId: `occ-${i}`, metricDefinitionId: `def-${i}`, valueNumeric: 100 + i }));
  facts.push(metricValueFact("ath-1", { occasionId: "occ-club", metricDefinitionId: "def-club", valueNumeric: 777 }));
  withActivitySelected(cal, { detail: clubDetail({ facts }) });
  const catalog = [{ id: "def-0", label: "Zero", shortLabel: "Zero", unit: "", iconUrl: null, domainLabel: null }];
  cal.metricPicker.definitions = catalog;
  cal.metricPicker.open = true;
  let html = renderTrainingLoadCalendarHtml();
  assert.match(html, /data-metric-id="def-club"/);
  assert.match(html, /tl-metric-picker-option-label">Club Sprint Distance</);
  assert.ok(!html.includes(">777<"), "more than 4 metrics: nothing shown before it is picked");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-metric-toggle", metricId: "def-club" }), { renderTrainingLoad });
  html = renderTrainingLoadCalendarHtml();
  assert.match(html, /data-column="def-club">Club Sprint/);
  assert.ok(html.includes("777"));
  assert.equal(cal.metricPicker.definitions, catalog, "the catalog list is the same array");
  assert.deepEqual(cal.metricPicker.definitions.map((d) => d.id), ["def-0"]);

  withActivitySelected(cal, { item: activityItem({ activityId: "act-2" }), detail: activityDetailPayload({ canonicalActivityId: "act-2", facts: [metricValueFact("ath-1", { metricDefinitionId: "def-club" })] }) });
  html = renderTrainingLoadCalendarHtml();
  assert.doesNotMatch(html, /data-metric-id="def-club"/, "another activity's picker does not offer it");
});

test("7h-V: a club variable's name is escaped wherever it is shown", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const names = { "def-club": { label: `<img src=x onerror="alert(1)">Load`, shortLabel: null, unit: `<b>u</b>` } };
  withActivitySelected(cal, { detail: clubDetail({ variableNamesById: names }) });
  cal.metricPicker.definitions = [];
  cal.metricPicker.open = true;
  cal.selectedResultsAthleteId = "ath-1";
  const html = renderTrainingLoadCalendarHtml();
  assert.ok(!html.includes("<img src=x") && !html.includes("<b>u</b>"), "no markup from a name reaches the page");
  assert.ok(html.includes("&lt;img src=x"));
});

test("7h-V: a workspace switch drops the activity and its names", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  withActivitySelected(cal, { detail: clubDetail() });
  cal.metricPicker.definitions = [];
  assert.match(renderTrainingLoadCalendarHtml(), /Club Sprint/);
  resetTrainingLoadForWorkspaceChange();
  assert.equal(state.trainingLoad.calendar.activityDetail.data, null);
  assert.doesNotMatch(renderTrainingLoadCalendarHtml(), /Club Sprint/);
});

test("7h-V: a busy server (503) is not cached as an answer without names; the next open reads the names", async () => {
  resetState();
  state.currentUser = { id: "coach-1", activeWorkspace: { type: "team", scopeId: "team-1" } };
  let answers = 0;
  installFetchMock(async (call) => {
    if (call.url.includes("/api/training-activity/act-1")) {
      answers += 1;
      return answers === 1
        ? { status: 503, body: { error: "database_busy", message: "The server is busy right now. Try again in a moment." } }
        : { status: 200, body: clubDetail() };
    }
    return { status: 200, body: { rows: [] } };
  });
  await loadActivityDetail("act-1");
  const nav = state.trainingLoad.calendar.activityDetail;
  assert.equal(nav.data, null);
  assert.ok(nav.error, "the error is shown");
  await loadActivityDetail("act-1");
  assert.equal(answers, 2, "the second open asks the server again");
  assert.deepEqual(nav.data.variableNamesById, CLUB_NAMES);
});

// ------------------------------------------------------------
// J21 (calculated variables PR 3): never an unexplained blank
// ------------------------------------------------------------
test("a calculated variable's column says it is OptiMove's and from when; its empty cell says why; an ordinary empty cell is unchanged", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const calc = (athleteId) => metricValueFact(athleteId, { metricDefinitionId: "def-hmld", metricDefinitionVersionId: "defv-hmld", valueNumeric: 400, isDerived: true,
    aggregationRole: "derived_rollup", coverage: "complete", computedByRef: { formulaVersionId: "defv-hmld", inputValueIds: ["v1", "v2", "v3"] } });
  withActivitySelected(cal, { detail: activityDetailPayload({
    facts: [metricValueFact("ath-1"), calc("ath-1"), metricValueFact("ath-2", { valueNumeric: 4200 })],
    athleteNamesById: { "ath-1": "Ana", "ath-2": "Bea" },
    variableNamesById: { "def-hmld": { label: "HMLD", shortLabel: null, unit: "m" }, "def-distance": { label: "Distance", shortLabel: null, unit: "m" } },
  }) });
  const html = renderTrainingLoadCalendarHtml();
  assert.match(html, /HMLD is calculated by OptiMove from other variables\. Calculated for sessions imported after this variable was made\./);
  assert.match(html, /An empty cell means the session was imported before it was made and not corrected or imported again since, or one of the variables it adds up has no value or is not switched on for this team\./);
  assert.ok(html.includes('aria-label="Not calculated here: the session was imported before this variable was made and not corrected or imported again since, or one of the variables it adds up has no value or is not switched on for this team."'), "Bea's HMLD cell says why it is empty");
  // Without a calculated variable, nothing new is said.
  resetState();
  withActivitySelected(state.trainingLoad.calendar, { detail: activityDetailPayload({ facts: [metricValueFact("ath-1"), metricValueFact("ath-2", { metricDefinitionId: "def-b" })] }) });
  const plain = renderTrainingLoadCalendarHtml();
  assert.ok(!plain.includes("calculated by OptiMove"));
  assert.ok(!plain.includes("Not calculated"));
});

test("the Activities week names the first activity and counts the remaining items", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-07";
  cal.data = calendarPayload("2026-09-07", {
    "2026-09-09": [
      activityItem({ activityId: "act-1", name: "Warm-up & skills" }),
      activityItem({ activityId: "act-2", name: "Second activity" }),
    ],
  });
  const html = renderTrainingLoadCalendarHtml();
  assert.match(html, /tl-activity-week-preview[^>]*>\s*<svg[\s\S]*?Warm-up &amp; skills/);
  assert.match(html, /training-load-weekly-day-count" aria-hidden="true">\+1</);
  assert.doesNotMatch(html, /Second activity/);
});

test("Activities groups RPE recipients into one calendar item and opens the existing schedule controls on that day", async () => {
  resetState();
  state.trainingLoad.section = "today";
  state.currentUser.permissions = ["load.view.team", "load.schedule.manage"];
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  const late = { rpe: { rated: 1, requested: 2 }, scheduleId: "schedule-1", eventName: "Camp RPE", opensAt: "2000-01-01T00:00:00Z", closesAt: "2999-01-01T00:00:00Z" };
  cal.data = calendarPayload(cal.weekStart, { [cal.selectedDate]: [
    activityItem({ rpe: null, name: "Gym session" }),
    externalItem({ ...late, externalAssignmentId: "ext-1", athleteName: "Responded Athlete", assignmentStatus: "completed" }),
    externalItem({ ...late, externalAssignmentId: "ext-2", athleteName: "Pending Athlete" }),
  ] });
  const schedule = { id: "schedule-1", eventName: "Camp RPE", status: "active", timezone: "UTC" };
  installFetchMock(rulesResponder([["/api/training-load/external-schedules/schedule-1", { schedule, targets: [] }]]));
  const { renderTrainingLoadCoachHtml } = await import("../training-load-view.js");
  const calendar = () => renderTrainingLoadCoachHtml();
  assert.equal((calendar().match(/data-from-activities="true" data-schedule-id="schedule-1"/g) || []).length, 1);
  assert.match(calendar(), /1\/2 answered/);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-rpe-filter" }), { renderTrainingLoad });
  assert.doesNotMatch(calendar(), /Gym session/);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-open-external-schedule", fromActivities: "true", scheduleId: "schedule-1" }), { renderTrainingLoad });
  assert.match(calendar(), /Back to activities/);
  assert.match(calendar(), /RPE responses missing \(1\)/);
  assert.match(calendar(), /Pending Athlete/);
  assert.match(calendar(), /RPE responses received \(1\)[\s\S]*Responded Athlete/);
  assert.match(calendar(), /Send reminder \(1\)/);
  assert.match(calendar(), /data-status="pause"/);
  assert.match(calendar(), /data-status="cancel"/);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-close-external-schedule" }), { renderTrainingLoad });
  assert.match(calendar(), /data-action="training-load-calendar-rpe-filter" aria-pressed="true"/);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-open-schedule-form", fromActivities: "true" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.scheduleForm.startDate, "2026-09-09");
  assert.match(calendar(), /New RPE session/);
});

test("choose metrics controls whole-session built-ins and the activity table opens athlete detail", async () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const id = "ath-1";
  withActivitySelected(cal, { detail: activityDetailPayload({
    athleteNamesById: { [id]: "Example Athlete" }, facts: [rpeFact(id), metricValueFact(id)],
  }) });
  cal.metricPicker.open = true;
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-builtin-metric-toggle", metricId: "rpe" }), { renderTrainingLoad });
  const html = renderTrainingLoadCalendarHtml();
  assert.doesNotMatch(html, /data-column="rpe"[^>]*>RPE/);
  assert.match(html, /data-column="srpe"[^>]*>sRPE/);
  assert.match(html, /data-action="training-load-calendar-select-athlete" data-athlete-id="ath-1"/);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-select-athlete", athleteId: id }), { renderTrainingLoad });
  assert.match(renderTrainingLoadCalendarHtml(), /aria-label="Athlete details"/);
});

test("GPS markers appear on the selected week's and month's calendar days only where confirmed", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  cal.weekStart = "2026-09-07";
  cal.selectedDate = "2026-09-09";
  const items = { "2026-09-09": [activityItem({ hasGps: true })], "2026-09-10": [activityItem({ hasGps: false })] };
  cal.data = calendarPayload(cal.weekStart, items);
  assert.equal((renderTrainingLoadCalendarHtml().match(/aria-label="GPS data recorded"/g) || []).length, 1);
  cal.monthMode = true;
  cal.monthCursor = "2026-09-01";
  cal.monthData = monthGridPayload("2026-08-31", "2026-10-04", items);
  assert.equal((renderTrainingLoadCalendarHtml().match(/aria-label="GPS data recorded"/g) || []).length, 1);
});

test("Activities distinguishes repeated links from multiple RPE responses", () => {
  resetState();
  const cal = state.trainingLoad.calendar;
  const id = "ath-1";
  const first = rpeFact(id);
  first.detail.sessionFeedbackId = "feedback-1";
  withActivitySelected(cal, { detail: activityDetailPayload({ facts: [first, first] }) });
  assert.match(renderTrainingLoadCalendarHtml(), /<td>420 AU<\/td>/);
  const second = rpeFact(id);
  second.detail.sessionFeedbackId = "feedback-2";
  withActivitySelected(cal, { detail: activityDetailPayload({ facts: [first, second] }) });
  const html = renderTrainingLoadCalendarHtml();
  assert.match(html, /More than one RPE response/);
  assert.doesNotMatch(html, /<td>420 AU<\/td>/);
});
test("Schedule RPE follow-up uses the selected date in week and month and reminds only eligible pending athletes", async () => {
  resetState();
  const load = state.trainingLoad;
  load.section = "schedule";
  state.currentUser.permissions = ["load.view.team", "load.schedule.manage"];
  const nav = load.weekly.schedule;
  nav.weekStart = "2026-09-07";
  nav.selectedDate = "2026-09-09";
  const external = {
    source: "scheduled_external", scheduleId: "schedule-1", scheduleStatus: "active",
    opensAt: "2000-01-01T00:00:00Z", closesAt: "2999-01-01T00:00:00Z", assignmentStatus: "pending",
  };
  const days = [
    { date: "2026-09-09", sessions: [
      { ...external, athleteName: "Luka", externalAssignmentId: "eligible" },
      { ...external, athleteName: "Alex", externalAssignmentId: "answered", rated: true },
      { ...external, athleteName: "Morgan", externalAssignmentId: "expired", closesAt: "2001-01-01T00:00:00Z" },
      { ...external, athleteName: "Other request", externalAssignmentId: "other", scheduleId: "schedule-2" },
    ] },
    { date: "2026-09-10", sessions: [{ ...external, athleteName: "Other date", externalAssignmentId: "other-date" }] },
  ];
  nav.data = { weekStart: nav.weekStart, weekEnd: "2026-09-13", days };
  load.scheduleDetail = { schedule: { id: "schedule-1", status: "active" }, targets: [] };
  const { renderExternalScheduleDetailHtml } = await import("../training-load-view.js");
  installFetchMock(rulesResponder([["/schedule-1/remind", { notifiedCount: 1 }]]));
  const remind = fakeAction({ action: "training-load-calendar-rpe-remind" });

  for (const month of [null, { cursor: "2026-09-01", weeks: new Map([[nav.weekStart, days]]) }]) {
    nav.month = month;
    const html = renderExternalScheduleDetailHtml();
    assert.match(html, /RPE responses received \(1\)[\s\S]*Alex/);
    assert.match(html, /RPE responses missing \(2\)[\s\S]*Morgan · Window closed/);
    assert.doesNotMatch(html, /Other request|Other date/);
    assert.match(html, /Send reminder \(1\)/);
    await handleTrainingLoadAction(remind, { renderTrainingLoad });
    assert.deepEqual(fetchCalls.at(-1).body, { assignmentIds: ["eligible"] });
  }

  state.currentUser.permissions = ["load.view.team"];
  assert.doesNotMatch(renderExternalScheduleDetailHtml(), /Send reminder/);
  await handleTrainingLoadAction(remind, { renderTrainingLoad });
  assert.equal(fetchCalls.length, 2);
});

test("Schedule RPE month drops invalidated data when a refreshed week fails", async () => {
  resetState();
  const load = state.trainingLoad;
  load.section = "schedule";
  const nav = load.weekly.schedule;
  nav.selectedDate = "2026-09-09";
  nav.month = { cursor: "2026-09-01" };
  const { loadTrainingLoadWeekly, invalidateAllTrainingLoadWeeklyGenerations } = await import("../training-load-data.js");
  const affectedWeek = "2026-09-07";
  const affectedDays = [{ date: "2026-09-09", sessions: [{ athleteName: "Old result" }] }];
  installFetchMock((call) => ({
    status: 200,
    body: { days: call.url.includes(affectedWeek) ? affectedDays : [] },
  }));
  await loadTrainingLoadWeekly("schedule");
  assert.equal(nav.month.weeks.get(affectedWeek)[0].sessions[0].athleteName, "Old result");
  assert.equal(nav.month.incomplete, false);

  invalidateAllTrainingLoadWeeklyGenerations();
  installFetchMock((call) => call.url.includes(affectedWeek)
    ? { status: 503, body: { error: "Temporarily unavailable" } }
    : { status: 200, body: { days: [] } });
  await loadTrainingLoadWeekly("schedule");
  assert.equal(nav.month.weeks.has(affectedWeek), false);
  assert.equal(nav.month.weeks.has("2026-09-14"), true);
  assert.equal(nav.month.incomplete, true);
  assert.equal(nav.month.loading, false);
});

test("dashboard calendar stages a match without changing the report and rejects an ID outside the scoped day", async () => {
  resetState();
  const a = state.trainingLoad.analysis;
  const cal = state.trainingLoad.calendar;
  state.trainingLoad.section = "today";
  a.pickingActivity = true;
  a.selectedDashboardId = "borac-report";
  a.organizationFilter = {clubIds:["club-1"],teamIds:["first-team"],athleteIds:[]};
  a.runtimeFilter.activityId = "act-old";
  cal.weekStart = "2026-11-30";
  cal.selectedDate = "2026-12-06";
  cal.data = calendarPayload(cal.weekStart, { "2026-12-06": [
    activityItem({activityId:"training",name:"Training",activityTypeKey:"training_session"}),
    activityItem({activityId:"match",name:"Borac – Široki",activityTypeKey:"match"}),
  ] });
  a.dashboard = {id:a.selectedDashboardId,name:"Daily Report – Borac",status:"active"};
  const selectedDashboard=a.dashboard;
  installFetchMock(rulesResponder([["/api/training-load/dashboards?",{dashboards:[selectedDashboard]}],
    ["/api/training-load/dashboards/borac-report",{dashboard:selectedDashboard,widgets:[]}],
    ["/api/training-activity/match",activityDetailPayload({
    canonicalActivityId:"match",components:[{id:"first-half",name:"I pol"}],
  })]]));
  const act = async (action, options={}) => handleTrainingLoadAction(fakeAction({action,...options}),{renderTrainingLoad});
  await act("training-load-calendar-select-activity",{activityId:"outside"});
  assert.equal(a.activityCandidateId,"");
  await act("training-load-calendar-select-activity",{activityId:"match"});
  assert.equal(a.activityCandidateId,"match");
  assert.equal(a.runtimeFilter.activityId,"act-old");
  assert.equal(fetchCalls.length,0);
  await act("training-load-analysis-cancel-choose-activity");
  assert.equal(a.runtimeFilter.activityId,"act-old");
  assert.equal(a.selectedDashboardId,"borac-report");
  assert.deepEqual(a.organizationFilter.teamIds,["first-team"]);
  a.pickingActivity = true;
  state.trainingLoad.section = "today";
  await act("training-load-calendar-select-activity",{activityId:"match"});
  await act("training-load-analysis-apply-activity");
  assert.equal(state.trainingLoad.section,"analysis");
  assert.equal(a.runtimeFilter.activityId,"match");
  assert.deepEqual(a.componentOptions,[{id:"first-half",name:"I pol"}]);
  assert.deepEqual(a.organizationFilter.teamIds,["first-team"]);
});

test("Recorded metrics preferences are scoped and preserve an explicit empty selection", async () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const entries = new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  } });
  try {
    resetState();
    const detail = activityDetailPayload({ facts: [metricValueFact("ath-1", { metricDefinitionId: "def-a" })] });
    installFetchMock(rulesResponder([["/api/training-activity/", detail]]));
    const nav = state.trainingLoad.calendar;
    withActivitySelected(nav, { detail });
    await loadActivityDetail(nav.selectedActivityId);
    nav.metricPicker.open = true;
    const toggle = metricId => handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-metric-toggle", metricId }), { renderTrainingLoad });
    await toggle("injected-private-id");
    assert.equal(entries.size, 0, "an ID not available in the active workspace or activity is ignored");
    await toggle("def-a");
    assert.deepEqual(nav.metricPicker.selectedIds, []);
    await handleTrainingLoadAction(fakeAction({ action: "training-load-calendar-builtin-metric-toggle", metricId: "rpe" }), { renderTrainingLoad });
    assert.deepEqual(JSON.parse([...entries.values()][0]), { selectedIds: [], hiddenBuiltIns: ["rpe"] });

    await loadActivityDetail("other-activity");
    assert.deepEqual(nav.metricPicker.selectedIds, []);
    resetState();
    await loadActivityDetail("act-1");
    assert.deepEqual(state.trainingLoad.calendar.metricPicker.selectedIds, []);
    assert.deepEqual(state.trainingLoad.calendar.metricPicker.hiddenBuiltIns, ["rpe"]);

    state.currentUser.activeWorkspace.scopeId = "other-club";
    await loadActivityDetail("act-1");
    assert.equal(state.trainingLoad.calendar.metricPicker.selectedIds, null);
    assert.deepEqual(state.trainingLoad.calendar.metricPicker.hiddenBuiltIns, []);
    state.currentUser = { id: "other-account", activeWorkspace: { type: "club", scopeId: "club-1" } };
    await loadActivityDetail("act-1");
    assert.equal(state.trainingLoad.calendar.metricPicker.selectedIds, null);
    assert.equal(entries.size, 1);
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  }
});
