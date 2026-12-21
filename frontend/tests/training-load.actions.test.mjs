// Training load (RPE/sRPE), first complete phase - frontend state/action
// logic. Same minimal-DOM-double pattern as tests-weekly-calendar.actions.
// test.mjs.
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

// Deferred-resolution mock, same shape as tests-weekly-calendar.actions.
// test.mjs's installDeferredFetchMock - for deterministic request-race
// tests (rapid week-nav / rapid filter change).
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
  loadTrainingLoadWeekly,
  loadTrainingLoadAthleteWeekly,
  loadPlannedRpeSetting,
  captureTrainingLoadWeeklyMutationContext,
  invalidateTrainingLoadWeeklyContext,
} = await import("../training-load-data.js");
const {
  formatFeedbackSummary,
  formatSrpe,
  renderTrainingLoadHomeCardHtml,
  renderTrainingLoadResultsHtml,
  renderTrainingLoadScheduleHtml,
  renderTrainingLoadSessionListHtml,
  renderTrainingLoadFilterPickerHtml,
  renderRpeFormHtml,
  renderExternalScheduleFormHtml,
  renderPlannedRpeMasterToggleHtml,
  isRpeFormValid,
  externalScheduleSubmitDisabled,
  externalScheduleSubmitLabel,
} = await import("../training-load-view.js");
const { emptyTrainingLoadState, emptyRpeForm, emptyExternalScheduleForm, state } = await import("../state.js");
const { clearAllViewCache } = await import("../view-cache.js");

function fakeAction(dataset, value) {
  return { dataset, value };
}

// perf: loadTrainingLoadWeekly now shares a real, module-level cache
// (view-cache.js) across every nav slot/section/test in this whole file -
// cleared between tests exactly like weekly-calendar-cache.test.mjs's own
// resetState does, or one test's own cached payload could leak into the
// next test's supposedly-fresh state. currentUser is also seeded here (a
// real, stable account+workspace identity) since the cache's own context
// key includes it (currentUserWorkspaceContextParts) - every test in this
// file implicitly shares this same identity/workspace unless a test
// itself overrides it for a workspace-switch scenario.
function resetState() {
  clearAllViewCache();
  state.currentUser = { id: "coach-1", activeWorkspace: { type: "club", scopeId: "club-1" }, permissions: ["load.view.team", "load.schedule.manage"] };
  state.trainingLoad = emptyTrainingLoadState();
  state.athletes = [];
  queried = {};
}

let renderCount;
function renderTrainingLoad() {
  renderCount += 1;
}

function weekPayload(weekStart, sessionsByDate = {}) {
  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(`${weekStart}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    const date = d.toISOString().slice(0, 10);
    days.push({ date, sessions: sessionsByDate[date] || [] });
  }
  const end = new Date(`${weekStart}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 6);
  return { weekStart, weekEnd: end.toISOString().slice(0, 10), days };
}

function session(overrides = {}) {
  const merged = {
    sessionId: "sess-1",
    sessionName: "Session",
    amPm: "AM",
    bta: "",
    sessionTime: "08:00:00",
    planId: "plan-1",
    planName: "Weekly plan",
    athleteId: "ath-1",
    athleteName: "Ana Anić",
    rated: false,
    feedback: null,
    historical: false,
    rpeEnabled: true,
    // Training Activity Integration 2A: defaults to "on" so every
    // EXISTING fixture/test that never mentions it keeps behaving exactly
    // like a normal, tracked+actionable planned session. Field name
    // matches the REAL GET /weekly|/athlete/today response
    // (trainingLoadEnabled - see routes/trainingLoad.js) - deliberately
    // NOT the same name Builder's own draft response uses
    // (trackingEnabled, routes/builder.js/buildDraft) - two different
    // API contracts for the same underlying column.
    trainingLoadEnabled: true,
    // (v9) workspace master toggle - defaults to "on" so every EXISTING
    // fixture/test that never mentions it keeps behaving exactly like a
    // normal, actionable planned session.
    workspacePlannedRpeEnabled: true,
    source: "planned",
    externalAssignmentId: null,
    scheduleId: null,
    ...overrides,
  };
  // actionable mirrors what the REAL backend always computes it as
  // (training_load_enabled AND rpe_enabled !== false AND
  // workspace_planned_rpe_enabled) UNLESS a test overrides it explicitly -
  // so overriding just trainingLoadEnabled/rpeEnabled/workspacePlannedRpeEnabled
  // alone (the common case) still produces a consistent, realistic
  // combination, never trainingLoadEnabled:false + actionable:true
  // (impossible from the real backend).
  if (overrides.actionable === undefined) {
    merged.actionable = merged.trainingLoadEnabled === true && merged.rpeEnabled !== false && merged.workspacePlannedRpeEnabled !== false;
  }
  // status mirrors the REAL backend's own precomputed field (routes/
  // trainingLoad.js) the SAME way - never independently re-derived by
  // the view layer, so a test overriding just the individual booleans
  // still gets the one, real, consistent status string.
  if (overrides.status === undefined) {
    merged.status = merged.trainingLoadEnabled !== true ? "not_tracked"
      : merged.rpeEnabled === false ? "tracked_rpe_off"
      : merged.workspacePlannedRpeEnabled === false ? "workspace_off"
      : "tracked_rpe_on";
  }
  return merged;
}

// An RPE session scheduled OUTSIDE any Weekly plan - the mirror-image
// identity shape (externalAssignmentId set, sessionId/planId null).
function externalSession(overrides = {}) {
  return session({
    sessionId: null,
    planId: null,
    planName: null,
    sessionName: "National team camp",
    amPm: "",
    bta: "",
    source: "scheduled_external",
    externalAssignmentId: "asg-1",
    scheduleId: "sched-1",
    // Explicit lifecycle fields GET /weekly now always sends for an
    // external row - an unrated default row is a normal, currently-open
    // request (active schedule, pending assignment).
    scheduleStatus: "active",
    assignmentStatus: "pending",
    actionable: true,
    ...overrides,
  });
}

// ------------------------------------------------------------
// A. Formatting
// ------------------------------------------------------------

test("A1. formatSrpe / formatFeedbackSummary render the exact required format", () => {
  assert.equal(formatSrpe(420), "420 AU");
  assert.equal(formatFeedbackSummary({ rpe: 7, durationMinutes: 60, srpe: 420 }), "RPE 7 · 60 min · sRPE 420 AU");
});

// ------------------------------------------------------------
// B. Athlete Home card - 0 / 1 / >1 unrated sessions
// ------------------------------------------------------------

test("B1. zero unrated sessions renders no card at all - it must disappear once everything is rated", () => {
  const html = renderTrainingLoadHomeCardHtml({ date: "2026-08-24", sessions: [session({ rated: true, feedback: { rpe: 5, durationMinutes: 30, srpe: 150 } })] });
  assert.equal(html, "");
});

test("B2. exactly one unrated session shows a direct 'Rate session' card naming it, with the session id on the action", () => {
  const html = renderTrainingLoadHomeCardHtml({ date: "2026-08-24", sessions: [session({ sessionId: "sess-1", rated: false })] });
  assert.ok(html.includes("Rate session"));
  assert.ok(html.includes('data-session-id="sess-1"'));
  assert.ok(html.includes('data-count="1"'));
});

test("B3. more than one unrated session shows a count and opens a list, never deep-links directly", () => {
  const html = renderTrainingLoadHomeCardHtml({
    date: "2026-08-24",
    sessions: [session({ sessionId: "sess-1" }), session({ sessionId: "sess-2" })],
  });
  assert.ok(html.includes("2 sessions waiting"));
  assert.ok(html.includes("View all"));
  assert.ok(!html.includes("Rate session"));
});

// ------------------------------------------------------------
// C. Athlete: opening the card / list / RPE form
// ------------------------------------------------------------

test("C1. a single-session card click opens the RPE form directly (no intermediate list)", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.athleteToday = { date: "2026-08-24", sessions: [session({ sessionId: "sess-1", sessionName: "Tempo run" })], loading: false, error: "" };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-home-card-open", count: "1", sessionId: "sess-1" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.showSessionList, false);
  assert.equal(state.trainingLoad.rpeForm.sessionId, "sess-1");
  assert.equal(state.trainingLoad.rpeForm.sessionName, "Tempo run");
  assert.equal(renderCount, 1);
});

test("C2. a multi-session card click opens the list, not a form", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.athleteToday = { date: "2026-08-24", sessions: [session({ sessionId: "sess-1" }), session({ sessionId: "sess-2" })], loading: false, error: "" };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-home-card-open", count: "2" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.showSessionList, true);
  assert.equal(state.trainingLoad.rpeForm, null);
});

test("C3. picking a session from the list opens its RPE form", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.athleteToday = { date: "2026-08-24", sessions: [session({ sessionId: "sess-2", sessionName: "Evening lift" })], loading: false, error: "" };
  state.trainingLoad.showSessionList = true;
  await handleTrainingLoadAction(fakeAction({ action: "training-load-open-rpe-form", sessionId: "sess-2" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.showSessionList, false);
  assert.equal(state.trainingLoad.rpeForm.sessionId, "sess-2");
});

// ------------------------------------------------------------
// D. RPE form: validity, live inputs, submit, saved confirmation
// ------------------------------------------------------------

test("D1. the form is invalid with no duration entered, and valid once a real duration is set", () => {
  const form = emptyRpeForm({ sessionId: "sess-1", rpe: 5, durationMinutes: "" });
  assert.equal(isRpeFormValid(form), false);
  form.durationMinutes = 45;
  assert.equal(isRpeFormValid(form), true);
});

test("D2. duration outside 1-600, or a non-integer, is invalid", () => {
  assert.equal(isRpeFormValid(emptyRpeForm({ rpe: 5, durationMinutes: 0 })), false);
  assert.equal(isRpeFormValid(emptyRpeForm({ rpe: 5, durationMinutes: 601 })), false);
  assert.equal(isRpeFormValid(emptyRpeForm({ rpe: 5, durationMinutes: 45.5 })), false);
  assert.equal(isRpeFormValid(emptyRpeForm({ rpe: 5, durationMinutes: 600 })), true);
});

test("D3. the slider input mutates rpe and never triggers a full re-render (targeted DOM patch only)", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "sess-1", rpe: 3, durationMinutes: 30 });
  const sliderBlock = { innerHTML: "" };
  const preview = { innerHTML: "" };
  queried["[data-training-load-slider-block]"] = sliderBlock;
  queried["[data-training-load-srpe-preview]"] = preview;
  await handleTrainingLoadAction(fakeAction({ action: "training-load-rpe-slider-input" }, "8"), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm.rpe, 8);
  assert.ok(sliderBlock.innerHTML.includes(">8<"), "the slider block itself is patched with the new value");
  assert.ok(preview.innerHTML.includes("240"), "8 x 30 = 240, the live preview is patched too");
  assert.equal(renderCount, 0, "must never fully re-render on a slider drag - that would lose slider focus");
});

test("D4. the duration input updates the live sRPE preview without a full re-render", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "sess-1", rpe: 6, durationMinutes: "" });
  const preview = { innerHTML: "" };
  queried["[data-training-load-srpe-preview]"] = preview;
  await handleTrainingLoadAction(fakeAction({ action: "training-load-rpe-duration-input" }, "50"), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm.durationMinutes, 50);
  assert.ok(preview.innerHTML.includes("300"));
  assert.equal(renderCount, 0);
});

test("D5. the note input mutates state without any DOM patch or re-render (never fights the user's own cursor)", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "sess-1" });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-rpe-note-input" }, "Felt strong today"), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm.note, "Felt strong today");
  assert.equal(renderCount, 0);
});

test("D6. submitting sends ONLY rpe/durationMinutes/note - never a client-computed sRPE - and shows the saved confirmation on success", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "sess-1", sessionName: "Tempo run", rpe: 7, durationMinutes: 60, note: "good" });
  installFetchMock((call) => {
    if (call.url === "/api/training-load/sessions/sess-1/rpe") return { status: 201, body: { feedback: { rpe: 7, durationMinutes: 60, srpe: 420, note: "good", submittedAt: "2026-08-24T10:00:00Z" } } };
    return { status: 404, body: {} };
  });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-rpe-submit" }), { renderTrainingLoad });
  assert.equal(fetchCalls.length, 1);
  assert.deepEqual(Object.keys(fetchCalls[0].body).sort(), ["durationMinutes", "note", "rpe"]);
  assert.equal(fetchCalls[0].body.rpe, 7);
  assert.equal(fetchCalls[0].body.durationMinutes, 60);
  assert.equal(state.trainingLoad.rpeForm.savedFeedback.srpe, 420);
  assert.equal(state.trainingLoad.rpeForm.saving, false);
});

test("D7. a failed submit surfaces an error and clears the saving guard, without closing the form", async () => {
  resetState();
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "sess-1", rpe: 5, durationMinutes: 30 });
  installFetchMock(() => ({ status: 409, body: { error: "This session already has a submitted result." } }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-rpe-submit" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm.error, "This session already has a submitted result.");
  assert.equal(state.trainingLoad.rpeForm.saving, false);
  assert.equal(state.trainingLoad.rpeForm.savedFeedback, null);
});

test("D8. a double-submit while one is already in flight is a no-op - never a second request", async () => {
  resetState();
  const form = emptyRpeForm({ sessionId: "sess-1", rpe: 5, durationMinutes: 30 });
  form.saving = true;
  state.trainingLoad.rpeForm = form;
  installFetchMock(() => ({ status: 201, body: { feedback: { rpe: 5, durationMinutes: 30, srpe: 150, note: "", submittedAt: "" } } }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-rpe-submit" }), { renderTrainingLoad });
  assert.equal(fetchCalls.length, 0);
});

test("D9. closing the form after a successful save re-fetches Today (so the Home card reflects the new rated status)", async () => {
  resetState();
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "sess-1" });
  state.trainingLoad.rpeForm.savedFeedback = { rpe: 5, durationMinutes: 30, srpe: 150, note: "", submittedAt: "" };
  installFetchMock((call) => (call.url === "/api/training-load/athlete/today" ? { status: 200, body: { date: "2026-08-24", sessions: [] } } : { status: 404, body: {} }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-close-rpe-form" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm, null);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, "/api/training-load/athlete/today");
});

test("D10. closing the form WITHOUT having saved never re-fetches anything", async () => {
  resetState();
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "sess-1" });
  installFetchMock(() => { throw new Error("must not fetch"); });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-close-rpe-form" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm, null);
});

// ------------------------------------------------------------
// E. Coach: section switch, week navigation, request-race guard
// ------------------------------------------------------------

// Superseded by the shared weekly-payload cache (see E5 below and
// training-load-data.js's own header comment) - switching sections used to
// ALWAYS force a fresh weekly fetch (this tab's old "always-refresh"
// policy). That's been deliberately relaxed to a short TTL-backed shared
// cache specifically so Today/Schedule/Results switching for the SAME
// week/filter, within a few seconds, shares ONE payload instead of
// refetching per tab. This test now verifies the surviving half of the old
// guarantee: the schedule-only planned-RPE master-toggle setting
// (loadPlannedRpeSetting, a separate, deliberately UNcached single value -
// it's cheap and changes independently of the weekly payload) still
// fetches fresh every time Schedule is entered, regardless of the shared
// weekly cache.
test("E1. entering Schedule always re-fetches the master-toggle setting fresh; Today (Calendar) reads its own separate endpoint so it always costs its own request", async () => {
  resetState();
  let calls = 0;
  // (v9) Switching INTO "schedule" also fetches the master-toggle
  // setting (that's the only tab it renders on) - one extra call each
  // time, never fired for any other section.
  installFetchMock((call) => {
    calls += 1;
    if (call.url === "/api/training-load/planned-rpe-setting") return { status: 200, body: { enabled: false, enabledAt: null } };
    if (call.url.startsWith("/api/training-load/calendar")) return { status: 200, body: { dateFrom: "2026-08-24", dateTo: "2026-08-30", days: [] } };
    return { status: 200, body: weekPayload("2026-08-24") };
  });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-section", section: "schedule" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.section, "schedule");
  assert.equal(calls, 2, "the weekly fetch AND the master-toggle setting fetch, entering schedule the first time");
  // Training Load Frontend 3A: "today" is the Calendar tab now - it reads
  // its own separate calendar endpoint/cache (training-load-calendar-data.js),
  // never the old shared /weekly payload Schedule/Results still use, so
  // switching into it always costs a genuine new request, not a cache hit.
  await handleTrainingLoadAction(fakeAction({ action: "training-load-section", section: "today" }), { renderTrainingLoad });
  assert.equal(calls, 3, "Calendar's own first-ever fetch of its separate endpoint");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-section", section: "schedule" }), { renderTrainingLoad });
  assert.equal(calls, 4, "back in schedule: the OLD weekly payload is still shared/cached from before, but the master-toggle setting fetches again regardless");
});

