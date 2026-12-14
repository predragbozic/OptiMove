import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { state } from "../state.js";
import { addDaysIso, localDateIso, weekMondayIso } from "../utils.js";
import { homeWeek, moveHomeWeek, pauseHomeWeek, readHomeDay, refreshHomeWeek, resetHomeWeek } from "../athlete-home-week.js";
import { athleteGpsWeek, resetAthleteGps, retryAthleteGpsSession, verifyAthleteGpsSession } from "../athlete-gps-data.js";
import { renderAthleteHomeHtml, repaintAthleteHomeGps } from "../athlete-home.js";

const fetchOriginal = globalThis.fetch;
const today = localDateIso();
const monday = weekMondayIso(today);
const sunday = addDaysIso(monday, -1);
const previous = addDaysIso(monday, -7);
const match = { day: sunday, activityTypeKey: "match", activityId: "60000000-0000-4000-8000-000000000001",
  reportId: "70000000-0000-4000-8000-000000000002" };
const noop = () => {};
const gps = url => url.startsWith("/api/training-load/athlete-reports/self/gps?");
const answer = (url, rows = [match], planned = []) => {
  const from = new URL(url, "https://example.invalid").searchParams.get("from");
  return Response.json(gps(url) ? { activities: rows } : { from, days: planned.map(date => ({ date, athleteCount: 1 })) });
};
beforeEach(() => {
  state.activeTab = "athlete-home";
  state.currentUser = { id: "self", activeWorkspace: { type: "athlete", scopeId: "a" } };
  state.lastAthleteHomeData = { today: { date: today }, week: { days: Array.from({ length: 7 }, (_, i) => {
    const date = addDaysIso(monday, i);
    return { date, isToday: date === today, hasTraining: i === 2 };
  }) } };
});
afterEach(() => { resetHomeWeek(); resetAthleteGps(); globalThis.fetch = fetchOriginal; });

test("Home arrows move just the strip; Sunday opens the assigned GPS and stays selected on return", async () => {
  const data = state.lastAthleteHomeData;
  const root = new JSDOM(renderAthleteHomeHtml({ data, viewedWeek: homeWeek() })).window.document;
  const paint = () => repaintAthleteHomeGps(root, homeWeek(), athleteGpsWeek(homeWeek().from));
  const calls = [];
  globalThis.fetch = async url => { calls.push(url); return answer(url, [match], [previous]); };
  const prev = root.querySelector('[aria-label="Previous week"]');
  const todayButton = root.querySelector('[data-action="athlete-home-week-today"]');
  const card = root.querySelector(".athlete-home-today");
  assert.ok(prev && root.querySelector('[aria-label="Next week"]') && todayButton.disabled);
  prev.focus();
  moveHomeWeek(-1);
  await refreshHomeWeek(paint);
  assert.equal(root.activeElement, prev);
  assert.equal(root.querySelector(".athlete-home-today"), card);
  assert.equal(todayButton.disabled, false);
  assert.equal(root.querySelector(".athlete-home-day.has-training").dataset.date, previous);
  assert.equal(root.querySelector(".athlete-day-legend").textContent, "TrainingMatchGPS recorded");
  assert.ok(calls.some(url => url.endsWith("from=" + previous + "&to=" + sunday + "&today=" + today)));
  assert.deepEqual(await readHomeDay(sunday, paint), { report: match });
  state.activeTab = "athlete-training-report";
  state.activeTab = "athlete-home";
  await refreshHomeWeek(paint);
  assert.equal(root.querySelector('[aria-pressed="true"]').dataset.date, sunday);
  assert.equal(root.querySelector('[data-home-sessions]').hidden, true);
  moveHomeWeek(1);
  moveHomeWeek(1);
  calls.length = 0;
  await refreshHomeWeek(paint);
  assert.equal(calls.filter(gps).length, 0);
  assert.equal(root.querySelector(".athlete-gps-mark"), null);
  moveHomeWeek(0);
  await refreshHomeWeek(paint);
  assert.equal(root.querySelector('[aria-pressed="true"]').dataset.date, today);
  assert.equal(homeWeek().days, data.week.days);
  assert.equal(data.today.date, today);
  assert.ok(todayButton.disabled);
});

