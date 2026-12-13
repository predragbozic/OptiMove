// K2b-1e: the athlete's Upcoming events on Home (docs/ai/central-calendar-k2b-plan.md section 22, D28, the manager's
// decisions in 22.7). Through the real loader (athlete-home-events-data.js), the real handlers
// (athlete-home-events-actions.js) and the real templates (athlete-home-events-view.js, athlete-home.js), with a fake
// fetch that answers her GET /api/calendar in the shape of the athlete's event card (backend/src/calendarQuery.js
// publicCard, the athlete branch; pinned key by key by central-calendar-k2b-event-details.test.mjs).
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { installFetchMock, restoreFetch } from "./support/fetch-mock.mjs";
import { fakeAction } from "./support/dom.mjs";

const data = await import("../athlete-home-events-data.js");
const { handleAthleteHomeEventsAction } = await import("../athlete-home-events-actions.js");
const { renderAthleteHomeEventsHtml } = await import("../athlete-home-events-view.js");
const { renderAthleteHomeHtml } = await import("../athlete-home.js");
const { state } = await import("../state.js");
const { clearAllViewCache } = await import("../view-cache.js");
const { renderIconSvg } = await import("../icon-render.js");

const {
  ATHLETE_HOME_EVENT_ROW_KEYS, ATHLETE_HOME_EVENTS_LIMIT, athleteHomeEventRows, loadAthleteHomeEvents, resetAthleteHomeEvents,
  setAthleteHomeEventsClock, athleteHomeEventEnded, athleteHomeEventsTick, stopAthleteHomeEventsTick, ATHLETE_HOME_EVENTS_TICK_MS,
  athleteHomeWallTimeInstant,
} = data;

// A Wednesday: Thursday 19 Nov is Tomorrow.
const TODAY = "2026-11-18";
const ATHLETE = { id: "u-athlete", activeWorkspace: { type: "athlete", scopeId: null } };
const MAPS = (address) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

after(() => restoreFetch());

function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// One of her cards, exactly the athlete branch's keys (plus `extra` when a test adds fields the server must never send
// her, to prove the list never shows them).
function card({ id, date, title = "Event", eventKind = "match", eventTypeLabel = "Match", span = null, startTime = null, endTime = null, place = null, location = null, cancelled = false, eventTypeIconKey = null, eventTypeColorKey = null, timezone = null, extra = {} }) {
  return {
    key: `event:${id}:${date}`, kind: "event", date, title, eventKind, eventTypeLabel, eventTypeIconKey, eventTypeColorKey,
    span: span || { from: date, to: date }, startTime, endTime, timezone, location, place,
    status: cancelled ? "cancelled" : "planned", cancelled, teamIds: ["team-1"], links: { eventId: id }, ...extra,
  };
}

// The calendar answer: the 14 days of the window, each with its cards.
function answer(cards, today = TODAY) {
  const days = [];
  for (let i = 0; i < 14; i += 1) {
    const date = addDays(today, i);
    days.push({ date, items: cards.filter((c) => c.date === date) });
  }
  return { from: today, to: addDays(today, 13), today, workspace: { type: "athlete", scopeId: null }, teams: [{ teamId: "team-1", name: "First team" }], days };
}

function calendarServer(responder) {
  return installFetchMock(async (call) => {
    if (!String(call.url).startsWith("/api/calendar?")) return { status: 404, body: { error: "notFound" } };
    return responder(call);
  });
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

// The page: Home's section painted into a real DOM, as app.js's renderAthleteHomeFromCache does.
let dom;
let renders = 0;
function render() {
  renders += 1;
  dom.window.document.body.innerHTML = renderAthleteHomeEventsHtml(state.athleteHomeEvents);
}
const $ = (sel) => dom.window.document.querySelector(sel);
const $$ = (sel) => [...dom.window.document.querySelectorAll(sel)];
const rowTexts = () => $$(".athlete-home-event").map((li) => li.textContent.replace(/\s+/g, " ").trim());

beforeEach(() => {
  clearAllViewCache();
  resetAthleteHomeEvents();
  state.currentUser = ATHLETE;
  dom = new JSDOM("<!doctype html><body></body>");
  globalThis.document = dom.window.document;
  renders = 0;
  // K2b-1d3: an ended event leaves the list, so the clock is pinned: 06:00 on TODAY, the device's time.
  setAthleteHomeEventsClock(() => new Date(2026, 10, 18, 6, 0).getTime());
});

const load = (opts = {}) => loadAthleteHomeEvents({ render, today: TODAY, ...opts });

test("E1. one GET /api/calendar for yesterday, today and the 13 days after it, kinds=event,planned, her date as today; nothing else is read", async () => {
  const calls = calendarServer(() => ({ status: 200, body: answer([]) }));
  await load();
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url, "http://x");
  assert.equal(url.pathname, "/api/calendar");
  assert.deepEqual(Object.fromEntries(url.searchParams), { from: "2026-11-17", to: "2026-12-01", today: TODAY, kinds: "event,planned" });
  assert.equal(calls[0].method, "GET");
});

test("E2. the explicit pick: notes, details, athletes, a type id, canManage, a value or a place id never reach the row or the screen", async () => {
  const leak = {
    notes: "Internal coach note", details: { selected: 3, filled: 1 }, athletes: [{ athleteId: "a-2", name: "Teammate Tina" }],
    eventTypeId: "type-uuid-1", canManage: true, value: "secret-value-42", expects: ["rpe"], revision: 7, alignment: { pending: 2 },
  };
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "e1", date: TODAY, title: "Cup match", startTime: "18:00:00", endTime: "19:30:00", place: { source: "library", locationId: "loc-uuid-9", name: "City Stadium", address: "Main street 1", note: "Gate B", extraPlaceField: "hidden-place-thing" }, extra: leak }),
  ]) }));
  await load();
  const rows = state.athleteHomeEvents.rows;
  assert.equal(rows.length, 1);
  // A literal list (K2b-1d3, LOW-3): the module's constant cannot vouch for itself.
  const literalKeys = ["eventId", "title", "eventKind", "eventTypeLabel", "eventTypeIconKey", "eventTypeColorKey", "day", "from", "to", "startTime", "endTime", "timezone", "place", "cancelled"];
  assert.deepEqual(Object.keys(rows[0]), literalKeys);
  assert.deepEqual([...ATHLETE_HOME_EVENT_ROW_KEYS], literalKeys);
  assert.deepEqual(Object.keys(rows[0].place), ["source", "name", "address", "note"]);
  const html = dom.window.document.body.innerHTML;
  for (const word of ["Internal coach note", "Teammate Tina", "a-2", "type-uuid-1", "secret-value-42", "loc-uuid-9", "hidden-place-thing", "e1", "team-1", "rpe"]) {
    assert.equal(html.includes(word), false, `"${word}" must not reach the screen`);
  }
  assert.match(rowTexts()[0], /Cup match/);
  assert.match(rowTexts()[0], /City Stadium/);
});