test("E2. Prev/Next/Today shift the week exactly 7 days, matching the Tests weekly nav contract", async () => {
  resetState();
  state.trainingLoad.weekly.today.weekStart = "2026-08-24";
  state.trainingLoad.weekly.today.selectedDate = "2026-08-24";
  installFetchMock(() => ({ status: 200, body: weekPayload("2026-08-31") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-weekly-next-week", section: "today" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.weekly.today.weekStart, "2026-08-31");
  assert.equal(state.trainingLoad.weekly.today.selectedDate, "2026-08-31");
});

test("E3. a rapid double Next-week click - the newer response resolving first still wins, the stale older one is dropped", async () => {
  resetState();
  state.trainingLoad.weekly.today.weekStart = "2026-08-24";
  state.trainingLoad.weekly.today.selectedDate = "2026-08-24";
  const deferreds = installDeferredFetchMock();
  // Two GENUINELY different weeks (2026-08-31, then 2026-09-07) - a real
  // rapid double "Next week" click always advances nav.weekStart before
  // firing the second request, exactly like the action handler does.
  // Two calls for the exact SAME week/filter are a different scenario
  // now (see "identical concurrent requests" below) - they coalesce into
  // one real request instead of racing two separate ones, so this test
  // must use different weeks to still exercise a genuine two-response race.
  const first = loadTrainingLoadWeekly("today");
  state.trainingLoad.weekly.today.weekStart = "2026-09-07";
  const second = loadTrainingLoadWeekly("today");
  assert.equal(deferreds.length, 2);
  deferreds[1].resolve({ status: 200, body: weekPayload("2026-09-07") });
  await second;
  deferreds[0].resolve({ status: 200, body: weekPayload("2026-08-31") });
  await first;
  assert.equal(state.trainingLoad.weekly.today.data.weekStart, "2026-09-07");
  assert.equal(state.trainingLoad.weekly.today.loading, false);
});

test("E4. two IDENTICAL concurrent requests (same section/week/filter) coalesce into ONE real HTTP call, and both callers see the same result", async () => {
  resetState();
  state.trainingLoad.weekly.today.weekStart = "2026-08-24";
  state.trainingLoad.weekly.today.selectedDate = "2026-08-24";
  const deferreds = installDeferredFetchMock();
  const first = loadTrainingLoadWeekly("today");
  const second = loadTrainingLoadWeekly("today"); // same section, same weekStart, same filter - a genuine duplicate
  assert.equal(deferreds.length, 1, "two identical in-flight requests must share ONE real fetch, never fire a second one");
  deferreds[0].resolve({ status: 200, body: weekPayload("2026-08-24") });
  await Promise.all([first, second]);
  assert.equal(state.trainingLoad.weekly.today.data.weekStart, "2026-08-24");
  assert.equal(state.trainingLoad.weekly.today.loading, false);
});

test("E5. Today (Calendar) reads its own separate endpoint entirely; Schedule -> Results for the SAME already-loaded week still share the OLD weekly payload between themselves", async () => {
  resetState();
  let weeklyCalls = 0;
  let calendarCalls = 0;
  installFetchMock((call) => {
    if (call.url.startsWith("/api/training-load/weekly")) weeklyCalls += 1;
    if (call.url.startsWith("/api/training-load/calendar")) {
      calendarCalls += 1;
      return { status: 200, body: { dateFrom: "2026-08-24", dateTo: "2026-08-30", days: [] } };
    }
    return { status: 200, body: weekPayload("2026-08-24") };
  });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-section", section: "today" }), { renderTrainingLoad });
  assert.equal(calendarCalls, 1, "Calendar's own first fetch, via its own separate endpoint");
  assert.equal(weeklyCalls, 0, "Calendar must never touch the old /weekly endpoint or cache at all");
  assert.ok(state.trainingLoad.calendar.data);

  // Schedule and Results still share the SAME old weekly cache/endpoint
  // between themselves, exactly as before - only Today/Calendar moved off
  // of it.
  await handleTrainingLoadAction(fakeAction({ action: "training-load-section", section: "schedule" }), { renderTrainingLoad });
  assert.equal(weeklyCalls, 1, "Schedule's own first-ever weekly fetch - it can no longer inherit anything from Calendar's separate cache");
  assert.ok(state.trainingLoad.weekly.schedule.data);

  await handleTrainingLoadAction(fakeAction({ action: "training-load-section", section: "results" }), { renderTrainingLoad });
  assert.equal(weeklyCalls, 1, "Results reuses Schedule's already-fetched weekly payload for the same week");
});

// ------------------------------------------------------------
// F. Coach: Club/Team/Athletes filter picker
// ------------------------------------------------------------

test("F1. opening the filter picker snapshots the current filter; Cancel restores it exactly", async () => {
  resetState();
  state.trainingLoad.filter.clubIds = ["club-1"];
  installFetchMock(() => ({ status: 200, body: { clubs: [], teams: [], athletes: [] } }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-open" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-toggle", kind: "club", id: "club-2" }), { renderTrainingLoad });
  assert.deepEqual(state.trainingLoad.filter.clubIds.sort(), ["club-1", "club-2"]);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-cancel" }), { renderTrainingLoad });
  assert.deepEqual(state.trainingLoad.filter.clubIds, ["club-1"], "Cancel must revert to exactly what it was before the picker opened");
  assert.equal(state.trainingLoad.filterPicker.open, false);
});

test("F2. Confirm applies the (already-live) filter change and re-fetches the current section", async () => {
  resetState();
  state.trainingLoad.section = "today";
  installFetchMock((call) => {
    if (call.url === "/api/organization") return { status: 200, body: { clubs: [], teams: [], athletes: [] } };
    return { status: 200, body: weekPayload("2026-08-24") };
  });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-open" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-toggle", kind: "athlete", id: "ath-9" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-confirm" }), { renderTrainingLoad });
  assert.deepEqual(state.trainingLoad.filter.athleteIds, ["ath-9"]);
  assert.equal(state.trainingLoad.filterPicker.open, false);
  assert.ok(fetchCalls.some((c) => c.url.includes("athleteIds=ath-9")), "the confirmed filter must be sent on the next weekly fetch");
});

test("F3. Select all / Clear all operate on the currently-visible (search-filtered) athletes only", async () => {
  resetState();
  state.trainingLoad.orgPickerData = {
    clubs: [],
    teams: [],
    athletes: [
      { id: "a1", name: "Ana Anić", athlete_id: "1" },
      { id: "a2", name: "Bojan Bojić", athlete_id: "2" },
    ],
  };
  state.trainingLoad.filterPicker.search = "ana";
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-select-all", kind: "athlete" }), { renderTrainingLoad });
  assert.deepEqual(state.trainingLoad.filter.athleteIds, ["a1"], "only the search-matched athlete is selected");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-clear", kind: "athlete" }), { renderTrainingLoad });
  assert.deepEqual(state.trainingLoad.filter.athleteIds, []);
});

// ------------------------------------------------------------
// G. Results: client-side aggregates (daily/weekly sRPE, avg RPE, rated-vs-planned)
// ------------------------------------------------------------

test("G1. Results shows the correct weekly sRPE sum, average RPE, and total duration across multiple athletes and sessions", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.results.data = weekPayload(date, {
    [date]: [
      session({ sessionId: "s1", athleteName: "Ana", rated: true, feedback: { rpe: 6, durationMinutes: 50, srpe: 300 } }),
      session({ sessionId: "s2", athleteName: "Bojan", rated: true, feedback: { rpe: 8, durationMinutes: 40, srpe: 320 } }),
      session({ sessionId: "s3", athleteName: "Ana", rated: false }),
    ],
  });
  state.trainingLoad.weekly.results.selectedDate = date;
  const html = renderTrainingLoadResultsHtml();
  assert.ok(html.includes("620 AU"), "weekly sRPE sum: 300 + 320 = 620");
  assert.ok(html.includes("7.0"), "average RPE across rated sessions: (6+8)/2 = 7.0");
  assert.ok(html.includes("90 min"), "total duration: 50 + 40 = 90");
  // Phase D: rated/expected is a collection-status concept, moved to
  // Schedule (see renderScheduleCollectionStatusHtml) - Athletes keeps
  // only value/trend numbers, never shows a "2/3" count anymore.
  assert.ok(!html.includes("2/3"), "rated/expected no longer rendered in Athletes");
});

test("G2. Results only ever lists RATED sessions in the agenda - an unrated planned session never appears there", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.results.data = weekPayload(date, {
    [date]: [session({ sessionId: "s1", rated: true, feedback: { rpe: 5, durationMinutes: 30, srpe: 150 } }), session({ sessionId: "s2", rated: false })],
  });
  state.trainingLoad.weekly.results.selectedDate = date;
  // item 3 correction: the per-session agenda now lives in the athlete
  // drilldown, not the overview - drill into the fixture's own athlete
  // (session()'s default athleteId "ath-1") to reach it.
  state.trainingLoad.resultsAthleteId = "ath-1";
  const html = renderTrainingLoadResultsHtml();
  assert.equal((html.match(/training-load-session-row/g) || []).length > 0, true);
  assert.ok(!html.includes("Not rated"), "Results never shows an unrated row at all");
});

test("M-2. external RPE schedule reads stay available when the native write controls are closed", async () => {
  resetState();
  installFetchMock(() => { throw new Error("A refused write action must not send any request"); });
  const manager = ["load.view.team", "load.schedule.manage"];
  const setUser = (type, permissions, unavailable = false) => {
    state.currentUser = { id: "coach-1", activeWorkspace: { type, scopeId: "scope-1" }, permissions, permissionsUnavailable: unavailable };
  };
  setUser("team", manager);
  state.trainingLoad.scheduleDetail = {
    schedule: { id: "schedule-1", eventName: "Session presentation", status: "active" }, targets: [],
  };
  assert.match(renderTrainingLoadScheduleHtml(), /New RPE session/);
  assert.match(renderTrainingLoadScheduleHtml(), /data-action="training-load-open-edit-external-schedule"/);
  assert.match(renderTrainingLoadScheduleHtml(), /data-action="training-load-external-schedule-again"/);
  assert.match(renderTrainingLoadScheduleHtml(), /data-status="pause"/);
  for (const user of [
    ["team", ["load.view.team"]], ["club", ["load.schedule.manage"]], ["team", manager, true],
    ["club", undefined], ["club_view", manager], ["team_view", manager], ["athlete", manager],
  ]) {
    setUser(...user);
    const html = renderTrainingLoadScheduleHtml();
    assert.match(html, /Session presentation/);
    assert.match(html, /Back to schedule/);
    assert.doesNotMatch(html, /training-load-(?:open-schedule-form|open-edit-external-schedule|external-schedule-again|set-external-schedule-status)/);
    for (const action of ["open-schedule-form", "open-edit-external-schedule", "external-schedule-again", "set-external-schedule-status", "schedule-submit"]) {
      await handleTrainingLoadAction(fakeAction({ action: "training-load-" + action, scheduleId: "schedule-1", status: "cancel" }), { renderTrainingLoad });
    }
  }
  assert.equal(fetchCalls.length, 0);
  assert.equal(state.trainingLoad.scheduleForm, null);
  for (const type of ["platform", "private_coach"]) {
    setUser(type);
    assert.match(renderTrainingLoadScheduleHtml(), /New RPE session/);
  }
});

// Phase D: the rated/planned denominator moved from Athletes to Schedule
// (renderScheduleCollectionStatusHtml, reusing computeWeeklyAggregates
// unchanged) - these three tests now verify the same exclusion rules in
// their new home, against Schedule's own weekly payload, instead of
// asserting on Athletes' cards which no longer render this count at all.
test("G3 (relocated to Schedule). a disabled+unrated session never counts toward the rated/planned denominator, but a disabled session that already has a result still counts (and contributes to sRPE)", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.schedule.data = weekPayload(date, {
    [date]: [
      session({ sessionId: "s1", rated: true, feedback: { rpe: 6, durationMinutes: 50, srpe: 300 } }),
      session({ sessionId: "s2", rated: false, rpeEnabled: false }),
      session({ sessionId: "s3", rated: true, rpeEnabled: false, feedback: { rpe: 4, durationMinutes: 20, srpe: 80 } }),
    ],
  });
  const html = renderTrainingLoadScheduleHtml();
  assert.ok(html.includes("2/2"), "s2 (disabled, unrated) must be excluded from the denominator entirely - 2 rated out of 2 counted, not out of 3");
});

test("G4 (relocated to Schedule). a paused/cancelled, never-rated OUTSIDE-PLAN row never counts toward the rated/planned denominator, mirroring the disabled-planned-session rule exactly", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.schedule.data = weekPayload(date, {
    [date]: [
      session({ sessionId: "s1", rated: true, feedback: { rpe: 6, durationMinutes: 50, srpe: 300 } }),
      externalSession({ externalAssignmentId: "asg-paused", rated: false, actionable: false, scheduleStatus: "paused" }),
      externalSession({ externalAssignmentId: "asg-cancelled", rated: false, actionable: false, scheduleStatus: "cancelled" }),
    ],
  });
  const html = renderTrainingLoadScheduleHtml();
  assert.ok(html.includes("1/1"), "neither never-rated external row (paused or cancelled) may count toward the denominator - 1 rated out of 1, not out of 3");
});

test("G5 (relocated to Schedule). a completed OUTSIDE-PLAN result still counts toward the denominator even after its schedule was later cancelled - a completed result is never actionable again, but it always stays counted", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.schedule.data = weekPayload(date, {
    [date]: [
      externalSession({ externalAssignmentId: "asg-done", rated: true, actionable: false, scheduleStatus: "cancelled", feedback: { rpe: 6, durationMinutes: 40, srpe: 240 } }),
    ],
  });
  const html = renderTrainingLoadScheduleHtml();
  assert.ok(html.includes("1/1"), "a completed result must always count, regardless of its schedule's current status");
});

// G6/G7 (the old Today tab's OUTSIDE-PLAN grouping) were removed in Phase G
// together with renderTrainingLoadTodayHtml - the "today" section has
// rendered the canonical-activity Calendar (training-load-calendar-view.js)
// since Phase A, so that grouping was unreachable.

test("G8. the Schedule tab (management view) still shows a paused/cancelled row, unlike Today - explicitly labeled, never omitted", () => {
  resetState();
  state.trainingLoad.weekly.schedule.data = weekPayload("2026-08-24", {
    "2026-08-24": [
      externalSession({ externalAssignmentId: "asg-paused", rated: false, actionable: false, scheduleStatus: "paused", athleteName: "Paused Athlete" }),
      externalSession({ externalAssignmentId: "asg-cancelled", rated: false, actionable: false, scheduleStatus: "cancelled", athleteName: "Cancelled Athlete" }),
    ],
  });
  const html = renderTrainingLoadScheduleHtml();
  assert.ok(html.includes("Paused Athlete") && html.includes("Paused"), "a paused row must still be visible on Schedule (for management), explicitly labeled Paused");
  assert.ok(html.includes("Cancelled Athlete") && html.includes("Cancelled"), "a cancelled row must still be visible on Schedule, explicitly labeled Cancelled");
});

// ------------------------------------------------------------
// G9-G15. item 3 correction: Results grouped by athleteId, drilldown, and
// individual sums that never mix between athletes.
// ------------------------------------------------------------

test("G9. the Results overview lists one card per DISTINCT athleteId, each with its own correct sRPE/avg RPE/duration - two athletes' sums never mix, and neither total is ever presented as if it covered both", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.results.data = weekPayload(date, {
    [date]: [
      session({ sessionId: "s1", athleteId: "ath-1", athleteName: "Ana", rated: true, feedback: { rpe: 6, durationMinutes: 50, srpe: 300 } }),
      session({ sessionId: "s2", athleteId: "ath-1", athleteName: "Ana", rated: false }),
      session({ sessionId: "s3", athleteId: "ath-2", athleteName: "Bojan", rated: true, feedback: { rpe: 8, durationMinutes: 40, srpe: 320 } }),
    ],
  });
  const html = renderTrainingLoadResultsHtml();
  assert.equal((html.match(/training-load-results-athlete-card/g) || []).length, 2, "one card per distinct athleteId");
  assert.ok(html.includes("Ana") && html.includes("Bojan"), "both athletes' own names appear");
  assert.ok(html.includes("300 AU"), "Ana's own sRPE (not summed with Bojan's)");
  assert.ok(html.includes("320 AU"), "Bojan's own sRPE (not summed with Ana's)");
  assert.ok(!html.includes("620 AU"), "no combined multi-athlete sum anywhere on the overview");
});

test("G10. two athletes sharing the exact same display name still get two separate cards - grouped by athleteId, never by name", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.results.data = weekPayload(date, {
    [date]: [
      session({ sessionId: "s1", athleteId: "ath-1", athleteName: "Marko Marković", rated: true, feedback: { rpe: 5, durationMinutes: 30, srpe: 150 } }),
      session({ sessionId: "s2", athleteId: "ath-2", athleteName: "Marko Marković", rated: true, feedback: { rpe: 7, durationMinutes: 60, srpe: 420 } }),
    ],
  });
  const html = renderTrainingLoadResultsHtml();
  assert.equal((html.match(/training-load-results-athlete-card/g) || []).length, 2, "same name, different athleteId -> still two distinct cards, never merged");
  assert.ok(html.includes("150 AU") && html.includes("420 AU"), "each same-named athlete keeps their own independent sRPE");
});

