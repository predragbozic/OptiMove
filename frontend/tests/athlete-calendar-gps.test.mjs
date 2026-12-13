import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { renderAthleteHomeHtml, repaintAthleteHomeGps } from "../athlete-home.js";
import { athleteCalendarDays, athleteCalendarState, resetAthleteCalendar } from "../athlete-calendar-data.js";
import { enterAthleteCalendar, handleAthleteCalendarAction } from "../athlete-calendar-actions.js";
import { repaintAthleteCalendarGps, renderAthleteCalendarHtml } from "../athlete-calendar-view.js";
import { athleteGpsRecovery, athleteGpsWeek, homeGpsDate, loadAthleteGps, retryAthleteGpsSession, verifyAthleteGpsSession } from "../athlete-gps-data.js";
import { addDaysIso, localDateIso, weekMondayIso } from "../utils.js";
import { state } from "../state.js";
import { clearAllViewCache } from "../view-cache.js";
import { installFetchMock, restoreFetch } from "./support/fetch-mock.mjs";

const today = localDateIso();
const monday = weekMondayIso(today);
const activityId = "60000000-0000-4000-8000-000000000001";
const reportId = "70000000-0000-4000-8000-000000000002";
const otherId = "80000000-0000-4000-8000-000000000003";
const athlete = { id: "self", activeWorkspace: { type: "athlete", scopeId: null } };
const gps = { day: today, activityId, reportId };
const recording = { kind: "activity", date: today, key: "activity:" + activityId, title: "Sunday match",
  startTime: "15:00", timezone: "Europe/Sarajevo", links: { activityIds: [activityId] } };
const answer = items => ({ from: monday, days: [{ date: today, items }] });
const doc = () => new JSDOM(renderAthleteCalendarHtml(athleteCalendarState())).window.document;
afterEach(() => {
  resetAthleteCalendar();
  clearAllViewCache();
  restoreFetch();
});

test("Home marks GPS once per day even without a plan, independently of report assignment", () => {
  const days = ["2026-12-11", "2026-12-12", "2026-12-13"].map((date, i) => ({ date, hasTraining: i < 2 }));
  const data = { today: { date: days[2].date }, week: { days } };
  const gpsActivities = [1, 2, 2].map((i, j) => ({
    day: days[i].date, activityId: "private-activity-" + j, reportId: i === 1 ? null : "private-report",
  }));
  const html = renderAthleteHomeHtml({ data, gpsActivities });
  const buttons = new JSDOM(html).window.document.querySelectorAll(".athlete-home-day");
  assert.equal(buttons.length, 3);
  assert.doesNotMatch(buttons[0].textContent, /GPS/);
  assert.match(buttons[1].ariaLabel, /training scheduled, GPS recorded/);
  assert.ok(buttons[1].querySelector(".home-calendar-mark.is-training"));
  assert.equal(buttons[2].dataset.date, "2026-12-13");
  assert.match(buttons[2].ariaLabel, /GPS recorded/);
  assert.doesNotMatch(buttons[2].ariaLabel, /training scheduled/);
  assert.equal(buttons[2].querySelectorAll(".athlete-gps-mark").length, 1);
  const ui = new JSDOM(html).window.document;
  assert.equal(ui.querySelector(".athlete-day-legend").textContent, "TrainingGPS recorded");
  assert.doesNotMatch(html, /private-activity|private-report|my-training/);
  assert.doesNotMatch(renderAthleteHomeHtml({ data }), /athlete-gps-mark/);
});

test("late GPS, failed verification and changed login leave Home controls intact and clear private marks", async () => {
  state.currentUser = athlete;
  state.activeTab = "athlete-home";
  state.athleteReportAvailable = true;
  const data = { today: { date: today }, week: { days: [{ date: today }] } };
  const ui = new JSDOM(renderAthleteHomeHtml({ data })).window.document;
  state.athleteReportAvailable = false;
  const entry = ui.querySelector("[data-athlete-report-entry]");
  const input = entry.appendChild(ui.createElement("input"));
  input.value = "draft";
  const button = ui.querySelector(".athlete-home-day");
  for (const result of [new Response(null, { status: 401 }), Response.json({ user: { ...athlete, id: "other" } })]) {
    resetAthleteCalendar();
    globalThis.fetch = async url => url === "/api/auth/me" ? result : Response.json({ activities: [gps] });
    input.focus();
    repaintAthleteHomeGps(ui, data.week, await loadAthleteGps());
    assert.equal(ui.activeElement, input);
    assert.ok(button.querySelector(".athlete-gps-mark"));
    assert.match(button.ariaLabel, /GPS recorded/);
    button.focus();
    const checking = verifyAthleteGpsSession(false);
    repaintAthleteHomeGps(ui, data.week, athleteGpsWeek());
    assert.equal(await checking, false);
    assert.equal(ui.activeElement, button);
    assert.equal(ui.querySelector("[data-athlete-report-entry]"), entry);
    assert.equal(input.value, "draft");
    assert.equal(ui.querySelector(".athlete-gps-mark,.athlete-day-legend"), null);
    assert.doesNotMatch(button.ariaLabel, /GPS/);
  }
});