test("E3. one row per event: a three-day event's three cards are one row with its days; one that began before today shows its real first day; the order", async () => {
  const camp = { from: "2026-11-20", to: "2026-11-22" };
  const trip = { from: "2026-11-16", to: "2026-11-19" };
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "trip", date: TODAY, title: "Away trip", eventKind: "travel", eventTypeLabel: "Travel", span: trip }),
    card({ id: "trip", date: "2026-11-19", title: "Away trip", eventKind: "travel", eventTypeLabel: "Travel", span: trip }),
    card({ id: "camp", date: "2026-11-20", title: "Winter camp", eventKind: "camp", eventTypeLabel: "Camp", span: camp, startTime: "09:00:00", endTime: "17:00:00" }),
    card({ id: "camp", date: "2026-11-21", title: "Winter camp", eventKind: "camp", eventTypeLabel: "Camp", span: camp, startTime: "09:00:00", endTime: "17:00:00" }),
    card({ id: "camp", date: "2026-11-22", title: "Winter camp", eventKind: "camp", eventTypeLabel: "Camp", span: camp, startTime: "09:00:00", endTime: "17:00:00" }),
    card({ id: "late", date: TODAY, title: "Evening meeting", eventKind: "meeting", eventTypeLabel: "Meeting", startTime: "19:00:00" }),
    card({ id: "early", date: TODAY, title: "Morning session", eventKind: "training", eventTypeLabel: "Training", startTime: "08:30:00" }),
    card({ id: "gym", date: "2026-11-19", title: "Gym", eventKind: "training", eventTypeLabel: "Training", startTime: "08:00:00" }),
  ]) }));
  await load();
  assert.deepEqual(state.athleteHomeEvents.rows.map((r) => r.eventId), ["early", "late", "trip", "gym", "camp"], "today's timed events by time, then today's untimed one, then later days");
  assert.equal(state.athleteHomeEvents.rows.find((r) => r.eventId === "trip").day, TODAY, "listed at its first day in the window");
  const texts = rowTexts();
  assert.equal(texts.length, 5);
  assert.match(texts[2], /^Away trip Mon 16 Nov – Tomorrow · Time not set · Travel/);
  assert.match(texts[4], /^Winter camp Fri 20 Nov – Sun 22 Nov · 09:00–17:00 · Camp/);
});

test("E4. the words: Today, Tomorrow, a weekday and a date; a time, a start only, Time not set; the type word not repeated; the kind's word without a label", async () => {
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "a", date: TODAY, title: "Cup match", startTime: "18:00:00", endTime: "19:30:00" }),
    card({ id: "b", date: "2026-11-19", title: "Match", startTime: "10:00:00" }),
    card({ id: "c", date: "2026-11-25", title: "Team meeting", eventKind: "meeting", eventTypeLabel: null }),
  ]) }));
  await load();
  const texts = rowTexts();
  assert.match(texts[0], /^Cup match Today · 18:00–19:30 · Match Weather and hydration$/);
  assert.match(texts[1], /^Match Tomorrow · 10:00 Weather and hydration$/, "the title is the type word: the word is not repeated");
  assert.match(texts[2], /^Team meeting Wed 25 Nov · Time not set · Meeting$/, "a moved team's event has no label: the kind's word");
  assert.equal(dom.window.document.body.innerHTML.includes("All day"), false, "never All day (the manager's Q2)");
  // The kind's icon (her card names no type).
  assert.ok($$(".athlete-home-event svg.athlete-home-event-icon").length === 3);
});

test("E4b. a Day off (kind day_off) without a time shows no time part; with a time it shows it; every other kind keeps Time not set; a date range is \" – \" (en dash, a space each side)", async () => {
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "off", date: TODAY, title: "Day off", eventKind: "day_off", eventTypeLabel: "Day off" }),
    card({ id: "offtimed", date: "2026-11-19", title: "Day off", eventKind: "day_off", eventTypeLabel: "Day off", startTime: "12:00:00" }),
    card({ id: "rest2", date: "2026-11-20", title: "Rest weekend", eventKind: "day_off", eventTypeLabel: "Day off", span: { from: "2026-11-20", to: "2026-11-21" } }),
    card({ id: "rest2", date: "2026-11-21", title: "Rest weekend", eventKind: "day_off", eventTypeLabel: "Day off", span: { from: "2026-11-20", to: "2026-11-21" } }),
    card({ id: "meet", date: "2026-11-22", title: "Video analysis", eventKind: "meeting", eventTypeLabel: "Meeting" }),
  ]) }));
  await load();
  const texts = rowTexts();
  assert.match(texts[0], /^Day off Today$/, "no time part, not even Time not set");
  assert.match(texts[1], /^Day off Tomorrow · 12:00$/);
  assert.match(texts[2], /^Rest weekend Fri 20 Nov – Sat 21 Nov · Day off$/);
  assert.match(texts[3], /^Video analysis Sun 22 Nov · Time not set · Meeting$/);
  assert.ok(texts[2].includes(" – "), "the range: the en dash with a space on each side");
  assert.equal(/\d - |\d-[A-Z]/.test(dom.window.document.body.textContent), false, "no hyphen in a range");
});

test("E5. the place: a library place's name, address with Open in maps and note; no link without an address; a one-off text without a link; no place, no line; markup is text", async () => {
  const xss = "<img src=x onerror=alert(1)>";
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "lib", date: TODAY, title: "Cup match", startTime: "18:00:00", place: { source: "library", locationId: "l1", name: "City Stadium", address: "Main street 1, Novi Sad", note: "Gate B" } }),
    card({ id: "noaddr", date: TODAY, title: "Video session", startTime: "19:00:00", place: { source: "library", locationId: "l2", name: "Club house", address: null, note: null } }),
    card({ id: "oneoff", date: "2026-11-19", title: "Beach run", startTime: "07:00:00", place: { source: "one_off", text: "Strand beach, north entrance" }, location: "Strand beach, north entrance" }),
    card({ id: "none", date: "2026-11-20", title: "Rest day", startTime: "08:00:00" }),
    card({ id: "xss", date: "2026-11-21", title: xss, startTime: "08:00:00", place: { source: "library", locationId: "l3", name: xss, address: xss, note: xss } }),
    card({ id: "blank", date: "2026-11-22", title: "Empty place", startTime: "08:00:00", place: { source: "library", locationId: "l4", name: null, address: " ", note: null } }),
  ]) }));
  await load();
  await handleAthleteHomeEventsAction(fakeAction({ action: "athlete-home-events-toggle" }), { render });
  const items = $$(".athlete-home-event");
  assert.equal(items.length, 6);
  const links = $$("a.cc-maps");
  assert.equal(links.length, 2, "only the library places with an address");
  assert.equal(links[0].getAttribute("href"), MAPS("Main street 1, Novi Sad"));
  assert.equal(links[0].getAttribute("target"), "_blank");
  assert.equal(links[0].getAttribute("rel"), "noopener noreferrer");
  assert.match(items[0].textContent, /City Stadium[\s\S]*Main street 1, Novi Sad[\s\S]*Open in maps[\s\S]*Gate B/);
  assert.match(items[1].textContent, /Club house/);
  assert.equal(items[1].querySelector("a"), null);
  assert.match(items[2].textContent, /Strand beach, north entrance/);
  assert.equal(items[2].querySelector("a"), null, "a one-off text is not known to be an address");
  assert.equal(items[3].querySelector(".cc-panel-place"), null);
  assert.equal(dom.window.document.querySelector("img"), null, "markup in a title, a name, an address or a note is text");
  assert.equal(links[1].getAttribute("href"), MAPS(xss));
  assert.equal(items[4].querySelector(".athlete-home-event-title").textContent, xss);
  assert.equal(items[5].querySelector(".cc-panel-place"), null, "a library place with nothing to show draws no empty line");
});