test("G11. clicking an athlete card opens a drilldown scoped to ONLY that athlete's own sessions - the individual chart/heading carries their name and the week's own period", async () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.results.data = weekPayload(date, {
    [date]: [
      session({ sessionId: "s1", athleteId: "ath-1", athleteName: "Ana", rated: true, feedback: { rpe: 6, durationMinutes: 50, srpe: 300 } }),
      session({ sessionId: "s2", athleteId: "ath-2", athleteName: "Bojan", rated: true, feedback: { rpe: 8, durationMinutes: 40, srpe: 320 } }),
    ],
  });
  state.trainingLoad.weekly.results.selectedDate = date;
  await handleTrainingLoadAction(fakeAction({ action: "training-load-results-open-athlete", athleteId: "ath-1" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.resultsAthleteId, "ath-1");
  const html = renderTrainingLoadResultsHtml();
  assert.ok(html.includes("Ana"), "the drilldown heading names the athlete");
  assert.ok(html.includes(date.slice(8, 10)) || html.includes("2026"), "the drilldown heading carries the week's own period");
  assert.ok(html.includes("300 AU"), "Ana's own sRPE shown");
  assert.ok(!html.includes("Bojan"), "Bojan's own session must never appear inside Ana's drilldown - a real narrowing, not a shared list");
  assert.ok(!html.includes("620 AU"), "no combined sum leaks into the single-athlete drilldown either");
});

test("G12. the drilldown's Back control returns to the overview, and closing clears the selection", async () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.results.data = weekPayload(date, {
    [date]: [session({ sessionId: "s1", athleteId: "ath-1", rated: true, feedback: { rpe: 6, durationMinutes: 50, srpe: 300 } })],
  });
  state.trainingLoad.resultsAthleteId = "ath-1";
  await handleTrainingLoadAction(fakeAction({ action: "training-load-results-close-athlete" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.resultsAthleteId, null);
  const html = renderTrainingLoadResultsHtml();
  assert.ok(html.includes("training-load-results-athlete-card"), "back on the overview, cards render again");
});

test("G13. a drilled-into athlete who no longer has any session in a freshly-loaded payload (workspace switch or narrowed filter) falls back to the overview instead of showing a blank/stale detail page", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.results.data = weekPayload(date, {
    [date]: [session({ sessionId: "s1", athleteId: "ath-2", athleteName: "Bojan", rated: true, feedback: { rpe: 6, durationMinutes: 50, srpe: 300 } })],
  });
  state.trainingLoad.resultsAthleteId = "ath-1"; // stale selection from a previous, different payload
  const html = renderTrainingLoadResultsHtml();
  assert.ok(html.includes("training-load-results-athlete-card"), "falls back to the overview rather than rendering an empty/blank-named detail page");
  assert.ok(html.includes("Bojan"), "the overview reflects the actually-current payload");
});

test("G14. an athlete with only not-yet-rated sessions this week still gets their own card, with avg RPE shown as '-' - never a fabricated 0", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.results.data = weekPayload(date, {
    [date]: [session({ sessionId: "s1", athleteId: "ath-1", athleteName: "Ana", rated: false })],
  });
  const html = renderTrainingLoadResultsHtml();
  assert.ok(html.includes("Ana"), "Ana still appears even with zero rated sessions this week");
  assert.ok(html.includes(">-<"), "avg RPE renders as a dash, never a fabricated 0, when nothing is rated yet");
});

test("G15. Results correctly separates two athletes across BOTH sources (planned and outside-plan) in the same week - each athlete's own individual sum reflects their own planned + external sessions, never the other athlete's", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.results.data = weekPayload(date, {
    [date]: [
      session({ sessionId: "s1", athleteId: "ath-1", athleteName: "Ana", rated: true, feedback: { rpe: 6, durationMinutes: 50, srpe: 300 } }),
      externalSession({ externalAssignmentId: "asg-1", athleteId: "ath-1", athleteName: "Ana", rated: true, feedback: { rpe: 7, durationMinutes: 90, srpe: 630 } }),
      session({ sessionId: "s2", athleteId: "ath-2", athleteName: "Bojan", rated: true, feedback: { rpe: 5, durationMinutes: 30, srpe: 150 } }),
    ],
  });
  const html = renderTrainingLoadResultsHtml();
  assert.equal((html.match(/training-load-results-athlete-card/g) || []).length, 2);
  assert.ok(html.includes("930 AU"), "Ana's own combined planned+external sRPE: 300 + 630 = 930");
  assert.ok(html.includes("150 AU"), "Bojan's own sRPE, entirely separate from Ana's");
  assert.ok(!html.includes("1080 AU"), "930 + 150 must never appear as if it were one athlete's own total");
});

// ------------------------------------------------------------
// H. Correction: filter Confirm invalidates ALL THREE sections, and a
// combined Club + Athlete filter is sent as a genuine union on the wire.
// ------------------------------------------------------------

test("H1. Confirm drops the OTHER two sections' cached data too, not just the currently-open one - a later switch into them must fetch fresh, never show stale pre-filter data", async () => {
  resetState();
  state.trainingLoad.section = "today";
  state.trainingLoad.weekly.today.data = weekPayload("2026-08-24");
  state.trainingLoad.weekly.schedule.data = weekPayload("2026-08-24");
  state.trainingLoad.weekly.results.data = weekPayload("2026-08-24");
  installFetchMock((call) => (call.url === "/api/organization" ? { status: 200, body: { clubs: [], teams: [], athletes: [] } } : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-open" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-toggle", kind: "athlete", id: "ath-1" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-confirm" }), { renderTrainingLoad });
  assert.ok(state.trainingLoad.weekly.today.data, "the current section was refetched immediately, so it has fresh data again");
  assert.equal(state.trainingLoad.weekly.schedule.data, null, "schedule's stale pre-filter data must be dropped, even though it isn't the open sub-tab");
  assert.equal(state.trainingLoad.weekly.results.data, null, "results' stale pre-filter data must be dropped too");
});

test("H2. a combined Club + Athlete filter sends BOTH params on the same request - a real union, not one replacing the other", async () => {
  resetState();
  installFetchMock((call) => (call.url === "/api/organization" ? { status: 200, body: { clubs: [], teams: [], athletes: [] } } : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-open" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-toggle", kind: "club", id: "club-1" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-toggle", kind: "athlete", id: "ath-9" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-confirm" }), { renderTrainingLoad });
  const finalCall = fetchCalls[fetchCalls.length - 1];
  assert.ok(finalCall.url.includes("clubIds=club-1"));
  assert.ok(finalCall.url.includes("athleteIds=ath-9"));
});

// ------------------------------------------------------------
// I. Correction: workspace switch reset - filter/org-picker/weekly
// payload for the OLD workspace must never leak into the new one, and a
// late response from before the switch must never land afterward.
// ------------------------------------------------------------

test("I1. resetTrainingLoadForWorkspaceChange clears the filter, the org-picker roster, and every section's cached weekly payload", () => {
  resetState();
  state.trainingLoad.filter.clubIds = ["club-1"];
  state.trainingLoad.filter.athleteIds = ["ath-1"];
  state.trainingLoad.orgPickerData = { clubs: [{ id: "club-1", name: "Old club" }], teams: [], athletes: [] };
  state.trainingLoad.weekly.today.data = weekPayload("2026-08-24");
  state.trainingLoad.weekly.schedule.data = weekPayload("2026-08-24");
  state.trainingLoad.weekly.results.data = weekPayload("2026-08-24");
  state.trainingLoad.athleteWeekly.data = weekPayload("2026-08-24");
  state.trainingLoad.filterPicker.open = true;

  resetTrainingLoadForWorkspaceChange();

  assert.deepEqual(state.trainingLoad.filter, { clubIds: [], teamIds: [], athleteIds: [] });
  assert.equal(state.trainingLoad.orgPickerData, null);
  assert.equal(state.trainingLoad.weekly.today.data, null);
  assert.equal(state.trainingLoad.weekly.schedule.data, null);
  assert.equal(state.trainingLoad.weekly.results.data, null);
  assert.equal(state.trainingLoad.athleteWeekly.data, null);
  assert.equal(state.trainingLoad.filterPicker.open, false);
});

test("I2. a response already in flight when the workspace switch happens is dropped as stale, even though nothing re-fetched that section afterward", async () => {
  resetState();
  const deferreds = installDeferredFetchMock();
  const inFlight = loadTrainingLoadWeekly("today");
  assert.equal(deferreds.length, 1);
  // The workspace switch happens WHILE the request above is still
  // in flight - no new fetch for "today" is issued as part of this
  // particular switch (Training load isn't necessarily the active tab).
  resetTrainingLoadForWorkspaceChange();
  deferreds[0].resolve({ status: 200, body: weekPayload("2026-08-24") });
  await inFlight;
  assert.equal(state.trainingLoad.weekly.today.data, null, "the stale in-flight response must never overwrite the just-reset state");
  assert.equal(state.trainingLoad.weekly.today.loading, false, "and must never leave loading stuck either");
});

// ------------------------------------------------------------
// J. Correction (item 4): a rated session can never re-open a blank RPE
// form - from either the Home list or the weekly overlay.
// ------------------------------------------------------------

test("J1. clicking a RATED row in the Home session list is a no-op - never opens a form that would only 409", async () => {
  resetState();
  state.trainingLoad.athleteToday = {
    date: "2026-08-24",
    sessions: [{ sessionId: "s1", sessionName: "Rated session", amPm: "", bta: "", sessionTime: "", rated: true, feedback: { rpe: 5, durationMinutes: 30, srpe: 150 } }],
    loading: false,
    error: "",
  };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-open-rpe-form", sessionId: "s1" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm, null);
});

test("J2. a rated row never renders as a clickable button in the session list - a plain, non-interactive summary instead", () => {
  const html = renderTrainingLoadSessionListHtml({
    date: "2026-08-24",
    sessions: [{ sessionId: "s1", sessionName: "Rated session", amPm: "", bta: "", sessionTime: "", rated: true, feedback: { rpe: 5, durationMinutes: 30, srpe: 150 } }],
  });
  assert.ok(!html.includes('data-action="training-load-open-rpe-form" data-session-id="s1"'));
  assert.ok(html.includes("is-rated"));
});

test("J3. clicking a RATED row from the weekly overlay (not just today's Home list) is also a no-op", async () => {
  resetState();
  state.trainingLoad.athleteWeekly.data = weekPayload("2026-08-24", {
    "2026-08-24": [{ sessionId: "s1", sessionName: "Rated session", amPm: "", bta: "", sessionTime: "", rated: true, feedback: { rpe: 5, durationMinutes: 30, srpe: 150 } }],
  });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-open-rpe-form", sessionId: "s1" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm, null);
});

// ------------------------------------------------------------
// K. Athlete "This week" weekly overlay (item 4) - opening, nav, and
// resolving a PAST unrated session that Home's own today-only card would
// never surface.
// ------------------------------------------------------------

// Superseded by the shared/TTL-cached weekly payload (see
// training-load-data.js's own header comment): closing and reopening the
// SAME week's overlay a moment later is now a genuine cache hit, same as
// switching sections for the same week (E5/E1) - it must paint instantly
// with NO second request, not force a fresh fetch just because the overlay
// was closed and reopened. A real close-then-reopen days later, past the
// freshness window, DOES refetch (that's plain TTL expiry, not special
// overlay logic - not worth a dedicated test here); an in-flight-reopen
// race is covered separately by K1b below.
test("K1. reopening the SAME week's overlay a moment after closing it reuses the already-cached payload instantly - no second fetch", async () => {
  resetState();
  let calls = 0;
  installFetchMock(() => { calls += 1; return { status: 200, body: weekPayload("2026-08-24") }; });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-athlete-weekly-open" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.athleteWeeklyOpen, true);
  assert.equal(calls, 1);
  assert.ok(state.trainingLoad.athleteWeekly.data);

  await handleTrainingLoadAction(fakeAction({ action: "training-load-athlete-weekly-close" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.athleteWeeklyOpen, false);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-athlete-weekly-open" }), { renderTrainingLoad });
  assert.equal(calls, 1, "a moment-later reopen for the same week must reuse the cached payload, never re-fetch");
  assert.ok(state.trainingLoad.athleteWeekly.data, "the cached data must still be applied to the reopened overlay");
});

test("K1b. closing and reopening the SAME week's overlay while the first open's own fetch is still in flight shares ONE real request - both the closed-and-reopened caller and the original opener see the exact same (single, correct) result", async () => {
  resetState();
  state.trainingLoad.athleteWeekly.data = weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "old-session", rated: false })] });
  const deferreds = installDeferredFetchMock();
  const openPromise = handleTrainingLoadAction(fakeAction({ action: "training-load-athlete-weekly-open" }), { renderTrainingLoad });
  // Closing/reopening never changes WHICH week the overlay targets - a
  // close-then-immediate-reopen is a genuinely IDENTICAL request to the
  // still-in-flight first open, so it coalesces into that SAME real
  // fetch (see training-load-data.js's own dedupeRequest usage) rather
  // than firing a redundant second one.
  await handleTrainingLoadAction(fakeAction({ action: "training-load-athlete-weekly-close" }), { renderTrainingLoad });
  const secondOpenPromise = handleTrainingLoadAction(fakeAction({ action: "training-load-athlete-weekly-open" }), { renderTrainingLoad });
  assert.equal(deferreds.length, 1, "the reopen must share the still-in-flight first open's own request, never fire a second identical one");
  deferreds[0].resolve({ status: 200, body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "new-session", rated: false })] }) });
  await Promise.all([openPromise, secondOpenPromise]);
  const sessionIds = state.trainingLoad.athleteWeekly.data.days.flatMap((d) => d.sessions.map((s) => s.sessionId));
  assert.deepEqual(sessionIds, ["new-session"], "the ONE real response both callers share must be applied");
  assert.equal(state.trainingLoad.athleteWeekly.loading, false);
});

test("K2. Prev/Next/Today on the athlete's own weekly overlay shift by 7 days, same contract as the coach nav", async () => {
  resetState();
  state.trainingLoad.athleteWeekly.weekStart = "2026-08-24";
  state.trainingLoad.athleteWeekly.selectedDate = "2026-08-24";
  installFetchMock(() => ({ status: 200, body: weekPayload("2026-08-31") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-athlete-weekly-next-week" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.athleteWeekly.weekStart, "2026-08-31");
});

test("K3. a not-yet-rated session from an EARLIER day (never shown on Home's today-only card) opens the RPE form correctly from the weekly overlay", async () => {
  resetState();
  state.trainingLoad.athleteWeekly.data = weekPayload("2026-08-24", {
    "2026-08-25": [{ sessionId: "s-yesterday", sessionName: "Yesterday's session", amPm: "", bta: "", sessionTime: "", rated: false, feedback: null }],
  });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-open-rpe-form", sessionId: "s-yesterday" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm.sessionId, "s-yesterday");
  assert.equal(state.trainingLoad.rpeForm.date, "2026-08-25", "the form's date comes from the weekly overlay's own day, not Home's today");
});

test("K4. closing the overlay after a successful save also refreshes the weekly overlay's own data, not just Home's today card", async () => {
  resetState();
  state.trainingLoad.athleteWeeklyOpen = true;
  state.trainingLoad.athleteWeekly.weekStart = "2026-08-24";
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "s1" });
  state.trainingLoad.rpeForm.savedFeedback = { rpe: 5, durationMinutes: 30, srpe: 150, note: "", submittedAt: "" };
  const calledUrls = [];
  installFetchMock((call) => { calledUrls.push(call.url); return { status: 200, body: call.url.includes("athlete/today") ? { date: "2026-08-24", sessions: [] } : weekPayload("2026-08-24") }; });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-close-rpe-form" }), { renderTrainingLoad });
  assert.ok(calledUrls.some((u) => u.includes("/athlete/today")));
  assert.ok(calledUrls.some((u) => u.includes("/weekly")));
});

// ------------------------------------------------------------
// L. Correction: the Athletes tab of the filter picker is workspace-scoped
// (state.trainingLoad.orgPickerData, from /api/organization), never the
// account-wide global roster - one account with two workspaces must see
// only the active workspace's own athletes, with no leakage after a switch.
// ------------------------------------------------------------

test("L1. switching workspaces swaps the picker's Athletes tab roster entirely - no old name or selection lingers", async () => {
  resetState();
  state.trainingLoad.filterPicker.tab = "athletes";
  installFetchMock((call) => (call.url === "/api/organization"
    ? { status: 200, body: { clubs: [], teams: [], athletes: [{ id: "a1", name: "Ana (Club A)", athlete_id: "1" }] } }
    : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-open" }), { renderTrainingLoad });
  let html = renderTrainingLoadFilterPickerHtml();
  assert.ok(html.includes("Ana (Club A)"), "Club A's athlete must be shown while Club A is active");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-toggle", kind: "athlete", id: "a1" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-confirm" }), { renderTrainingLoad });
  assert.deepEqual(state.trainingLoad.filter.athleteIds, ["a1"]);

  // Simulate switching the active workspace (Club A -> Club B): the app's
  // workspace-switch handler always calls this before anything re-fetches.
  resetTrainingLoadForWorkspaceChange();
  state.trainingLoad.filterPicker.tab = "athletes";
  installFetchMock((call) => (call.url === "/api/organization"
    ? { status: 200, body: { clubs: [], teams: [], athletes: [{ id: "b1", name: "Boris (Club B)", athlete_id: "9" }] } }
    : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-open" }), { renderTrainingLoad });
  html = renderTrainingLoadFilterPickerHtml();
  assert.ok(html.includes("Boris (Club B)"), "Club B's athlete must be shown once Club B is active");
  assert.ok(!html.includes("Ana (Club A)"), "Club A's athlete must never leak into Club B's picker");
  assert.deepEqual(state.trainingLoad.filter.athleteIds, [], "the old workspace's selection must not linger after the switch");

  await handleTrainingLoadAction(fakeAction({ action: "training-load-filter-select-all", kind: "athlete" }), { renderTrainingLoad });
  assert.deepEqual(state.trainingLoad.filter.athleteIds, ["b1"], "Select all after a switch only takes the currently-shown workspace's athletes");
});

// ------------------------------------------------------------
// P. Training Load Schedule tab: the quick RPE ON/OFF toggle.
// ------------------------------------------------------------

test("P1. turning RPE off (no existing results) sends rpeEnabled: false with no confirmation dialog, then refetches the current section", async () => {
  resetState();
  state.trainingLoad.section = "schedule";
  installFetchMock(() => ({ status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "true" }), { renderTrainingLoad });
  assert.equal(fetchCalls.length, 2, "one PATCH toggle call, then one GET refetch of the current section");
  assert.equal(fetchCalls[0].method, "PATCH");
  assert.match(fetchCalls[0].url, /\/sessions\/sess-1\/rpe-enabled$/);
  assert.equal(fetchCalls[0].body.rpeEnabled, false);
  assert.equal(fetchCalls[0].body.confirmDisableWithResults, undefined, "no confirmation flag on the first attempt");
});

test("P2. turning RPE on never needs confirmation, regardless of existing results", async () => {
  resetState();
  state.trainingLoad.section = "schedule";
  installFetchMock(() => ({ status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "false" }), { renderTrainingLoad });
  assert.equal(fetchCalls[0].body.rpeEnabled, true);
});

test("P3. a 409 hasExistingResults shows a confirm dialog - Cancel leaves rpe_enabled untouched and never retries", async () => {
  resetState();
  state.trainingLoad.section = "schedule";
  const originalConfirm = globalThis.window.confirm;
  globalThis.window.confirm = () => false;
  try {
    installFetchMock((call) => (call.method === "PATCH" ? { status: 409, body: { error: "hasExistingResults", resultCount: 2 } } : { status: 200, body: weekPayload("2026-08-24") }));
    await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "true" }), { renderTrainingLoad });
    assert.equal(fetchCalls.length, 1, "Cancel must never retry the request or refetch anything");
    assert.equal(fetchCalls[0].method, "PATCH");
  } finally {
    globalThis.window.confirm = originalConfirm;
  }
});

