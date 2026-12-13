import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { addDays, newKey, startCalendarApp } from "./support/calendar-fixture.mjs";

test("multi-day training: hydration and pins follow the starting team, recovery follows the finishing team", async (t) => {
  const env = await startCalendarApp({ label: "weather_transfer" });
  t.after(() => env.stop());
  for (const file of ["create_notifications_schema.sql", "migrations_v2/202701151200_program_web_push.sql"]) {
    await env.q(await readFile(new URL("../../" + file, import.meta.url), "utf8"));
  }
  const { processWeatherReminders } = await import("../src/calendarWeatherReminders.js");
  const { fx, q } = env;
  const clubId = await fx.makeClub("Transfers");
  const x = await fx.makeTeam(clubId, "Team X");
  const y = await fx.makeTeam(clubId, "Team Y");
  const admin = await fx.clubAdminOf(clubId);
  const entering = await fx.makeAthlete("X to Y", { clubId });
  const leaving = await fx.makeAthlete("Y to X", { clubId });
  const day = addDays(new Date().toISOString().slice(0, 10), 2);
  const endDay = addDays(day, 6);
  const request = async (user, path, { method = "GET", status = 200, body } = {}) => {
    const result = await env.api(path, { cookie: user.cookie, method, body });
    assert.equal(result.status, status, method + " " + path + ": " + result.text);
    return result.body;
  };
  const prefs = "/api/notifications/calendar-weather-preferences";
  const optIn = (user, recovery) => request(user, prefs, { method: "PUT", body: { hydration: true, recovery } });
  for (const [user, from, to] of [[entering, x, y], [leaving, y, x]]) {
    const athleteId = user.athleteId;
    const initial = await fx.addMembership({ athleteId, clubId, teamId: from, startsAt: addDays(day, -1) + "T00:00:00Z" });
    await q(`update public.athlete_memberships set status = 'archived', archived_at = $2, updated_at = now()
      where id = $1`, [initial, addDays(day, 1) + "T12:00:00Z"]);
    await fx.addMembership({ athleteId, clubId, teamId: to, startsAt: addDays(day, 2) + "T00:00:00Z" });
    await optIn(user, true);
  }
  const catalog = await request(admin, "/api/calendar/settings");
  const eventTypeId = catalog.types.find(row => row.key === "training").id;
  const { event } = await request(admin, "/api/calendar/events", {
    method: "POST", status: 201, body: {
      requestKey: newKey(), eventTypeId, day, endDay, startTime: "18:00", endTime: "19:30", timezone: "UTC",
      title: "Team Y camp", targets: [{ kind: "team", id: y }],
    },
  });
  const current = "/api/calendar/events/" + event.id + "/my-weather-place";
  const recovery = current + "?purpose=recovery";
  const pin = { latitude: -6.18, longitude: 106.83, timezone: "Asia/Jakarta", eventRevision: event.revision };
  await request(leaving, current, { method: "PUT", body: pin });
  await request(entering, current, { method: "PUT", body: pin, status: 404 });
  await request(entering, recovery, { method: "PUT", body: pin, status: 404 });
  await request(entering, current, { status: 404 });
  await request(entering, current + "?purpose=hydration", { status: 404 });
  await request(entering, current + "?purpose=other", { status: 400 });
  const own = await request(leaving, current);
  assert.deepEqual(own.event.place, { latitude: pin.latitude, longitude: pin.longitude });
  await request(entering, recovery, { status: 404 }); // no notice issued yet

  const deliver = async (instant) => {
    const result = await processWeatherReminders({ pool: env.appPool, mode: "deliver", now: new Date(instant) });
    assert.equal(result.count, 1);
  };
  await deliver(day + "T17:05:00Z");
  await deliver(endDay + "T19:46:00Z");
  const bell = async (user, type) => {
    const { notifications, unreadCount } = await request(user, "/api/notifications");
    assert.equal(unreadCount, 1);
    assert.deepEqual(notifications.map(n => [n.type, n.entity_id]), [[type, event.id]]);
    return notifications[0].id;
  };
  await bell(leaving, "calendar_weather_hydration");
  const notice = await bell(entering, "calendar_weather_recovery");
  const expected = { event: { id: event.id, title: "Team Y camp", eventKind: "training" } };
  assert.deepEqual(await request(entering, recovery), expected);
  await request(leaving, recovery, { status: 404 });
  await request(admin, recovery, { status: 404 });
  await request(entering, current, { status: 404 });
  await request(entering, current, { method: "PUT", body: pin, status: 404 });
  await request(entering, "/api/notifications/" + notice + "/read", { method: "POST" });
  assert.deepEqual(await request(entering, recovery), expected);
  await optIn(entering, false);
  await request(entering, recovery, { status: 404 });
  await optIn(entering, true);
  await request(admin, "/api/calendar/events/" + event.id + "/cancel", {
    method: "POST", body: { requestKey: newKey(), expectedRevision: event.revision },
  });
  await request(entering, recovery, { status: 404 });
  assert.deepEqual(await q("select 1 from program_push_private.program_push_jobs"), []);
});