test("E6. a cancelled event is shown and marked: a glyph and the word, its title muted, no place and no Open in maps", async () => {
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "off", date: "2026-11-19", title: "Friendly", startTime: "17:00:00", cancelled: true, place: { source: "library", locationId: "l1", name: "City Stadium", address: "Main street 1", note: "Gate B" } }),
  ]) }));
  await load();
  const li = $(".athlete-home-event");
  assert.ok(li.classList.contains("is-cancelled"));
  const badge = li.querySelector(".athlete-home-event-cancelled");
  assert.ok(badge);
  assert.match(badge.textContent, /✕\s*Cancelled/);
  assert.equal(badge.querySelector("[aria-hidden='true']").textContent, "✕");
  assert.equal(li.querySelector(".cc-panel-place"), null);
  assert.equal(li.querySelector("a"), null);
  assert.equal(li.textContent.includes("City Stadium"), false);
  // The mark right under the title, read before the time (UX review).
  const body = [...li.querySelector(".athlete-home-event-body").children].map((el) => el.className);
  assert.deepEqual(body, ["athlete-home-event-title", "athlete-home-event-status", "athlete-home-event-when"]);
});

test("E7. the states: loading, empty, an error with one Try again, a lost sign-in without it, a 403 hides the section", async () => {
  // Loading while the answer is on its way.
  const gate = deferred();
  let calls = calendarServer(() => gate.promise);
  const pending = load();
  assert.match($(".athlete-home-events").textContent, /Loading events…/);
  gate.resolve({ status: 200, body: answer([]) });
  await pending;
  assert.match($(".athlete-home-events").textContent, /No events in the next 14 days\./);
  // K4a (contract 2.5): the empty state's one button is See all (the Calendar); no Try again, no Show more.
  assert.deepEqual([...dom.window.document.querySelectorAll("button")].map((b) => [b.textContent, b.dataset.action]), [["See all", "athlete-home-events-see-all"]], "the empty state's only button is See all");

  // An error, and Try again sends one new request.
  clearAllViewCache();
  resetAthleteHomeEvents();
  let fail = true;
  calls = calendarServer(() => (fail ? { status: 500, body: { error: "internal_error" } } : { status: 200, body: answer([card({ id: "x", date: TODAY, title: "Cup match", startTime: "18:00:00" })]) }));
  await load();
  assert.match($(".athlete-home-events").textContent, /Events could not be loaded\./);
  assert.equal($(".athlete-home-events-state").getAttribute("role"), "alert", "the failure is announced");
  assert.equal($(".athlete-home-events").textContent.includes("internal_error"), false, "no code");
  const retry = $("[data-action='athlete-home-events-retry']");
  assert.ok(retry);
  assert.equal(retry.textContent, "Try again");
  retry.focus();
  fail = false;
  const before = calls.length;
  assert.equal(await handleAthleteHomeEventsAction(fakeAction({ action: "athlete-home-events-retry" }), { render }), true);
  assert.equal(calls.length - before, 1, "one new request");
  assert.equal(rowTexts().length, 1);
  assert.equal(dom.window.document.activeElement, $("#athleteHomeEventsTitle"), "the focus is on the section's heading, not lost to the page");
  assert.equal($("#athleteHomeEventsList").getAttribute("role"), "list");

  // A lost sign-in: said, no Try again.
  clearAllViewCache();
  resetAthleteHomeEvents();
  calendarServer(() => ({ status: 401, body: { error: "Unauthorized" } }));
  await load();
  assert.match($(".athlete-home-events").textContent, /Sign in again to see your events\./);
  assert.equal($("[data-action='athlete-home-events-retry']"), null);

  // 403: nothing she can do here.
  clearAllViewCache();
  resetAthleteHomeEvents();
  calendarServer(() => ({ status: 403, body: { error: "This account has no athlete profile." } }));
  await load();
  assert.equal($(".athlete-home-events"), null);
  assert.equal(state.athleteHomeEvents.status, "hidden");
});

test("E8. the first 5 rows, then Show N more / Show fewer in place, with no request; the focus stays on the button", async () => {
  const cards = Array.from({ length: 7 }, (_, i) => card({ id: `e${i}`, date: addDays(TODAY, i), title: `Event ${i}`, startTime: "10:00:00" }));
  const calls = calendarServer(() => ({ status: 200, body: answer(cards) }));
  await load();
  assert.equal(ATHLETE_HOME_EVENTS_LIMIT, 5);
  assert.equal($$(".athlete-home-event").length, 5);
  let toggle = $("[data-action='athlete-home-events-toggle']");
  assert.equal(toggle.textContent, "Show 2 more");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(toggle.getAttribute("aria-controls"), "athleteHomeEventsList");
  const before = calls.length;
  await handleAthleteHomeEventsAction(fakeAction({ action: "athlete-home-events-toggle" }), { render });
  assert.equal($$(".athlete-home-event").length, 7);
  toggle = $("[data-action='athlete-home-events-toggle']");
  assert.equal(toggle.textContent, "Show fewer");
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(dom.window.document.activeElement, toggle);
  await handleAthleteHomeEventsAction(fakeAction({ action: "athlete-home-events-toggle" }), { render });
  assert.equal($$(".athlete-home-event").length, 5);
  assert.equal(calls.length, before, "no request");
  // Five or fewer: no button.
  clearAllViewCache();
  resetAthleteHomeEvents();
  calendarServer(() => ({ status: 200, body: answer(cards.slice(0, 5)) }));
  await load();
  assert.equal($$(".athlete-home-event").length, 5);
  assert.equal($("[data-action='athlete-home-events-toggle']"), null);
  // Every entry into Home starts with the first rows.
  calendarServer(() => ({ status: 200, body: answer(cards) }));
  clearAllViewCache();
  await load();
  await handleAthleteHomeEventsAction(fakeAction({ action: "athlete-home-events-toggle" }), { render });
  assert.equal(state.athleteHomeEvents.expanded, true);
  await load();
  assert.equal(state.athleteHomeEvents.expanded, false);
  assert.equal($$(".athlete-home-event").length, 5);
});