test("P4. a 409 hasExistingResults, then Confirm, retries with confirmDisableWithResults: true and refetches on success", async () => {
  resetState();
  state.trainingLoad.section = "schedule";
  const originalConfirm = globalThis.window.confirm;
  globalThis.window.confirm = () => true;
  try {
    let patchCount = 0;
    installFetchMock((call) => {
      if (call.method === "PATCH") {
        patchCount += 1;
        if (patchCount === 1) return { status: 409, body: { error: "hasExistingResults", resultCount: 2 } };
        return { status: 200, body: { sessionId: "sess-1", rpeEnabled: false, draftSessionUpdated: false } };
      }
      return { status: 200, body: weekPayload("2026-08-24") };
    });
    await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "true" }), { renderTrainingLoad });
    assert.equal(fetchCalls.length, 3, "first PATCH (409), confirmed retry PATCH (200), then the refetch");
    assert.equal(fetchCalls[1].method, "PATCH");
    assert.equal(fetchCalls[1].body.rpeEnabled, false);
    assert.equal(fetchCalls[1].body.confirmDisableWithResults, true, "the retry must carry the confirmation flag");
  } finally {
    globalThis.window.confirm = originalConfirm;
  }
});

test("P5. a session with no sessionId in its dataset is a safe no-op - never a crash", async () => {
  resetState();
  installFetchMock(() => ({ status: 200, body: weekPayload("2026-08-24") }));
  const result = await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-session-rpe" }), { renderTrainingLoad });
  assert.equal(result, true);
  assert.equal(fetchCalls.length, 0);
});

// ------------------------------------------------------------
// Q. Athlete: an OUTSIDE-PLAN (external) RPE session - same click/open/
// submit flow as a planned session, but keyed on externalAssignmentId
// instead of sessionId, and posting to the external-assignment endpoint.
// Mirrors sections C/D above, exercising the mutually-exclusive identity
// shape rather than duplicating every existing planned-session case.
// ------------------------------------------------------------

test("Q1. a single-session card click for an OUTSIDE-PLAN session opens the RPE form keyed on externalAssignmentId, not sessionId", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.athleteToday = {
    date: "2026-08-24",
    sessions: [externalSession({ externalAssignmentId: "asg-9", sessionName: "National team camp" })],
    loading: false,
    error: "",
  };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-home-card-open", count: "1", sessionId: "asg-9" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.showSessionList, false);
  assert.equal(state.trainingLoad.rpeForm.externalAssignmentId, "asg-9");
  assert.equal(state.trainingLoad.rpeForm.source, "scheduled_external");
  assert.equal(state.trainingLoad.rpeForm.sessionId, "", "a planned sessionId must never be populated for an external row");
  assert.equal(state.trainingLoad.rpeForm.sessionName, "National team camp");
  assert.equal(renderCount, 1);
});

test("Q2. picking an OUTSIDE-PLAN session from the multi-session list opens its form the same way", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.athleteToday = {
    date: "2026-08-24",
    sessions: [externalSession({ externalAssignmentId: "asg-9" })],
    loading: false,
    error: "",
  };
  state.trainingLoad.showSessionList = true;
  await handleTrainingLoadAction(fakeAction({ action: "training-load-open-rpe-form", sessionId: "asg-9" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.showSessionList, false);
  assert.equal(state.trainingLoad.rpeForm.externalAssignmentId, "asg-9");
  assert.equal(state.trainingLoad.rpeForm.source, "scheduled_external");
});

test("Q3. a not-yet-rated OUTSIDE-PLAN session from an earlier day opens correctly from the weekly overlay too", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.athleteToday = { date: "2026-08-24", sessions: [], loading: false, error: "" };
  state.trainingLoad.athleteWeekly.data = weekPayload("2026-08-24", {
    "2026-08-25": [externalSession({ externalAssignmentId: "asg-yesterday", sessionName: "Extra gym session" })],
  });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-open-rpe-form", sessionId: "asg-yesterday" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm.externalAssignmentId, "asg-yesterday");
  assert.equal(state.trainingLoad.rpeForm.source, "scheduled_external");
  assert.equal(state.trainingLoad.rpeForm.date, "2026-08-25");
});

test("Q4. a RATED outside-plan row is a no-op, same guard as a rated planned row", async () => {
  resetState();
  state.trainingLoad.athleteToday = {
    date: "2026-08-24",
    sessions: [externalSession({ externalAssignmentId: "asg-9", rated: true, feedback: { rpe: 6, durationMinutes: 40, srpe: 240 } })],
    loading: false,
    error: "",
  };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-open-rpe-form", sessionId: "asg-9" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.rpeForm, null);
});

test("Q5. submitting an OUTSIDE-PLAN form posts to the external-assignment endpoint, never the planned one", async () => {
  resetState();
  renderCount = 0;
  const date = "2026-08-24";
  const sessions = [{ source: "scheduled_external", externalAssignmentId: "asg-9", rated: false },
    { source: "planned", sessionId: "asg-9", rated: false }];
  state.trainingLoad.athleteToday = { date, sessions };
  state.trainingLoad.athleteHomeWeek.data = { days: [{ date, sessions }] };
  state.trainingLoad.rpeForm = emptyRpeForm({
    date,
    externalAssignmentId: "asg-9",
    source: "scheduled_external",
    sessionName: "National team camp",
    rpe: 6,
    durationMinutes: 45,
    note: "",
  });
  installFetchMock((call) => {
    if (call.url === "/api/training-load/external-assignments/asg-9/rpe") {
      return { status: 201, body: { feedback: { rpe: 6, durationMinutes: 45, srpe: 270, note: "", submittedAt: "2026-08-24T10:00:00Z" } } };
    }
    return { status: 404, body: {} };
  });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-rpe-submit" }), { renderTrainingLoad });
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, "/api/training-load/external-assignments/asg-9/rpe");
  assert.equal(fetchCalls[0].method, "POST");
  assert.deepEqual(Object.keys(fetchCalls[0].body).sort(), ["durationMinutes", "note", "rpe"], "never a client-computed sRPE, and never sessionId/externalAssignmentId in the body - identity is in the URL");
  assert.equal(state.trainingLoad.rpeForm.savedFeedback.srpe, 270);
  assert.deepEqual(state.trainingLoad.athleteToday.sessions.map(s => s.rated), [true, false]);
  assert.deepEqual(state.trainingLoad.athleteHomeWeek.data.days[0].sessions.map(s => s.rated), [true, false]);
  assert.equal(state.trainingLoad.rpeForm.saving, false);
});

test("Q6. a planned-source form (the default) still posts to the planned sessions endpoint, unaffected by the new branch", async () => {
  resetState();
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "sess-1", rpe: 5, durationMinutes: 30 });
  installFetchMock((call) => (call.url === "/api/training-load/sessions/sess-1/rpe" ? { status: 201, body: { feedback: { rpe: 5, durationMinutes: 30, srpe: 150, note: "", submittedAt: "" } } } : { status: 404, body: {} }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-rpe-submit" }), { renderTrainingLoad });
  assert.equal(fetchCalls[0].url, "/api/training-load/sessions/sess-1/rpe");
});

test("Q7. the 'Outside plan' tag renders in the Home card's single-session copy, the session list, and the RPE form header - and never for a planned session", () => {
  const plannedHtml = renderTrainingLoadHomeCardHtml({ date: "2026-08-24", sessions: [session({ sessionId: "sess-1" })] });
  assert.ok(!plannedHtml.includes("training-load-outside-plan-tag"));

  const listHtml = renderTrainingLoadSessionListHtml({
    sessions: [externalSession({ externalAssignmentId: "asg-9" }), session({ sessionId: "sess-1", rated: true, feedback: { rpe: 5, durationMinutes: 30, srpe: 150 } })],
  });
  const outsidePlanCount = (listHtml.match(/training-load-outside-plan-tag/g) || []).length;
  assert.equal(outsidePlanCount, 1, "only the external row gets the tag, whether rated or not");

  const formHtml = renderRpeFormHtml(emptyRpeForm({ externalAssignmentId: "asg-9", source: "scheduled_external", sessionName: "National team camp", rpe: 5, durationMinutes: 30 }));
  assert.ok(formHtml.includes("training-load-outside-plan-tag"));
  assert.ok(formHtml.includes("National team camp"));

  const plannedFormHtml = renderRpeFormHtml(emptyRpeForm({ sessionId: "sess-1", sessionName: "Tempo run", rpe: 5, durationMinutes: 30 }));
  assert.ok(!plannedFormHtml.includes("training-load-outside-plan-tag"));
});

test("Q8. the Home card click target uses the external assignment id, not a blank sessionId, when the single unrated session is outside-plan", () => {
  const html = renderTrainingLoadHomeCardHtml({ date: "2026-08-24", sessions: [externalSession({ externalAssignmentId: "asg-9" })] });
  assert.ok(html.includes('data-session-id="asg-9"'));
});

// ------------------------------------------------------------
// R. "New RPE session" form: real, per-schedule Notifications config -
// no longer a static, unconditional "athletes are notified" claim.
// ------------------------------------------------------------

test("R1. the Notifications section summary reflects the current on/off count, and expands to show all three switches plus the reminder offset", () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({ notificationsSectionOpen: true });
  const html = renderExternalScheduleFormHtml();
  assert.ok(html.includes("All on"), "all three defaults are enabled");
  assert.ok(html.includes("Notify when open") && html.includes("Remind incomplete") && html.includes("Final summary when it closes"));
  assert.ok(html.includes('data-action="training-load-notification-offset-input"'), "the reminder offset input must show while the reminder switch is on");
});

test("R2. collapsed by default, the summary still reflects a partial on/off mix", () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    notificationsSectionOpen: false,
    notificationRules: [
      { kind: "athlete_invitation", enabled: false, reminderOffsetMinutes: null },
      { kind: "athlete_reminder", enabled: true, reminderOffsetMinutes: 60 },
      { kind: "final_digest", enabled: true, reminderOffsetMinutes: null },
    ],
  });
  const html = renderExternalScheduleFormHtml();
  assert.ok(html.includes("2/3 on"));
  assert.ok(!html.includes('data-action="training-load-notification-offset-input"'), "collapsed - the individual switches/offset input must not render at all");
});

test("R3. toggling a notification switch flips only that kind's own enabled flag", async () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm();
  await handleTrainingLoadAction(fakeAction({ action: "training-load-notification-rule-toggle", kind: "athlete_invitation" }), { renderTrainingLoad });
  const form = state.trainingLoad.scheduleForm;
  assert.equal(form.notificationRules.find((r) => r.kind === "athlete_invitation").enabled, false);
  assert.equal(form.notificationRules.find((r) => r.kind === "athlete_reminder").enabled, true, "toggling one kind must never affect the others");
});

test("R4. changing the reminder offset input updates only the athlete_reminder rule's own offset, with no full re-render", async () => {
  resetState();
  renderCount = 0;
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm();
  await handleTrainingLoadAction(fakeAction({ action: "training-load-notification-offset-input" }, "15"), { renderTrainingLoad });
  const rule = state.trainingLoad.scheduleForm.notificationRules.find((r) => r.kind === "athlete_reminder");
  assert.equal(rule.reminderOffsetMinutes, 15);
  assert.equal(renderCount, 0);
});

test("R5. a schedule submit body includes the current notificationRules array, keyed by kind", async () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    eventName: "Camp", opensTime: "06:00", closesTime: "20:00", scheduleKind: "specific_dates", selectedDates: ["2026-08-24"],
    athleteIds: ["ath-1"],
  });
  state.trainingLoad.scheduleForm.notificationRules.find((r) => r.kind === "athlete_invitation").enabled = false;
  installFetchMock((call) => (call.method === "POST" && call.url === "/api/training-load/external-schedules" ? { status: 201, body: { schedules: [{ id: "sched-9" }] } } : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-schedule-submit" }), { renderTrainingLoad });
  const createCall = fetchCalls.find((c) => c.url === "/api/training-load/external-schedules");
  assert.ok(createCall, "expected the create request to have been sent");
  const rules = createCall.body.notificationRules;
  assert.equal(rules.find((r) => r.kind === "athlete_invitation").enabled, false);
  assert.equal(rules.find((r) => r.kind === "athlete_reminder").reminderOffsetMinutes, 60);
});

// ------------------------------------------------------------
// S. "Dates" mode is ONE logical schedule, and Edit no longer renders a
// calendar that LOOKS editable while the backend silently discards
// whatever it's clicked to (item 10 correction). Edit shows a read-only
// summary instead - a real, working end-date input for Daily is the one
// exception, since that's the one field PATCH genuinely applies.
// ------------------------------------------------------------

test("S1. creating a new schedule (not editing) is unaffected - the interactive Dates/Daily pills and click calendar still render", () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({ scheduleKind: "specific_dates", calendarOpen: true });
  const html = renderExternalScheduleFormHtml();
  assert.ok(html.includes('data-action="training-load-schedule-set-recurrence"'), "the Dates/Daily toggle must still render for a brand-new schedule");
  assert.ok(html.includes('data-action="training-load-calendar-day-click"'), "the real click calendar must still render for a brand-new schedule");
});

test("S2. editing an existing 'dates'-kind schedule shows a READ-ONLY list of its own fixed dates - no Dates/Daily toggle, no clickable calendar day, no remove-date chip", () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    editingScheduleId: "sched-dates-1",
    scheduleKind: "specific_dates",
    datesList: ["2026-09-01", "2026-09-05", "2026-09-10"],
  });
  const html = renderExternalScheduleFormHtml();
  assert.ok(!html.includes('data-action="training-load-schedule-set-recurrence"'), "no Dates/Daily toggle while editing - the kind is fixed");
  assert.ok(!html.includes('data-action="training-load-calendar-day-click"'), "no clickable calendar day while editing - dates can never be silently discarded again");
  assert.ok(!html.includes('data-action="training-load-calendar-remove-date"'), "no remove-date control either - fully read-only");
  assert.ok(html.includes("2026-09-01") && html.includes("2026-09-05") && html.includes("2026-09-10"), "every one of the schedule's own real dates must be shown");
  assert.ok(html.includes("Schedule again"), "must point the coach at the real path to pick new dates");
});

test("S3. editing an existing 'one_time' schedule shows its fixed single date as read-only text, not a clickable calendar", () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    editingScheduleId: "sched-onetime-1",
    scheduleKind: "one_time",
    startDate: "2026-09-03",
  });
  const html = renderExternalScheduleFormHtml();
  assert.ok(!html.includes('data-action="training-load-calendar-day-click"'));
  assert.ok(html.includes("2026-09-03") || /3 Sep/.test(html), "the fixed date must still be visible, just not editable");
});