test("a day tap refreshes both reads and links only the athlete's exact measured activity", async () => {
  state.currentUser = athlete;
  state.activeTab = "athlete-calendar";
  let measured = false;
  const calls = installFetchMock(({ url }) => {
    if (url.startsWith("/api/calendar?")) return { body: answer(measured ? [recording, {
      ...recording, key: "activity:" + otherId, title: "Same title is not a match",
      origin: "gpexe", expects: ["device_data"], links: { activityIds: [otherId] },
    }] : []) };
    if (url.startsWith("/api/training-load/athlete-reports/self/gps?")) return { body: { activities: measured ? [gps] : [] } };
    return { body: { days: [] } };
  });
  await enterAthleteCalendar();
  assert.equal(doc().querySelectorAll(".athlete-gps-mark").length, 0);
  measured = true;
  await handleAthleteCalendarAction({ dataset: { action: "athlete-calendar-day", date: today } });
  assert.equal(calls.filter(c => c.url.startsWith("/api/calendar?")).length, 2);
  const path = "/api/training-load/athlete-reports/self/gps?from=" + monday + "&to=" + addDaysIso(monday, 6) + "&today=" + today;
  assert.equal(calls.filter(c => c.url === path).length, 2);
  const ui = doc();
  assert.ok(ui.querySelector(".ac-strip-day.is-selected .athlete-gps-mark .is-gps"));
  assert.equal(ui.querySelector(".athlete-day-legend").textContent, "GPS recorded");
  assert.equal(ui.querySelectorAll(".ac-card .athlete-gps-mark").length, 1);
  assert.equal(ui.querySelectorAll('[data-ac-action="open-gps"]').length, 1);
  const button = ui.querySelector('[data-ac-action="open-gps"]');
  assert.ok(button.closest(".ac-card").textContent.includes("Sunday match"));
  assert.ok(button.closest(".ac-card").textContent.includes("15:00 Europe/Sarajevo"));
  assert.ok(!ui.body.innerHTML.includes(reportId));
  const opened = [];
  const handlers = { openGps: row => opened.push(row) };
  await handleAthleteCalendarAction(button, handlers);
  await handleAthleteCalendarAction({ dataset: { ...button.dataset, date: addDaysIso(today, -1) } }, handlers);
  state.currentUser = { ...athlete, id: "somebody-else" };
  await handleAthleteCalendarAction(button, handlers);
  assert.deepEqual(opened, [gps]);
});

test("no guessed event or report, no false GPS from a device tag and no duplicate of a linked plan", () => {
  const plan = { ...recording, kind: "planned", key: "plan" };
  const event = { kind: "event", date: today, key: "event", links: { eventId: "team" }, eventKind: "match" };
  const [day] = athleteCalendarDays(answer([event, plan]), {
    from: monday, gpsActivities: [{ ...gps, reportId: null }, { ...gps, activityId: otherId }],
  });
  assert.equal(day.cards.length, 3);
  assert.equal(day.cards[0].gps, undefined);
  assert.ok(day.cards[1].gps);
  assert.ok(!day.cards[1].buttons.some(b => b.action === "open-gps"));
  assert.equal(day.cards[2].buttons[0].gpsIndex, 1);
});