test("E9. the cache and late answers: a re-entry inside the TTL reads nothing; a reset or another workspace drops the answer on its way; a new date reads again", async () => {
  let calls = calendarServer(() => ({ status: 200, body: answer([card({ id: "a", date: TODAY, title: "Cup match", startTime: "18:00:00" })]) }));
  await load();
  await load();
  assert.equal(calls.length, 1, "Home entered again within 30 s paints from the cache");

  // A workspace switch while the answer is on its way: never painted, never kept.
  clearAllViewCache();
  resetAthleteHomeEvents();
  const gate = deferred();
  calls = calendarServer(() => gate.promise);
  const pending = load();
  resetAthleteHomeEvents();
  const rendersAfterReset = renders;
  gate.resolve({ status: 200, body: answer([card({ id: "old", date: TODAY, title: "Old workspace event", startTime: "18:00:00" })]) });
  await pending;
  assert.equal(state.athleteHomeEvents.status, "idle");
  assert.deepEqual(state.athleteHomeEvents.rows, []);
  assert.equal(renders, rendersAfterReset, "nothing painted after the reset");

  // Another account or workspace by the time the answer lands: dropped.
  clearAllViewCache();
  resetAthleteHomeEvents();
  const gate2 = deferred();
  calendarServer(() => gate2.promise);
  const pending2 = load();
  state.currentUser = { id: "u-athlete", activeWorkspace: { type: "team", scopeId: "team-1" } };
  gate2.resolve({ status: 200, body: answer([card({ id: "x", date: TODAY, title: "Should not show", startTime: "18:00:00" })]) });
  await pending2;
  assert.deepEqual(state.athleteHomeEvents.rows, []);
  assert.equal(dom.window.document.body.textContent.includes("Should not show"), false);

  // An older read overtaken by a newer one (Home entered twice): only the newer one paints.
  state.currentUser = ATHLETE;
  clearAllViewCache();
  resetAthleteHomeEvents();
  const first = deferred();
  let n = 0;
  calendarServer(() => {
    n += 1;
    return n === 1 ? first.promise : { status: 200, body: answer([card({ id: "new", date: addDays(TODAY, 1), title: "Newer day", startTime: "18:00:00" })], addDays(TODAY, 1)) };
  });
  const older = load();
  await loadAthleteHomeEvents({ render, today: addDays(TODAY, 1) });
  first.resolve({ status: 200, body: answer([card({ id: "old", date: TODAY, title: "Older read", startTime: "18:00:00" })]) });
  await older;
  assert.deepEqual(state.athleteHomeEvents.rows.map((r) => r.eventId), ["new"]);

  // A new date (a tab left open past midnight) reads again, with the new range.
  clearAllViewCache();
  resetAthleteHomeEvents();
  calls = calendarServer(() => ({ status: 200, body: answer([]) }));
  await load();
  await loadAthleteHomeEvents({ render, today: addDays(TODAY, 1) });
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1].url, "http://x").searchParams.get("from"), TODAY);
  assert.equal(new URL(calls[1].url, "http://x").searchParams.get("to"), addDays(TODAY, 14));
});

test("E10. Home: the section comes after This week and before My training and the quick actions; nothing on Home carries data-tab; app.js wires the read, the actions and the reset", async () => {
  calendarServer(() => ({ status: 200, body: answer([card({ id: "a", date: TODAY, title: "Cup match", startTime: "18:00:00" })]) }));
  await load();
  const home = renderAthleteHomeHtml({
    data: {
      athlete: { name: "Ana", imageUrl: "" },
      today: { date: TODAY, hasTraining: false, sessionCount: 0, itemCount: 0 },
      week: { days: [{ date: TODAY, isToday: true, hasTraining: false }] },
      wellness: { count: 0 },
    },
    error: "",
  });
  const week = home.indexOf('class="athlete-home-week"');
  const events = home.indexOf("athlete-home-events");
  const quick = home.indexOf('class="athlete-home-quick-actions"');
  assert.ok(week >= 0 && events > week && quick > events, "after This week, before the quick actions");
  assert.equal(/data-tab=/.test(home), false, "no element carries data-tab (app.js hijacks it)");
  assert.equal(/data-tab=/.test(renderAthleteHomeEventsHtml({ ...state.athleteHomeEvents, expanded: true })), false);

  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const start = app.indexOf("async function loadAthleteHome(");
  const body = app.slice(start, app.indexOf("\n}\n", start));
  assert.match(body, /Promise\.all\(\[[\s\S]*loadAthleteHomeEvents\(\{ render: renderAthleteHomeFromCache, forceRefresh \}\)/);
  const switchStart = app.indexOf("async function onWorkspaceChanged(");
  const switchBody = app.slice(switchStart, app.indexOf("\n}\n", switchStart));
  assert.match(switchBody, /resetAthleteHomeEvents\(\);/);
  // Gated by its prefix (code review): every other click keeps reaching the handlers below without an await.
  assert.match(app, /if \(type\?\.startsWith\("athlete-home-events-"\)\) \{\n\s+await handleAthleteHomeEventsAction\(action, \{ render: renderAthleteHomeFromCache \}\);\n\s+return;\n\s+\}/);
  assert.equal(/if \(await handleAthleteHomeEventsAction/.test(app), false, "no ungated await in the click dispatch");
});

test("E7b. after a 403, the next entry into Home never flashes the section while it asks again", async () => {
  calendarServer(() => ({ status: 403, body: { error: "This account has no athlete profile." } }));
  await load();
  assert.equal($(".athlete-home-events"), null);
  const gate = deferred();
  calendarServer(() => gate.promise);
  const pending = load();
  assert.equal(state.athleteHomeEvents.status, "hidden");
  assert.equal($(".athlete-home-events"), null, "no Loading events… flash");
  gate.resolve({ status: 403, body: { error: "This account has no athlete profile." } });
  await pending;
  assert.equal($(".athlete-home-events"), null);
});

test("E11. athleteHomeEventRows keeps only event cards with an id, and reads nothing from a malformed answer", () => {
  assert.deepEqual(athleteHomeEventRows(null), []);
  assert.deepEqual(athleteHomeEventRows({ days: "x" }), []);
  const rows = athleteHomeEventRows({ days: [{ date: TODAY, items: [
    { kind: "planned", date: TODAY, title: "Training", links: {} },
    { kind: "event", date: TODAY, title: "No id", links: {} },
    card({ id: "ok", date: TODAY, title: "Kept" }),
  ] }] });
  assert.deepEqual(rows.map((r) => r.title), ["Kept"]);
});

// The independent review of PR #603 (F1-F3): three guards its own mutations found unpinned here.

test("E12 (F1). without a `today`, the read takes the DEVICE's local date: Europe/Belgrade at 2026-11-17T23:30Z is 18 Nov, so today=2026-11-18 and to=2026-12-01 (never the UTC date)", async () => {
  const RealDate = globalThis.Date;
  const realTz = process.env.TZ;
  const fixed = RealDate.parse("2026-11-17T23:30:00Z");
  class FixedDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [fixed]));
    }
    static now() {
      return fixed;
    }
  }
  process.env.TZ = "Europe/Belgrade";
  globalThis.Date = FixedDate;
  try {
    assert.equal(new Date().getDate(), 18, "the clock is set: 00:30 on 18 Nov in Belgrade");
    const calls = calendarServer(() => ({ status: 200, body: answer([], "2026-11-18") }));
    await loadAthleteHomeEvents({ render });
    assert.equal(calls.length, 1);
    const url = new URL(calls[0].url, "http://x");
    assert.equal(url.searchParams.get("today"), "2026-11-18");
    assert.equal(url.searchParams.get("from"), "2026-11-17");
    assert.equal(url.searchParams.get("to"), "2026-12-01");
  } finally {
    globalThis.Date = RealDate;
    if (realTz === undefined) delete process.env.TZ;
    else process.env.TZ = realTz;
  }
});

