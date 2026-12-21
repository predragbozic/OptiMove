// Hardening: the notification center did not recognize any of the four
// training_load external-scheduling notification types
// (training_load_external_invitation/_reminder/_final_digest,
// training_load_manual_reminder) - a click on one fell through to the
// generic notification-read and only marked it read, never opening the
// actual RPE assignment/Results view the worker's own comment promised.
// Same minimal-DOM-double harness as notifications-tests-module.test.mjs
// (its own sibling file for the WELLNESS equivalent), covering the same
// two layers: (1) row rendering picks the right data-action/hints, (2)
// dispatching that exact rendered action calls the right handler. Test
// R3 goes one level deeper than that sibling file does: it exercises the
// REAL training-load-actions.js handler (never a mock), proving the
// athlete's own RPE form ends up populated with the exact right
// externalAssignmentId - not just that a handler function got called.
import { test } from "node:test";
import assert from "node:assert/strict";

let panelHtml = "";
const fakeNotificationToggle = { hidden: false, querySelector: () => null };
const fakeNotificationPanel = {
  hidden: false,
  get innerHTML() { return panelHtml; },
  set innerHTML(value) { panelHtml = value; },
};
globalThis.document = {
  querySelector: (sel) => (sel === "#notificationToggle" ? fakeNotificationToggle : sel === "#notificationPanel" ? fakeNotificationPanel : null),
  querySelectorAll: () => [],
  body: { classList: { contains: () => false } },
};
globalThis.window = { matchMedia: () => ({ matches: true }) };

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

const { handleNotificationAction, renderNotifications } = await import("../notifications.js");
const { openExternalAssignmentFromNotification, openPlannedRpeFromNotification } = await import("../training-load-actions.js");
const { emptyTrainingLoadState, state } = await import("../state.js");

function resetState() {
  state.currentUser = { id: "athlete-1" };
  state.notifications = { open: true, rows: [], unreadCount: 0, loading: false, error: "" };
  state.trainingLoad = emptyTrainingLoadState();
  panelHtml = "";
}

function fakeAction(dataset) {
  return { dataset };
}

function baseRow(overrides) {
  return { id: "n1", title: "Notification", body: "", read_at: null, created_at: new Date().toISOString(), metadata: {}, ...overrides };
}

// ------------------------------------------------------------
// Row rendering: which data-action each new type gets
// ------------------------------------------------------------

test("a training_load_external_invitation row routes to notification-open-training-load-assignment, carrying its own assignment id, with an 'Open RPE' hint", () => {
  resetState();
  state.notifications.rows = [baseRow({ type: "training_load_external_invitation", entity_type: "training_load_external_assignment", entity_id: "asg-1" })];
  renderNotifications();
  assert.ok(panelHtml.includes('data-action="notification-open-training-load-assignment"'));
  assert.ok(panelHtml.includes('data-assignment-id="asg-1"'));
  assert.ok(panelHtml.includes("Open RPE"));
});

test("a training_load_external_reminder row routes to the SAME action as invitation", () => {
  resetState();
  state.notifications.rows = [baseRow({ type: "training_load_external_reminder", entity_type: "training_load_external_assignment", entity_id: "asg-2" })];
  renderNotifications();
  assert.ok(panelHtml.includes('data-action="notification-open-training-load-assignment"'));
  assert.ok(panelHtml.includes('data-assignment-id="asg-2"'));
});

test("a training_load_manual_reminder row (coach-triggered, POST /external-schedules/:id/remind) routes to the SAME action as invitation/reminder", () => {
  resetState();
  state.notifications.rows = [baseRow({ type: "training_load_manual_reminder", entity_type: "training_load_external_assignment", entity_id: "asg-3" })];
  renderNotifications();
  assert.ok(panelHtml.includes('data-action="notification-open-training-load-assignment"'));
  assert.ok(panelHtml.includes('data-assignment-id="asg-3"'));
});

test("a training_load_external_final_digest row routes to notification-open-training-load-results, carrying the occurrence's own scheduled date from metadata, with an 'Open Athletes' hint (Phase G: the sub-view is labeled Athletes)", () => {
  resetState();
  state.notifications.rows = [baseRow({ type: "training_load_external_final_digest", entity_type: "training_load_external_occurrence", entity_id: "occ-1", metadata: { scheduleId: "sched-1", occurrenceId: "occ-1", scheduledDate: "2026-08-24" } })];
  renderNotifications();
  assert.ok(panelHtml.includes('data-action="notification-open-training-load-results"'));
  assert.ok(panelHtml.includes('data-scheduled-date="2026-08-24"'));
  assert.ok(panelHtml.includes("Open Athletes"));
  assert.ok(!panelHtml.includes("Open Results"), "Results no longer names a Training Load view");
});

