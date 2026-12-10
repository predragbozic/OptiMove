import assert from "node:assert/strict";
import test from "node:test";
import { homeCalendarAccess, homeCalendarDateMarks, homeCalendarDays, homeCalendarPlayers, homeCalendarUrls } from "../coach-home-calendar.js";

test("Home calendar only reads load and opens reports with active workspace permissions and licence", () => {
  const user = { activeWorkspace: { type: "club", scopeId: "club-a" }, clubs: [{ id: "club-a", role: "club_admin" }], permissions: ["calendar.view", "load.view.team", "dashboards.view", "athletes.view", "programs.view", "calendar.events.manage"] };
  assert.deepEqual(homeCalendarAccess(user), { load: true, dashboard: true, plan: true, players: true, create: true, wellness: false });
  for (const type of ["club", "team"]) {
    const activeWorkspace = { type, scopeId: type + "-a" };
    assert.deepEqual(homeCalendarAccess({ ...user, activeWorkspace, permissions: ["calendar.view", "dashboards.view"] }), { load: false, dashboard: false, plan: false, players: false, create: false, wellness: false });
    assert.deepEqual(homeCalendarAccess({ ...user, activeWorkspace, closedModules: ["training_load"] }), { load: false, dashboard: false, plan: true, players: true, create: true, wellness: false });
  }
  assert.equal(homeCalendarAccess({ ...user, closedModules: ["calendar"] }), null);
  assert.equal(homeCalendarAccess({ ...user, permissionsUnavailable: true }), null);
  assert.equal(homeCalendarAccess({ ...user, activeWorkspace: { type: "club_view" } }), null);
});

test("Home team filter does not send the club and team union to either read", () => {
  const { plan, load } = homeCalendarUrls({ from: "2026-11-30", to: "2026-12-06", today: "2026-12-06", clubId: "club", teamId: "team", mode: "load" });
  assert.equal(new URL(plan, "http://localhost").searchParams.get("kinds"), "planned,external");
  for (const path of [plan, load]) {
    const query = new URL(path, "http://localhost").searchParams;
    assert.equal(query.get("teamIds"), "team");
    assert.equal(query.has("clubIds"), false);
  }
});

test("Home keeps only eligible planned and measured sessions", () => {
  const date = "2026-12-06";
  const same = { kind: "event", eventKind: "match", title: "Match", startTime: "12:00" };
  const plans = { days: [{ date, items: [
    { ...same, key: "one", links: { activityIds: ["exact", "ambiguous"] } },
    { ...same, key: "two", links: { activityIds: ["ambiguous"] } },
    { ...same, key: "cancelled", cancelled: true, links: { activityIds: ["none"] } },
  ] }] };
  const measured = { days: [{ date, items: ["none", "exact", "ambiguous", "unauthorized"].map((activityId) => ({
    kind: "activity", name: "Match", activityId, hasGps: activityId !== "unauthorized",
  })) }] };
  const { plan, load } = homeCalendarDays(plans, measured).get(date);
  assert.deepEqual(plan.map((item) => item.key), ["one", "two"]);
  assert.deepEqual(load.map((item) => item.activityId), ["none", "exact", "ambiguous"]);
  assert.deepEqual(homeCalendarDays(plans, null).get(date).load, []);
});

test("Players count each actual session, keep separate player identities, and ignore event targets", () => {
  const players = homeCalendarPlayers({days:[{date:"2026-12-06", items:[
    {kind:"event", athletes:[{athleteId:"outside",name:"Outside"}]},
    {kind:"planned", key:"one", athletes:[
      {athleteId:"a",name:"Same name",sessionId:"first"},
      {athleteId:"a",name:"Same name",sessionId:"first"},
      {athleteId:"b",name:"Same name",sessionId:"second"},
    ]},
    {kind:"planned", key:"two", athletes:[{athleteId:"a",name:"Same name",sessionId:"third"}]},
  ]}]});
  assert.deepEqual(players.get("2026-12-06").map(({id,sessions})=>[id,sessions.size]), [["a",2],["b",1]]);
  const {plan} = homeCalendarUrls({mode:"players", teamId:"first",clubId:"borac"});
  const url = new URL(plan,"http://localhost");
  assert.equal(url.searchParams.get("include"),"athletes");
  assert.equal(url.searchParams.get("kinds"),"planned");
  assert.equal(url.searchParams.get("teamIds"),"first");
  assert.equal(url.searchParams.has("clubIds"),false);
});

test("Home date marks require actual scoped data, not matching names or unanswered RPE", () => {
  const day = { plan: [{ kind: "planned", title: "Match", rpe: { asked: 6, submitted: 0 } }, { kind: "event", eventKind: "match" }], load: [
    { activityTypeKey: "match", hasGps: true, rpe: { rated: 1 } },
    { activityTypeKey: "rehab", rpe: { requested: 2 } },
  ] };
  const keys = (day, access, wellness = false, mode = "plan") => homeCalendarDateMarks(day, { mode, access, wellness }).map(({ id }) => id);
  assert.deepEqual(keys(day, { load: true, wellness: true }, true), ["training", "match", "gps", "rpe", "wellness"]);
  assert.deepEqual(keys(day, { load: false, wellness: false }, true), ["training", "match"]);
  assert.deepEqual(keys(day, { load: true, wellness: false }, true, "load"), ["match", "gps", "rpe"]);
  assert.deepEqual(keys({ plan: [], load: [{ name: "Training session", rpe: { requested: 3 }, metrics: { withData: 3 } }] }, { load: true }), []);
  assert.deepEqual(keys({ plan: [], load: [], recordedRpe: true }, { load: true }, false, "load"), ["rpe"]);
  const urls = homeCalendarUrls({ mode: "players", wellness: true });
  assert.equal(new URL(urls.plan, "http://localhost").searchParams.get("include"), "athletes");
  assert.equal(new URL(urls.wellness, "http://localhost").searchParams.get("include"), "homeWellness");
  assert.equal(homeCalendarUrls({}).wellness, null);
  assert.deepEqual(homeCalendarDateMarks(day, { mode: "plan", access: { load: true } }).map(({ label }) => label),
    ["Training planned", "Match planned and recorded", "GPS recorded", "RPE recorded"]);
});
