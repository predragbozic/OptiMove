// Central calendar K2b-1d (docs/ai/central-calendar-k2b-plan.md section 21):
// an event's place and its details in the event form, the panel and the
// cards, and "Enter details" - through the real handlers, loaders and
// templates with a fake fetch (tests/support/fetch-mock.mjs) and JSDOM for the
// markup. The fake keeps K2b-1b's contracts (18.3, 18.8): the card's `place`,
// `eventTypeId` and `details` (a manager's card only), GET /events/types with
// `{ types, fields, locations, teamDefaults }`, the manager's GET /events/:id
// with `locationId`, `place` and `fields`, and POST /events/:id/fields with
// its refusals and its requestKey replay.
import { openEveryPanelSection } from "./support/central-calendar-panel-sections.mjs";
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { installFetchMock } from "./support/fetch-mock.mjs";
import { fakeAction } from "./support/dom.mjs";

globalThis.document = { querySelector: () => null, querySelectorAll: () => [], body: { classList: { contains: () => false } } };
let confirmAnswer = true;
const questions = [];
globalThis.window = { confirm: (question) => { questions.push(question); return confirmAnswer; } };

const { state } = await import("../state.js");
const { clearAllViewCache } = await import("../view-cache.js");
const {
  centralCalendarCanCreateEvents,
  centralCalendarEventRoster,
  centralCalendarRosterIndex,
  centralCalendarUncertainWrites,
  clearCentralCalendarUncertainWrites,
  handleCentralCalendarAction,
  handleCentralCalendarInput,
  submitCentralCalendarEventForm,
} = await import("../central-calendar-actions.js");
const { centralCalendarCatalogChanged, loadCentralCalendar, resetCentralCalendarForWorkspaceChange } = await import("../central-calendar-data.js");
const view = await import("../central-calendar-view.js");
const { centralCalendarEventDetailsParts } = await import("../central-calendar-event-details.js");
const { addDaysIso, localDateIso, weekMondayIso } = await import("../utils.js");

const TODAY = localDateIso();
const MONDAY = weekMondayIso(TODAY);
const DAY = (offset) => addDaysIso(MONDAY, offset);
const CLUB = "c1c1c1c1-0000-4000-8000-000000000001";
const U19 = "11111111-1111-4111-8111-111111111111";
const U17 = "22222222-2222-4222-8222-222222222222";
const TEAMS = [{ teamId: U19, name: "U19", athleteCount: 20 }, { teamId: U17, name: "U17", athleteCount: 18 }];
const E_MATCH = "e0000000-0000-4000-8000-000000000001";
const E_READ = "e0000000-0000-4000-8000-000000000002";
const E_NEW = "e0000000-0000-4000-8000-0000000000aa";
const T_TRAINING = "70000000-0000-4000-8000-000000000001";
const T_MATCH = "70000000-0000-4000-8000-000000000002";
const T_MEETING = "70000000-0000-4000-8000-000000000003";
const F_WEATHER = "f0000000-0000-4000-8000-000000000001";
const F_SCORE = "f0000000-0000-4000-8000-000000000002";
const F_OPP = "f0000000-0000-4000-8000-000000000003";
const F_GOOD = "f0000000-0000-4000-8000-000000000004";
const F_FEEL = "f0000000-0000-4000-8000-000000000005";
const F_OLD = "f0000000-0000-4000-8000-000000000006";
const O_SUN = "0a000000-0000-4000-8000-000000000001";
const O_RAIN = "0a000000-0000-4000-8000-000000000002";
const O_SNOW = "0a000000-0000-4000-8000-000000000003";
const L_STADIUM = "1c000000-0000-4000-8000-000000000001";
const L_HALL = "1c000000-0000-4000-8000-000000000002";
const L_OLD = "1c000000-0000-4000-8000-000000000003";

const TYPES = [
  { id: T_TRAINING, kind: "training", key: "training", label: "Training", defaultExpects: ["rpe"], defaultFieldIds: [F_WEATHER], iconKey: "run", colorKey: "rust", sortOrder: 10, ownerScope: "club" },
  { id: T_MATCH, kind: "match", key: "match", label: "Match", defaultExpects: ["rpe"], defaultFieldIds: [F_SCORE, F_OPP, F_OLD], iconKey: "football", colorKey: "indigo", sortOrder: 20, ownerScope: "club" },
  { id: T_MEETING, kind: "meeting", key: "meeting", label: "Meeting", defaultExpects: [], defaultFieldIds: [], iconKey: null, colorKey: null, sortOrder: 40, ownerScope: "club" },
];
// The workspace's live details (F_OLD is archived: not in the catalog).
const FIELDS = [
  { id: F_WEATHER, label: "Weather", valueKind: "choice", unit: null, minValue: null, maxValue: null, required: false, options: [{ id: O_SUN, label: "Sunny" }, { id: O_RAIN, label: "Rain" }] },
  { id: F_SCORE, label: "Our score", valueKind: "number", unit: "goals", minValue: 0, maxValue: 99, required: true, options: [] },
  { id: F_OPP, label: "Opponent", valueKind: "short_text", unit: null, minValue: null, maxValue: null, required: false, options: [] },
  { id: F_GOOD, label: "Pitch was good", valueKind: "yes_no", unit: null, minValue: null, maxValue: null, required: false, options: [] },
  { id: F_FEEL, label: "Team mood", valueKind: "scale_1_5", unit: null, minValue: null, maxValue: null, required: false, options: [] },
];
const LOCATIONS = [
  { id: L_STADIUM, name: "City stadium", address: "Main street 1, Novi Sad", note: "Gate B" },
  { id: L_HALL, name: "Hall", address: null, note: null },
];
const CATALOG = { types: TYPES, fields: FIELDS, locations: LOCATIONS, teamDefaults: { [U19]: L_HALL } };

function eventItem(id, date, overrides = {}) {
  return {
    key: `event:${id}:${date}`, kind: "event", date, eventId: id, eventKind: "match", eventTypeLabel: "Match", eventTypeId: T_MATCH,
    eventTypeIconKey: "football", eventTypeColorKey: "indigo",
    title: "Cup match", slot: null, startTime: "15:00", endTime: "17:00", startsAt: null, location: "City stadium",
    place: { source: "library", locationId: L_STADIUM, name: "City stadium", address: "Main street 1, Novi Sad", note: "Gate B" },
    teamIds: [U17], athleteIds: [], athleteCount: 18, expects: [], status: "planned", rpe: null, attendance: null, results: null,
    cancelled: false, projected: false, span: { from: date, to: date }, gaps: [], scheduleFold: { external: null, test: null }, revision: 2,
    canManage: true, notes: null, details: { selected: 3, filled: 1, required: 1, filledRequired: 0 },
    links: { eventId: id, planIds: [], logicalSessionIds: [], activityIds: [], externalScheduleId: null, testScheduleId: null },
    ...overrides,
  };
}
// Another coach's card (T7): the place only - no type id, no details.
function readerItem(date) {
  const { eventTypeId, details, ...rest } = eventItem(E_READ, date, {
    title: "Club meeting", eventKind: "meeting", eventTypeLabel: "Meeting", canManage: false, location: "Room 4",
    place: { source: "one_off", text: "Room 4" }, startTime: null, endTime: null,
  });
  return rest;
}
const ITEMS = [eventItem(E_MATCH, DAY(1)), readerItem(DAY(2))];

// The manager's view of E_MATCH (viewOf in calendarEventService.js).
function eventView(overrides = {}) {
  return {
    id: E_MATCH, ownerScope: "club", ownerClubId: CLUB, ownerTeamId: null, ownerUserId: null,
    eventTypeId: T_MATCH, eventKind: "match", eventTypeLabel: "Match", title: "Cup match", day: DAY(1), endDay: null,
    startTime: "15:00", endTime: "17:00", timezone: "Europe/Belgrade", location: null, locationId: L_STADIUM,
    place: { source: "library", locationId: L_STADIUM, name: "City stadium", address: "Main street 1, Novi Sad", note: "Gate B" },
    fields: [
      { fieldId: F_WEATHER, label: "Weather", description: null, valueKind: "choice", unit: null, minValue: null, maxValue: null, required: false, archived: false,
        options: [{ id: O_SUN, label: "Sunny" }, { id: O_RAIN, label: "Rain" }, { id: O_SNOW, label: "Snow", hidden: true }], value: O_SNOW },
      { fieldId: F_SCORE, label: "Our score", description: "Goals we scored", valueKind: "number", unit: "goals", minValue: 0, maxValue: 99, required: true, archived: false, options: [], value: null },
      { fieldId: F_OLD, label: "Old note", description: null, valueKind: "short_text", unit: null, minValue: null, maxValue: null, required: false, archived: true, options: [], value: null },
    ],
    status: "planned", cancelledAt: null, cancelReason: null, expects: [], externalScheduleId: null, testScheduleId: null, revision: 2,
    targets: [{ kind: "team", id: U17, name: "U17" }], links: { planIds: [], activityIds: [] }, canManage: true, notes: null,
    ...overrides,
  };
}