test("an unrelated notification type is untouched by the new routing - falls through to the generic notification-read", () => {
  resetState();
  state.notifications.rows = [baseRow({ type: "coach_contact_requested", entity_type: "coach_contact_request", entity_id: "req-1" })];
  renderNotifications();
  assert.ok(!panelHtml.includes("notification-open-training-load-assignment"));
  assert.ok(!panelHtml.includes("notification-open-training-load-results"));
});

// ------------------------------------------------------------
// Click dispatch: marks read, closes the panel, calls the right handler
// ------------------------------------------------------------

test("clicking a training-load-assignment notification marks it read, closes the panel, and calls the injected handler with the exact assignment id", async () => {
  resetState();
  state.notifications.rows = [baseRow({ type: "training_load_external_invitation", read_at: null })];
  state.notifications.unreadCount = 1;
  installFetchMock((call) => (call.url === "/api/notifications/n1/read" ? { status: 200, body: { id: "n1", read_at: new Date().toISOString() } } : { status: 404, body: {} }));
  let openedAssignmentId = null;
  const handled = await handleNotificationAction(fakeAction({ action: "notification-open-training-load-assignment", notificationId: "n1", assignmentId: "asg-1" }), {
    openTrainingLoadAssignment: async (id) => { openedAssignmentId = id; },
  });
  assert.equal(handled, true);
  assert.equal(openedAssignmentId, "asg-1");
  assert.equal(state.notifications.open, false);
  assert.ok(fetchCalls.some((c) => c.url === "/api/notifications/n1/read"));
  assert.equal(state.notifications.rows[0].read_at !== null, true);
});

test("clicking a final-digest notification marks it read and calls openTrainingLoadResults with the scheduled date from the row's own dataset", async () => {
  resetState();
  state.notifications.rows = [baseRow({ type: "training_load_external_final_digest", read_at: null })];
  installFetchMock((call) => (call.url === "/api/notifications/n1/read" ? { status: 200, body: { id: "n1", read_at: new Date().toISOString() } } : { status: 404, body: {} }));
  let openedDate = null;
  const handled = await handleNotificationAction(fakeAction({ action: "notification-open-training-load-results", notificationId: "n1", scheduledDate: "2026-08-24" }), {
    openTrainingLoadResults: async (date) => { openedDate = date; },
  });
  assert.equal(handled, true);
  assert.equal(openedDate, "2026-08-24");
});

test("a training-load-assignment click with no assignment id (malformed row) still marks it read but never calls the open handler", async () => {
  resetState();
  state.notifications.rows = [baseRow({ type: "training_load_external_invitation", read_at: null })];
  installFetchMock((call) => (call.url === "/api/notifications/n1/read" ? { status: 200, body: { id: "n1", read_at: new Date().toISOString() } } : { status: 404, body: {} }));
  let openCalled = false;
  await handleNotificationAction(fakeAction({ action: "notification-open-training-load-assignment", notificationId: "n1", assignmentId: "" }), {
    openTrainingLoadAssignment: async () => { openCalled = true; },
  });
  assert.equal(openCalled, false);
});

// ------------------------------------------------------------
// R3. The REAL handler, not a mock - proves the athlete's own RPE form
// actually ends up populated with the right externalAssignmentId, not
// just that some handler function got invoked with the right string.
// ------------------------------------------------------------

test("clicking an invitation notification for an assignment NOT among today's already-loaded sessions still opens the right RPE form, by falling back to the athlete's own weekly overlay fetch", async () => {
  resetState();
  installFetchMock((call) => {
    if (call.url === "/api/training-load/athlete/today") {
      return { status: 200, body: { date: "2026-08-24", sessions: [] } }; // the assignment is NOT today
    }
    if (call.url.startsWith("/api/training-load/weekly")) {
      return {
        status: 200,
        body: {
          weekStart: "2026-08-24", weekEnd: "2026-08-30",
          days: [
            { date: "2026-08-24", sessions: [] },
            { date: "2026-08-25", sessions: [{ sessionId: null, externalAssignmentId: "asg-7", source: "scheduled_external", sessionName: "National team camp", rated: false, feedback: null }] },
          ],
        },
      };
    }
    return { status: 404, body: {} };
  });

  await openExternalAssignmentFromNotification("asg-7");

  assert.ok(state.trainingLoad.rpeForm, "the RPE form must actually be open");
  assert.equal(state.trainingLoad.rpeForm.externalAssignmentId, "asg-7", "must be populated with the EXACT assignment from the notification, not some other one");
  assert.equal(state.trainingLoad.rpeForm.source, "scheduled_external");
  assert.equal(state.trainingLoad.rpeForm.sessionName, "National team camp");
});