test("S4. editing an existing 'recurring' (Daily) schedule shows a read-only start date PLUS a REAL, working end-date input - the one field PATCH genuinely applies", () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    editingScheduleId: "sched-daily-1",
    scheduleKind: "daily",
    startDate: "2026-09-01",
    endDate: "2026-09-14",
  });
  const html = renderExternalScheduleFormHtml();
  assert.ok(!html.includes('data-action="training-load-calendar-day-click"'), "no click calendar - the start date is fixed");
  assert.ok(html.includes('name="endDate"') && html.includes('type="date"'), "a real end-date input must render - this one genuinely saves");
  assert.ok(html.includes('value="2026-09-14"'));
});

test("S5. the submit button is never permanently disabled while editing a 'dates'-kind schedule, even though selectedDates stays empty in edit mode - and its label reads 'Save changes', never 'Schedule 0 dates'", () => {
  resetState();
  const form = emptyExternalScheduleForm({
    editingScheduleId: "sched-dates-1",
    scheduleKind: "specific_dates",
    eventName: "Camp",
    datesList: ["2026-09-01"],
  });
  assert.equal(form.selectedDates.length, 0, "sanity: edit mode never populates selectedDates");
  assert.equal(externalScheduleSubmitDisabled(form), false);
  assert.equal(externalScheduleSubmitLabel(form), "Save changes");
});

test("S6. opening Edit on a real 'dates'-kind schedule maps the API response into specific_dates UI mode with its own dates listed for read-only display", async () => {
  resetState();
  installFetchMock((call) => (call.url === "/api/training-load/external-schedules/sched-dates-1"
    ? { status: 200, body: { schedule: { id: "sched-dates-1", eventName: "Camp", scheduleKind: "dates", dates: ["2026-09-01", "2026-09-05"], startDate: "2026-09-01", endDate: "2026-09-05", opensTime: "00:00:00", closesTime: "23:59:00", timezone: "UTC" }, targets: [], notificationRules: [] } }
    : { status: 200, body: { clubs: [], teams: [], athletes: [] } }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-open-edit-external-schedule", scheduleId: "sched-dates-1" }), { renderTrainingLoad });
  const form = state.trainingLoad.scheduleForm;
  assert.equal(form.editingScheduleId, "sched-dates-1");
  assert.equal(form.scheduleKind, "specific_dates");
  assert.deepEqual(form.datesList, ["2026-09-01", "2026-09-05"]);
});

test("S7. opening Schedule again on a 'dates'-kind source starts with a BLANK date selection (a fresh pick is required), using the real interactive calendar - never pre-filled with the source's own dates", async () => {
  resetState();
  installFetchMock((call) => (call.url === "/api/training-load/external-schedules/sched-dates-1"
    ? { status: 200, body: { schedule: { id: "sched-dates-1", eventName: "Camp", scheduleKind: "dates", dates: ["2026-09-01", "2026-09-05"], startDate: "2026-09-01", endDate: "2026-09-05", opensTime: "00:00:00", closesTime: "23:59:00", timezone: "UTC" }, targets: [], notificationRules: [] } }
    : { status: 200, body: { clubs: [], teams: [], athletes: [] } }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-external-schedule-again", scheduleId: "sched-dates-1" }), { renderTrainingLoad });
  const form = state.trainingLoad.scheduleForm;
  assert.equal(form.scheduleAgainFromId, "sched-dates-1");
  assert.equal(form.scheduleKind, "specific_dates");
  assert.deepEqual(form.selectedDates, [], "never pre-filled with the original's own dates - a genuinely new pick is required");
  const html = renderExternalScheduleFormHtml();
  assert.ok(html.includes('data-action="training-load-calendar-day-click"'), "Schedule again is NOT edit mode - the real interactive calendar must render so new dates can actually be picked");
});

test("S8. submitting Schedule again for a 'dates'-kind source sends a `dates` array, never a bare startDate", async () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    scheduleAgainFromId: "sched-dates-1",
    scheduleKind: "specific_dates",
    selectedDates: ["2026-10-01", "2026-10-08"],
  });
  installFetchMock((call) => (call.url === "/api/training-load/external-schedules/sched-dates-1/schedule-again"
    ? { status: 201, body: { schedule: { id: "sched-dates-2" } } }
    : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-schedule-submit" }), { renderTrainingLoad });
  const call = fetchCalls.find((c) => c.url === "/api/training-load/external-schedules/sched-dates-1/schedule-again");
  assert.ok(call, "expected the schedule-again request to have been sent");
  assert.deepEqual(call.body.dates.slice().sort(), ["2026-10-01", "2026-10-08"]);
  assert.equal(call.body.startDate, undefined, "must never send a bare startDate for a dates-kind schedule-again");
});

test("S9. submitting a PATCH while editing a 'dates'-kind schedule never sends dates/startDate/scheduleKind - only genuinely-editable fields", async () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    editingScheduleId: "sched-dates-1",
    scheduleKind: "specific_dates",
    eventName: "Renamed camp",
    datesList: ["2026-09-01", "2026-09-05"],
  });
  installFetchMock((call) => (call.url === "/api/training-load/external-schedules/sched-dates-1" && call.method === "PATCH"
    ? { status: 200, body: { schedule: { id: "sched-dates-1" } } }
    : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-schedule-submit" }), { renderTrainingLoad });
  const call = fetchCalls.find((c) => c.url === "/api/training-load/external-schedules/sched-dates-1" && c.method === "PATCH");
  assert.ok(call, "expected the PATCH request to have been sent");
  assert.equal(call.body.dates, undefined);
  assert.equal(call.body.startDate, undefined);
  assert.equal(call.body.scheduleKind, undefined);
  assert.equal(call.body.eventName, "Renamed camp");
});

// ------------------------------------------------------------
// T. A real code read (not just the earlier item-by-item pass) found
// Schedule again's OWN remaining bug: the form showed name/type/times/
// note/timezone/targets/notifications as fully editable, but only ever
// SENT the new date(s) - every other change was silently discarded, and
// the recipient picker opened with nothing pre-checked even though the
// backend was about to copy the source's own targets underneath it.
// ------------------------------------------------------------

test("T1. opening Schedule again pre-loads the ORIGINAL schedule's own targets into the form - the recipient picker must show what's actually about to be copied, never a blank slate", async () => {
  resetState();
  installFetchMock((call) => (call.url === "/api/training-load/external-schedules/sched-1"
    ? {
      status: 200,
      body: {
        schedule: { id: "sched-1", eventName: "Camp", scheduleKind: "one_time", startDate: "2026-09-01", opensTime: "06:00:00", closesTime: "20:00:00", timezone: "UTC" },
        targets: [{ kind: "athlete", athleteId: "ath-1", name: "Ana Anić" }, { kind: "club", clubId: "club-1", name: "First Club" }],
        notificationRules: [],
      },
    }
    : { status: 200, body: { clubs: [], teams: [], athletes: [] } }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-external-schedule-again", scheduleId: "sched-1" }), { renderTrainingLoad });
  const form = state.trainingLoad.scheduleForm;
  assert.deepEqual(form.athleteIds, ["ath-1"]);
  assert.deepEqual(form.clubIds, ["club-1"]);
});

test("T2. submitting Schedule again sends the FULL current form body - a changed name/type/times/note/timezone/notifications all actually reach the new schedule, never just the new date", async () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    scheduleAgainFromId: "sched-1",
    scheduleKind: "one_time",
    startDate: "2026-10-01",
    eventName: "Renamed on schedule-again",
    eventType: "match",
    opensTime: "07:00",
    closesTime: "19:00",
    eventNote: "a brand new note",
    timezone: "Europe/Belgrade",
    athleteIds: ["ath-9"],
  });
  state.trainingLoad.scheduleForm.notificationRules.find((r) => r.kind === "athlete_invitation").enabled = false;
  installFetchMock((call) => (call.url === "/api/training-load/external-schedules/sched-1/schedule-again"
    ? { status: 201, body: { schedule: { id: "sched-2" } } }
    : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-schedule-submit" }), { renderTrainingLoad });
  const call = fetchCalls.find((c) => c.url === "/api/training-load/external-schedules/sched-1/schedule-again");
  assert.ok(call, "expected the schedule-again request to have been sent");
  assert.equal(call.body.eventName, "Renamed on schedule-again", "the changed name must actually be sent, not silently discarded");
  assert.equal(call.body.eventType, "match");
  assert.equal(call.body.opensTime, "07:00");
  assert.equal(call.body.closesTime, "19:00");
  assert.equal(call.body.eventNote, "a brand new note");
  assert.equal(call.body.timezone, "Europe/Belgrade");
  assert.deepEqual(call.body.targets, [{ kind: "athlete", id: "ath-9" }]);
  assert.equal(call.body.notificationRules.find((r) => r.kind === "athlete_invitation").enabled, false);
  assert.equal(call.body.startDate, "2026-10-01");
});

test("T3. editing an existing schedule and changing its fallback timezone actually sends the new value in the PATCH body - the Advanced settings timezone field is a real control", async () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    editingScheduleId: "sched-1",
    scheduleKind: "one_time",
    eventName: "Camp",
    timezone: "Asia/Tokyo",
  });
  installFetchMock((call) => (call.url === "/api/training-load/external-schedules/sched-1" && call.method === "PATCH"
    ? { status: 200, body: { schedule: { id: "sched-1" } } }
    : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-schedule-submit" }), { renderTrainingLoad });
  const call = fetchCalls.find((c) => c.url === "/api/training-load/external-schedules/sched-1" && c.method === "PATCH");
  assert.ok(call, "expected the PATCH request to have been sent");
  assert.equal(call.body.timezone, "Asia/Tokyo", "a changed fallback timezone must actually be sent to the backend, not silently dropped");
});

test("T4. the Dates/Daily toggle genuinely works while Schedule again is open (not just while creating) - clicking Daily switches the kind and keeps the real interactive calendar, never the read-only Edit summary", async () => {
  resetState();
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    scheduleAgainFromId: "sched-1",
    scheduleKind: "specific_dates",
    selectedDates: ["2026-09-01"],
  });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-schedule-set-recurrence", daily: "true" }), { renderTrainingLoad });
  const form = state.trainingLoad.scheduleForm;
  assert.equal(form.scheduleKind, "daily", "Schedule again must be free to switch kind, exactly like a real create");
  const html = renderExternalScheduleFormHtml();
  assert.ok(html.includes('data-action="training-load-calendar-day-click"'), "still the real interactive calendar - Schedule again is never treated as Edit's read-only mode");
});

// ------------------------------------------------------------
// U. Workspace-level master toggle for automatic planned-session RPE
// (Training Load -> Schedule, top of the tab).
// ------------------------------------------------------------

test("U1. the master toggle renders disabled and unchecked before the real value has loaded - never clickable against an unknown starting state", () => {
  resetState();
  const html = renderPlannedRpeMasterToggleHtml();
  assert.ok(html.includes("disabled"));
  assert.ok(!html.includes("is-on"));
  assert.ok(html.includes("Automatically collect RPE for planned sessions"));
  assert.ok(html.includes("Individual requests still work when automatic collection is off."));
});

test("U2. once loaded, the toggle reflects the real value and is clickable - ON shows is-on and no 'off' note, OFF shows neither is-on nor a checked switch but DOES show the off note", () => {
  resetState();
  state.trainingLoad.plannedRpeSetting = { enabled: true, enabledAt: "2026-08-20T00:00:00Z", loaded: true, loading: false, saving: false, error: "" };
  const onHtml = renderPlannedRpeMasterToggleHtml();
  assert.ok(onHtml.includes("is-on"));
  assert.ok(!onHtml.includes("disabled"));
  assert.ok(!onHtml.includes("Automatic planned RPE is off"));

  state.trainingLoad.plannedRpeSetting = { enabled: false, enabledAt: null, loaded: true, loading: false, saving: false, error: "" };
  const offHtml = renderPlannedRpeMasterToggleHtml();
  assert.ok(!offHtml.includes("is-on"));
  assert.ok(!offHtml.includes("disabled"));
  assert.ok(offHtml.includes("Automatic planned RPE is off"));
});