const NOT_FOUND = { status: 404, body: { error: "notFound", message: "Not found." } };

function rangeAnswer(url, items, workspace) {
  const params = new URL(url, "http://localhost").searchParams;
  const from = params.get("from");
  const to = params.get("to");
  const days = [];
  for (let cursor = from; cursor <= to; cursor = addDaysIso(cursor, 1)) days.push({ date: cursor, items: items.filter((item) => item.date === cursor).map((item) => (params.get("include") === "athletes" ? { ...item, athletes: [] } : { ...item })) });
  return { from, to, today: params.get("today"), workspace, teams: workspace.type === "private_coach" ? [] : TEAMS, days };
}

// The fake server. `fields` decides the values command per call (default:
// the service's contract - the same key with the same body replays, another
// body is request_key_reused; a value is written and the card's counts move).
function server({ items = ITEMS, workspace = { type: "club", scopeId: CLUB }, catalog = CATALOG, event = eventView(), fields = null, loseFirstAnswer = false, fieldsGate = null } = {}) {
  const live = items.map((item) => ({ ...item }));
  let current = event;
  const keys = new Map();
  let lose = loseFirstAnswer;
  const responder = (call) => {
    const path = call.url.split("?")[0];
    if (path === "/api/calendar" && call.method === "GET") return { status: 200, body: rangeAnswer(call.url, live, workspace) };
    if (path === "/api/calendar/events/types" && call.method === "GET") return typeof catalog === "function" ? catalog(call) : { status: 200, body: catalog };
    if (path.startsWith("/api/calendar/events/") && call.method === "GET") {
      if (typeof current === "function") return current(call);
      return path.endsWith(`/${current.id}`) ? { status: 200, body: { event: current } } : NOT_FOUND;
    }
    if (path.endsWith("/fields") && call.method === "POST") {
      if (fields) return fields(call);
      if (fieldsGate) return fieldsGate.then(() => valuesWrite(call));
      return valuesWrite(call);
    }
    if (path === "/api/calendar/events" && call.method === "POST") {
      live.push(eventItem(E_NEW, call.body.day, { title: call.body.title, details: { selected: 0, filled: 0, required: 0, filledRequired: 0 } }));
      return { status: 201, body: { event: eventView({ id: E_NEW, title: call.body.title, day: call.body.day, fields: [], revision: 1 }) } };
    }
    if (call.method === "PATCH") return { status: 200, body: { event: { ...current, revision: current.revision + 1 } } };
    return { status: 404, body: { error: "unexpected", message: call.url } };
  };
  function valuesWrite(call) {
    {
      const { requestKey, ...rest } = call.body || {};
      const hash = JSON.stringify(rest);
      const saved = keys.get(requestKey);
      if (saved) return saved.hash === hash ? { status: 200, body: { ...saved.body, replayed: true } } : { status: 409, body: { error: "request_key_reused", message: "?" } };
      if (rest.expectedRevision !== current.revision) return { status: 409, body: { error: "event_changed", message: "?", current: { revision: current.revision } } };
      const byId = new Map(rest.values.map((v) => [v.fieldId, v.value]));
      current = { ...current, revision: current.revision + 1, fields: current.fields.map((f) => (byId.has(f.fieldId) ? { ...f, value: byId.get(f.fieldId) } : f)) };
      const filled = current.fields.filter((f) => f.value !== null).length;
      const filledRequired = current.fields.filter((f) => f.required && !f.archived && f.value !== null).length;
      for (const item of live) if (item.eventId === current.id) Object.assign(item, { details: { ...item.details, filled, filledRequired }, revision: current.revision });
      const answer = { status: 200, body: { event: current } };
      keys.set(requestKey, { hash, ...answer });
      if (lose) {
        lose = false;
        return { throwNetworkError: true };
      }
      return answer;
    }
  }
  responder.live = live;
  return responder;
}

let rendered = "";
const renders = [];
let unfold = true;
function render() {
  if (unfold) openEveryPanelSection(state.centralCalendar);
  rendered = view.renderCentralCalendarHtml(state.centralCalendar, {
    today: TODAY, layout: "wide", roster: centralCalendarRosterIndex(), canCreate: centralCalendarCanCreateEvents(), eventRoster: centralCalendarEventRoster(),
    uncertainWrites: centralCalendarUncertainWrites(),
  });
  renders.push(rendered);
}
const dom = (html = rendered) => new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
const act = (dataset) => handleCentralCalendarAction(fakeAction(dataset), { render });
function input(dataset, { value = "", checked = false, type = "" } = {}) {
  return handleCentralCalendarInput({ dataset, value, checked, type, closest: (selector) => (selector === "[data-cc-event-form]" ? {} : null) }, { render });
}
const writesOf = (calls) => calls.filter((call) => call.url.startsWith("/api/calendar/events") && call.method !== "GET");
const eventReads = (calls, id = E_MATCH) => calls.filter((call) => call.method === "GET" && call.url === `/api/calendar/events/${id}`);
const typesReads = (calls) => calls.filter((call) => call.url === "/api/calendar/events/types");
const rangeReads = (calls) => calls.filter((call) => call.url.startsWith("/api/calendar?") && !call.url.includes("include=athletes"));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  clearAllViewCache();
  resetCentralCalendarForWorkspaceChange();
  clearCentralCalendarUncertainWrites();
  state.deliberateNavigation = false;
  state.currentUser = { id: "coach-1", activeWorkspace: { type: "club", scopeId: CLUB, label: "First Club" } };
  state.activeTab = "central-calendar";
  state.athletes = [];
  rendered = "";
  renders.length = 0;
  confirmAnswer = true;
  questions.length = 0;
});

async function openCreate(options = {}) {
  const calls = installFetchMock(server(options));
  await loadCentralCalendar({ render });
  await tick();
  await act({ action: "central-calendar-new-event" });
  return calls;
}
async function openPanel(options = {}, key = `event:${E_MATCH}:${DAY(1)}`, date = DAY(1)) {
  const calls = installFetchMock(server(options));
  await loadCentralCalendar({ render });
  await tick();
  await act({ action: "central-calendar-open-item", key, date });
  return calls;
}
async function submitBody(calls) {
  await submitCentralCalendarEventForm({ render });
  const write = writesOf(calls).at(-1);
  const { requestKey, ...body } = write.body;
  return { write, requestKey, body };
}

// --- 1. The place in the event form ---------------------------------------------

test("D1. a club's places: the select names each with its address; a library place sends locationId only, Another place its text only - never both", async () => {
  const calls = await openCreate();
  let doc = dom();
  const select = doc.querySelector("[data-cc-event-place]");
  assert.deepEqual([...select.options].map((o) => o.textContent), ["No place", "City stadium — Main street 1, Novi Sad", "Hall", "Another place…"]);
  assert.equal(doc.querySelector('[data-cc-event-field="location"]'), null, "the text only for Another place");
  input({ ccEventPlace: "" }, { value: "other" });
  doc = dom();
  assert.ok(doc.querySelector('[data-cc-event-field="location"]'), "Another place shows its text");
  input({ ccEventField: "location" }, { value: "  Beach   court " });
  input({ ccEventPlace: "" }, { value: L_STADIUM });
  assert.match(dom().querySelector("[data-cc-event-place] ~ .cc-field-hint").textContent, /Address: Main street 1, Novi Sad/);
  input({ ccEventTarget: "team", targetId: U17, targetName: "U17" }, { checked: true });
  input({ ccEventField: "title" }, { value: "Sparring" });
  let { body } = await submitBody(calls);
  assert.equal(body.locationId, L_STADIUM);
  assert.equal("location" in body, false, "the text typed before is not sent with a library place");

  // Another place: its text only.
  await act({ action: "central-calendar-new-event" });
  input({ ccEventPlace: "" }, { value: "other" });
  input({ ccEventField: "location" }, { value: "  Beach   court " });
  input({ ccEventTarget: "team", targetId: U17, targetName: "U17" }, { checked: true });
  ({ body } = await submitBody(calls));
  assert.equal(body.location, "Beach court");
  assert.equal("locationId" in body, false);
});

test("A changing team or location clears the old suggested zone and respects an explicit correction", async () => {
  const locations = LOCATIONS.map(p => p.id === L_HALL ? { ...p, timezone: "Asia/Jakarta" } : p);
  await openCreate({ catalog: { ...CATALOG, locations } });
  const { draft } = state.centralCalendar.form;
  input({ ccEventTarget: "team", targetId: U19, targetName: "U19" }, { checked: true });
  assert.equal(draft.timezone, "Asia/Jakarta");
  input({ ccEventTarget: "team", targetId: U17, targetName: "U17" }, { checked: true });
  assert.equal(draft.timezone, "");
  input({ ccEventTarget: "team", targetId: U17, targetName: "U17" }, { checked: false });
  assert.equal(draft.timezone, "Asia/Jakarta");
  input({ ccEventPlace: "" }, { value: L_STADIUM });
  assert.equal(draft.timezone, "");
  input({ ccEventPlace: "" }, { value: L_HALL });
  input({ ccEventPlace: "" }, { value: "other" });
  assert.equal(draft.timezone, "");
  input({ ccEventField: "timezone" }, { value: "Europe/Paris" });
  input({ ccEventPlace: "" }, { value: L_STADIUM });
  assert.equal(draft.timezone, "Europe/Paris");
});