test("clicking an invitation notification for an assignment already among today's sessions opens it directly, without needing the weekly-overlay fallback fetch", async () => {
  resetState();
  installFetchMock((call) => {
    if (call.url === "/api/training-load/athlete/today") {
      return { status: 200, body: { date: "2026-08-24", sessions: [{ sessionId: null, externalAssignmentId: "asg-8", source: "scheduled_external", sessionName: "Extra gym session", rated: false, feedback: null }] } };
    }
    if (call.url.startsWith("/api/training-load/weekly")) {
      throw new Error("must not need the weekly-overlay fallback when the assignment is already in today's own sessions");
    }
    return { status: 404, body: {} };
  });

  await openExternalAssignmentFromNotification("asg-8");

  assert.equal(state.trainingLoad.rpeForm.externalAssignmentId, "asg-8");
  assert.equal(state.trainingLoad.rpeForm.sessionName, "Extra gym session");
});

test("clicking an invitation notification for an ALREADY-RATED assignment is a safe no-op - never re-opens a blank form that would only 409", async () => {
  resetState();
  installFetchMock((call) => {
    if (call.url === "/api/training-load/athlete/today") {
      return { status: 200, body: { date: "2026-08-24", sessions: [{ sessionId: null, externalAssignmentId: "asg-9", source: "scheduled_external", sessionName: "Already done", rated: true, feedback: { rpe: 5, durationMinutes: 30, srpe: 150 } }] } };
    }
    return { status: 200, body: { weekStart: "2026-08-24", weekEnd: "2026-08-30", days: [] } };
  });

  await openExternalAssignmentFromNotification("asg-9");

  assert.equal(state.trainingLoad.rpeForm, null);
});

test("planned RPE reminder passes the stable session identity and date to the athlete form opener", async () => {
  resetState();
  state.notifications.rows = [baseRow({ type:"training_load_planned_reminder", entity_type:"training_load_planned_session",
    entity_id:"logical-1", metadata:{ sessionId:"session-1", sessionDate:"2026-09-08" } })];
  renderNotifications();
  assert.match(panelHtml, /data-action="notification-open-planned-rpe"/);
  assert.match(panelHtml, /data-logical-session-id="logical-1" data-scheduled-date="2026-09-08"/);
  assert.match(panelHtml, /Open RPE/);
  installFetchMock(() => ({ status:200, body:{} }));
  let opened;
  await handleNotificationAction(fakeAction({ action:"notification-open-planned-rpe", notificationId:"n1",
    logicalSessionId:"logical-1", scheduledDate:"2026-09-08" }), { openPlannedRpe:(...args) => { opened=args; } });
  assert.deepEqual(opened, ["logical-1","2026-09-08"]);
});

test("planned reminder opens the current physical session after its weekly plan is republished", async () => {
  resetState();
  installFetchMock(() => ({ status:200, body:{ weekStart:"2026-09-07", weekEnd:"2026-09-13",
    days:[{ date:"2026-09-08", sessions:[
      { source:"planned", logicalSessionId:"other", sessionId:"other-new", actionable:true, rated:false },
      { source:"planned", logicalSessionId:"logical-1", sessionId:"republished-new", actionable:true, rated:false },
      { source:"planned", logicalSessionId:"finished", sessionId:"finished-new", actionable:true, rated:true },
    ] }] } }));
  // Home may already have cached an empty week just before the request arrived.
  const { loadTrainingLoadAthleteWeekly } = await import("../training-load-data.js");
  const live = globalThis.fetch;
  installFetchMock(() => ({status:200, body:{ weekStart:"2026-09-07", weekEnd:"2026-09-13",
    days:[{date:"2026-09-08", sessions:[]}] }}));
  state.trainingLoad.athleteWeekly.weekStart = "2026-09-07";
  await loadTrainingLoadAthleteWeekly();
  assert.equal(state.trainingLoad.athleteWeekly.data.days[0].sessions.length, 0);
  globalThis.fetch = live;
  assert.equal(await openPlannedRpeFromNotification("logical-1","2026-09-08"), true);
  assert.equal(state.trainingLoad.rpeForm.sessionId, "republished-new");
  state.trainingLoad.rpeForm = null;
  assert.equal(await openPlannedRpeFromNotification("finished","2026-09-08"), false);
  assert.equal(state.trainingLoad.rpeForm, null);
});