test("U3. switching the tab to Schedule loads the master-toggle setting alongside the weekly payload", async () => {
  resetState();
  installFetchMock((call) => (call.url === "/api/training-load/planned-rpe-setting"
    ? { status: 200, body: { enabled: true, enabledAt: "2026-08-20T00:00:00Z" } }
    : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-section", section: "schedule" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.plannedRpeSetting.enabled, true);
  assert.equal(state.trainingLoad.plannedRpeSetting.loaded, true);
});

test("U4. turning it OFF -> ON never asks for confirmation and saves immediately", async () => {
  resetState();
  state.trainingLoad.plannedRpeSetting = { enabled: false, enabledAt: null, loaded: true, loading: false, saving: false, error: "" };
  const originalConfirm = globalThis.window.confirm;
  let confirmCalled = false;
  globalThis.window.confirm = () => { confirmCalled = true; return true; };
  try {
    installFetchMock((call) => (call.url === "/api/training-load/planned-rpe-setting" && call.method === "PATCH"
      ? { status: 200, body: { enabled: true, enabledAt: "2026-08-31T00:00:00Z" } }
      : { status: 200, body: weekPayload("2026-08-24") }));
    await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-planned-rpe-master" }), { renderTrainingLoad });
    assert.equal(confirmCalled, false, "turning ON must never show a confirm dialog");
    assert.equal(state.trainingLoad.plannedRpeSetting.enabled, true);
    const patchCall = fetchCalls.find((c) => c.url === "/api/training-load/planned-rpe-setting" && c.method === "PATCH");
    assert.equal(patchCall.body.enabled, true);
  } finally {
    globalThis.window.confirm = originalConfirm;
  }
});

test("U5. turning it ON -> OFF shows a confirm dialog first - Cancel leaves the setting completely untouched and sends nothing", async () => {
  resetState();
  state.trainingLoad.plannedRpeSetting = { enabled: true, enabledAt: "2026-08-20T00:00:00Z", loaded: true, loading: false, saving: false, error: "" };
  const originalConfirm = globalThis.window.confirm;
  globalThis.window.confirm = () => false;
  try {
    installFetchMock(() => { throw new Error("must never fetch anything when the coach cancels"); });
    await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-planned-rpe-master" }), { renderTrainingLoad });
    assert.equal(state.trainingLoad.plannedRpeSetting.enabled, true, "Cancel must leave the value exactly as it was");
  } finally {
    globalThis.window.confirm = originalConfirm;
  }
});

test("U6. turning it ON -> OFF, then Confirm, actually saves and refreshes the visible rows", async () => {
  resetState();
  state.trainingLoad.section = "schedule";
  state.trainingLoad.plannedRpeSetting = { enabled: true, enabledAt: "2026-08-20T00:00:00Z", loaded: true, loading: false, saving: false, error: "" };
  const originalConfirm = globalThis.window.confirm;
  globalThis.window.confirm = () => true;
  try {
    installFetchMock((call) => (call.url === "/api/training-load/planned-rpe-setting" && call.method === "PATCH"
      ? { status: 200, body: { enabled: false, enabledAt: "2026-08-20T00:00:00Z" } }
      : { status: 200, body: weekPayload("2026-08-24") }));
    await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-planned-rpe-master" }), { renderTrainingLoad });
    assert.equal(state.trainingLoad.plannedRpeSetting.enabled, false);
    assert.equal(state.trainingLoad.plannedRpeSetting.saving, false);
    const weeklyRefetch = fetchCalls.find((c) => c.url.startsWith("/api/training-load/weekly"));
    assert.ok(weeklyRefetch, "the currently-visible rows must be refetched so their own status pills reflect the new state immediately");
  } finally {
    globalThis.window.confirm = originalConfirm;
  }
});

test("U7. clicking the toggle while a save is already in flight, or before the real value has loaded, is a safe no-op - never a double save, never a save against an unknown starting value", async () => {
  resetState();
  state.trainingLoad.plannedRpeSetting = { enabled: false, enabledAt: null, loaded: false, loading: false, saving: false, error: "" };
  installFetchMock(() => { throw new Error("must never fetch while not yet loaded"); });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-planned-rpe-master" }), { renderTrainingLoad });

  state.trainingLoad.plannedRpeSetting = { enabled: false, enabledAt: null, loaded: true, loading: false, saving: true, error: "" };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-planned-rpe-master" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.plannedRpeSetting.enabled, false, "neither click must have changed anything");
});

test("U8. a workspace switch immediately drops the OLD workspace's own value, and a still-in-flight GET for it is dropped as stale rather than overwriting the new one", async () => {
  resetState();
  state.trainingLoad.plannedRpeSetting = { enabled: true, enabledAt: "2026-08-20T00:00:00Z", loaded: true, loading: false, saving: false, error: "" };
  const deferreds = installDeferredFetchMock();
  const inFlight = loadPlannedRpeSetting();
  assert.equal(deferreds.length, 1);
  resetTrainingLoadForWorkspaceChange();
  assert.equal(state.trainingLoad.plannedRpeSetting.loaded, false, "the old workspace's own value must be dropped THE INSTANT the switch happens, not just once the new fetch lands");
  deferreds[0].resolve({ status: 200, body: { enabled: true, enabledAt: "2026-08-01T00:00:00Z" } });
  await inFlight;
  assert.equal(state.trainingLoad.plannedRpeSetting.loaded, false, "the stale in-flight response (for the OLD workspace) must never overwrite the just-reset state");
});

test("U9. an individual planned session row shows a distinct 'Workspace automatic RPE off' status, never a plain 'Not rated' that would look like a real pending request, while the master switch is off", () => {
  resetState();
  state.trainingLoad.weekly.schedule.data = weekPayload("2026-08-24", {
    "2026-08-24": [session({ workspacePlannedRpeEnabled: false, actionable: false })],
  });
  const html = renderTrainingLoadScheduleHtml();
  assert.ok(html.includes("Workspace automatic RPE off"));
  assert.ok(!html.includes(">Not rated<"));
});

test("U10 (relocated to Schedule). the rated/planned denominator excludes an unrated session while the master switch is off, and includes it again once effectively on", () => {
  resetState();
  const offPayload = weekPayload("2026-08-24", {
    "2026-08-24": [session({ workspacePlannedRpeEnabled: false, actionable: false })],
  });
  state.trainingLoad.weekly.schedule.data = offPayload;
  const offHtml = renderTrainingLoadScheduleHtml();
  assert.ok(!offHtml.includes("sessions rated this week"), "an unrated, non-actionable (master off) session must never count toward the denominator - 0/0 renders nothing at all");

  state.trainingLoad.weekly.schedule.data = weekPayload("2026-08-24", {
    "2026-08-24": [session({ workspacePlannedRpeEnabled: true, actionable: true })],
  });
  const onHtml = renderTrainingLoadScheduleHtml();
  assert.ok(onHtml.includes("0/1"), "the same still-unrated session must count once the master switch is effectively on");
});

// ------------------------------------------------------------
// V. Unresolved-plan RPE ownership resolution (correction round 2) -
// Training Load -> Schedule shows a distinct "RPE workspace not
// assigned" status for a plan the backfill couldn't attribute, a per-
// plan "Use current workspace for RPE" action, and a confirmed bulk
// action for every currently-visible unresolved plan - see routes/
// trainingLoad.js's own POST /plans/resolve-rpe-ownership.
// ------------------------------------------------------------

test("V1. an unresolved plan's session THIS ACCOUNT CAN resolve shows a distinct 'RPE workspace not assigned' status and an active resolve button - never conflated with a plain workspace-switch-off row", () => {
  resetState();
  state.trainingLoad.plannedRpeSetting = { enabled: true, enabledAt: "2026-08-20T00:00:00Z", loaded: true, loading: false, saving: false, error: "" };
  state.trainingLoad.weekly.schedule.data = weekPayload("2026-08-24", {
    "2026-08-24": [session({ planId: "plan-unresolved-1", workspacePlannedRpeEnabled: false, actionable: false, ownershipUnresolved: true, canResolveOwnership: true })],
  });
  const html = renderTrainingLoadScheduleHtml();
  assert.ok(html.includes("RPE workspace not assigned"));
  assert.ok(!html.includes("Automatic RPE off"), "the unresolved reason must never be shown as a plain workspace-off row");
  assert.ok(html.includes("Use current workspace for RPE"));
  assert.ok(html.includes('data-action="training-load-resolve-plan-ownership"'));
  assert.ok(html.includes('data-plan-id="plan-unresolved-1"'));
  assert.ok(!html.includes("Ask the plan creator or administrator"));
});

test("V1b. an unresolved plan's session this account CANNOT resolve (canResolveOwnership: false) stays clearly marked but shows no active button - never lets a non-creator/non-admin account attempt to claim it", () => {
  resetState();
  state.trainingLoad.plannedRpeSetting = { enabled: true, enabledAt: "2026-08-20T00:00:00Z", loaded: true, loading: false, saving: false, error: "" };
  state.trainingLoad.weekly.schedule.data = weekPayload("2026-08-24", {
    "2026-08-24": [session({ planId: "plan-unresolved-2", workspacePlannedRpeEnabled: false, actionable: false, ownershipUnresolved: true, canResolveOwnership: false })],
  });
  const html = renderTrainingLoadScheduleHtml();
  assert.ok(html.includes("RPE workspace not assigned"), "still clearly marked as unresolved");
  assert.ok(html.includes("Ask the plan creator or administrator to assign its RPE workspace"));
  assert.ok(!html.includes("Use current workspace for RPE"), "no active resolve control when this account isn't authorized to use it");
  assert.ok(!html.includes('data-action="training-load-resolve-plan-ownership"'));
});

test("V2. clicking 'Use current workspace for RPE' resolves exactly that one plan and reloads the weekly view", async () => {
  resetState();
  state.trainingLoad.section = "schedule";
  installFetchMock((call) => (call.url === "/api/training-load/plans/resolve-rpe-ownership" && call.method === "POST"
    ? { status: 200, body: { resolvedPlanIds: ["plan-unresolved-1"], alreadyMatchingPlanIds: [] } }
    : { status: 200, body: weekPayload("2026-08-24") }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-resolve-plan-ownership", planId: "plan-unresolved-1" }), { renderTrainingLoad });
  const resolveCall = fetchCalls.find((c) => c.url === "/api/training-load/plans/resolve-rpe-ownership");
  assert.ok(resolveCall, "must call the resolve endpoint");
  assert.deepEqual(resolveCall.body.planIds, ["plan-unresolved-1"]);
  assert.equal(state.trainingLoad.resolvingOwnership, false);
  const weeklyRefetch = fetchCalls.find((c) => c.url.startsWith("/api/training-load/weekly"));
  assert.ok(weeklyRefetch, "the weekly view must reload immediately after a successful resolution");
});

test("V3. the master toggle shows a bulk-resolve banner only while ON and only when the currently-loaded week has visible unresolved plans, deduplicated across sessions sharing one plan", () => {
  resetState();
  state.trainingLoad.plannedRpeSetting = { enabled: true, enabledAt: "2026-08-20T00:00:00Z", loaded: true, loading: false, saving: false, error: "" };
  state.trainingLoad.weekly.schedule.data = weekPayload("2026-08-24", {
    "2026-08-24": [
      session({ sessionId: "sess-a", planId: "plan-unresolved-1", ownershipUnresolved: true, canResolveOwnership: true }),
      session({ sessionId: "sess-b", planId: "plan-unresolved-1", ownershipUnresolved: true, canResolveOwnership: true }),
    ],
    "2026-08-25": [session({ sessionId: "sess-c", planId: "plan-unresolved-2", ownershipUnresolved: true, canResolveOwnership: true })],
  });
  const onHtml = renderPlannedRpeMasterToggleHtml();
  assert.ok(onHtml.includes("2 plans"), "two DISTINCT plan ids across three sessions must be counted once each, never once per session");
  assert.ok(onHtml.includes('data-action="training-load-resolve-all-unresolved"'));

  // OFF: never shows the banner - a switch that's already off has nothing
  // for the bulk action to usefully do, and would be a confusing, un-
  // actionable distraction alongside the "Automatic planned RPE is off" note.
  state.trainingLoad.plannedRpeSetting = { enabled: false, enabledAt: null, loaded: true, loading: false, saving: false, error: "" };
  const offHtml = renderPlannedRpeMasterToggleHtml();
  assert.ok(!offHtml.includes("training-load-resolve-all-unresolved"));

  // ON but nothing unresolved in view - no banner either.
  state.trainingLoad.plannedRpeSetting = { enabled: true, enabledAt: "2026-08-20T00:00:00Z", loaded: true, loading: false, saving: false, error: "" };
  state.trainingLoad.weekly.schedule.data = weekPayload("2026-08-24", {
    "2026-08-24": [session({ sessionId: "sess-d" })],
  });
  const cleanHtml = renderPlannedRpeMasterToggleHtml();
  assert.ok(!cleanHtml.includes("training-load-resolve-all-unresolved"));
});

test("V3b. the bulk-resolve list and count include ONLY plans this account can actually resolve - a visible unresolved plan with canResolveOwnership: false is never silently swept into the bulk action", () => {
  resetState();
  state.trainingLoad.plannedRpeSetting = { enabled: true, enabledAt: "2026-08-20T00:00:00Z", loaded: true, loading: false, saving: false, error: "" };
  state.trainingLoad.weekly.schedule.data = weekPayload("2026-08-24", {
    "2026-08-24": [
      session({ sessionId: "sess-mine", planId: "plan-mine", ownershipUnresolved: true, canResolveOwnership: true }),
      session({ sessionId: "sess-someone-elses", planId: "plan-someone-elses", ownershipUnresolved: true, canResolveOwnership: false }),
    ],
  });
  const html = renderPlannedRpeMasterToggleHtml();
  assert.ok(html.includes("1 plan"), "only the ONE resolvable plan is counted, never both visible unresolved plans");
  const button = /data-plan-ids="([^"]*)"/.exec(html);
  assert.ok(button, "the bulk button must still render for the one resolvable plan");
  assert.deepEqual(button[1].split(",").filter(Boolean), ["plan-mine"], "the bulk action's own planIds list must never include a plan this account can't resolve");
});

test("V4. the bulk resolve action shows a confirm dialog first - Cancel sends nothing", async () => {
  resetState();
  const originalConfirm = globalThis.window.confirm;
  globalThis.window.confirm = () => false;
  try {
    installFetchMock(() => { throw new Error("must never fetch anything when the coach cancels"); });
    await handleTrainingLoadAction(fakeAction({ action: "training-load-resolve-all-unresolved", planIds: "plan-1,plan-2" }), { renderTrainingLoad });
    assert.equal(state.trainingLoad.resolvingOwnership, false);
  } finally {
    globalThis.window.confirm = originalConfirm;
  }
});

test("V5. the bulk resolve action, once confirmed, sends every distinct visible unresolved planId and reloads the weekly view on success", async () => {
  resetState();
  state.trainingLoad.section = "schedule";
  const originalConfirm = globalThis.window.confirm;
  globalThis.window.confirm = () => true;
  try {
    installFetchMock((call) => (call.url === "/api/training-load/plans/resolve-rpe-ownership" && call.method === "POST"
      ? { status: 200, body: { resolvedPlanIds: ["plan-1", "plan-2"], alreadyMatchingPlanIds: [] } }
      : { status: 200, body: weekPayload("2026-08-24") }));
    await handleTrainingLoadAction(fakeAction({ action: "training-load-resolve-all-unresolved", planIds: "plan-1,plan-2" }), { renderTrainingLoad });
    const resolveCall = fetchCalls.find((c) => c.url === "/api/training-load/plans/resolve-rpe-ownership");
    assert.deepEqual(resolveCall.body.planIds, ["plan-1", "plan-2"]);
    const weeklyRefetch = fetchCalls.find((c) => c.url.startsWith("/api/training-load/weekly"));
    assert.ok(weeklyRefetch, "the weekly view must reload immediately so every resolved row updates");
  } finally {
    globalThis.window.confirm = originalConfirm;
  }
});

test("V6. a resolve request already in flight makes a second click a safe no-op, and a rejected request surfaces an error without disturbing the rest of the view", async () => {
  resetState();
  state.trainingLoad.resolvingOwnership = true;
  installFetchMock(() => { throw new Error("must never fetch while a resolve is already in flight"); });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-resolve-plan-ownership", planId: "plan-1" }), { renderTrainingLoad });
  assert.equal(fetchCalls.length, 0);

  state.trainingLoad.resolvingOwnership = false;
  installFetchMock(() => ({ status: 409, body: { error: "Plan plan-1 is already assigned to a different workspace." } }));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-resolve-plan-ownership", planId: "plan-1" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.resolvingOwnership, false);
  assert.ok(state.trainingLoad.resolveOwnershipError.includes("already assigned"));
});

// ------------------------------------------------------------
// W. Correction round 2: complete invalidation after mutations that affect
// MULTIPLE cached weeks/filters (not just the one currently open), the
// RPE-submit-via-Home cache gap, and the stale-response-repopulates-cache
// race (view-cache.test.mjs covers the primitive itself directly; these
// prove the SAME race is actually closed end-to-end through this module's
// own real mutation handlers).
// ------------------------------------------------------------

test("W1. the master toggle's wide invalidation drops EVERY cached section/week - a DIFFERENT, already-cached section/week must re-fetch afterward too, not just the one the toggle itself was clicked from", async () => {
  resetState();
  let weeklyCalls = 0;
  installFetchMock((call) => {
    if (call.url === "/api/training-load/planned-rpe-setting") {
      return call.method === "PATCH" ? { status: 200, body: { enabled: true, enabledAt: "2026-08-24T00:00:00Z" } } : { status: 200, body: { enabled: false, enabledAt: null } };
    }
    weeklyCalls += 1;
    return { status: 200, body: weekPayload(call.url.includes("weekStart=2026-08-31") ? "2026-08-31" : "2026-08-24") };
  });

  // Today (week 08-24) and Schedule (a DIFFERENT week, 08-31) are both
  // genuinely cached before the toggle is ever touched.
  state.trainingLoad.weekly.today.weekStart = "2026-08-24";
  await loadTrainingLoadWeekly("today");
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-31";
  await loadTrainingLoadWeekly("schedule");
  assert.equal(weeklyCalls, 2, "sanity: two distinct weeks, two real fetches");

  // The toggle is saved while Schedule (08-31) is the current section.
  state.trainingLoad.section = "schedule";
  state.trainingLoad.plannedRpeSetting = { enabled: false, enabledAt: null, loaded: true, loading: false, saving: false, error: "" };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-planned-rpe-master" }), { renderTrainingLoad });
  const callsAfterToggle = weeklyCalls; // includes Schedule's own post-toggle reload

  // Today's own DIFFERENT week/section must ALSO have been dropped by the
  // wide invalidation - re-entering it must re-fetch, never read the
  // stale pre-toggle cached payload (the actual assertion the user asked
  // for: check what the NEXT section reads from the shared cache, not
  // just the current nav's own state).
  await loadTrainingLoadWeekly("today");
  assert.equal(weeklyCalls, callsAfterToggle + 1, "Today's own already-cached (different) week must require a genuinely fresh fetch after the wide invalidation");
});

test("W2. resolving plan ownership (single or bulk) also drops EVERY cached section/week, not just the currently-open one", async () => {
  resetState();
  let weeklyCalls = 0;
  installFetchMock((call) => {
    if (call.url === "/api/training-load/plans/resolve-rpe-ownership") return { status: 200, body: { resolvedPlanIds: ["plan-1"], alreadyMatchingPlanIds: [] } };
    weeklyCalls += 1;
    return { status: 200, body: weekPayload(call.url.includes("weekStart=2026-08-31") ? "2026-08-31" : "2026-08-24") };
  });

  state.trainingLoad.weekly.results.weekStart = "2026-08-24";
  await loadTrainingLoadWeekly("results");
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-31";
  await loadTrainingLoadWeekly("schedule");
  assert.equal(weeklyCalls, 2);

  state.trainingLoad.section = "schedule";
  await handleTrainingLoadAction(fakeAction({ action: "training-load-resolve-plan-ownership", planId: "plan-1" }), { renderTrainingLoad });
  const callsAfterResolve = weeklyCalls;

  await loadTrainingLoadWeekly("results");
  assert.equal(weeklyCalls, callsAfterResolve + 1, "Results' own already-cached (different) week must require a fresh fetch after ownership resolution's wide invalidation");
});

test("W3. pausing/resuming/cancelling an external schedule invalidates the weekly cache too, not just the schedule detail overlay - a previously-cached week must re-fetch afterward", async () => {
  resetState();
  let weeklyCalls = 0;
  installFetchMock((call) => {
    if (/\/external-schedules\/[^/]+\/(pause|resume|cancel)$/.test(call.url)) return { status: 200, body: {} };
    if (/\/external-schedules\/[^/]+$/.test(call.url)) return { status: 200, body: { schedule: { id: "sched-1", status: "paused" }, targets: [], notificationRules: [] } };
    weeklyCalls += 1;
    return { status: 200, body: weekPayload("2026-08-24") };
  });
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-24";
  await loadTrainingLoadWeekly("schedule");
  assert.equal(weeklyCalls, 1);
  state.trainingLoad.section = "schedule";

  await handleTrainingLoadAction(fakeAction({ action: "training-load-set-external-schedule-status", scheduleId: "sched-1", status: "pause" }), { renderTrainingLoad });

  assert.equal(weeklyCalls, 2, "a schedule status change must trigger a real weekly re-fetch, not just refresh the detail overlay - this used to touch the weekly cache not at all");
});

test("W4. creating/editing an external schedule invalidates EVERY cached week, not just the section it was submitted from - a recurring/multi-date schedule can affect weeks the coach never had open", async () => {
  resetState();
  let weeklyCalls = 0;
  installFetchMock((call) => {
    if (call.url === "/api/training-load/external-schedules" && call.method === "POST") return { status: 201, body: { id: "sched-new" } };
    weeklyCalls += 1;
    return { status: 200, body: weekPayload(call.url.includes("weekStart=2026-09-07") ? "2026-09-07" : "2026-08-24") };
  });
  state.trainingLoad.weekly.today.weekStart = "2026-08-24";
  await loadTrainingLoadWeekly("today");
  state.trainingLoad.weekly.results.weekStart = "2026-09-07";
  await loadTrainingLoadWeekly("results");
  assert.equal(weeklyCalls, 2);

  state.trainingLoad.section = "today";
  state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
    eventName: "National camp",
    scheduleKind: "daily",
    startDate: "2026-08-24",
    endDate: "2026-09-14",
    opensTime: "08:00",
    closesTime: "20:00",
    timezone: "UTC",
  });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-schedule-submit" }), { renderTrainingLoad });
  const callsAfterSubmit = weeklyCalls;

  await loadTrainingLoadWeekly("results");
  assert.equal(weeklyCalls, callsAfterSubmit + 1, "Results' own already-cached, far-future week must re-fetch too - a recurring schedule can materialize occurrences there");
});