test("E5b (F2). a type label with markup is text on the time line: no element is made, the label is shown as it is", async () => {
  const xss = "<img src=x onerror=alert(1)>";
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "lbl", date: TODAY, title: "Cup match", eventTypeLabel: xss, startTime: "18:00:00" }),
  ]) }));
  await load();
  assert.equal(dom.window.document.querySelector("img"), null);
  assert.equal($(".athlete-home-event-when").textContent, `Today · 18:00 · ${xss}`);
});

test("E9b (F3). read A for 18 Nov is on its way, read B for 19 Nov succeeds, then A answers 500: B's list stays, never A's error", async () => {
  const a = deferred();
  let n = 0;
  calendarServer(() => {
    n += 1;
    return n === 1 ? a.promise : { status: 200, body: answer([card({ id: "b", date: addDays(TODAY, 1), title: "Read B", startTime: "18:00:00" })], addDays(TODAY, 1)) };
  });
  const readA = load();
  await loadAthleteHomeEvents({ render, today: addDays(TODAY, 1) });
  assert.deepEqual(state.athleteHomeEvents.rows.map((r) => r.eventId), ["b"]);
  a.resolve({ status: 500, body: { error: "internal_error" } });
  await readA;
  assert.equal(state.athleteHomeEvents.status, "ready");
  assert.deepEqual(state.athleteHomeEvents.rows.map((r) => r.eventId), ["b"]);
  assert.equal($(".athlete-home-events").textContent.includes("could not be loaded"), false);
  assert.match(rowTexts()[0], /^Read B /);
});

// --- K2b-1d3 (plan 24.2): the type's look, and an ended event leaves the list ------------------------------------------

const pathsOf = (key) => new JSDOM(`<!doctype html><body>${renderIconSvg(key)}</body>`).window.document.querySelector("svg").innerHTML;
const iconOf = (li) => li.querySelector("svg.athlete-home-event-icon");

test("E13. the row's icon: the type's icon tinted with its colour; null keys (D41) the kind's icon untinted; a key outside the library or the palette ignored", async () => {
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "typed", date: TODAY, title: "Cup match", startTime: "18:00:00", eventTypeIconKey: "football", eventTypeColorKey: "indigo" }),
    card({ id: "plain", date: TODAY, title: "Plain match", startTime: "19:00:00" }),
    card({ id: "foreign", date: TODAY, title: "Odd match", startTime: "20:00:00", eventTypeIconKey: "not-an-icon", eventTypeColorKey: "magenta" }),
    card({ id: "gone", date: TODAY, title: "Cancelled match", startTime: "21:00:00", eventTypeIconKey: "flag", eventTypeColorKey: "teal", cancelled: true }),
  ]) }));
  await load();
  const row = state.athleteHomeEvents.rows.find((r) => r.eventId === "typed");
  assert.deepEqual([row.eventTypeIconKey, row.eventTypeColorKey], ["football", "indigo"], "the pick keeps the type's look");
  const [typed, plain, foreign, gone] = $$(".athlete-home-event");
  assert.equal(iconOf(typed).innerHTML, pathsOf("football"), "the type's icon");
  assert.ok(iconOf(typed).classList.contains("has-type-color"));
  assert.equal(iconOf(typed).closest(".cc-type-tint").getAttribute("style"), "--cc-type-color: var(--cc-team-2)", "indigo is the third colour");
  for (const li of [plain, foreign]) {
    assert.equal(iconOf(li).innerHTML, pathsOf("trophy"), "the kind's icon (match)");
    assert.equal(iconOf(li).classList.contains("has-type-color"), false);
    assert.equal(li.querySelector(".cc-type-tint"), null);
  }
  assert.equal(iconOf(gone).innerHTML, pathsOf("flag"), "a cancelled event keeps its type's icon (muted by the stylesheet)");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  assert.match(css, /\.athlete-home-events \{\r?\n  --cc-team-0/, "the palette's tokens reach Home's section");
  assert.match(css, /\.athlete-home-event-icon\.has-type-color \{\r?\n  color: var\(--cc-type-color\);/);
});

// The device zone of the next tests: Europe/Belgrade (UTC+1 in November). `at` is an instant in UTC.
async function withZone(fn) {
  const realTz = process.env.TZ;
  process.env.TZ = "Europe/Belgrade";
  try {
    return await fn();
  } finally {
    if (realTz === undefined) delete process.env.TZ;
    else process.env.TZ = realTz;
  }
}
const at = (iso) => Date.parse(iso);
const row = (over = {}) => ({ eventId: "x", from: TODAY, to: TODAY, startTime: "18:00", endTime: "19:30", timezone: "Europe/Belgrade", cancelled: false, ...over });

test("E14. the end exactly now is gone (>=); one minute before it stays; an event across midnight ends on its next day", () => withZone(() => {
  // 19:30 in Belgrade is 18:30Z.
  assert.equal(athleteHomeEventEnded(row(), at("2026-11-18T18:29:00Z")), false, "one minute before its end");
  assert.equal(athleteHomeEventEnded(row(), at("2026-11-18T18:30:00Z")), true, "at the very minute of its end");
  assert.equal(athleteHomeEventEnded(row(), at("2026-11-18T18:31:00Z")), true);
  const night = row({ startTime: "22:00", endTime: "01:00", to: "2026-11-19" });
  assert.equal(athleteHomeEventEnded(night, at("2026-11-18T23:30:00Z")), false, "past midnight, before its end on the next day");
  assert.equal(athleteHomeEventEnded(night, at("2026-11-19T00:00:00Z")), true, "01:00 on the 19th in Belgrade");
}));

test("E15. a multi-day event stays until its last day's end time; without an end time an event stays until the end of its last day (the device's date)", () => withZone(() => {
  const camp = row({ from: "2026-11-18", to: "2026-11-20", startTime: "09:00", endTime: "17:00" });
  assert.equal(athleteHomeEventEnded(camp, at("2026-11-19T20:00:00Z")), false, "its middle day's evening");
  assert.equal(athleteHomeEventEnded(camp, at("2026-11-20T15:59:00Z")), false, "16:59 on its last day");
  assert.equal(athleteHomeEventEnded(camp, at("2026-11-20T16:00:00Z")), true, "17:00 on its last day");
  const open = row({ startTime: "18:00", endTime: null });
  assert.equal(athleteHomeEventEnded(open, at("2026-11-18T22:59:00Z")), false, "23:59 on its day, by the device");
  assert.equal(athleteHomeEventEnded(open, at("2026-11-18T23:00:00Z")), true, "00:00 the next day, by the device");
  const untimed = row({ startTime: null, endTime: null, to: "2026-11-19" });
  assert.equal(athleteHomeEventEnded(untimed, at("2026-11-19T22:59:00Z")), false);
  assert.equal(athleteHomeEventEnded(untimed, at("2026-11-19T23:00:00Z")), true);
  assert.equal(athleteHomeEventEnded(row({ cancelled: true }), at("2026-11-18T18:30:00Z")), true, "a cancelled event follows the same rule");
  assert.equal(athleteHomeEventEnded(row({ cancelled: true }), at("2026-11-18T18:29:00Z")), false);
}));

