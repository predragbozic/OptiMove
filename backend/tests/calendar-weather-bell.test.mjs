import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import webPush from "web-push";
import { test } from "node:test";
import { addDays, newKey, startCalendarApp } from "./support/calendar-fixture.mjs";

test("the bell rechecks athlete access and current weather eligibility in list, count, read and read-all", async (t) => {
  const env = await startCalendarApp({ label: "weather_bell" });
  t.after(() => env.stop());
  for (const file of ["create_notifications_schema.sql", "migrations_v2/202701151200_program_web_push.sql"]) {
    await env.q(await readFile(new URL("../../" + file, import.meta.url), "utf8"));
  }
  const { processWeatherReminders } = await import("../src/calendarWeatherReminders.js");
  const { fx, q } = env;
  const clubId = await fx.makeClub("Bell");
  const admin = await fx.clubAdminOf(clubId);
  const athlete = await fx.makeAthlete("Bell athlete", { clubId });
  const other = await fx.makeAthlete("Another athlete");
  const secondClub = await fx.makeClub("Bell staff");
  await fx.grantClubAdmin(athlete.userId, secondClub);
  const root = "/api/notifications";
  const request = async (user, path, method = "GET", body, status = 200) => {
    const response = await env.api(path, { cookie: user.cookie, method, body });
    assert.equal(response.status, status, method + " " + path + ": " + response.text);
    return response.body;
  };
  const prefs = root + "/calendar-weather-preferences";
  const preference = (hydration, recovery, status) => request(athlete, prefs, "PUT", { hydration, recovery }, status);
  const read = (id, status = 200, user = athlete) => request(user, root + "/" + id + "/read", "POST", undefined, status);
  const readAll = async (expected) => assert.deepEqual(await request(athlete, root + "/read-all", "POST"), { updated: expected });
  const detail = (id, status) => request(athlete, root + "/program-push/" + id, "GET", undefined, status);
  const inbox = async (visible, count, user = athlete) => {
    const { notifications, unreadCount } = await request(user, root);
    assert.equal(unreadCount, count);
    assert.deepEqual(notifications.map(n => n.id).sort(), [...visible].sort());
  };
  const unread = async (id) => {
    const [note] = await q("select read_at from public.app_notifications where id = $1", [id]);
    assert.equal(note.read_at, null);
  };
  const catalog = await request(admin, "/api/calendar/settings");
  const eventTypeId = catalog.types.find(type => type.key === "training").id;
  const day = addDays(new Date().toISOString().slice(0, 10), 2);
  const createEvent = async (title) => (await request(admin, "/api/calendar/events", "POST", {
    requestKey: newKey(), eventTypeId, day, startTime: "18:00", endTime: "19:30", timezone: "UTC",
    title, targets: [{ kind: "athlete", id: athlete.athleteId }],
  }, 201)).event;
  const deliver = async (utc) => {
    const now = new Date(day + "T" + utc + "Z");
    const result = await processWeatherReminders({ pool: env.appPool, now, mode: "deliver" });
    assert.equal(result.count, 1);
  };

  const event = await createEvent("Bell training");
  await preference(true, true);
  await deliver("17:05:00");
  await deliver("19:46:00");
  const notices = await q(`select id, type, metadata from public.app_notifications
    where recipient_user_id = $1 and entity_id = $2`, [athlete.userId, event.id]);
  assert.equal(notices.length, 2);
  for (const n of notices) assert.ok(Number(n.metadata.scheduledFor) > 0);
  const hydration = notices.find(n => n.type === "calendar_weather_hydration").id;
  const recovery = notices.find(n => n.type === "calendar_weather_recovery").id;
  const [plan] = await q(`insert into public.app_notifications (recipient_user_id, type, title, entity_type)
    values ($1, 'weekly_plan_assigned', 'Your plan', 'plan') returning id`, [athlete.userId]);
  const [message] = await q(`insert into public.app_notifications (recipient_user_id, type, title)
    values ($1, 'message_received', 'Chat') returning id`, [athlete.userId]);

  await inbox([plan.id, hydration, recovery], 3);
  const limited = await request(athlete, root + "?limit=1");
  assert.equal(limited.notifications.length, 1);
  assert.equal(limited.unreadCount, 3);
  await inbox([], 0, other);
  await read(hydration, 404, other);
  await detail(recovery, 200);

  // Same account, different active workspace. Ordinary plan notifications still work.
  await fx.setWorkspace(athlete.userId, "club", secondClub);
  await inbox([plan.id], 1);
  await request(athlete, prefs, "GET", undefined, 404);
  await preference(false, false, 404);
  await detail(plan.id, 200);
  await detail(hydration, 404);
  await read(hydration, 404);
  await readAll(1);
  await unread(hydration);
  await unread(recovery);
  await unread(message.id);

  await fx.setWorkspace(athlete.userId, "athlete", null);
  await inbox([plan.id, hydration, recovery], 2);
  await q("update public.athletes set is_active = false where id = $1", [athlete.athleteId]);
  await inbox([plan.id], 0);
  await preference(false, false, 404);
  await read(hydration, 404);
  await readAll(0);
  await q("update public.athletes set is_active = true where id = $1", [athlete.athleteId]);

  await preference(false, true);
  await inbox([plan.id, recovery], 1);
  await read(hydration, 404);
  await detail(hydration, 404);
  assert.ok((await read(recovery)).notification.read_at);
  await inbox([plan.id, recovery], 0);
  await preference(true, true);
  await inbox([plan.id, hydration, recovery], 1);

  // Cancellation hides both read and unread reminders. A fresh eligible one
  // remains visible and is the only row read-all may update.
  await request(admin, "/api/calendar/events/" + event.id + "/cancel", "POST", {
    requestKey: newKey(), expectedRevision: event.revision,
  });
  await inbox([plan.id], 0);
  await detail(recovery, 404);
  await read(hydration, 404);
  await read(recovery, 404);
  const next = await createEvent("New training");
  await deliver("17:05:00");
  const [fresh] = await q("select id from public.app_notifications where entity_id = $1", [next.id]);
  await inbox([plan.id, fresh.id], 1);

  // The worker used a future clock. Opening the reminder is valid, but the
  // device must not receive it yet. No device existed when the worker ran.
  const keys = webPush.generateVAPIDKeys();
  const config = {
    OPTIMOVE_PROGRAM_PUSH: "true", OPTIMOVE_WEATHER_REMINDERS: "deliver",
    OPTIMOVE_VAPID_PUBLIC_KEY: keys.publicKey, OPTIMOVE_VAPID_PRIVATE_KEY: keys.privateKey,
    OPTIMOVE_VAPID_SUBJECT: "mailto:bell@example.invalid",
  };
  for (const [key, value] of Object.entries(config)) {
    const original = process.env[key];
    t.after(() => {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    });
    process.env[key] = value;
  }
  await q(`insert into program_push_private.program_push_devices (endpoint, session_hash, p256dh, auth)
    select 'https://device.invalid/bell', token_hash, 'unused', 'unused'
    from public.auth_sessions where user_id = $1`, [athlete.userId]);
  await request(athlete, root + "/program-push/" + plan.id, "HEAD");
  await request(athlete, root + "/program-push/" + fresh.id, "HEAD", undefined, 404);
  await detail(fresh.id, 200);
  await readAll(1);
  await inbox([plan.id, fresh.id], 0);
  await unread(hydration);
  await unread(message.id);
  assert.deepEqual(await q("select 1 from program_push_private.program_push_jobs"), []);
});