test("W5. submitting RPE via Home (the weekly overlay CLOSED the whole time) still drops the athlete weekly cache - a LATER open must re-fetch, never show a stale pre-submit payload from cache", async () => {
  resetState();
  let weeklyCalls = 0;
  installFetchMock((call) => {
    if (call.url === "/api/training-load/sessions/sess-1/rpe" && call.method === "POST") return { status: 201, body: { feedback: { rpe: 6, durationMinutes: 30, srpe: 180, note: "", submittedAt: "2026-08-24T10:00:00Z" } } };
    if (call.url === "/api/training-load/athlete/today") return { status: 200, body: { date: "2026-08-24", sessions: [] } };
    weeklyCalls += 1;
    return { status: 200, body: weekPayload("2026-08-24") };
  });

  // A normal earlier open+close, populating the athlete weekly cache.
  state.trainingLoad.athleteWeekly.weekStart = "2026-08-24";
  await loadTrainingLoadAthleteWeekly();
  assert.equal(weeklyCalls, 1);
  assert.equal(state.trainingLoad.athleteWeeklyOpen, false, "sanity: the overlay is closed for the rest of this test");

  // A Home-card submit while the overlay is CLOSED the whole time - date
  // is the session's own real date (see openRpeFormForSessionId), the
  // thing correctTrainingLoadAthleteWeeklyMutationContext now keys off,
  // never the overlay's own (currently unset/irrelevant) weekStart.
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "sess-1", rpe: 6, durationMinutes: 30, date: "2026-08-24" });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-rpe-submit" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-close-rpe-form" }), { renderTrainingLoad });
  assert.equal(state.trainingLoad.athleteWeeklyOpen, false, "sanity: still closed - close-rpe-form must not have opened it");

  // A later open (same week, well within the cache's own TTL) must be a
  // genuinely fresh fetch, never the pre-submit cached payload.
  await loadTrainingLoadAthleteWeekly();
  assert.equal(weeklyCalls, 2, "the athlete weekly cache must have been dropped at submit time even though the overlay stayed closed - a later open must re-fetch, not read stale cache");
});

test("W6. the stale-response race, reproduced through this module's own real loadTrainingLoadWeekly: a late-resolving response (A, fetched before a mutation) must never overwrite a fresher response (B) already in the shared cache - a DIFFERENT section reading the same week afterward must see B's fresh data, never A's stale one", async () => {
  resetState();
  const deferreds = installDeferredFetchMock();
  state.trainingLoad.weekly.today.weekStart = "2026-08-24";

  // A: Today's own first load for this week, still in flight.
  const pendingA = loadTrainingLoadWeekly("today");
  await Promise.resolve();
  const aCall = deferreds[deferreds.length - 1];
  assert.ok(aCall.call.url.startsWith("/api/training-load/weekly"));

  // The mutation: a session RPE toggle invalidates this exact (week,
  // filter) context and starts a fresh reload (B) - same section, same
  // week, mirroring training-load-toggle-session-rpe's own real
  // invalidate-then-reload sequence.
  const togglePromise = handleTrainingLoadAction(
    fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "true" }),
    { renderTrainingLoad },
  );
  await Promise.resolve();
  const toggleCall = deferreds.find((d) => d.call.url.includes("/rpe-enabled"));
  assert.ok(toggleCall, "the toggle's own PATCH must be in flight");
  toggleCall.resolve({ status: 200, body: {} });
  // A real macrotask tick (not just a microtask hop) - the toggle
  // handler's own await chain (toggleSessionRpeEnabled's fetch/json
  // parsing, then invalidate, then loadTrainingLoadWeekly's own fetch
  // call) crosses more microtask boundaries than a fixed number of
  // Promise.resolve() hops can reliably wait out.
  await new Promise((r) => setTimeout(r, 0));
  const bCall = deferreds[deferreds.length - 1];
  assert.ok(bCall.call.url.startsWith("/api/training-load/weekly") && bCall !== aCall, "the toggle's own reload (B) must be a genuinely SEPARATE weekly fetch for the same week, not a reuse of A's now-orphaned in-flight promise");

  // B resolves first with the genuinely fresh, post-toggle payload.
  bCall.resolve({ status: 200, body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "sess-1", rated: false, rpeEnabled: false })] }) });
  await togglePromise;

  // A finally resolves LAST, with stale pre-toggle data.
  aCall.resolve({ status: 200, body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "sess-1", rated: false, rpeEnabled: true })] }) });
  await pendingA;

  // A DIFFERENT section (Schedule), reading the SAME week fresh from the
  // shared cache, must see B's fresh result - never A's stale one.
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-24";
  await loadTrainingLoadWeekly("schedule");
  const scheduleSession = state.trainingLoad.weekly.schedule.data?.days.find((d) => d.date === "2026-08-24")?.sessions.find((s) => s.sessionId === "sess-1");
  assert.ok(scheduleSession, "Schedule must read the same shared week");
  assert.equal(scheduleSession.rpeEnabled, false, "Schedule must see B's fresh post-toggle state read from the shared cache - A's later, stale write must never have clobbered it");
});

test("W7. a week-nav click WHILE a session RPE toggle is still in flight must never change which week the toggle's own invalidation targets - the ORIGINAL (captured) week must still be correctly dropped, even though the coach has since navigated away from it", async () => {
  resetState();
  const deferreds = installDeferredFetchMock();
  state.trainingLoad.section = "schedule";
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-24";
  state.trainingLoad.weekly.schedule.selectedDate = "2026-08-24";

  const togglePromise = handleTrainingLoadAction(
    fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "true" }),
    { renderTrainingLoad },
  );
  await Promise.resolve();
  const toggleCall = deferreds.find((d) => d.call.url.includes("/rpe-enabled"));
  assert.ok(toggleCall, "the toggle's own PATCH must be in flight");

  // WHILE the toggle is still in flight, the coach navigates Schedule to
  // the NEXT week and that navigation's own fetch completes first. The
  // week-nav handler itself awaits its own fetch internally, so its
  // promise must not be awaited until AFTER that fetch is resolved below -
  // otherwise this deadlocks on its own unresolved request.
  const weekNavPromise = handleTrainingLoadAction(fakeAction({ action: "training-load-weekly-next-week", section: "schedule" }), { renderTrainingLoad });
  await Promise.resolve();
  const weekNavCall = deferreds.find((d) => d.call.url.startsWith("/api/training-load/weekly") && d !== toggleCall);
  assert.ok(weekNavCall, "the week-nav's own weekly fetch must have started");
  weekNavCall.resolve({ status: 200, body: weekPayload("2026-08-31") });
  await weekNavPromise;
  assert.equal(state.trainingLoad.weekly.schedule.weekStart, "2026-08-31", "sanity: the section really has moved to the next week already");

  // The toggle's own PATCH finally resolves, last. Its own internal reload
  // (for whichever week is CURRENTLY showing) must be resolved too before
  // this can be awaited - drained via a tick below, then resolved, THEN
  // this promise is awaited.
  toggleCall.resolve({ status: 200, body: {} });
  await new Promise((r) => setTimeout(r, 0));
  const strayReloadBeforeAwait = deferreds.find((d) => d.call.url.startsWith("/api/training-load/weekly") && d !== toggleCall && d !== weekNavCall);
  if (strayReloadBeforeAwait) strayReloadBeforeAwait.resolve({ status: 200, body: weekPayload("2026-08-31") });
  await togglePromise;

  // The ORIGINAL week (2026-08-24, captured before the toggle's own
  // request was even sent) must have been invalidated - returning to it
  // now must be a genuinely fresh fetch, never a stale pre-toggle cache
  // hit. If invalidation had instead used the CURRENT (post-navigation)
  // week (a bug this test guards against), 2026-08-24's own entry would
  // never have been touched at all and this would read from a cache
  // that was never even populated in the first place in this test run -
  // so this also proves invalidation actually reached the RIGHT key.
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-24";
  const returnPromise = loadTrainingLoadWeekly("schedule");
  await Promise.resolve();
  const returnCall = deferreds.find((d) => d.call.url.includes("weekStart=2026-08-24") && d.call.url.startsWith("/api/training-load/weekly"));
  assert.ok(returnCall, "returning to the original week must issue a real fetch - its cache entry must have been invalidated using the CAPTURED context, not the since-changed current one");
  returnCall.resolve({ status: 200, body: weekPayload("2026-08-24") });
  await returnPromise;
});

test("W8. a filter change WHILE a session RPE toggle is still in flight must never change which filter context the toggle's own invalidation targets - the ORIGINAL (captured) filter must still be correctly dropped", async () => {
  resetState();
  const deferreds = installDeferredFetchMock();
  state.trainingLoad.section = "schedule";
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-24";
  state.trainingLoad.weekly.schedule.selectedDate = "2026-08-24";

  const togglePromise = handleTrainingLoadAction(
    fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "true" }),
    { renderTrainingLoad },
  );
  await Promise.resolve();
  const toggleCall = deferreds.find((d) => d.call.url.includes("/rpe-enabled"));
  assert.ok(toggleCall, "the toggle's own PATCH must be in flight");
  const filterQueryAtCapture = ""; // no filter applied at the moment the toggle was sent

  // WHILE the toggle is still in flight, the coach opens the filter and
  // confirms a new athlete filter - a genuinely different context key.
  state.trainingLoad.orgPickerData = { clubs: [], teams: [], athletes: [{ id: "ath-9", name: "Ana", athlete_id: "9" }] };
  state.trainingLoad.filter.athleteIds = ["ath-9"];
  const confirmPromise = handleTrainingLoadAction(fakeAction({ action: "training-load-filter-confirm" }), { renderTrainingLoad });
  await Promise.resolve();
  const filterFetchCall = deferreds.find((d) => d.call.url.startsWith("/api/training-load/weekly") && d.call.url.includes("athleteIds=ath-9"));
  assert.ok(filterFetchCall, "the filter confirm's own re-fetch (under the NEW filter) must have started");
  filterFetchCall.resolve({ status: 200, body: weekPayload("2026-08-24") });
  await confirmPromise;

  // The toggle's own PATCH finally resolves, last - well after the filter
  // changed out from under it. Its own post-toggle reload targets
  // whatever filter is CURRENT (ath-9) - and since invalidate now drops
  // EVERY filter variant of the captured week (gap 1's own fix), that
  // includes the ath-9 entry filterFetchCall just wrote, so this reload
  // is a genuinely NEW fetch, not a cache hit - it must be resolved
  // BEFORE togglePromise is awaited, or this deadlocks on its own
  // unresolved request (same pattern as W7/W9 above).
  toggleCall.resolve({ status: 200, body: {} });
  await new Promise((r) => setTimeout(r, 0));
  const strayReload = deferreds.find((d) => d.call.url.startsWith("/api/training-load/weekly") && d.call.url.includes("athleteIds=ath-9") && d !== filterFetchCall);
  if (strayReload) strayReload.resolve({ status: 200, body: weekPayload("2026-08-24") });
  await togglePromise;

  // The ORIGINAL (no-filter) context, captured before the toggle's own
  // request was sent, must have been invalidated - clearing the filter
  // back and returning to that context must be a genuinely fresh fetch.
  state.trainingLoad.filter.athleteIds = [];
  const returnPromise = loadTrainingLoadWeekly("schedule");
  await Promise.resolve();
  const returnCall = deferreds.find((d) => d.call.url === `/api/training-load/weekly?weekStart=2026-08-24`);
  assert.ok(returnCall, "returning to the ORIGINAL (no-filter) context must issue a real fetch - it must have been invalidated using the CAPTURED filter, not the since-changed current one");
  returnCall.resolve({ status: 200, body: weekPayload("2026-08-24") });
  await returnPromise;
  void filterQueryAtCapture;
});

test("W9. a workspace switch WHILE a session RPE toggle is still in flight never crashes, and never resurrects the OLD workspace's cached data once the switch has cleared it", async () => {
  resetState();
  const deferreds = installDeferredFetchMock();
  state.trainingLoad.section = "schedule";
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-24";
  state.trainingLoad.weekly.schedule.selectedDate = "2026-08-24";

  const togglePromise = handleTrainingLoadAction(
    fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "true" }),
    { renderTrainingLoad },
  );
  await Promise.resolve();
  const toggleCall = deferreds.find((d) => d.call.url.includes("/rpe-enabled"));
  assert.ok(toggleCall, "the toggle's own PATCH must be in flight");

  // A full workspace switch happens WHILE the toggle is still pending.
  state.currentUser = { id: "coach-1", activeWorkspace: { type: "club", scopeId: "club-2" } };
  resetTrainingLoadForWorkspaceChange();
  assert.equal(state.trainingLoad.weekly.schedule.data, null, "sanity: the switch already cleared the old workspace's own visible data");

  // The toggle's PATCH (for the OLD workspace's own session) finally
  // resolves, last - this must not throw, and must not silently write the
  // old workspace's data back into the now-current (new workspace's) nav
  // slot. The internal reload's own fetch (if any) must be resolved
  // BEFORE togglePromise is awaited - it depends on that response.
  await assert.doesNotReject(async () => {
    toggleCall.resolve({ status: 200, body: {} });
    await new Promise((r) => setTimeout(r, 0));
    const strayReload = deferreds.find((d) => d.call.url.startsWith("/api/training-load/weekly") && d !== toggleCall);
    if (strayReload) strayReload.resolve({ status: 200, body: weekPayload("2026-08-24") });
    await togglePromise;
  }, "a workspace switch racing a mutation's own in-flight request must never throw");
});

// ------------------------------------------------------------
// X. Correction round 3: four named gaps, verified by actually populating
// the relevant cache entries before the mutation and then checking real
// CONTENT/status afterward - not just how many fetches fired.
// ------------------------------------------------------------

test("X1. gap 1: a per-session toggle invalidates EVERY cached filter variant of its own week - re-selecting a DIFFERENT, already-cached filter afterward shows the real post-toggle status via a genuine fetch, never the stale pre-toggle value from cache", async () => {
  resetState();
  let weeklyCalls = 0;
  const serverRpeEnabled = { current: true };
  installFetchMock((call) => {
    if (call.url.includes("/rpe-enabled") && call.method === "PATCH") {
      serverRpeEnabled.current = call.body.rpeEnabled;
      return { status: 200, body: {} };
    }
    weeklyCalls += 1;
    return {
      status: 200,
      body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "sess-1", athleteId: "ath-A", rated: false, rpeEnabled: serverRpeEnabled.current })] }),
    };
  });

  state.trainingLoad.section = "schedule";
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-24";

  // Same week, no filter - one cache entry.
  await loadTrainingLoadWeekly("schedule");
  assert.equal(state.trainingLoad.weekly.schedule.data.days[0].sessions[0].rpeEnabled, true, "sanity: enabled, no filter");

  // Same week, filtered to the athlete who owns this session - a
  // genuinely SEPARATE, independently-cached entry (real fetch below
  // proves it's not reusing the no-filter one).
  state.trainingLoad.filter.athleteIds = ["ath-A"];
  await loadTrainingLoadWeekly("schedule");
  assert.equal(weeklyCalls, 2, "sanity: the athlete-filtered view really is a distinct cache entry, its own real fetch");
  assert.equal(state.trainingLoad.weekly.schedule.data.days[0].sessions[0].rpeEnabled, true, "sanity: enabled under the athlete filter too");

  // Back to no filter, toggle the session's RPE off - server truth flips.
  state.trainingLoad.filter.athleteIds = [];
  await loadTrainingLoadWeekly("schedule"); // the no-filter entry is still fresh - no new fetch expected
  assert.equal(weeklyCalls, 2, "sanity: returning to the still-fresh no-filter entry costs no new fetch");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "true" }), { renderTrainingLoad });
  assert.equal(serverRpeEnabled.current, false, "sanity: the toggle really flipped the session off server-side");

  // Re-select the athlete filter - reproduced bug: without gap 1's fix,
  // this reads the STILL-CACHED (stale, rpeEnabled:true) entry with no
  // new request at all.
  const callsBeforeReselect = weeklyCalls;
  state.trainingLoad.filter.athleteIds = ["ath-A"];
  await loadTrainingLoadWeekly("schedule");
  assert.ok(weeklyCalls > callsBeforeReselect, "re-selecting the athlete filter for this same week must be a genuine fetch - its own cache entry must have been invalidated by the toggle too, not just the no-filter one");
  assert.equal(state.trainingLoad.weekly.schedule.data.days[0].sessions[0].rpeEnabled, false, "the athlete-filtered view must show the session's REAL, current rpeEnabled:false - the exact status, not just a fetch count");
});

