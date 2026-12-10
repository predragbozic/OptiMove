import assert from "node:assert/strict";
import test from "node:test";
import { homeCalendarAccess, homeCalendarDays, homeCalendarUrls } from "../coach-home-calendar.js";

test("Home calendar only reads load and opens reports with active workspace permissions and licence", () => {
  const user = { activeWorkspace: { type: "club", scopeId: "club-a" }, clubs: [{ id: "club-a", role: "club_admin" }], permissions: ["calendar.view", "load.view.team", "dashboards.view"] };
  assert.deepEqual(homeCalendarAccess(user), { load: true, dashboard: true });
  for (const type of ["club", "team"]) {
    const activeWorkspace = { type, scopeId: type + "-a" };
    assert.deepEqual(homeCalendarAccess({ ...user, activeWorkspace, permissions: ["calendar.view", "dashboards.view"] }), { load: false, dashboard: false });
    assert.deepEqual(homeCalendarAccess({ ...user, activeWorkspace, closedModules: ["training_load"] }), { load: false, dashboard: false });
  }
  assert.equal(homeCalendarAccess({ ...user, closedModules: ["calendar"] }), null);
  assert.equal(homeCalendarAccess({ ...user, permissionsUnavailable: true }), null);
  assert.equal(homeCalendarAccess({ ...user, activeWorkspace: { type: "club_view" } }), null);
});

test("Home team filter does not send the club and team union to either read", () => {
  const { plan, load } = homeCalendarUrls({ from: "2026-11-30", to: "2026-12-06", today: "2026-12-06", clubId: "club", teamId: "team", includeLinks: true });
  assert.equal(new URL(plan, "http://localhost").searchParams.get("kinds"), "event,planned,activity");
  for (const path of [plan, load]) {
    const query = new URL(path, "http://localhost").searchParams;
    assert.equal(query.get("teamIds"), "team");
    assert.equal(query.has("clubIds"), false);
  }
});

test("Home pairs on explicit, unique activity identity only", () => {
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
  assert.deepEqual(load.map((item) => [item.activityId, item.planKey]), [["none", null], ["exact", "one"], ["ambiguous", null]]);
  assert.deepEqual(homeCalendarDays(plans, null).get(date).load, []);
});