test("changing week or workspace drops both slow replies", async () => {
  for (const change of [() => moveHomeWeek(1), () => { state.currentUser.activeWorkspace.scopeId = "b"; }]) {
    moveHomeWeek(-1);
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    globalThis.fetch = async url => { await wait; return answer(url, [match], [sunday]); };
    let renders = 0;
    const pending = refreshHomeWeek(() => ++renders);
    change();
    await refreshHomeWeekAfterChange();
    release();
    await pending;
    assert.equal(renders, 0);
    assert.equal(homeWeek().from, monday);
    assert.deepEqual(athleteGpsWeek(monday), []);
  }
  async function refreshHomeWeekAfterChange() {
    globalThis.fetch = async url => answer(url, []);
    await refreshHomeWeek(noop);
  }
});

test("the day waits for a late plan; duplicate and unassigned recordings stay in Calendar", async () => {
  moveHomeWeek(-1);
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  globalThis.fetch = async url => { if (!gps(url)) await wait; return answer(url, [match], [sunday]); };
  const reading = refreshHomeWeek(noop);
  const picking = readHomeDay(sunday, noop);
  release();
  await reading;
  assert.deepEqual(await picking, { calendar: true });
  for (const rows of [[{ ...match, reportId: null }], [match, { ...match, activityId: match.reportId }]]) {
    globalThis.fetch = async url => answer(url, rows);
    await refreshHomeWeek(noop);
    assert.deepEqual(await readHomeDay(sunday, noop), { calendar: true });
  }
});

test("GPS failure does not open a blank plan and a locked session cannot request another week", async () => {
  moveHomeWeek(-1);
  globalThis.fetch = async url => answer(url);
  await refreshHomeWeek(noop);
  globalThis.fetch = async () => { throw new TypeError("offline"); };
  assert.equal(await readHomeDay(sunday, noop), null);
  assert.ok(homeWeek().gpsFailed);
  assert.deepEqual(athleteGpsWeek(previous), []);
  globalThis.fetch = async url => answer(url);
  await refreshHomeWeek(noop);
  assert.deepEqual(await readHomeDay(sunday, noop), { report: match });
  await verifyAthleteGpsSession(true);
  pauseHomeWeek();
  let called = 0;
  globalThis.fetch = async () => { ++called; return Response.json({}); };
  await refreshHomeWeek(noop);
  assert.equal(await readHomeDay(sunday, noop), null);
  assert.equal(called, 0);
});

test("after an offline return a day tap rechecks plans before choosing a single GPS session", async () => {
  moveHomeWeek(-1);
  globalThis.fetch = async url => answer(url, [match], [sunday]);
  await refreshHomeWeek(noop);
  pauseHomeWeek();
  globalThis.fetch = async () => { throw new TypeError("offline"); };
  assert.equal(await verifyAthleteGpsSession(false), false);
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(url);
    if (url === "/api/auth/me") return Response.json({ user: state.currentUser });
    if (!gps(url)) await wait;
    return answer(url, [match], [sunday]);
  };
  assert.equal(await retryAthleteGpsSession(), true);
  const opening = readHomeDay(sunday, noop);
  assert.equal(homeWeek().loading, true);
  release();
  assert.deepEqual(await opening, { calendar: true });
  assert.equal(calls.filter(url => url.includes("/training-days?")).length, 1);
  assert.equal(calls.filter(gps).length, 1);
});

test("an unavailable GPS week and a second failed read keep an unplanned day on Home with Retry", async () => {
  moveHomeWeek(-1);
  globalThis.fetch = async url => {
    if (gps(url)) throw new TypeError("offline");
    return answer(url);
  };
  await refreshHomeWeek(noop);
  assert.equal(await readHomeDay(sunday, noop), null);
  const html = renderAthleteHomeHtml({ data: state.lastAthleteHomeData, viewedWeek: homeWeek() });
  assert.match(html, /GPS unavailable.*athlete-home-week-retry/);
});