test("X2. gap 2: a Home submit for a session whose OWN date falls in a DIFFERENT week than the athlete overlay's last-viewed-then-closed week invalidates the session's real week - re-opening it shows the fresh rated result, via a genuine fetch, never the stale pre-submit cache", async () => {
  resetState();
  const calls = { w1: 0, w2: 0 };
  installFetchMock((call) => {
    if (call.url === "/api/training-load/sessions/sess-1/rpe" && call.method === "POST") {
      return { status: 201, body: { feedback: { rpe: 7, durationMinutes: 40, srpe: 280, note: "", submittedAt: "2026-08-17T10:00:00Z" } } };
    }
    if (call.url === "/api/training-load/athlete/today") return { status: 200, body: { date: "2026-08-24", sessions: [] } };
    if (call.url.includes("weekStart=2026-08-17")) {
      calls.w1 += 1;
      return { status: 200, body: weekPayload("2026-08-17", { "2026-08-17": [session({ sessionId: "sess-1", rated: calls.w1 > 1 })] }) };
    }
    calls.w2 += 1;
    return { status: 200, body: weekPayload("2026-08-24") };
  });

  // The athlete browses W1 (2026-08-17) - sess-1, not yet rated, gets cached.
  state.trainingLoad.athleteWeekly.weekStart = "2026-08-17";
  await loadTrainingLoadAthleteWeekly();
  assert.equal(state.trainingLoad.athleteWeekly.data.days[0].sessions[0].rated, false, "sanity: not yet rated");
  assert.equal(calls.w1, 1);

  // Then browses to W2 (2026-08-24) and CLOSES the overlay there - W2 is
  // now the overlay's own last-viewed week, entirely unrelated to sess-1.
  state.trainingLoad.athleteWeekly.weekStart = "2026-08-24";
  await loadTrainingLoadAthleteWeekly();
  assert.equal(calls.w2, 1);
  state.trainingLoad.athleteWeeklyOpen = false;

  // From Home, the athlete rates sess-1 - date 2026-08-17 (W1), NOT
  // 2026-08-24 (W2, the overlay's own last-viewed week at close time).
  state.trainingLoad.rpeForm = emptyRpeForm({ sessionId: "sess-1", rpe: 7, durationMinutes: 40, date: "2026-08-17" });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-rpe-submit" }), { renderTrainingLoad });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-close-rpe-form" }), { renderTrainingLoad });

  // Reproduced bug: without gap 2's fix, the overlay's own weekStart
  // (2026-08-24, W2) is what gets invalidated instead - W1 stays
  // incorrectly cached with the pre-submit rated:false.
  state.trainingLoad.athleteWeekly.weekStart = "2026-08-17";
  await loadTrainingLoadAthleteWeekly();
  assert.equal(calls.w1, 2, "W1's own cache entry (the session's REAL week) must have been dropped by the submit - re-entering it must be a genuine fetch");
  assert.equal(state.trainingLoad.athleteWeekly.data.days[0].sessions[0].rated, true, "W1 must now show the session as rated - the real, fresh result, not the stale pre-submit cached value");
});

test("X3. gap 3: after a workspace switch mid-flight, the old mutation's own completion issues NO further fetch at all - never even one under the NEW workspace - and never resurrects data into the section its switch already cleared", async () => {
  resetState();
  const deferreds = installDeferredFetchMock();
  state.trainingLoad.section = "schedule";
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-24";
  state.trainingLoad.weekly.schedule.selectedDate = "2026-08-24";

  const togglePromise = handleTrainingLoadAction(
    fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "true" }),
    { renderTrainingLoad },
  );
  await Promise.resolve();
  const toggleCall = deferreds.find((d) => d.call.url.includes("/rpe-enabled"));
  assert.ok(toggleCall, "the toggle's own PATCH must be in flight");
  const callCountBeforeSwitch = deferreds.length;

  state.currentUser = { id: "coach-1", activeWorkspace: { type: "club", scopeId: "club-2" } };
  resetTrainingLoadForWorkspaceChange();

  toggleCall.resolve({ status: 200, body: {} });
  await togglePromise;
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(deferreds.length, callCountBeforeSwitch, "the old mutation's own completion, once the workspace has changed, must issue NO further fetch at all - not a wide reload under the OLD identity, and not a pointless one under the NEW workspace either");
  assert.equal(state.trainingLoad.weekly.schedule.data, null, "the section's own visible data must still be exactly what the workspace switch left it (cleared) - never resurrected by the old mutation's late completion");
  assert.equal(state.trainingLoad.weekly.schedule.loading, false, "and never left stuck showing a loading spinner for a fetch that will now never happen");
});

test("X4a. while a section's own cache entry is invalidated and its refresh is in flight, the render shows a visible refreshing indicator and disables the actionable RPE toggle/resolve controls - the stale content itself stays visible, never blanked", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.schedule.weekStart = date;
  state.trainingLoad.weekly.schedule.selectedDate = date;
  state.trainingLoad.weekly.schedule.data = weekPayload(date, {
    [date]: [session({ sessionId: "sess-1", athleteName: "Ana", rated: false, rpeEnabled: true })],
  });
  // Simulates the exact window this gap is about: a mutation just
  // invalidated this entry (nav.loading set by showLoading) but the last
  // successfully-loaded payload (nav.data) is still what's set.
  state.trainingLoad.weekly.schedule.loading = true;
  const html = renderTrainingLoadScheduleHtml();
  assert.ok(html.includes("Refreshing"), "a visible indicator that this view is currently refreshing");
  assert.ok(html.includes("Ana"), "the stale content itself must still be visible, never blanked");
  assert.match(html, /data-action="training-load-toggle-session-rpe"[^>]*disabled/, "the RPE toggle button must be disabled while this view's own data is stale/refreshing");
});

test("X4b. once NOT loading (a plain rendered view, whether freshly loaded or an ordinary fresh cache-hit), no stale indicator appears and the RPE toggle control stays enabled", () => {
  resetState();
  const date = "2026-08-24";
  state.trainingLoad.weekly.schedule.weekStart = date;
  state.trainingLoad.weekly.schedule.selectedDate = date;
  state.trainingLoad.weekly.schedule.data = weekPayload(date, {
    [date]: [session({ sessionId: "sess-1", athleteName: "Ana", rated: false, rpeEnabled: true })],
  });
  state.trainingLoad.weekly.schedule.loading = false;
  const html = renderTrainingLoadScheduleHtml();
  assert.ok(!html.includes("Refreshing"), "no stale/refreshing indicator for an ordinary, non-loading render");
  assert.doesNotMatch(html, /data-action="training-load-toggle-session-rpe"[^>]*disabled/, "the toggle control must stay enabled for an ordinary, non-loading render");
});

test("X4c. correction round 4: a response discarded as stale-but-still-wanted (the shared cache's own 'invalidated-stale' outcome) self-heals with a real retry - never leaves nav.loading stuck forever, and never leaves the view sitting on data:null with no automatic recovery", async () => {
  resetState();
  const deferreds = installDeferredFetchMock();
  state.trainingLoad.weekly.today.weekStart = "2026-08-24";

  // Captured BEFORE this test's own fetch starts - mirrors exactly what a
  // real mutation handler captures before its own request.
  const mutationContext = captureTrainingLoadWeeklyMutationContext("today");
  const pending = loadTrainingLoadWeekly("today");
  await Promise.resolve();
  assert.equal(state.trainingLoad.weekly.today.loading, true, "sanity: loading is set while this fetch is in flight");

  // Something invalidates this EXACT key (same identity/week/filter, so
  // the SAME generation stays current) without dispatching any competing
  // reload for "today" itself - e.g. a mutation whose own follow-up
  // reload happens to land on a different nav slot entirely and never
  // touches "today" again this session.
  invalidateTrainingLoadWeeklyContext(mutationContext);

  const firstCall = deferreds[deferreds.length - 1];
  firstCall.resolve({ status: 200, body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "sess-1", rated: false })] }) });
  // The self-heal retry (a genuinely SEPARATE, second real fetch for the
  // now-invalidated same context) must be resolved too before `pending`
  // (which now awaits through that retry) can settle.
  await new Promise((r) => setTimeout(r, 0));
  const retryCall = deferreds[deferreds.length - 1];
  assert.notEqual(retryCall, firstCall, "the discarded response's own context must be genuinely retried, a real second fetch - not silently given up on");
  retryCall.resolve({ status: 200, body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "sess-1", rated: true, feedback: { rpe: 5, durationMinutes: 30, srpe: 150 } })] }) });
  await pending;

  assert.equal(state.trainingLoad.weekly.today.loading, false, "loading must resolve back to false - never stay stuck spinning forever");
  assert.ok(state.trainingLoad.weekly.today.data, "the view must end up with REAL data from the retry - never left at data:null with no automatic recovery");
  assert.equal(state.trainingLoad.weekly.today.data.days[0].sessions[0].rated, true, "and that data must be the retry's own fresh result");
});

// ------------------------------------------------------------
// X5. Correction round 4: the exact reported cross-section race -
// 1) Schedule loads W1. 2) a per-session RPE toggle is triggered from
// Schedule, its PATCH held. 3) WHILE it's in flight, the coach switches to
// Today (sharing W1's cache) and confirms a NEW athlete filter - starts
// request A. 4) the PATCH succeeds; invalidation correctly voids A (same
// week, every filter variant - gap 1's own fix), and the post-mutation
// reload now correctly targets the CURRENTLY VISIBLE section (Today, under
// its own current filter) instead of the captured "schedule" - starting
// request B for the SAME context A is fetching. 5) whichever of A/B
// resolves last, Today must end up showing B's real, fresh, post-toggle
// content - never A's stale one, and never left at data:null.
// ------------------------------------------------------------

async function setupCrossSectionRaceUpToBothRequests() {
  const deferreds = installDeferredFetchMock();
  state.trainingLoad.section = "schedule";
  state.trainingLoad.weekly.schedule.weekStart = "2026-08-24";
  state.trainingLoad.weekly.today.weekStart = "2026-08-24";

  // Step 1: Schedule loads W1 (Today shares this same cache entry - same
  // week, no filter yet).
  const initialLoad = loadTrainingLoadWeekly("schedule");
  await Promise.resolve();
  assert.equal(deferreds.length, 1);
  deferreds[0].resolve({ status: 200, body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "sess-1", rated: false, rpeEnabled: true })] }) });
  await initialLoad;

  // Step 2: the toggle is triggered FROM Schedule - PATCH held.
  const togglePromise = handleTrainingLoadAction(
    fakeAction({ action: "training-load-toggle-session-rpe", sessionId: "sess-1", currentlyEnabled: "true" }),
    { renderTrainingLoad },
  );
  await Promise.resolve();
  assert.equal(deferreds.length, 2);
  const toggleCall = deferreds[1];
  assert.ok(toggleCall.call.url.includes("/rpe-enabled"), "sanity: the toggle's own PATCH is in flight");

  // Step 3a: switch to Today - the shared cache entry is still fresh, so
  // this is a genuine instant hit, no new fetch (the fast section-
  // switching this correction must not regress).
  await handleTrainingLoadAction(fakeAction({ action: "training-load-section", section: "today" }), { renderTrainingLoad });
  assert.equal(deferreds.length, 2, "sanity: switching to Today costs no new fetch - the shared cache is still fresh");
  assert.equal(state.trainingLoad.section, "today");

  // Step 3b: confirm a NEW athlete filter WHILE the toggle is still in
  // flight - starts request A, for Today's own new (week, filter) context.
  state.trainingLoad.orgPickerData = { clubs: [], teams: [], athletes: [{ id: "ath-X", name: "Xena", athlete_id: "X" }] };
  state.trainingLoad.filter.athleteIds = ["ath-X"];
  const filterConfirmPromise = handleTrainingLoadAction(fakeAction({ action: "training-load-filter-confirm" }), { renderTrainingLoad });
  await Promise.resolve();
  assert.equal(deferreds.length, 3);
  const callA = deferreds[2];
  assert.ok(callA.call.url.includes("athleteIds=ath-X"), "request A: Today's own filter-confirm reload, under the new filter");

  // Step 4: the toggle's own PATCH finally resolves - invalidation (gap 1)
  // voids EVERY filter variant of W1, including A's own now-in-flight
  // one; the post-mutation reload (this round's own fix) targets the
  // CURRENTLY VISIBLE section (Today), under Today's own CURRENT filter -
  // the SAME context A is already fetching - starting request B.
  toggleCall.resolve({ status: 200, body: {} });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(deferreds.length, 4);
  const callB = deferreds[3];
  assert.ok(callB.call.url.includes("athleteIds=ath-X"), "request B: the toggle's own post-mutation reload, now correctly targeting Today (the currently-visible section) under the SAME filter as A - never the captured, possibly-no-longer-visible 'schedule'");

  return { togglePromise, filterConfirmPromise, callA, callB };
}

test("X5a. cross-section race, A resolves BEFORE B: Today ends up showing B's real fresh post-toggle content, never A's stale one, never data:null", async () => {
  resetState();
  const { togglePromise, filterConfirmPromise, callA, callB } = await setupCrossSectionRaceUpToBothRequests();

  // A resolves first, with STALE pre-toggle data (rpeEnabled still true -
  // what the server would have returned for the request A actually sent,
  // before the toggle took effect).
  callA.resolve({ status: 200, body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "sess-1", athleteId: "ath-X", rated: false, rpeEnabled: true })] }) });
  await new Promise((r) => setTimeout(r, 0));
  // B resolves last, with the REAL, fresh, post-toggle data.
  callB.resolve({ status: 200, body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "sess-1", athleteId: "ath-X", rated: false, rpeEnabled: false })] }) });
  await Promise.all([togglePromise, filterConfirmPromise]);

  assert.equal(state.trainingLoad.weekly.today.loading, false, "never left spinning");
  assert.equal(state.trainingLoad.weekly.today.error, "");
  assert.ok(state.trainingLoad.weekly.today.data, "Today must NOT be left at data:null - the exact repro this fixes");
  const todaySession = state.trainingLoad.weekly.today.data.days[0].sessions.find((s) => s.sessionId === "sess-1");
  assert.ok(todaySession, "Today's own session must be present");
  assert.equal(todaySession.rpeEnabled, false, "Today must show the REAL, current rpeEnabled:false (B's own fresh result) - never A's stale rpeEnabled:true, and not just a fetch count check");
});

test("X5b. cross-section race, B resolves BEFORE A: Today ends up showing B's real fresh post-toggle content, A's later stale response never clobbers it, never data:null", async () => {
  resetState();
  const { togglePromise, filterConfirmPromise, callA, callB } = await setupCrossSectionRaceUpToBothRequests();

  // B resolves FIRST this time, with the real fresh post-toggle data.
  callB.resolve({ status: 200, body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "sess-1", athleteId: "ath-X", rated: false, rpeEnabled: false })] }) });
  await new Promise((r) => setTimeout(r, 0));
  // A resolves LAST, with stale pre-toggle data - it was invalidated
  // before B ever wrote anything, so it must never overwrite B's result
  // no matter which order the two network responses actually arrive in.
  callA.resolve({ status: 200, body: weekPayload("2026-08-24", { "2026-08-24": [session({ sessionId: "sess-1", athleteId: "ath-X", rated: false, rpeEnabled: true })] }) });
  await Promise.all([togglePromise, filterConfirmPromise]);

  assert.equal(state.trainingLoad.weekly.today.loading, false, "never left spinning");
  assert.equal(state.trainingLoad.weekly.today.error, "");
  assert.ok(state.trainingLoad.weekly.today.data, "Today must NOT be left at data:null - the exact repro this fixes");
  const todaySession = state.trainingLoad.weekly.today.data.days[0].sessions.find((s) => s.sessionId === "sess-1");
  assert.ok(todaySession, "Today's own session must be present");
  assert.equal(todaySession.rpeEnabled, false, "Today must still show B's real, fresh rpeEnabled:false - A's later, stale response must never clobber it, regardless of resolution order");
});

test("Home shows an event assignment once, and keeps the matching weekly training and other schedules", async () => {
  resetState();
  const kept = state.athleteQuestions;
  const date = "2026-12-21";
  const planned = session({ sessionId:"s-one", sessionName:"Field", sessionTime:"14:20:00" });
  const event = externalSession({ externalAssignmentId:"event-one",sessionName:"Field" });
  const regular = externalSession({ externalAssignmentId:"other",sessionName:"Field" });
  const today={date,sessions:[event,planned]};
  try {
    state.athleteQuestions = {status:"ready", rows:[{formKind:"rpe", formId:"event-one", closesAt:"2099-01-01T00:00:00Z"}]};
    const html=renderTrainingLoadHomeCardHtml(today);
    assert.match(html,/Weekly plan/);
    assert.match(html,/14:20/);
    assert.match(html,/data-count="1" data-session-id="s-one" data-rpe-source="planned"/);
    assert.equal(renderTrainingLoadHomeCardHtml({date,sessions:[event]}),"");
    const list=renderTrainingLoadSessionListHtml({date,sessions:[event,planned,regular]});
    assert.doesNotMatch(list,/event-one/);
    assert.match(list,/other" data-rpe-source="scheduled_external"/);
    assert.match(list,/Weekly plan/);
    assert.match(renderRpeFormHtml(emptyRpeForm(event)),/Calendar event/);
    state.athleteQuestions = {status:"hidden", rows:[]};
    assert.match(renderTrainingLoadHomeCardHtml(today),/data-count="2"/);
    assert.match(renderRpeFormHtml(emptyRpeForm(regular)),/RPE request/);
  } finally { state.athleteQuestions=kept; }
});
