import { before, beforeEach, after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { state } from "../state.js";
import { addDaysIso, localDateIso, weekMondayIso, monthWeeksIso } from "../utils.js";
import { clearAllViewCache } from "../view-cache.js";
import { athleteCalendarState, loadAthleteCalendar, resetAthleteCalendar, refreshCalendarGps,
  athleteCalendarPlace, restoreAthleteCalendarPlace } from "../athlete-calendar-data.js";
import { handleAthleteCalendarAction } from "../athlete-calendar-actions.js";
import { athleteGpsWeek, athleteGpsRecovery, loadAthleteGps, verifyAthleteGpsSession } from "../athlete-gps-data.js";

const today = localDateIso(), monday = weekMondayIso(today), prior = addDaysIso(monday, -7);
const uid = n => "60000000-0000-4000-8000-00000000000" + n;
const row = (n, day = today) => ({ activityId: uid(n), day, reportId: uid(9), activityTypeKey: n === 1 ? "match" : "training_session" });
const event = { key: "event:" + uid(7), kind: "event", eventKind: "training", title: "Team training", date: today,
  startTime: "10:00", endTime: "11:30", timezone: "Europe/Sarajevo", place: { source: "library", name: "Pitch 2" }, links: { eventId: uid(7) } };
let dom, ui, host, calls, items;
const original = globalThis.fetch;
const slice = athleteCalendarState;
const render = () => ui.mountIsland(host, ui.AthleteCalendar, { slice: { ...slice() }, today });
const refresh = () => loadAthleteCalendar({ forceRefresh: true, render });
const click = (action, data) => handleAthleteCalendarAction({ dataset: { action: "athlete-calendar-" + action, ...data } }, { render });
const find = selector => host.querySelector(selector);
const requests = () => calls.filter(url => url.startsWith("/api/calendar?") || url.includes("/self/gps?"));
const tick = () => new Promise(resolve => setImmediate(resolve));

before(async () => {
  dom = new JSDOM("<body><main></main></body>", { url: "http://localhost", pretendToBeVisual: true });
  for (const key of ["window","document","navigator","HTMLElement","Node","Event","MouseEvent","MutationObserver"])
    Object.defineProperty(globalThis, key, { value:key === "window" ? dom.window : dom.window[key], configurable:true, writable:true });
  ui = await import("../react-build/islands.js");
  host = document.querySelector("main");
});
beforeEach(() => {
  state.activeTab = "athlete-calendar";
  state.currentUser = { id: "a", activeWorkspace: { type: "athlete", scopeId: null } };
  items = [event];
  calls = [];
  globalThis.fetch = async url => {
    calls.push(url);
    if (url.endsWith("/auth/me")) return Response.json({ user: state.currentUser });
    if (url.includes("/self/gps?")) return Response.json({ activities: [row(1)] });
    if (!url.startsWith("/api/calendar?")) return Response.json({ days: [] });
    const { from, to } = Object.fromEntries(new URL(url,"http://localhost").searchParams);
    const days = [];
    for (let date = from; date <= to; date = addDaysIso(date, 1)) days.push({ date, items: items.filter(r => r.date === date) });
    return Response.json({ from, to, days });
  };
});
afterEach(() => { ui.unmountIsland(host); resetAthleteCalendar(); clearAllViewCache(); globalThis.fetch = original; });
after(() => dom.window.close());

test("The grid claims only deliberate horizontal movement and cancels a swipe on a second touch", async () => {
  await refresh();
  await tick();
  const grid = find(".ac-strip");
  const point = (clientX, clientY) => ({ clientX, clientY });
  const origin = point(180, 100), left = point(40, 95);
  const touch = (type, touches, changedTouches = touches) => {
    const e = new dom.window.Event(type, { bubbles:true, cancelable:true });
    Object.assign(e, { touches, changedTouches });
    grid.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const arrows = [];
  const capture = e => arrows.push(e.target.dataset.delta);
  host.addEventListener("click", capture);
  try {
    touch("touchstart", [origin]);
    assert.equal(touch("touchmove", [point(176, 101)]), false);
    assert.equal(touch("touchmove", [point(160, 190)]), false);
    touch("touchend", [], [point(160, 190)]);
    touch("touchstart", [origin]);
    assert.equal(touch("touchmove", [origin, left]), false);
    touch("touchend", [], [left]);
    assert.deepEqual(arrows, []);
    touch("touchstart", [origin]);
    assert.equal(touch("touchmove", [left]), true);
    touch("touchend", [], [left]);
    assert.deepEqual(arrows, ["1"]);
  } finally { host.removeEventListener("click", capture); }
});

test("Month covers whole Monday grid without rereading it on each day, Today and Back retain the right place", async () => {
  await refresh();
  await click("mode", { mode: "month" });
  await tick();
  const dates = monthWeeksIso(today).flat();
  assert.deepEqual([...host.querySelectorAll(".ac-strip-day")].map(b => b.dataset.date), dates);
  assert.ok(requests().some(url => url.includes("from=" + dates[0] + "&to=" + dates.at(-1))));
  const another = dates.find(d => d.slice(0,7) === today.slice(0,7) && weekMondayIso(d) !== monday);
  const count = requests().length;
  await click("day", { date: another });
  assert.equal(requests().length, count);
  assert.equal(find(".ac-day").dataset.acDay, another);
  assert.equal(find(".ap-row"), null);
  const oldPlace = athleteCalendarPlace(42);
  await click("today");
  assert.equal(find(".ac-day").dataset.acDay, today);
  await click("mode", { mode: "week" });
  restoreAthleteCalendarPlace(oldPlace);
  assert.equal(slice().mode, "month");
  assert.equal(slice().selectedDate, another);
  assert.equal(slice().pendingScrollY, 42);
});

test("Month retries the selected week after failed identity verification, even on a fresh grid", async () => {
  await click("mode", { mode: "month" });
  await tick();
  const prev = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError("offline"); };
  await verifyAthleteGpsSession(false);
  globalThis.fetch = prev;
  const count = requests().length;
  await click("day", { date: today.slice(0, 8) + (today.endsWith("01") ? "02" : "01") });
  await tick();
  assert.ok(requests().length > count);
  assert.equal(athleteGpsWeek(today).length, 1);
});

test("A late recording must preserve the open weather panel, and an old same-day action cannot open a different activity", async () => {
  await refresh();
  await tick();
  await click("detail", { date: today, key: event.key });
  const panel = find("[data-event-weather]");
  panel.open = true;
  const input = panel.appendChild(document.createElement("input"));
  input.value = "22"; input.focus();
  const first = find('[data-ac-action="open-gps"]');
  assert.equal(first.dataset.recording, uid(1));
  globalThis.fetch = async () => Response.json({ activities: [row(2), row(1)] });
  await refreshCalendarGps(render);
  assert.equal(find("[data-event-weather]"), panel);
  assert.equal(document.activeElement, input);
  assert.equal(input.value, "22");
  const opened = [];
  const h = { openGps: r => opened.push(r.activityId) };
  await handleAthleteCalendarAction({ dataset:{ ...first.dataset, recording:uid(1), gpsIndex:"0" } }, h);
  assert.deepEqual(opened, []);
  await handleAthleteCalendarAction(find('[data-recording="' + uid(1) + '"]'), h);
  assert.deepEqual(opened, [uid(1)]);
  assert.ok(!host.innerHTML.includes(uid(9)));
});

for (const status of [401, 403, 503]) test("Mixed GPS replies in one month, status " + status, async () => {
  globalThis.fetch = async url => url.includes("from=" + prior) ? new Response(null,{ status }) : Response.json({ activities:[row(1)] });
  await loadAthleteGps({ date:today, weeks:[prior, monday] });
  assert.equal(athleteGpsWeek(today).length, status === 503 ? 1 : 0);
  assert.equal(athleteGpsRecovery(), status === 503 ? "" : "retry");
});

test("GPS 503 followed by an empty success removes the error without replacing the active weather input", async () => {
  await refresh(); await tick();
  const panel = find("[data-event-weather]");
  panel.open = true;
  const input = panel.appendChild(document.createElement("input"));
  input.value = "17";
  globalThis.fetch = async () => new Response(null, { status:503 });
  await refreshCalendarGps(render);
  assert.match(host.textContent,/GPS unavailable/);
  globalThis.fetch = async () => Response.json({ activities:[] });
  await refreshCalendarGps(render);
  assert.doesNotMatch(host.textContent,/GPS unavailable/);
  assert.equal(find("[data-event-weather] input"),input);
});

for (const status of [401,403]) test("Cached month loses personal records on " + status + " without unlocking a changed account", async () => {
  await click("mode", { mode: "month" });
  await tick();
  assert.match(host.textContent, /Team training/);
  let finish;
  globalThis.fetch = async url => {
    if (url.includes("/auth/me")) return Response.json({ user:{...state.currentUser,id:"different"} });
    if (url.startsWith("/api/calendar?")) return new Promise(resolve => { finish = resolve; });
    return Response.json({ days:[] });
  };
  const read = refresh();
  await tick();
  await verifyAthleteGpsSession(false);
  finish(new Response(null, {status}));
  await read;
  assert.equal(athleteGpsRecovery(), "reload");
  assert.equal(slice().data, null);
  assert.doesNotMatch(host.textContent,/Team training|Pitch 2/);
  assert.equal(find("[data-ac-action]"),null);
});

test("Only confirmed movement of the same event is flagged. Cancellation removes weather and previous place", async () => {
  await refresh();
  assert.doesNotMatch(host.textContent,/Previously/);
  items = [{...event, title:"Pitch practice", place:{...event.place,note:"west gate"}}];
  await refresh();
  assert.doesNotMatch(host.textContent,/Previously/);
  items = [{ ...event, startTime:"11:00", endTime:"12:30", place:{ ...event.place, name:"Pitch 1" } }];
  await refresh();
  assert.match(host.textContent,/Time and place changed/);
  assert.match(host.textContent,/Previously .*10:00.*Pitch 2/);
  items = [{ ...event, status:"cancelled" }];
  await refresh();
  assert.match(host.textContent,/Cancelled/);
  assert.doesNotMatch(host.textContent,/Previously|Pitch 2/);
  assert.equal(find("[data-event-weather]"), null);
});

test("Multi-day range and meeting stay identifiable beside training, duplicates keep separate plan targets", async () => {
  items.push({...event,key:"meeting",links:{eventId:uid(8)},eventKind:"meeting", title:"Review",
    span:{from:today,to:addDaysIso(today,2)}});
  for (const id of ["s1","s2"]) items.push({kind:"planned",date:today,key:id, title:"Training", athletes:[{sessionId:id}]});
  await refresh();
  assert.match(find(".ap-legend").textContent,/Meeting/);
  await click("detail",{ date:today, key:"meeting" });
  assert.match(find(".ac-card-when").textContent,/10:00 – .*11:30 Europe\/Sarajevo/);
  await click("detail",{ date:today, key:"s1" });
  assert.match(find(".ap-list").textContent,/2 sessions/);
  assert.deepEqual([...host.querySelectorAll('[data-ac-action="open-training"]')].map(b=>b.dataset.sessionId),["s1","s2"]);
});

test("Untimed GPS training sessions have distinct names and both entry points resolve the right activity", async () => {
  const prev = globalThis.fetch;
  globalThis.fetch = async url => url.includes("/self/gps?") ? Response.json({activities:[row(2),row(3)]}) : prev(url);
  await refresh(); await tick();
  const opened = [];
  for (const selector of ['.ap-mini[data-action="athlete-calendar-recording"]', '.ap-row[data-ac-action="open-gps"]']) {
    const buttons = [...host.querySelectorAll(selector)];
    assert.equal(buttons.length,2);
    for (const [index,b] of buttons.entries()) {
      assert.ok(b.textContent.includes("GPS " + (index+1)));
      await handleAthleteCalendarAction(b, {openGps:r=>opened.push(r.activityId)});
    }
  }
  assert.deepEqual(opened,[uid(2),uid(3),uid(2),uid(3)]);
});

test("A confirmed different login without a calendar denial never renders the previous athlete", async () => {
  await click("mode", {mode:"month"});
  await tick();
  assert.match(host.textContent, /Pitch 2/);
  globalThis.fetch = async () => Response.json({user:{...state.currentUser,id:"other"}});
  await verifyAthleteGpsSession(false);
  render();
  assert.equal(athleteGpsRecovery(),"reload");
  assert.equal(host.textContent,"");
  assert.equal(find("button"),null);
});