test("Calendar and notifications use the target kind, even with identical IDs, dates and names", async () => {
  resetState();
  const { openRpeFormOnDate } = await import("../training-load-actions.js");
  const date="2026-12-21";
  const planned={sessionId:"same",source:"planned",sessionName:"Recovery",rated:false};
  const event={externalAssignmentId:"same",source:"scheduled_external",sessionName:"Recovery",rated:false};
  installFetchMock(() => ({status:200,body:{date,sessions:[planned,event]}}));
  await openExternalAssignmentFromNotification("same");
  assert.equal(state.trainingLoad.rpeForm.externalAssignmentId,"same");
  assert.equal(state.trainingLoad.rpeForm.sessionId,"");
  state.trainingLoad.rpeForm=null;
  assert.equal(await openRpeFormOnDate("same",date,"planned"),true);
  assert.equal(state.trainingLoad.rpeForm.sessionId,"same");
  assert.equal(state.trainingLoad.rpeForm.externalAssignmentId,"");
  state.trainingLoad.rpeForm=null;
  assert.equal(await openRpeFormOnDate("same",date,"scheduled_external"),true);
  assert.equal(state.trainingLoad.rpeForm.source,"scheduled_external");
});

test("When Link removes only the event invitation, Home is notified even though the planned id is unchanged", async () => {
  const { loadNotifications, onPlannedRpeChange } = await import("../notifications.js");
  resetState();
  const plan = baseRow({type:"training_load_planned_reminder",metadata:{ explicitRequest:true }});
  state.notifications.rows = [plan, baseRow({id:"event",type:"calendar_question_asked",metadata:{kind:"rpe",questionId:"q"}})];
  let changes=0;
  onPlannedRpeChange(() => changes++);
  try {
    installFetchMock(() => ({ status:200, body:{notifications:[plan], unreadCount:1} }));
    await loadNotifications();
    await loadNotifications();
    assert.equal(changes,1);
  } finally { onPlannedRpeChange(null); }
});

for (const first of ["planned","event"]) {
  test("A delayed "+first+" read cannot replace the other RPE form or discard typed values", async () => {
    resetState();
    const { handleTrainingLoadAction } = await import("../training-load-actions.js");
    const date="2026-12-21";
    const plan = {sessionId:"S", logicalSessionId:"L", source:"planned", sessionName:"Recovery", actionable:true, rated:false};
    const event = {externalAssignmentId:"E", source:"scheduled_external", sessionName:"Recovery", rated:false};
    state.trainingLoad.athleteToday = {date,sessions:[plan,event]};
    let release, entered;
    const waiting = new Promise(r => { entered=r; });
    const gate = new Promise(r => { release=r; });
    installFetchMock(async ({url}) => {
      const isWeek=url.includes("/weekly?");
      if (isWeek === (first==="planned")) { entered(); await gate; }
      return {status:200,body:isWeek ? {days:[{date,sessions:[plan]}]} : {date,sessions:[plan,event]}};
    });
    const open = source => source==="planned"
      ? handleTrainingLoadAction(fakeAction({action:"training-load-home-card-open",count:"1",sessionId:"S",rpeSource:"planned"}),{renderTrainingLoad() {}})
      : openExternalAssignmentFromNotification("E");
    const stale = open(first);
    await waiting;
    await open(first==="planned" ? "event" : "planned");
    const live = state.trainingLoad.rpeForm;
    assert.equal(live.source,first==="planned" ? "scheduled_external" : "planned");
    Object.assign(live,{ rpe:8, durationMinutes:"55" });
    release();
    await stale;
    assert.equal(state.trainingLoad.rpeForm,live);
    assert.equal(live.rpe,8);
    assert.equal(live.durationMinutes,"55");
  });
}