test("E16. the event's own zone, not the device's: ended there but not here, and the reverse; an invalid or missing zone falls back to the device's", () => withZone(() => {
  // 19:30 in London is 19:30Z, an hour after it is 19:30 in Belgrade (the device).
  const london = row({ timezone: "Europe/London" });
  assert.equal(athleteHomeEventEnded(london, at("2026-11-18T18:45:00Z")), false, "19:45 on the device, but 18:45 in London: not ended there");
  assert.equal(athleteHomeEventEnded(london, at("2026-11-18T19:30:00Z")), true);
  // 19:30 in Tokyo is 10:30Z, long before it is 19:30 in Belgrade.
  const tokyo = row({ timezone: "Asia/Tokyo" });
  assert.equal(athleteHomeEventEnded(tokyo, at("2026-11-18T10:30:00Z")), true, "11:30 on the device, but 19:30 in Tokyo: ended there");
  assert.equal(athleteHomeEventEnded(tokyo, at("2026-11-18T10:29:00Z")), false);
  // On the day summer time starts (New York, 8 Mar 2026, 02:00 EST -> 03:00 EDT): 03:30 EDT is 07:30Z.
  const spring = row({ from: "2026-03-08", to: "2026-03-08", startTime: "03:00", endTime: "03:30", timezone: "America/New_York" });
  assert.equal(athleteHomeEventEnded(spring, at("2026-03-08T07:29:00Z")), false, "03:29 EDT");
  assert.equal(athleteHomeEventEnded(spring, at("2026-03-08T07:30:00Z")), true, "03:30 EDT, the offset of the instant itself");
  for (const timezone of ["Mars/Olympus", "", null, 42]) {
    const fallback = row({ timezone });
    assert.equal(athleteHomeEventEnded(fallback, at("2026-11-18T18:29:00Z")), false, `fallback (${timezone}): 19:29 on the device`);
    assert.equal(athleteHomeEventEnded(fallback, at("2026-11-18T18:30:00Z")), true, `fallback (${timezone}): 19:30 on the device`);
  }
}));

test("E16b. through the loader: the card's zone reaches the row, and the drawn list leaves out an event that ended in its own zone but not on the device", async () => withZone(async () => {
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "tokyo", date: TODAY, title: "Tokyo call", eventKind: "meeting", eventTypeLabel: "Meeting", startTime: "18:00:00", endTime: "19:00:00", timezone: "Asia/Tokyo" }),
    card({ id: "home", date: TODAY, title: "Home call", eventKind: "meeting", eventTypeLabel: "Meeting", startTime: "18:00:00", endTime: "19:00:00", timezone: "Europe/Belgrade" }),
  ]) }));
  // 12:00 in Belgrade: 20:00 in Tokyo.
  setAthleteHomeEventsClock(() => at("2026-11-18T11:00:00Z"));
  await load();
  assert.equal(state.athleteHomeEvents.rows.find((r) => r.eventId === "tokyo").timezone, "Asia/Tokyo");
  assert.deepEqual(rowTexts().map((t) => t.split(" ")[0]), ["Home"], "the Tokyo call ended at 19:00 in Tokyo");
}));

test("E17. drawn: an ended event is not in the list, a cancelled one too; Show N more counts the rows still to come; all ended: the empty sentence", async () => {
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "early", date: TODAY, title: "Morning session", eventKind: "training", eventTypeLabel: "Training", startTime: "07:00:00", endTime: "08:00:00" }),
    card({ id: "noon", date: TODAY, title: "Noon session", eventKind: "training", eventTypeLabel: "Training", startTime: "12:00:00", endTime: "13:00:00" }),
    card({ id: "off", date: TODAY, title: "Called off", startTime: "07:30:00", endTime: "08:30:00", cancelled: true }),
    card({ id: "open", date: TODAY, title: "Open gym", eventKind: "training", eventTypeLabel: "Training", startTime: "07:00:00" }),
    ...[1, 2, 3, 4, 5].map((n) => card({ id: `later${n}`, date: addDays(TODAY, n), title: `Later ${n}`, eventKind: "training", eventTypeLabel: "Training", startTime: "10:00:00", endTime: "11:00:00" })),
  ]) }));
  setAthleteHomeEventsClock(() => new Date(2026, 10, 18, 9, 0).getTime());
  await load();
  assert.equal(state.athleteHomeEvents.rows.length, 9, "the rows read are kept; the paint filters");
  assert.deepEqual(rowTexts().map((t) => t.split(" ")[0]), ["Open", "Noon", "Later", "Later", "Later"], "the ended and the ended cancelled one are gone");
  assert.equal($('[data-action="athlete-home-events-toggle"]').textContent, "Show 2 more", "7 rows still to come, 5 shown");
  setAthleteHomeEventsClock(() => new Date(2026, 10, 18, 13, 0).getTime());
  render();
  assert.equal($('[data-action="athlete-home-events-toggle"]').textContent, "Show 1 more", "Noon ended too");
  setAthleteHomeEventsClock(() => new Date(2026, 10, 24, 0, 0).getTime());
  render();
  assert.match($(".athlete-home-events-state").textContent, /No events in the next 14 days\./);
});

test("E18. the minute's tick: an event that ends while Home is open leaves the list with no request; nothing is swapped while nothing changed; off Home the tick stops", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  try {
    state.activeTab = "athlete-home";
    let now = new Date(2026, 10, 18, 18, 0).getTime();
    setAthleteHomeEventsClock(() => now);
    const calls = calendarServer(() => ({ status: 200, body: answer([
      card({ id: "a", date: TODAY, title: "Evening session", eventKind: "training", eventTypeLabel: "Training", startTime: "17:00:00", endTime: "18:30:00" }),
      card({ id: "b", date: TODAY, title: "Late meeting", eventKind: "meeting", eventTypeLabel: "Meeting", startTime: "20:00:00", endTime: "21:00:00" }),
    ]) }));
    await load();
    const paints = renders;
    const section = () => $("section.athlete-home-events");
    const first = section();
    assert.equal(rowTexts().length, 2);
    now += 60_000;
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.equal(section(), first, "nothing ended: the section is not swapped");
    now = new Date(2026, 10, 18, 18, 30).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.notEqual(section(), first, "the section is swapped when an event ends");
    assert.equal(renders, paints, "the tick never paints the whole of Home");
    assert.deepEqual(rowTexts().map((x) => x.split(" ")[0]), ["Late"]);
    assert.equal(calls.length, 1, "no new request");
    const second = section();
    state.activeTab = "athlete-calendar";
    now = new Date(2026, 10, 18, 21, 0).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.equal(section(), second, "off Home: nothing swapped");
    state.activeTab = "athlete-home";
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.equal(section(), second, "the tick stopped when Home was left");
    assert.equal(athleteHomeEventsTick(), true, "a direct tick still sees the change");
  } finally {
    stopAthleteHomeEventsTick();
    state.activeTab = undefined;
  }
});

// --- K2b-1d3, the review round ------------------------------------------------------------------------------------------