test("A new venue on an existing timed event exposes both zone choices before a PATCH", async () => {
  const locations = LOCATIONS.map(p => p.id === L_HALL ? { ...p, timezone: "Asia/Jakarta" } : p);
  const calls = await openPanel({ catalog: { ...CATALOG, locations } });
  await act({ action: "central-calendar-edit-event", key: "event:" + E_MATCH + ":" + DAY(1), date: DAY(1) });
  input({ ccEventPlace: "" }, { value: L_HALL });
  await submitCentralCalendarEventForm({ render });
  assert.equal(writesOf(calls).length, 0);
  const mode = dom().querySelector("#ccEvent-timezoneMode");
  assert.match(mode.closest("label").textContent, /15:00 · Europe\/Belgrade/);
  assert.match(mode.options[1].textContent, /Same instant.*Asia\/Jakarta/);
  assert.match(mode.options[2].textContent, /Same local clock.*15:00 · Asia\/Jakarta/);
  input({ ccEventField: "timezoneMode" }, { value: "wall" });
  const { body } = await submitBody(calls);
  assert.deepEqual(body, { expectedRevision: 2, locationId: L_HALL, timezone: "Asia/Jakarta" });
});

test("D2. a new event starts at its team's default place until the place is touched; the hint says where it came from", async () => {
  // A club event for exactly one team: that team's default place.
  await openCreate();
  const form = state.centralCalendar.form;
  assert.equal(form.draft.placeChoice, "", "no team yet: no place");
  input({ ccEventTarget: "team", targetId: U19, targetName: "U19" }, { checked: true });
  assert.equal(form.draft.placeChoice, L_HALL, "U19's default place");
  assert.match(dom().querySelector("[data-cc-event-place] ~ .cc-field-hint").textContent, /^U19's default place\. No address\./, "the hint names the team");
  input({ ccEventTarget: "team", targetId: U17, targetName: "U17" }, { checked: true });
  assert.equal(form.draft.placeChoice, "", "two teams: no default");
  input({ ccEventTarget: "team", targetId: U17, targetName: "U17" }, { checked: false });
  assert.equal(form.draft.placeChoice, L_HALL);
  input({ ccEventTarget: "club", targetId: CLUB, targetName: "First Club" }, { checked: true });
  assert.equal(form.draft.placeChoice, "", "the whole club too: no default");
  input({ ccEventTarget: "club", targetId: CLUB, targetName: "First Club" }, { checked: false });
  input({ ccEventPlace: "" }, { value: L_STADIUM });
  input({ ccEventTarget: "team", targetId: U17, targetName: "U17" }, { checked: true });
  input({ ccEventTarget: "team", targetId: U17, targetName: "U17" }, { checked: false });
  assert.equal(form.draft.placeChoice, L_STADIUM, "touched: the coach's choice stays");
  assert.doesNotMatch(dom().querySelector("[data-cc-event-place] ~ .cc-field-hint").textContent, /default/);

  // A team workspace: its own team's default at once.
  clearAllViewCache();
  resetCentralCalendarForWorkspaceChange();
  state.currentUser.activeWorkspace = { type: "team", scopeId: U19, label: "U19" };
  await openCreate({ workspace: { type: "team", scopeId: U19 } });
  assert.equal(state.centralCalendar.form.draft.placeChoice, L_HALL);
  assert.match(dom().querySelector("[data-cc-event-place] ~ .cc-field-hint").textContent, /^U19's default place\./);
});

test("D3. a private coach (no places): the place is a text alone, sent as location", async () => {
  state.currentUser.activeWorkspace = { type: "private_coach", scopeId: null, label: "Private coaching" };
  state.athletes = [{ athlete_uuid: "aaaaaaaa-0000-4000-8000-000000000001", athlete_id: "1", athlete: "Ana Test" }];
  const calls = await openCreate({ workspace: { type: "private_coach", scopeId: null }, catalog: { types: TYPES, fields: FIELDS, locations: [], teamDefaults: {} } });
  const doc = dom();
  assert.equal(doc.querySelector("[data-cc-event-place]"), null, "no select without places");
  assert.ok(doc.querySelector('[data-cc-event-field="location"]'));
  input({ ccEventField: "location" }, { value: "Park" });
  input({ ccEventTarget: "athlete", targetId: "aaaaaaaa-0000-4000-8000-000000000001", targetName: "Ana Test" }, { checked: true });
  const { body } = await submitBody(calls);
  assert.equal(body.location, "Park");
  assert.equal("locationId" in body, false);
});

// --- 2. The details list --------------------------------------------------------

test("D4. a new event's details: the type's live defaults, again on a type change until touched; untouched sends no fieldIds; the words of the form", async () => {
  const calls = await openCreate();
  const form = state.centralCalendar.form;
  assert.deepEqual(form.draft.fieldIds, [F_WEATHER], "Training's default");
  input({ ccEventField: "eventTypeId" }, { value: T_MATCH });
  assert.deepEqual(form.draft.fieldIds, [F_SCORE, F_OPP], "Match's live defaults (its archived one is not offered)");
  const doc = dom();
  const fieldsets = [...doc.querySelectorAll(".cc-fieldset legend")].map((legend) => legend.textContent);
  assert.ok(fieldsets.includes("Collected after it"), "the Settings screen's heading (1c), not another one");
  assert.ok(fieldsets.includes("Details to fill in after the event"));
  assert.match(doc.body.textContent, /RPE, GPS and test results are under Collected after it\./);
  assert.deepEqual([...doc.querySelectorAll(".cc-detail-row .cc-detail-kind")].map((el) => el.textContent), ["Number · Required", "Short text"]);
  input({ ccEventTarget: "team", targetId: U17, targetName: "U17" }, { checked: true });
  const { body } = await submitBody(calls);
  assert.equal("fieldIds" in body, false, "untouched: the server copies the type's live defaults");
});

test("D5. add, move and remove: the list is sent in its order once touched, and the type no longer re-chooses it", async () => {
  const calls = await openCreate();
  const form = state.centralCalendar.form;
  input({ ccEventField: "eventTypeId" }, { value: T_MATCH });
  let doc = dom();
  assert.deepEqual([...doc.querySelectorAll("[data-cc-event-add-field] option")].map((o) => o.textContent), ["Add a detail…", "Weather", "Pitch was good", "Team mood"]);
  await act({ action: "central-calendar-event-field-add" });
  assert.deepEqual(form.draft.fieldIds, [F_SCORE, F_OPP], "nothing chosen: nothing added");
  input({ ccEventAddField: "" }, { value: F_OLD });
  await act({ action: "central-calendar-event-field-add" });
  assert.deepEqual(form.draft.fieldIds, [F_SCORE, F_OPP], "an archived detail (not in the catalog) is never added");
  input({ ccEventAddField: "" }, { value: F_FEEL });
  await act({ action: "central-calendar-event-field-add" });
  await act({ action: "central-calendar-event-field-move", fieldId: F_FEEL, direction: "up" });
  assert.deepEqual(form.draft.fieldIds, [F_SCORE, F_FEEL, F_OPP]);
  await act({ action: "central-calendar-event-field-move", fieldId: F_FEEL, direction: "up" });
  await act({ action: "central-calendar-event-field-move", fieldId: F_FEEL, direction: "up" });
  assert.deepEqual(form.draft.fieldIds, [F_FEEL, F_SCORE, F_OPP], "the first stays first");
  await act({ action: "central-calendar-event-field-remove", fieldId: F_OPP });
  assert.deepEqual(form.draft.fieldIds, [F_FEEL, F_SCORE]);
  doc = dom();
  assert.equal(doc.querySelector(`[data-action="central-calendar-event-field-move"][data-field-id="${F_FEEL}"][data-direction="up"]`).disabled, true, "the first cannot go up");
  assert.equal(doc.querySelector(`[data-action="central-calendar-event-field-move"][data-field-id="${F_SCORE}"][data-direction="down"]`).disabled, true, "the last cannot go down");
  assert.equal(doc.querySelector(`[data-action="central-calendar-event-field-remove"][data-field-id="${F_SCORE}"]`).getAttribute("aria-label"), "Remove “Our score”");
  input({ ccEventField: "eventTypeId" }, { value: T_TRAINING });
  assert.deepEqual(form.draft.fieldIds, [F_FEEL, F_SCORE], "touched: a type change keeps the list");
  input({ ccEventTarget: "team", targetId: U17, targetName: "U17" }, { checked: true });
  const { body } = await submitBody(calls);
  assert.deepEqual(body.fieldIds, [F_FEEL, F_SCORE]);
});

test("D6. Edit: the event's place and details as they are; an archived place and detail stay marked and are not sent unless changed", async () => {
  const calls = await openPanel({ event: eventView({ locationId: L_OLD, place: { source: "library", locationId: L_OLD, name: "Old ground", address: "Lake road 3", note: null } }) });
  await act({ action: "central-calendar-edit-event", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  const form = state.centralCalendar.form;
  assert.equal(form.mode, "edit");
  let doc = dom();
  const select = doc.querySelector("[data-cc-event-place]");
  assert.equal(select.value, L_OLD);
  assert.equal(select.selectedOptions[0].textContent, "Old ground — Lake road 3 (archived)");
  assert.deepEqual([...doc.querySelectorAll(".cc-detail-row .cc-detail-name")].map((el) => el.textContent), ["Weather", "Our score", "Old note"]);
  assert.match(doc.querySelectorAll(".cc-detail-row .cc-detail-kind")[2].textContent, /Archived/);
  input({ ccEventField: "title" }, { value: "Cup final" });
  let { body } = await submitBody(calls);
  assert.deepEqual(body, { expectedRevision: 2, title: "Cup final" }, "the archived place and detail are not sent");

  // Changing the place: to none, to another library place, to a text.
  for (const [choice, text, expected] of [["", "", { locationId: null }], [L_HALL, "", { locationId: L_HALL }], ["other", "Away ground", { location: "Away ground" }]]) {
    await act({ action: "central-calendar-edit-event", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
    input({ ccEventPlace: "" }, { value: choice });
    assert.equal(state.centralCalendar.form.draft.timezone, "");
    input({ ccEventField: "timezone" }, { value: "Europe/Belgrade" });
    if (text) input({ ccEventField: "location" }, { value: text });
    ({ body } = await submitBody(calls));
    const { expectedRevision, ...rest } = body;
    assert.deepEqual(rest, expected, `place → ${choice || "none"}`);
  }
  assert.ok(eventReads(calls).length >= 4);
});

test("D7. Edit: a type change keeps the list and offers Replace with the new type's details; a type change alone sends no fieldIds", async () => {
  const calls = await openPanel();
  await act({ action: "central-calendar-edit-event", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  const form = state.centralCalendar.form;
  assert.equal(dom().querySelector('[data-action="central-calendar-event-fields-replace"]'), null, "same type: nothing to replace");
  input({ ccEventField: "eventTypeId" }, { value: T_TRAINING });
  assert.deepEqual(form.draft.fieldIds, [F_WEATHER, F_SCORE, F_OLD], "18.7: the type alone never changes the list");
  assert.ok(dom().querySelector('[data-action="central-calendar-event-fields-replace"]'));
  let { body } = await submitBody(calls);
  assert.deepEqual(body, { expectedRevision: 2, eventTypeId: T_TRAINING });

  await act({ action: "central-calendar-edit-event", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  input({ ccEventField: "eventTypeId" }, { value: T_TRAINING });
  await act({ action: "central-calendar-event-fields-replace" });
  assert.deepEqual(state.centralCalendar.form.draft.fieldIds, [F_WEATHER]);
  assert.equal(dom().querySelector('[data-action="central-calendar-event-fields-replace"]'), null);
  ({ body } = await submitBody(calls));
  assert.deepEqual(body, { expectedRevision: 2, eventTypeId: T_TRAINING, fieldIds: [F_WEATHER] });
});

test("D8. an event with no type (a moved team's, D41): the card and the form read the kind's word, the type starts at Choose a type and is not sent unless chosen", async () => {
  const untyped = eventItem(E_MATCH, DAY(1), { eventTypeId: null, eventTypeLabel: null, details: { selected: 0, filled: 0, required: 0, filledRequired: 0 } });
  const calls = await openPanel({ items: [untyped], event: eventView({ eventTypeId: null, eventTypeLabel: null, fields: [] }) });
  assert.match(dom().querySelector(".cc-panel-kind").textContent, /Event · Match · 18 athletes/, "the kind's word");
  await act({ action: "central-calendar-edit-event", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  const doc = dom();
  const select = doc.querySelector('[data-cc-event-field="eventTypeId"]');
  assert.ok(select, "a type can be chosen");
  assert.equal(select.selectedOptions[0].textContent, "Choose a type");
  input({ ccEventField: "title" }, { value: "Cup final" });
  const { body } = await submitBody(calls);
  assert.deepEqual(body, { expectedRevision: 2, title: "Cup final" }, "no eventTypeId: the server keeps the stored one");
});

// --- 3. The panel ----------------------------------------------------------------

test("D9. the panel's place, for everyone who sees the card: a library place with its address, note and Open in maps; a one-off text; no read for it", async () => {
  const calls = await openPanel();
  let doc = dom();
  assert.equal(doc.querySelector(".cc-panel-place-name").textContent, "City stadium");
  assert.match(doc.querySelector(".cc-panel-place-address").textContent, /^Main street 1, Novi Sad/);
  assert.equal(doc.querySelector(".cc-panel-place-note").textContent, "Gate B");
  const maps = doc.querySelector(".cc-panel a.cc-maps");
  assert.equal(maps.getAttribute("href"), "https://www.google.com/maps/search/?api=1&query=Main%20street%201%2C%20Novi%20Sad");
  assert.equal(maps.getAttribute("target"), "_blank");
  assert.equal(maps.getAttribute("rel"), "noopener noreferrer");
  // A reader's event: its place, nothing of the details, no event read.
  const before = calls.length;
  await act({ action: "central-calendar-open-item", key: `event:${E_READ}:${DAY(2)}`, date: DAY(2) });
  doc = dom();
  assert.equal(doc.querySelector(".cc-panel-place").textContent.trim(), "Room 4");
  assert.equal(doc.querySelector(".cc-panel a.cc-maps"), null, "no address, no link");
  assert.equal(doc.querySelector(".cc-panel-details"), null);
  assert.equal(doc.querySelector('[data-action="central-calendar-enter-details"]'), null);
  assert.equal(eventReads(calls.slice(before), E_READ).length, 0, "T7: a reader never reads the event");
  // A library place without an address: no link.
  assert.equal(new JSDOM(view.renderCentralCalendarCardHtml(eventItem(E_MATCH, DAY(1), { place: { source: "library", locationId: L_HALL, name: "Hall", address: null, note: null } }), { teams: TEAMS })).window.document.querySelector(".cc-card-place").textContent, "Hall");
});

test("D10. a manager's event with details: one read on open, each value in words, the count in words; none for a manager's event without details", async () => {
  const calls = await openPanel();
  assert.equal(eventReads(calls).length, 1, "T: one GET /:id");
  const doc = dom();
  assert.equal(doc.querySelector(".cc-panel-details .cc-panel-note").textContent, "1 of 3 filled in · 1 required detail is still empty.");
  assert.deepEqual([...doc.querySelectorAll(".cc-detail-value")].map((row) => `${row.querySelector("dt").textContent}=${row.querySelector("dd").textContent}`), [
    "Weather=Snow", "Our score (required)=Not filled in", "Old note=Not filled in",
  ]);
  assert.ok(doc.querySelector(`[data-action="central-calendar-enter-details"][data-key="event:${E_MATCH}:${DAY(1)}"]`));
  // A manager's planned event without chosen details: since K2c-1 the panel
  // reads it once for its links (the manager's GO (a)), and shows no details.
  clearAllViewCache();
  resetCentralCalendarForWorkspaceChange();
  const plain = await openPanel({ items: [eventItem(E_MATCH, DAY(1), { details: { selected: 0, filled: 0, required: 0, filledRequired: 0 } })] });
  assert.equal(eventReads(plain).length, 1);
  assert.equal(dom().querySelector(".cc-panel-details"), null);
  // A manager's cancelled event without details: nothing to link, no read.
  clearAllViewCache();
  resetCentralCalendarForWorkspaceChange();
  const cancelled = await openPanel({ items: [eventItem(E_MATCH, DAY(1), { cancelled: true, status: "cancelled", details: { selected: 0, filled: 0, required: 0, filledRequired: 0 } })] });
  assert.equal(eventReads(cancelled).length, 0);
});

test("D11. the panel's read fails: a sentence and Try again, which reads once more", async () => {
  let fail = true;
  const calls = await openPanel({ event: (call) => (fail ? { status: 503, body: { error: "database_busy", message: "?" } } : { status: 200, body: { event: eventView() } }) });
  let doc = dom();
  assert.equal(doc.querySelector('.cc-panel-details [role="alert"]').textContent, "The details could not be read.");
  fail = false;
  await act({ action: "central-calendar-details-retry" });
  doc = dom();
  assert.equal(eventReads(calls).length, 2);
  assert.match(doc.querySelector(".cc-panel-details").textContent, /1 of 3 filled in/);
  // The event is no longer this coach's (the identical 404): no Try again.
  clearAllViewCache();
  resetCentralCalendarForWorkspaceChange();
  await openPanel({ event: () => NOT_FOUND });
  doc = dom();
  assert.equal(doc.querySelector('.cc-panel-details [role="alert"]').textContent, "This event is no longer available in this workspace.");
  assert.equal(doc.querySelector('[data-action="central-calendar-details-retry"]'), null);
});

// --- 4. Enter details ------------------------------------------------------------

async function openValues(options = {}) {
  const calls = await openPanel(options);
  await act({ action: "central-calendar-enter-details", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  return calls;
}

test("D12. Enter details: one input per detail by its kind; a hidden option the value names stays offered; numbers with a comma, bounds and three decimals", async () => {
  const calls = await openValues({ event: eventView({ fields: [...eventView().fields.slice(0, 2),
    { fieldId: F_GOOD, label: "Pitch was good", description: null, valueKind: "yes_no", unit: null, minValue: null, maxValue: null, required: false, archived: false, options: [], value: true },
    { fieldId: F_FEEL, label: "Team mood", description: null, valueKind: "scale_1_5", unit: null, minValue: null, maxValue: null, required: false, archived: false, options: [], value: 4 },
    { fieldId: F_OPP, label: "Opponent", description: null, valueKind: "short_text", unit: null, minValue: null, maxValue: null, required: false, archived: false, options: [], value: "Borac" },
    { fieldId: F_OLD, label: "Temperature", description: null, valueKind: "number", unit: "°C", minValue: -40, maxValue: 50, required: false, archived: false, options: [], value: null },
  ] }) });
  assert.equal(eventReads(calls).length, 2, "the panel's read, then the form's own (the latest values)");
  const form = state.centralCalendar.form;
  assert.equal(form.mode, "values");
  const doc = dom();
  const weather = doc.querySelector(`select[data-cc-event-value="${F_WEATHER}"]`);
  assert.deepEqual([...weather.options].map((o) => o.textContent), ["Not filled in", "Sunny", "Rain", "Snow (hidden)"]);
  assert.equal(weather.value, O_SNOW);
  const score = doc.querySelector(`input[data-cc-event-value="${F_SCORE}"]`);
  assert.equal(score.getAttribute("inputmode"), "decimal", "it cannot be negative: the decimal keypad");
  assert.equal(doc.querySelector(`input[data-cc-event-value="${F_OLD}"]`).hasAttribute("inputmode"), false, "it can be negative: the iOS decimal keypad has no minus key");
  assert.match(score.closest(".cc-field").textContent, /Goals we scored From 0 to 99 goals\./);
  assert.deepEqual([...doc.querySelectorAll(`input[data-cc-event-value="${F_GOOD}"]`)].map((r) => `${r.value}:${r.checked}`), ["yes:true", "no:false", ":false"]);
  assert.deepEqual([...doc.querySelectorAll(`input[data-cc-event-value="${F_FEEL}"]`)].map((r) => r.value), ["1", "2", "3", "4", "5", ""]);
  assert.equal(doc.querySelector(`input[data-cc-event-value="${F_OPP}"]`).value, "Borac");
  // A radio counts only when it is the chosen one.
  input({ ccEventValue: F_GOOD }, { value: "no", type: "radio", checked: false });
  assert.equal(form.draft.values[F_GOOD], "yes");
  for (const [raw, error] of [["abc", "Use a number with at most three decimals."], ["1,2345", "Use a number with at most three decimals."], ["100", "Use a number from 0 to 99 goals."]]) {
    input({ ccEventValue: F_SCORE }, { value: raw });
    await submitCentralCalendarEventForm({ render });
    assert.equal(form.errors[`value:${F_SCORE}`], error, raw);
    assert.equal(dom().querySelector(`input[data-cc-event-value="${F_SCORE}"]`).getAttribute("aria-invalid"), "true");
  }
  input({ ccEventValue: F_OPP }, { value: "Bor\u200bac" });
  await submitCentralCalendarEventForm({ render });
  assert.equal(form.errors[`value:${F_OPP}`], "Remove the hidden or control characters.", "boundedText's rule, as the server reads it");
  input({ ccEventValue: F_OPP }, { value: "Borac" });
  assert.equal(writesOf(calls).length, 0, "nothing is sent while a value is wrong");
  // Nothing changed: nothing is sent.
  input({ ccEventValue: F_SCORE }, { value: "" });
  await submitCentralCalendarEventForm({ render });
  assert.equal(form.error, "Nothing changed: change a detail, or Close.");
  assert.equal(writesOf(calls).length, 0);
});

test("D13. Save details: only the changed values, an emptied one as null, with a fresh requestKey and the revision; the calendar and the panel are read again", async () => {
  const calls = await openValues();
  const ranges = rangeReads(calls).length;
  input({ ccEventValue: F_WEATHER }, { value: "" });
  input({ ccEventValue: F_SCORE }, { value: " 2,5 " });
  input({ ccEventValue: F_OLD }, { value: "   " });
  const { write, requestKey, body } = await submitBody(calls);
  assert.equal(write.url, `/api/calendar/events/${E_MATCH}/fields`);
  assert.equal(write.method, "POST");
  assert.match(requestKey, UUID);
  assert.deepEqual(body, { expectedRevision: 2, values: [{ fieldId: F_WEATHER, value: null }, { fieldId: F_SCORE, value: 2.5 }] }, "Snow kept as it was is never sent; spaces alone are no change");
  const cal = state.centralCalendar;
  assert.equal(cal.form, null);
  assert.equal(cal.notice, "The details of “Cup match” were saved.");
  assert.equal(rangeReads(calls).length, ranges + 1, "the calendar is read again (its status and counts)");
  assert.equal(eventReads(calls).length, 3, "and the panel's details");
  const doc = dom();
  assert.equal(doc.querySelector(".cc-panel-details .cc-panel-note").textContent, "1 of 3 filled in.");
  assert.match(doc.querySelector(`.cc-card[data-key="event:${E_MATCH}:${DAY(1)}"] .cc-card-count`).textContent, /Details 1\/3/);
});

test("D14. a lost answer: Result not confirmed, nothing sent by itself; Check result sends the SAME key and body; leaving it leaves a line for this event", async () => {
  const calls = await openValues({ loseFirstAnswer: true });
  input({ ccEventValue: F_SCORE }, { value: "3" });
  await submitCentralCalendarEventForm({ render });
  const form = state.centralCalendar.form;
  assert.ok(form.unconfirmed, "Result not confirmed");
  assert.match(dom().querySelector(".cc-unconfirmed").textContent, /Result not confirmed/);
  assert.equal(writesOf(calls).length, 1);
  await tick();
  assert.equal(writesOf(calls).length, 1, "never sent again by itself");
  await act({ action: "central-calendar-event-form-close" });
  assert.match(dom().querySelector(".cc-uncertain-line").textContent, /Check the details of “Cup match”/);
  // Enter details again: the earlier result is checked first.
  await act({ action: "central-calendar-enter-details", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  assert.equal(state.centralCalendar.form.pending, true);
  assert.match(dom().querySelector(".cc-panel").textContent, /The details of “Cup match” were sent, but the answer was lost/);
  await act({ action: "central-calendar-event-check-result" });
  const writes = writesOf(calls);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].body, writes[0].body, "the same key and body");
  assert.equal(state.centralCalendar.form, null);
  assert.match(state.centralCalendar.notice, /were saved/);
  assert.equal(centralCalendarUncertainWrites().length, 0);
});

test("D15. the refusals: invalid_value marks its detail; field_not_available and event_changed read the event again with their sentence", async () => {
  let answer = { status: 400, body: { error: "invalid_value", message: "server text", fieldId: F_SCORE } };
  let calls = await openValues({ fields: () => answer });
  input({ ccEventValue: F_SCORE }, { value: "7" });
  await submitCentralCalendarEventForm({ render });
  const form = state.centralCalendar.form;
  assert.equal(form.errors[`value:${F_SCORE}`], "This value is not accepted for this detail. Check it.");
  assert.equal(form.error, "Check the marked fields. Nothing was saved.");
  assert.doesNotMatch(dom().body.textContent, /server text/);

  answer = { status: 400, body: { error: "field_not_available", message: "?" } };
  await submitCentralCalendarEventForm({ render });
  assert.equal(state.centralCalendar.form, null);
  assert.match(state.centralCalendar.notice, /^Nothing was saved: one of these details is no longer on the event/);
  assert.equal(state.centralCalendar.panel.key, `event:${E_MATCH}:${DAY(1)}`, "the event's panel stays open");

  clearAllViewCache();
  resetCentralCalendarForWorkspaceChange();
  answer = { status: 409, body: { error: "event_changed", message: "?", current: { revision: 3 } } };
  calls = await openValues({ fields: () => answer });
  input({ ccEventValue: F_SCORE }, { value: "7" });
  await submitCentralCalendarEventForm({ render });
  assert.equal(state.centralCalendar.form, null);
  assert.ok(state.centralCalendar.notice, "event_changed has its sentence");
  assert.ok(rangeReads(calls).length >= 2);
});

test("D16. a Check result settles only on an answer given after the request record: invalid_value does, a 503 does not", async () => {
  let answer = { throwNetworkError: true };
  const calls = await openValues({ fields: () => answer });
  input({ ccEventValue: F_SCORE }, { value: "7" });
  await submitCentralCalendarEventForm({ render });
  assert.ok(state.centralCalendar.form.unconfirmed);
  answer = { status: 503, body: { error: "database_busy", message: "?" } };
  await act({ action: "central-calendar-event-check-result" });
  assert.ok(state.centralCalendar.form.unconfirmed, "a 503 says nothing about the write");
  answer = { status: 400, body: { error: "invalid_value", message: "?", fieldId: F_SCORE } };
  await act({ action: "central-calendar-event-check-result" });
  const form = state.centralCalendar.form;
  assert.ok(!form.unconfirmed, "invalid_value is given after the request record: nothing was saved");
  assert.equal(form.errors[`value:${F_SCORE}`], "This value is not accepted for this detail. Check it.");
  const bodies = writesOf(calls).map((call) => JSON.stringify(call.body));
  assert.equal(new Set(bodies).size, 1, "every check sends the same key and body");
});

test("D17. Enter details on an event cancelled meanwhile, or not the coach's any more: the form closes with a sentence, nothing is sent", async () => {
  let calls = await openPanel({ event: eventView({ status: "cancelled" }) });
  await act({ action: "central-calendar-enter-details", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  assert.equal(state.centralCalendar.form, null);
  assert.equal(state.centralCalendar.notice, "This event was cancelled; its details can no longer be entered.");
  assert.equal(writesOf(calls).length, 0);
  // The event is no longer the coach's (the identical 404): the same neutral sentence as Edit.
  clearAllViewCache();
  resetCentralCalendarForWorkspaceChange();
  await openPanel();
  calls = installFetchMock(server({ event: () => NOT_FOUND }));
  await act({ action: "central-calendar-enter-details", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  assert.equal(state.centralCalendar.form, null);
  assert.equal(state.centralCalendar.notice, "This event is no longer available in this workspace.");
  assert.equal(writesOf(calls).length, 0);
  // A cancelled event's panel shows its details without Enter details.
  const cancelled = eventItem(E_MATCH, DAY(1), { status: "cancelled", cancelled: true });
  const parts = centralCalendarEventDetailsParts(cancelled, { key: cancelled.key, loading: false, error: "", event: eventView() });
  assert.equal(parts.count, "1/3", "the section's header count");
  const html = parts.body;
  assert.match(html, /1 of 3 filled in/);
  assert.equal(html.includes("central-calendar-enter-details"), false);
});

// --- 5. The cards ----------------------------------------------------------------

test("D18. every card wears its type's icon and colour from the card itself (K2b-1d3): a manager's, a reader's and the athlete's; no catalog read for the cards", async () => {
  // A reader's card of a system type (a type's look, no type id) and the athlete's reduced card of a club's type.
  const reader = { ...readerItem(DAY(2)), eventTypeIconKey: "flag", eventTypeColorKey: "teal" };
  const athleteCard = {
    key: `event:e0000000-0000-4000-8000-0000000000bb:${DAY(3)}`, kind: "event", date: DAY(3), title: "Away trip", eventKind: "travel", eventTypeLabel: "Travel",
    eventTypeIconKey: "trophy", eventTypeColorKey: "rose", span: { from: DAY(3), to: DAY(3) }, startTime: "08:00", endTime: "10:00", timezone: "Europe/Belgrade",
    location: null, place: null, status: "planned", cancelled: false, teamIds: [U17], links: { eventId: "e0000000-0000-4000-8000-0000000000bb" },
  };
  const calls = installFetchMock(server({ items: [eventItem(E_MATCH, DAY(1)), reader, athleteCard] }));
  await loadCentralCalendar({ render });
  await tick();
  assert.equal(typesReads(calls).length, 0, "the cards read no catalog");
  const doc = dom();
  const tintOf = (key) => {
    const icon = doc.querySelector(`.cc-card[data-key="${key}"] svg.cc-card-icon`);
    return { tinted: icon.classList.contains("has-type-color"), style: icon.closest(".cc-type-tint")?.getAttribute("style") ?? null };
  };
  assert.deepEqual(tintOf(`event:${E_MATCH}:${DAY(1)}`), { tinted: true, style: "--cc-type-color: var(--cc-team-2)" }, "indigo is the third colour");
  assert.deepEqual(tintOf(reader.key), { tinted: true, style: "--cc-type-color: var(--cc-team-0)" }, "a reader's card: its type's colour too");
  assert.deepEqual(tintOf(athleteCard.key), { tinted: true, style: "--cc-type-color: var(--cc-team-6)" }, "the athlete's card: rose");
  assert.equal(view.centralCalendarItemIconKey(eventItem(E_MATCH, DAY(1))), "football", "a manager's card: the type's icon");
  assert.equal(view.centralCalendarItemIconKey(reader), "flag", "a reader's card: the type's icon");
  assert.equal(view.centralCalendarItemIconKey(athleteCard), "trophy", "the athlete's card: the type's icon");
  // The month view's mini card wears it too (K2b-1d3, LOW-4).
  await act({ action: "central-calendar-view", view: "month" });
  await tick();
  assert.equal(state.centralCalendar.view, "month");
  const mini = dom().querySelector(`.cc-mini[data-key="event:${E_MATCH}:${DAY(1)}"] svg.cc-mini-icon`);
  assert.ok(mini, "the month view draws the manager's card as a mini card");
  assert.ok(mini.classList.contains("has-type-color"));
  assert.equal(mini.closest(".cc-type-tint").getAttribute("style"), "--cc-type-color: var(--cc-team-2)");
  await act({ action: "central-calendar-view", view: "week" });
  await tick();
  // The panel wears the same look.
  await act({ action: "central-calendar-open-item", key: reader.key, date: DAY(2) });
  const panelIcon = dom().querySelector(".cc-panel .cc-type-tint");
  assert.ok(panelIcon, "the panel's icon is tinted too");
  assert.equal(panelIcon.getAttribute("style"), "--cc-type-color: var(--cc-team-0)");
  assert.equal(panelIcon.closest(".cc-panel-kind").classList.contains("is-cancelled"), false, "a planned event's panel line is not marked cancelled");
  // The new event form reads the catalog, once.
  await act({ action: "central-calendar-new-event" });
  await tick();
  assert.equal(typesReads(calls).length, 1, "the form reads the catalog when it opens");
});

test("D18d (MEDIUM-B). a cancelled event: its card, mini card and panel carry is-cancelled around the tinted icon (the stylesheet mutes it)", async () => {
  const cancelled = eventItem(E_MATCH, DAY(1), { status: "cancelled", cancelled: true });
  installFetchMock(server({ items: [cancelled] }));
  await loadCentralCalendar({ render });
  await tick();
  await act({ action: "central-calendar-toggle-cancelled" });
  const card = dom().querySelector(`.cc-card[data-key="${cancelled.key}"]`);
  assert.ok(card.classList.contains("is-cancelled"));
  assert.ok(card.querySelector("svg.cc-card-icon.has-type-color"), "the icon under is-cancelled");
  await act({ action: "central-calendar-open-item", key: cancelled.key, date: DAY(1) });
  const kind = dom().querySelector(".cc-panel .cc-panel-kind");
  assert.ok(kind.classList.contains("is-cancelled"), "the panel's kind line says cancelled");
  assert.ok(kind.querySelector("svg.cc-panel-icon.has-type-color"));
  await act({ action: "central-calendar-close-panel" });
  await act({ action: "central-calendar-view", view: "month" });
  await tick();
  const mini = dom().querySelector(`.cc-mini[data-key="${cancelled.key}"]`);
  assert.ok(mini.classList.contains("is-cancelled"));
  assert.ok(mini.querySelector("svg.cc-mini-icon.has-type-color"));
});

test("D18b. a moved team's event (D41, null keys) shows its kind's icon untinted; a key outside the library or the palette is ignored", () => {
  const nulls = eventItem(E_MATCH, DAY(1), { eventTypeIconKey: null, eventTypeColorKey: null });
  assert.equal(view.centralCalendarItemIconKey(nulls), "trophy", "the kind's icon (match)");
  assert.equal(view.centralCalendarItemColorIndex(nulls), -1);
  const foreign = eventItem(E_MATCH, DAY(1), { eventTypeIconKey: "not-an-icon", eventTypeColorKey: "magenta" });
  assert.equal(view.centralCalendarItemIconKey(foreign), "trophy", "an icon outside the library: the kind's");
  assert.equal(view.centralCalendarItemColorIndex(foreign), -1, "a colour outside the palette: no tint");
  assert.equal(view.centralCalendarItemIconKey({ ...nulls, eventKind: "unknown" }), "calendar-event", "no kind's icon: the event icon");
  assert.equal(view.centralCalendarItemColorIndex({ kind: "planned", eventTypeColorKey: "teal" }), -1, "only an event card is tinted");
});

test("D18c. rendered: a card with null keys and one with foreign keys wear the kind's icon, untinted", async () => {
  const nulls = eventItem(E_MATCH, DAY(1), { eventTypeIconKey: null, eventTypeColorKey: null });
  const foreign = { ...readerItem(DAY(2)), eventTypeIconKey: "not-an-icon", eventTypeColorKey: "magenta" };
  installFetchMock(server({ items: [nulls, foreign] }));
  await loadCentralCalendar({ render });
  await tick();
  const doc = dom();
  for (const key of [nulls.key, foreign.key]) {
    const icon = doc.querySelector(`.cc-card[data-key="${key}"] svg.cc-card-icon`);
    assert.ok(icon, key);
    assert.equal(icon.classList.contains("has-type-color"), false);
    assert.equal(icon.closest(".cc-type-tint"), null);
  }
});

test("D19. a Settings → Calendar change drops the form's catalog and reads the calendar again: the cards wear the new look", async () => {
  const calls = installFetchMock(server());
  await loadCentralCalendar({ render });
  await tick();
  await act({ action: "central-calendar-new-event" });
  await tick();
  await act({ action: "central-calendar-event-form-close" });
  assert.equal(typesReads(calls).length, 1);
  centralCalendarCatalogChanged();
  assert.equal(state.centralCalendar.eventTypes, null);
  assert.equal(state.centralCalendar.eventCatalog, null);
  const before = rangeReads(calls).length;
  await loadCentralCalendar({ render });
  await tick();
  assert.equal(rangeReads(calls).length, before + 1, "the calendar is read again");
  assert.equal(typesReads(calls).length, 1, "the cards still read no catalog");
});

test("D20. Awaiting details: after RPE, a result and attendance, before device data; its sentence; Details x/y beside RPE", () => {
  const card = (overrides) => eventItem(E_MATCH, DAY(1), { status: "awaiting_entry", ...overrides });
  const missing = { selected: 3, filled: 1, required: 2, filledRequired: 1 };
  assert.deepEqual(view.centralCalendarStatusBadge(card({ details: missing, expects: ["device_data"] })), { label: "Awaiting details", tone: "awaiting" }, "before device data");
  assert.equal(view.centralCalendarStatusBadge(card({ details: missing, expects: ["rpe"], rpe: { asked: 10, submitted: 3 } })).label, "Awaiting RPE", "after RPE");
  assert.equal(view.centralCalendarStatusBadge(card({ details: missing, attendance: { present: 1, roster: 3, needsState: 2 } })).label, "Awaiting attendance");
  assert.equal(view.centralCalendarStatusBadge(card({ details: { ...missing, filledRequired: 2 }, expects: ["device_data"] })).label, "Awaiting device data", "every required one is filled");
  assert.equal(view.centralCalendarStatusSentence(card({ details: missing })), "The event has ended and 1 required detail is still empty.");
  assert.equal(view.centralCalendarStatusSentence(card({ details: { ...missing, required: 3 } })), "The event has ended and 2 required details are still empty.");
  assert.equal(view.centralCalendarCountLabel(card({ details: missing })), "Details 1/3", "Q4: whenever the event has chosen details");
  assert.equal(view.centralCalendarCountLabel(card({ details: missing, rpe: { asked: 10, submitted: 3 } })), "RPE 3/10 · Details 1/3");
  assert.equal(view.centralCalendarCountLabel(card({ details: { selected: 0, filled: 0, required: 0, filledRequired: 0 } })), "");
  assert.equal(view.centralCalendarCountLabel(readerItem(DAY(2))), "", "a reader's card has no details");
  // Before it is due: what its details ask for, never "nothing is expected".
  const planned = (details) => eventItem(E_MATCH, DAY(1), { status: "none", expects: [], details });
  assert.equal(view.centralCalendarStatusSentence(planned({ selected: 2, filled: 0, required: 1, filledRequired: 0 })), "Its required details are due after the event.");
  assert.equal(view.centralCalendarStatusSentence(planned({ selected: 2, filled: 0, required: 0, filledRequired: 0 })), "Nothing is required after this event; its details are optional.");
  assert.equal(view.centralCalendarStatusSentence({ ...readerItem(DAY(2)), status: "none" }), "Nothing is expected after this event.", "no details: as before");
});

// --- 6. The review round (code, mobile, UX) ----------------------------------

test("D21. a dirty Enter details form asks before it goes: No keeps it with its values, Yes closes it", async () => {
  await openValues();
  input({ ccEventValue: F_SCORE }, { value: "3" });
  confirmAnswer = false;
  await act({ action: "central-calendar-event-form-close" });
  assert.equal(state.centralCalendar.form?.mode, "values", "kept");
  assert.equal(state.centralCalendar.form.draft.values[F_SCORE], "3");
  assert.deepEqual(questions, ["Discard the details you have not saved?"]);
  confirmAnswer = true;
  await act({ action: "central-calendar-event-form-close" });
  assert.equal(state.centralCalendar.form, null);
});

test("D22. an answer that lands after the coach left the saving form reads the panel's details again: the card and the panel agree", async () => {
  let release;
  const fieldsGate = new Promise((resolve) => { release = resolve; });
  const calls = await openValues({ fieldsGate });
  input({ ccEventValue: F_SCORE }, { value: "2" });
  const sending = submitCentralCalendarEventForm({ render });
  await tick();
  assert.ok(state.centralCalendar.form.busy, "in flight");
  await act({ action: "central-calendar-event-form-close" });
  assert.equal(state.centralCalendar.form, null, "left while in flight");
  // The read made on leaving finishes first (the slow answer is still away):
  // the panel shows the values from before the write.
  await tick();
  await tick();
  assert.equal(dom().querySelector(".cc-panel-details .cc-panel-note").textContent, "1 of 3 filled in · 1 required detail is still empty.");
  const readsBefore = eventReads(calls).length;
  release();
  await sending;
  await tick();
  await tick();
  assert.ok(eventReads(calls).length > readsBefore, "the panel's details are read again");
  const doc = dom();
  assert.equal(doc.querySelector(".cc-panel-details .cc-panel-note").textContent, "2 of 3 filled in.");
  assert.match(doc.querySelector(`.cc-card[data-key="event:${E_MATCH}:${DAY(1)}"] .cc-card-count`).textContent, /Details 2\/3/);
  assert.match(state.centralCalendar.notice, /The details of “Cup match” were saved\./);
});

test("D23. the same number written another way is no change: '2,5' over a stored 2.5 sends nothing", async () => {
  const calls = await openValues({ event: eventView({ fields: eventView().fields.map((f) => (f.fieldId === F_SCORE ? { ...f, value: 2.5 } : f)) }) });
  input({ ccEventValue: F_SCORE }, { value: "2,5" });
  await submitCentralCalendarEventForm({ render });
  assert.equal(state.centralCalendar.form.error, "Nothing changed: change a detail, or Close.");
  assert.equal(writesOf(calls).length, 0);
});

test("D24. the place comes after Who is it for?; Another place says how to leave it empty; the club's places are one group", async () => {
  await openCreate();
  const doc = dom();
  const form = doc.querySelector(".cc-event-form");
  const targets = form.querySelector("[data-cc-event-target]");
  const place = form.querySelector("[data-cc-event-place]");
  assert.ok(targets.compareDocumentPosition(place) & 4, "the place follows the targets it depends on");
  assert.deepEqual([...place.querySelectorAll("optgroup")].map((g) => g.getAttribute("label")), ["The club's places"]);
  input({ ccEventPlace: "" }, { value: "other" });
  const text = dom().querySelector('[data-cc-event-field="location"]').closest(".cc-field");
  assert.equal(text.querySelector(".cc-field-label").textContent, "Another place");
  assert.equal(text.querySelector(".cc-field-hint").textContent, "Leave it empty for no place.");
});

test("D25. the platform edits as support: its catalog is not the club's - the event's place is not called archived and no detail is offered", async () => {
  state.currentUser.activeWorkspace = { type: "platform", scopeId: null, label: "Platform" };
  await openPanel({
    workspace: { type: "platform", scopeId: null },
    catalog: { types: TYPES, fields: FIELDS, locations: [], teamDefaults: {} },
  });
  await act({ action: "central-calendar-edit-event", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  const doc = dom();
  const select = doc.querySelector("[data-cc-event-place]");
  assert.equal(select.selectedOptions[0].textContent, "City stadium — Main street 1, Novi Sad", "not '(archived)'");
  assert.equal(doc.querySelector("[data-cc-event-add-field]"), null);
  assert.deepEqual([...doc.querySelectorAll(".cc-detail-row .cc-detail-name")].map((el) => el.textContent), ["Weather", "Our score", "Old note"], "the event's own list stays");
});

test("D26. a panel opened again shows Loading, never the earlier read's values; a catalog read a Settings write overtook is read again", async () => {
  await openPanel();
  await act({ action: "central-calendar-close-panel" });
  renders.length = 0;
  await act({ action: "central-calendar-open-item", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  const firstWithPanel = renders.find((html) => html.includes("cc-panel-details"));
  assert.match(firstWithPanel, /Loading the details/);

  clearAllViewCache();
  resetCentralCalendarForWorkspaceChange();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let n = 0;
  const calls = installFetchMock(server({
    items: [readerItem(DAY(2))],
    catalog: async () => {
      n += 1;
      if (n === 1) await gate;
      return { status: 200, body: CATALOG };
    },
  }));
  await loadCentralCalendar({ render });
  const opening = act({ action: "central-calendar-new-event" });
  await tick();
  centralCalendarCatalogChanged();
  release();
  await opening;
  await tick();
  assert.equal(typesReads(calls).length, 2, "read again after the Settings write");
  assert.equal(state.centralCalendar.form.loading, false);
  assert.ok(state.centralCalendar.eventCatalog, "the newer catalog is kept");
});

// --- 7. The independent review (PR #349) --------------------------------------------

const F6 = ["f6000000-0000-4000-8000-000000000001", "f6000000-0000-4000-8000-000000000002", "f6000000-0000-4000-8000-000000000003", "f6000000-0000-4000-8000-000000000004", "f6000000-0000-4000-8000-000000000005", "f6000000-0000-4000-8000-000000000006"];
const textField = (fieldId, label, value) => ({ fieldId, label, description: null, valueKind: "short_text", unit: null, minValue: null, maxValue: null, required: false, archived: false, options: [], value });

test("D27. a panel opened before its card had details reads them on the next calendar answer; a refresh reads them again only when the event changed", async () => {
  // The fake as it stands: the card and the manager's view of the event.
  let current = eventView({ fields: [], revision: 2 });
  let item = eventItem(E_MATCH, DAY(1), { details: { selected: 0, filled: 0, required: 0, filledRequired: 0 } });
  const install = () => installFetchMock(server({ items: [item], event: () => ({ status: 200, body: { event: current } }) }));
  let calls = install();
  await loadCentralCalendar({ render });
  await tick();
  await act({ action: "central-calendar-open-item", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  // K2c-1: the open panel of a manager's planned event reads it once for its links.
  assert.equal(eventReads(calls).length, 1, "no details: one read for the links");
  // Details are chosen elsewhere meanwhile; the coach reads the calendar again.
  current = eventView({ revision: 3, fields: F6.map((id, i) => textField(id, `Detail ${i + 1}`, i < 4 ? `v${i + 1}` : null)) });
  item = eventItem(E_MATCH, DAY(1), { revision: 3, details: { selected: 6, filled: 4, required: 0, filledRequired: 0 } });
  calls = install();
  await act({ action: "central-calendar-retry" });
  await tick();
  assert.equal(eventReads(calls).length, 1, "exactly one GET /:id");
  assert.equal(dom().querySelector(".cc-panel-details .cc-panel-note").textContent, "4 of 6 filled in.");
  // The same event again: no read; a change elsewhere (a new revision, the same counts): one more.
  await act({ action: "central-calendar-retry" });
  await tick();
  assert.equal(eventReads(calls).length, 1, "unchanged: nothing read again");
  current = eventView({ revision: 4, fields: F6.map((id, i) => textField(id, `Detail ${i + 1}`, i < 4 ? `w${i + 1}` : null)) });
  item = eventItem(E_MATCH, DAY(1), { revision: 4, details: { selected: 6, filled: 4, required: 0, filledRequired: 0 } });
  calls = install();
  await act({ action: "central-calendar-retry" });
  await tick();
  assert.equal(eventReads(calls).length, 1, "the event changed: read again");
  assert.match(dom().querySelector(".cc-panel-details").textContent, /w1/);
});

test("D28. invalid_value that names no detail of the form says so in words and marks nothing", async () => {
  for (const fieldId of [undefined, "f9999999-0000-4000-8000-000000000009"]) {
    clearAllViewCache();
    resetCentralCalendarForWorkspaceChange();
    await openValues({ fields: () => ({ status: 400, body: { error: "invalid_value", message: "?", ...(fieldId ? { fieldId } : {}) } }) });
    input({ ccEventValue: F_SCORE }, { value: "7" });
    await submitCentralCalendarEventForm({ render });
    const form = state.centralCalendar.form;
    assert.equal(form.error, "A value was not accepted. Check the details and save again. Nothing was saved.", String(fieldId));
    assert.deepEqual(Object.keys(form.errors).filter((key) => key.startsWith("value:")), [], "nothing marked");
    assert.equal(dom().querySelector('.cc-panel [aria-invalid="true"]'), null);
  }
});

test("D29. a late read of event A never lands in the panel of event B opened meanwhile", async () => {
  const E_B = "e0000000-0000-4000-8000-0000000000bb";
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const viewB = eventView({ id: E_B, title: "Friendly", revision: 1, fields: [textField(F_OPP, "Opponent", "Sloga")] });
  const calls = installFetchMock(server({
    items: [eventItem(E_MATCH, DAY(1)), eventItem(E_B, DAY(1), { title: "Friendly", startTime: "18:00", revision: 1, details: { selected: 1, filled: 1, required: 0, filledRequired: 0 } })],
    event: async (call) => {
      if (call.url.endsWith(`/${E_MATCH}`)) {
        await gate;
        return { status: 200, body: { event: eventView() } };
      }
      return call.url.endsWith(`/${E_B}`) ? { status: 200, body: { event: viewB } } : NOT_FOUND;
    },
  }));
  await loadCentralCalendar({ render });
  await tick();
  const openingA = act({ action: "central-calendar-open-item", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  await tick();
  await act({ action: "central-calendar-open-item", key: `event:${E_B}:${DAY(1)}`, date: DAY(1) });
  release();
  await openingA;
  await tick();
  const panel = dom().querySelector(".cc-panel-details");
  assert.equal(panel.querySelector(".cc-panel-note").textContent, "1 of 1 filled in.");
  assert.match(panel.textContent, /Sloga/);
  assert.doesNotMatch(panel.textContent, /Snow|Our score/, "nothing of A");
  assert.equal(eventReads(calls, E_MATCH).length, 1);
});

test("D30. a place's name, address and note are text everywhere: the card, the panel and the form", async () => {
  const name = '<img src=x onerror="alert(1)">Stadium';
  const address = "<b>Main</b> street 1";
  const note = "<script>gate()</script>";
  const place = { source: "library", locationId: L_STADIUM, name, address, note };
  installFetchMock(server({
    items: [eventItem(E_MATCH, DAY(1), { place, location: name })],
    catalog: { ...CATALOG, locations: [{ id: L_STADIUM, name, address, note }] },
    event: () => ({ status: 200, body: { event: eventView({ place }) } }),
  }));

  await loadCentralCalendar({ render });
  await tick();
  await act({ action: "central-calendar-open-item", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  let doc = dom();
  const card = doc.querySelector(`.cc-card[data-key="event:${E_MATCH}:${DAY(1)}"]`);
  assert.equal(card.querySelector(".cc-card-place").textContent, name);
  const panel = doc.querySelector(".cc-panel");
  assert.equal(panel.querySelector(".cc-panel-place-name").textContent, name);
  assert.match(panel.querySelector(".cc-panel-place-address").textContent, /^<b>Main<\/b> street 1/);
  assert.equal(panel.querySelector(".cc-panel-place-note").textContent, note);
  for (const root of [card, panel]) assert.equal(root.querySelector("img, b, script"), null);
  await act({ action: "central-calendar-edit-event", key: `event:${E_MATCH}:${DAY(1)}`, date: DAY(1) });
  doc = dom();
  const form = doc.querySelector(".cc-event-form");
  assert.ok([...form.querySelectorAll("[data-cc-event-place] option")].some((o) => o.textContent === `${name} — ${address}`));
  assert.equal(form.querySelector("img, b, script"), null);
});

test("D-layout. the Details section is folded by default; its header says 1/3 and what is still required; Enter details is inside", async () => {
  unfold = false;
  try {
    await openPanel();
    let doc = dom();
    const toggle = doc.querySelector('.cc-psec-toggle[data-key="details"]');
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(toggle.querySelector(".cc-psec-count").textContent, "1/3");
    assert.equal(toggle.querySelector(".cc-psec-meta").textContent, "1 required empty");
    assert.equal(doc.querySelector('[data-action="central-calendar-enter-details"]'), null, "folded: not in the markup");
    await act({ action: "central-calendar-panel-reveal", key: "details" });
    doc = dom();
    assert.equal(doc.querySelector('.cc-psec-toggle[data-key="details"]').getAttribute("aria-expanded"), "true");
    assert.ok(doc.querySelector(`#ccSec-details [data-action="central-calendar-enter-details"][data-key="event:${E_MATCH}:${DAY(1)}"]`));
  } finally {
    unfold = true;
  }
});