test("GPS reader drops stale workspace replies, ignores invalid, duplicate or future rows and fails closed", async () => {
  state.activeTab = "athlete-home";
  state.currentUser = athlete;
  let finish;
  globalThis.fetch = async () => new Promise(resolve => { finish = resolve; });
  const old = loadAthleteGps();
  state.currentUser = { ...athlete, id: "another" };
  finish(Response.json({ activities: [gps] }));
  assert.equal(await old, null);
  assert.deepEqual(athleteGpsWeek(), []);
  globalThis.fetch = async () => Response.json({ activities: [gps, gps, { ...gps, activityId: "bad" },
    { ...gps, day: addDaysIso(today, 1), activityId: otherId }] });
  assert.deepEqual(await loadAthleteGps(), [gps]);
  globalThis.fetch = async () => Response.json({ error: "forbidden" }, { status: 403 });
  assert.deepEqual(await loadAthleteGps(), []);
  assert.deepEqual(athleteGpsWeek(), []);
});

test("a paused page blocks new day and GPS reads until that same account and workspace return", async () => {
  state.activeTab = "athlete-calendar";
  state.currentUser = athlete;
  let finish;
  const paths = [];
  globalThis.fetch = async url => {
    paths.push(url);
    if (url === "/api/auth/me") return new Promise(resolve => { finish = resolve; });
    return Response.json({ activities: [gps] });
  };
  const tap = () => handleAthleteCalendarAction({ dataset: { action: "athlete-calendar-day", date: today } });
  await verifyAthleteGpsSession(true);
  for (const response of [Response.json({ user: { ...athlete, id: "other" } }),
    Response.json({ user: { ...athlete, activeWorkspace: { type: "club" } } }),
    Response.json({}, { status: 401 })]) {
    const checking = verifyAthleteGpsSession(false);
    await tap();
    assert.equal(await loadAthleteGps(), null);
    finish(response);
    assert.equal(await checking, false);
    assert.equal(athleteGpsRecovery(), "reload");
    await tap();
    assert.equal(await loadAthleteGps(), null);
  }
  assert.deepEqual(paths, Array(3).fill("/api/auth/me"));
  const checking = verifyAthleteGpsSession(false);
  finish(Response.json({ user: athlete }));
  assert.equal(await checking, true);
  assert.deepEqual(await loadAthleteGps(), [gps]);
});

test("late GPS and a failed return check preserve weather and RPE controls, but remove every GPS link", async () => {
  state.activeTab = "athlete-calendar";
  state.currentUser = athlete;
  const event = { kind: "event", key: "event:" + otherId, date: today, eventKind: "match",
    links: { eventId: otherId, activityIds: [activityId] } };
  let finish;
  globalThis.fetch = async url => {
    if (url === "/api/auth/me") return new Response(null, { status: 401 });
    if (url.includes("/self/gps?")) return new Promise(resolve => { finish = resolve; });
    return Response.json(url.startsWith("/api/calendar?") ? answer([event]) : { days: [] });
  };
  let ui;
  let painted;
  const refreshed = new Promise(resolve => { painted = resolve; });
  await enterAthleteCalendar({ render: change => {
    if (change === "gps") {
      repaintAthleteCalendarGps(ui, athleteCalendarState());
      painted();
    }
  } });
  ui = doc();
  const weather = ui.querySelector("[data-event-weather]");
  weather.open = true;
  const field = weather.appendChild(ui.createElement("input"));
  field.value = "15";
  field.focus();
  finish(Response.json({ activities: [gps] }));
  await refreshed;
  assert.equal(ui.activeElement, field);
  assert.equal(ui.querySelector("[data-event-weather][open]"), weather);
  assert.equal(field.value, "15");
  assert.ok(ui.querySelector('[data-ac-action="open-gps"]'));
  const rpe = ui.body.appendChild(ui.createElement("textarea"));
  rpe.value = "draft";
  rpe.focus();
  const checking = verifyAthleteGpsSession(false);
  repaintAthleteCalendarGps(ui, athleteCalendarState());
  assert.equal(await checking, false);
  assert.equal(ui.querySelector('.athlete-gps-mark, .is-gps, [data-ac-action="open-gps"]'), null);
  assert.equal(ui.activeElement, rpe);
  assert.equal(rpe.value, "draft");
  assert.equal(ui.querySelector("[data-event-weather][open]"), weather);
});