test("E19 (MEDIUM-A). the tick replaces only Upcoming events: an open RPE note keeps its focus while an event ends; Show N more keeps it too", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  // The whole of Home as app.js paints it: an RPE form (as athlete-home.js's overlays) beside the section.
  const wholeHome = () => {
    renders += 1;
    dom.window.document.body.innerHTML = `<div class="rpe-overlay"><textarea id="rpeNote"></textarea></div>${renderAthleteHomeEventsHtml(state.athleteHomeEvents)}`;
  };
  try {
    state.activeTab = "athlete-home";
    let now = new Date(2026, 10, 18, 18, 0).getTime();
    setAthleteHomeEventsClock(() => now);
    calendarServer(() => ({ status: 200, body: answer([
      card({ id: "a", date: TODAY, title: "Evening session", eventKind: "training", eventTypeLabel: "Training", startTime: "17:00:00", endTime: "18:30:00" }),
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => card({ id: `later${n}`, date: addDays(TODAY, n), title: `Later ${n}`, eventKind: "training", eventTypeLabel: "Training", startTime: "10:00:00", endTime: "11:00:00" })),
    ]) }));
    await loadAthleteHomeEvents({ render: wholeHome, today: TODAY });
    const note = $("#rpeNote");
    note.focus();
    note.value = "Felt heavy";
    assert.equal(dom.window.document.activeElement, note);
    const paints = renders;
    now = new Date(2026, 10, 18, 18, 30).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.equal(renders, paints, "Home is not painted again");
    assert.equal(dom.window.document.activeElement, note, "the same textarea keeps the focus");
    assert.equal($("#rpeNote"), note, "the same node");
    assert.equal(note.value, "Felt heavy");
    assert.equal(rowTexts().some((x) => x.startsWith("Evening")), false, "the ended row is gone");
    // Show N more had the focus: the same control has it after the swap.
    const toggle = () => $('[data-action="athlete-home-events-toggle"]');
    toggle().focus();
    now = new Date(2026, 10, 19, 11, 0).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.equal(rowTexts().some((x) => x.startsWith("Later 1")), false, "Later 1 ended");
    assert.equal(dom.window.document.activeElement, toggle(), "Show N more keeps the focus");
    // Without the section on the page: nothing changes, and a later tick tries again.
    dom.window.document.body.innerHTML = `<textarea id="other"></textarea>`;
    now = new Date(2026, 10, 20, 11, 0).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.equal(renders, paints, "never a whole-Home paint from the timer");
    assert.equal($("section.athlete-home-events"), null);
    dom.window.document.body.innerHTML = renderAthleteHomeEventsHtml({ ...state.athleteHomeEvents, rows: [] });
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.deepEqual(rowTexts().map((x) => x.split(" ").slice(0, 2).join(" ")), ["Later 3", "Later 4", "Later 5", "Later 6", "Later 7"], "the next tick swapped the section in");
  } finally {
    stopAthleteHomeEventsTick();
    state.activeTab = undefined;
  }
});

test("E16c (LOW-1). an end time in a spring-forward gap is read forward, as PostgreSQL: the later instant; east of UTC too", () => {
  // New York, 8 Mar 2026: 02:30 does not exist; read with the offset before the change (EST): 07:30Z.
  assert.equal(new Date(athleteHomeWallTimeInstant("2026-03-08", "02:30", "America/New_York")).toISOString(), "2026-03-08T07:30:00.000Z");
  const gap = row({ from: "2026-03-08", to: "2026-03-08", startTime: "01:00", endTime: "02:30", timezone: "America/New_York" });
  assert.equal(athleteHomeEventEnded(gap, at("2026-03-08T07:29:00Z")), false);
  assert.equal(athleteHomeEventEnded(gap, at("2026-03-08T07:30:00Z")), true);
  // Belgrade, 29 Mar 2026 (02:00 CET -> 03:00 CEST): 01:30 CET is 00:30Z.
  assert.equal(new Date(athleteHomeWallTimeInstant("2026-03-29", "01:30", "Europe/Belgrade")).toISOString(), "2026-03-29T00:30:00.000Z");
  // Sydney, 4 Oct 2026 (02:00 AEST -> 03:00 AEDT): 01:30 AEST is 15:30Z the day before; 02:30 does not exist (16:30Z).
  assert.equal(new Date(athleteHomeWallTimeInstant("2026-10-04", "01:30", "Australia/Sydney")).toISOString(), "2026-10-03T15:30:00.000Z");
  assert.equal(new Date(athleteHomeWallTimeInstant("2026-10-04", "02:30", "Australia/Sydney")).toISOString(), "2026-10-03T16:30:00.000Z");
  // A time that comes twice (Belgrade, 25 Oct 2026, 03:00 CEST -> 02:00 CET): 02:30 is read as the later, CET (01:30Z).
  assert.equal(new Date(athleteHomeWallTimeInstant("2026-10-25", "02:30", "Europe/Belgrade")).toISOString(), "2026-10-25T01:30:00.000Z");
  // West of UTC (LOW-A): New York, 1 Nov 2026, 02:00 EDT -> 01:00 EST: 01:30 comes twice and is read as EST (06:30Z).
  assert.equal(new Date(athleteHomeWallTimeInstant("2026-11-01", "01:30", "America/New_York")).toISOString(), "2026-11-01T06:30:00.000Z");
  const twice = row({ from: "2026-11-01", to: "2026-11-01", startTime: "00:30", endTime: "01:30", timezone: "America/New_York" });
  assert.equal(athleteHomeEventEnded(twice, at("2026-11-01T06:00:00Z")), false, "01:00 EST: not ended");
  assert.equal(athleteHomeEventEnded(twice, at("2026-11-01T06:30:00Z")), true);
});

test("E20 (LOW-2). the tick's lifecycle: a reset stops it; two loads in a row (a cache hit, then a refresh) keep one interval: one swap per change", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  try {
    state.activeTab = "athlete-home";
    let now = new Date(2026, 10, 18, 18, 0).getTime();
    setAthleteHomeEventsClock(() => now);
    const body = answer([
      card({ id: "a", date: TODAY, title: "Evening session", eventKind: "training", eventTypeLabel: "Training", startTime: "17:00:00", endTime: "18:30:00" }),
      card({ id: "b", date: TODAY, title: "Late meeting", eventKind: "meeting", eventTypeLabel: "Meeting", startTime: "20:00:00", endTime: "21:00:00" }),
    ]);
    calendarServer(() => ({ status: 200, body }));
    // A reset stops the tick: a timer tick past an end swaps nothing.
    await load();
    const before = $("section.athlete-home-events");
    resetAthleteHomeEvents();
    now = new Date(2026, 10, 18, 18, 30).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.equal($("section.athlete-home-events"), before, "after a reset nothing is swapped");

    // Two loads: applyData runs twice (the cache, then the refresh); the first interval is stopped.
    now = new Date(2026, 10, 18, 18, 0).getTime();
    await load();
    await load({ forceRefresh: true });
    const swaps = [];
    const observer = new dom.window.MutationObserver((records) => swaps.push(...records.filter((r) => r.addedNodes.length)));
    observer.observe(dom.window.document.body, { childList: true });
    now = new Date(2026, 10, 18, 18, 30).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    await new Promise((resolve) => setImmediate(resolve));
    observer.disconnect();
    assert.equal(swaps.length, 1, "one swap for one change");
    // The first load's interval was stopped by the second: after a reset no interval is left to swap anything.
    resetAthleteHomeEvents();
    const afterReset = $("section.athlete-home-events");
    now = new Date(2026, 10, 18, 21, 0).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.equal($("section.athlete-home-events"), afterReset, "no interval left behind by the first load");
  } finally {
    stopAthleteHomeEventsTick();
    state.activeTab = undefined;
  }
});