test("Cancel during a delayed weekly read prevents reopening", async () => {
  resetState();
  const { handleTrainingLoadAction } = await import("../training-load-actions.js");
  let release;
  const gate = new Promise(r=>{release=r;});
  installFetchMock(async () => {
    await gate;
    return {status:200,body:{days:[{date:"2026-12-21",sessions:[
      {source:"planned",logicalSessionId:"L",sessionId:"S",actionable:true,rated:false},
    ]}]}};
  });
  const opening = openPlannedRpeFromNotification("L","2026-12-21");
  await handleTrainingLoadAction(fakeAction({action:"training-load-close-rpe-form"}),{renderTrainingLoad() {}});
  release();
  assert.equal(await opening,false);
  assert.equal(state.trainingLoad.rpeForm,null);
});

for (const [action, target] of [
  ["notification-open-planned-rpe", { logicalSessionId: "L", scheduledDate: "2026-12-21" }],
  ["notification-open-training-load-assignment", { assignmentId: "E" }],
  ["notification-open-calendar-question", { questionId: "Q" }],
]) {
  for (const cancel of [false, true]) {
    test(action + " delayed mark-read yields to " + (cancel ? "Cancel" : "the newer rating"), async () => {
      resetState();
      const { handleTrainingLoadAction } = await import("../training-load-actions.js");
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      installFetchMock(async ({ url }) => {
        if (url.endsWith("/old/read")) await gate;
        if (url.endsWith("/read")) return { status: 200, body: {} };
        return { status: 200, body: { date: "2026-12-21", sessions: [
          { externalAssignmentId: "new", source: "scheduled_external", rated: false },
        ] } };
      });
      let discarded = 0;
      const stale = () => assert.fail("reopened an older notification");
      const old = handleNotificationAction(fakeAction({ action, notificationId: "old", ...target }), {
        discardLeave() { discarded++; },
        openPlannedRpe: stale, openTrainingLoadAssignment: stale, openCalendarQuestion: stale,
      });
      if (cancel) {
        await handleTrainingLoadAction(fakeAction({ action: "training-load-close-rpe-form" }), { renderTrainingLoad() {} });
      } else {
        await handleNotificationAction(fakeAction({
          action: "notification-open-training-load-assignment", assignmentId: "new", notificationId: "second",
        }), { openTrainingLoadAssignment: id => openExternalAssignmentFromNotification(id) });
        Object.assign(state.trainingLoad.rpeForm, { rpe: 8, durationMinutes: "55" });
      }
      release();
      assert.equal(await old, true);
      assert.equal(discarded, 0);
      const live = state.trainingLoad.rpeForm;
      if (cancel) assert.equal(live, null);
      else assert.deepEqual([live.externalAssignmentId, live.rpe, live.durationMinutes], ["new", 8, "55"]);
    });
  }
}

test("A question arriving late from another tab cannot take back Home after a weekly rating opens", async () => {
  resetState();
  const { openCalendarQuestion } = await import("../athlete-questions-actions.js");
  const { handleTrainingLoadAction } = await import("../training-load-actions.js");
  const date = "2026-12-21";
  state.activeTab = "athlete-calendar";
  state.athleteQuestions = { status: "ready", rows: [
    { questionId: "Q", formKind: "rpe", formId: "E", closesAt: "2099-01-01T00:00:00Z" },
  ] };
  const plan = { sessionId: "S", logicalSessionId: "L", source: "planned", actionable: true, rated: false };
  state.trainingLoad.athleteToday = { date, sessions: [plan] };
  installFetchMock(async () => ({ status: 200, body: { days: [{ date, sessions: [plan] }] } }));
  let release;
  const old = openCalendarQuestion("Q", {
    loadHome() {
      state.activeTab = "athlete-home";
      return new Promise(resolve => { release = resolve; });
    },
    openRpe() { assert.fail("reopened event after opening plan"); },
  });
  await handleTrainingLoadAction(fakeAction({
    action: "training-load-home-card-open", count: "1", sessionId: "S", rpeSource: "planned",
  }), { renderTrainingLoad() {} });
  const live = state.trainingLoad.rpeForm;
  Object.assign(live, { rpe: 8, durationMinutes: "55" });
  release();
  assert.equal(await old, false);
  assert.equal(state.trainingLoad.rpeForm, live);
  assert.deepEqual([live.source, live.rpe, live.durationMinutes], ["planned", 8, "55"]);
  let opened;
  state.activeTab = "athlete-calendar";
  await openCalendarQuestion("Q", {
    loadHome() { state.activeTab = "athlete-home"; },
    openRpe(id) { opened = id; },
  });
  assert.equal(opened, "E");
});