test("a day retries a failed connection once and only reads the calendar after the same session returns", async () => {
  state.activeTab = "athlete-calendar";
  state.currentUser = athlete;
  athleteCalendarState().weekStart = monday;
  const paths = [];
  let online = false;
  globalThis.fetch = async url => {
    paths.push(url);
    if (url === "/api/auth/me") {
      if (!online) throw new TypeError("offline");
      return Response.json({ user: athlete });
    }
    return Response.json(url.includes("/self/gps?") ? { activities: [gps] } : answer([recording]));
  };
  const tap = () => handleAthleteCalendarAction({ dataset: { action: "athlete-calendar-day", date: today } });
  assert.equal(await verifyAthleteGpsSession(false), false);
  assert.equal(athleteGpsRecovery(), "retry");
  await tap();
  assert.deepEqual(paths, ["/api/auth/me", "/api/auth/me"]);
  assert.deepEqual(athleteGpsWeek(), []);
  online = true;
  await tap();
  assert.equal(paths[2], "/api/auth/me");
  assert.equal(athleteGpsRecovery(), "");
  assert.equal(paths.filter(url => url.includes("/self/gps?")).length, 1);
  assert.equal(paths.filter(url => url.startsWith("/api/calendar?")).length, 1);
  assert.deepEqual(athleteGpsWeek(), [gps]);
});

test("Home recovery stays locked if the next response belongs to another athlete", async () => {
  state.activeTab = "athlete-home";
  state.currentUser = athlete;
  let calls = 0;
  globalThis.fetch = async () => ++calls === 1 ? new Response(null, { status: 503 }) : Response.json({ user: { ...athlete, id: "other" } });
  assert.equal(await verifyAthleteGpsSession(false), false);
  assert.equal(athleteGpsRecovery(), "retry");
  assert.equal(await retryAthleteGpsSession(), false);
  assert.equal(athleteGpsRecovery(), "reload");
  assert.equal(await retryAthleteGpsSession(), false);
  assert.equal(await loadAthleteGps(), null);
  assert.equal(calls, 2);
});

test("the visible Home week can still be Sunday when the device is in the following week", async () => {
  state.currentUser = athlete;
  state.activeTab = "athlete-home";
  const from = addDaysIso(monday, -7);
  const sunday = addDaysIso(monday, -1);
  const date = homeGpsDate({ week: { days: [{ date: from }] } });
  const calls = installFetchMock([{ body: { activities: [{ ...gps, day: sunday }] } }]);
  await loadAthleteGps({ date });
  assert.ok(calls[0].url.endsWith("from=" + from + "&to=" + sunday + "&today=" + today));
  assert.equal(athleteGpsWeek(date)[0].day, sunday);
  assert.deepEqual(athleteGpsWeek(today), []);
});

test("two recordings under one plan open distinct measured sessions", async () => {
  state.currentUser = athlete;
  state.activeTab = "athlete-calendar";
  const second = { ...gps, activityId: otherId };
  const plan = { ...recording, kind: "planned", key: "plan", links: { activityIds: [activityId, otherId] } };
  installFetchMock(({ url }) => {
    if (url.startsWith("/api/calendar?")) return { body: answer([plan]) };
    if (url.includes("/self/gps?")) return { body: { activities: [gps, second] } };
    return { body: { days: [] } };
  });
  await enterAthleteCalendar();
  const buttons = [...doc().querySelectorAll('[data-ac-action="open-gps"]')];
  assert.deepEqual(buttons.map(b => b.textContent), ["Open Training Load · GPS 1", "Open Training Load · GPS 2"]);
  const opened = [];
  await handleAthleteCalendarAction(buttons[1], { openGps: row => opened.push(row) });
  assert.deepEqual(opened, [second]);
});

test("only the icons used by this week appear in its legend, without guessing a match from a title", () => {
  const data = { today: { date: today }, week: { days: [{ date: today }] } };
  const view = gpsActivities => new JSDOM(renderAthleteHomeHtml({ data, gpsActivities })).window.document;
  assert.equal(view([]).querySelector(".athlete-day-legend"), null);
  assert.equal(view([gps]).querySelector(".athlete-day-legend").textContent, "GPS recorded");
  const ui = view([{ ...gps, activityTypeKey: "match" }]);
  assert.equal(ui.querySelector(".athlete-day-legend").textContent, "MatchGPS recorded");
  assert.ok(ui.querySelector(".athlete-home-day .home-calendar-mark.is-match"));
  assert.ok(ui.querySelector(".athlete-home-day .home-calendar-mark.is-gps"));
  assert.equal(ui.querySelector(".athlete-home-day .home-calendar-mark.is-training"), null);
});