test("E21 (LOW-5). Today and Tomorrow come from the device's date at the paint, not the date the list was read", async () => {
  calendarServer(() => ({ status: 200, body: answer([
    card({ id: "tmr", date: addDays(TODAY, 1), title: "Morning run", eventKind: "training", eventTypeLabel: "Training", startTime: "09:00:00", endTime: "10:00:00" }),
  ]) }));
  await load();
  assert.match(rowTexts()[0], /Tomorrow · 09:00/);
  // Past midnight, the list read yesterday is drawn again (the tick): the event is today's now.
  setAthleteHomeEventsClock(() => new Date(2026, 10, 19, 0, 5).getTime());
  render();
  assert.match(rowTexts()[0], /Today · 09:00/);
});

test("E22 (MEDIUM-B / LOW-6). a cancelled row's icon is muted over the type's tint on Home and on the calendar's card, mini card and panel", () => {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const ruleOf = (selector) => {
    const at = css.indexOf(`${selector}`);
    assert.ok(at >= 0, `a rule names ${selector}`);
    return { at, block: css.slice(css.indexOf("{", at), css.indexOf("}", at) + 1) };
  };
  const specificity = (selector) => (selector.match(/\.[a-z0-9-]+/gi) || []).length;
  // Home.
  const homeTint = ruleOf(".athlete-home-event-icon.has-type-color {");
  const homeMuted = ruleOf(".athlete-home-event.is-cancelled .athlete-home-event-icon {");
  assert.match(homeMuted.block, /color: var\(--muted\)/);
  assert.ok(specificity(".athlete-home-event.is-cancelled .athlete-home-event-icon") > specificity(".athlete-home-event-icon.has-type-color"));
  assert.ok(homeTint.at > 0);
  // The calendar.
  const tint = ruleOf(".cc-card-icon.has-type-color,");
  for (const selector of [".is-cancelled .cc-card-icon.has-type-color", ".is-cancelled .cc-mini-icon.has-type-color", ".cc-panel-kind.is-cancelled .cc-panel-icon.has-type-color"]) {
    const muted = ruleOf(selector);
    assert.ok(muted.at > tint.at, `${selector} comes after the tint`);
    assert.match(muted.block, /color: var\(--muted\)/);
    assert.ok(specificity(selector) > specificity(".cc-card-icon.has-type-color"), `${selector} out-specifies the tint`);
  }
});

test("E21b (LOW-B). at midnight the tick swaps the section when only the date changed: Tomorrow becomes Today", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  try {
    state.activeTab = "athlete-home";
    let now = new Date(2026, 10, 18, 23, 59).getTime();
    setAthleteHomeEventsClock(() => now);
    calendarServer(() => ({ status: 200, body: answer([
      card({ id: "tmr", date: addDays(TODAY, 1), title: "Morning run", eventKind: "training", eventTypeLabel: "Training", startTime: "09:00:00", endTime: "10:00:00" }),
    ]) }));
    await load();
    assert.match(rowTexts()[0], /Tomorrow · 09:00/);
    now = new Date(2026, 10, 19, 0, 1).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.match(rowTexts()[0], /Today · 09:00/, "the tick drew the new day's words");
  } finally {
    stopAthleteHomeEventsTick();
    state.activeTab = undefined;
  }
});

test("E19b (LOW-C). a focused Open in maps of a row that stays keeps the focus when another row ends; when its own row ends, the section's title takes it", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  try {
    state.activeTab = "athlete-home";
    let now = new Date(2026, 10, 18, 18, 0).getTime();
    setAthleteHomeEventsClock(() => now);
    const place = (name) => ({ source: "library", locationId: `loc-${name}`, name, address: `${name} street 1`, note: null });
    calendarServer(() => ({ status: 200, body: answer([
      card({ id: "a", date: TODAY, title: "Evening session", eventKind: "training", eventTypeLabel: "Training", startTime: "17:00:00", endTime: "18:30:00", place: place("Hall") }),
      card({ id: "b", date: TODAY, title: "Long meeting", eventKind: "meeting", eventTypeLabel: "Meeting", startTime: "20:00:00", endTime: "22:00:00", place: place("Board room") }),
      card({ id: "c", date: TODAY, title: "Late meeting", eventKind: "meeting", eventTypeLabel: "Meeting", startTime: "20:30:00", endTime: "21:00:00", place: place("Club house") }),
    ]) }));
    await load();
    const linkOf = (title) => $$(".athlete-home-event").find((li) => li.textContent.includes(title))?.querySelector("a.cc-maps");
    linkOf("Late meeting").focus();
    assert.equal(dom.window.document.activeElement, linkOf("Late meeting"));
    now = new Date(2026, 10, 18, 18, 30).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.equal(rowTexts().some((x) => x.startsWith("Evening")), false, "the other row ended");
    const active = dom.window.document.activeElement;
    assert.equal(active, linkOf("Late meeting"), "the same row's Open in maps has the focus (its row moved from the third place to the second)");
    assert.ok(active.closest("section.athlete-home-events"));
    // Its own row ends: the section's title takes the focus, never the page.
    now = new Date(2026, 10, 18, 21, 0).getTime();
    t.mock.timers.tick(ATHLETE_HOME_EVENTS_TICK_MS);
    assert.equal(dom.window.document.activeElement?.id, "athleteHomeEventsTitle");
  } finally {
    stopAthleteHomeEventsTick();
    state.activeTab = undefined;
  }
});

test("Recovery appears in an open Home after the event and survives after midnight until four hours have elapsed", async () => {
  const planned = card({ id: "late-training", date: "2026-11-17", title: "Late practice", eventKind: "training",
    startTime: "22:00:00", endTime: "23:45:00", timezone: "Europe/Belgrade" });
  let now = Date.parse("2026-11-17T22:44:00Z");
  setAthleteHomeEventsClock(() => now);
  state.activeTab = "athlete-home";
  try {
    const calls = calendarServer(() => ({ status: 200, body: answer([planned], "2026-11-17") }));
    await load();
    assert.equal($("[data-athlete-recovery]"), null);
    now = Date.parse("2026-11-17T23:05:00Z");
    assert.equal(athleteHomeEventsTick(), true);
    assert.match($("[data-athlete-recovery] summary").textContent, /Late practice/);
    assert.equal($$(".athlete-home-event").length, 0);
    now = Date.parse("2026-11-18T02:45:00Z");
    assert.equal(athleteHomeEventsTick(), true);
    assert.equal($("[data-athlete-recovery]"), null);
    assert.equal(calls.length, 1);
  } finally { stopAthleteHomeEventsTick(); state.activeTab = undefined; }
});
