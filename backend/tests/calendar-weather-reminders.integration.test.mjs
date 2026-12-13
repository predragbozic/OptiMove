import webPush from "web-push";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { addDays, newKey, startCalendarApp } from "./support/calendar-fixture.mjs";

let env, admin, player, stranger, event, day;
const prefs = "/api/notifications/calendar-weather-preferences";
const url = () => "/api/calendar/events/" + event.id + "/my-weather-place";
const jakarta = { latitude: -6.18, longitude: 106.83, timezone: "Asia/Jakarta" };

before(async () => {
  env = await startCalendarApp({ label: "weather_followup" });
  await env.q(await readFile(new URL("../../create_notifications_schema.sql", import.meta.url), "utf8"));
  await env.q(await readFile(new URL("../../migrations_v2/202701151200_program_web_push.sql", import.meta.url), "utf8"));
  const clubId = await env.fx.makeClub("Weather test club");
  admin = await env.fx.clubAdminOf(clubId);
  player = await env.fx.makeAthlete("Weather athlete", { clubId });
  stranger = await env.fx.makeAthlete("Not a participant");
  const catalog = await env.api("/api/calendar/settings", { cookie: admin.cookie });
  const eventTypeId = catalog.body.types.find(type => type.key === "training").id;
  day = addDays(new Date().toISOString().slice(0, 10), 2);
  const created = await env.api("/api/calendar/events", { method: "POST", cookie: admin.cookie, body: {
    requestKey: newKey(), eventTypeId, day, startTime: "18:00", endTime: "19:30", timezone: "UTC",
    title: "Weather test", targets: [{ kind: "athlete", id: player.athleteId }],
  } });
  assert.equal(created.status, 201, created.text);
  event = created.body.event;
});

after(async () => { if (env) await env.stop(); });

test("only an eligible athlete can confirm a future place and read it privately", async () => {
  assert.equal((await env.api(url(), { cookie: stranger.cookie })).status, 404);
  assert.equal((await env.api(url(), { method: "PUT", cookie: stranger.cookie, body: { ...jakarta, eventRevision: event.revision } })).status, 404);
  assert.equal((await env.api(url(), { method: "PUT", cookie: player.cookie, body: { ...jakarta, latitude: 99 } })).status, 400);
  assert.equal((await env.api(url(), { method: "PUT", cookie: player.cookie, body: { ...jakarta, eventRevision: event.revision + 1 } })).status, 404);
  const saved = await env.api(url(), { method: "PUT", cookie: player.cookie, body: { ...jakarta, eventRevision: event.revision } });
  assert.equal(saved.status, 200, saved.text);
  assert.deepEqual(saved.body.place, jakarta);
  const athleteRead = await env.api(url(), { cookie: player.cookie });
  assert.deepEqual(athleteRead.body.event.place, { latitude: jakarta.latitude, longitude: jakarta.longitude });
  assert.equal(athleteRead.body.event.timezone, "UTC", "a personal pin never reschedules a training");
  assert.equal((await env.api(url(), { cookie: admin.cookie })).status, 404);
});

test("worker preview never writes; opted-in delivery persists once with no network", async () => {
  const { processWeatherReminders } = await import("../src/calendarWeatherReminders.js");
  const now = new Date(day + "T17:05:00Z");
  const pool = env.appPool;
  assert.deepEqual((await env.api(prefs, { cookie: player.cookie })).body, { hydration: false, recovery: false });
  assert.equal((await processWeatherReminders({ pool, now, mode: "preview" })).count, 0);
  assert.equal((await env.api(prefs, { method: "PUT", cookie: player.cookie, body: { hydration: true, recovery: true } })).status, 200);
  assert.equal((await processWeatherReminders({ pool, now, mode: "off" })).count, 0);
  assert.equal((await processWeatherReminders({ pool, now, mode: "preview" })).count, 1);
  assert.equal((await processWeatherReminders({ pool, now: new Date(day + "T10:05:00Z"), mode: "preview" })).count, 0, "never use the time zone of the device");
  const notes = () => env.q("select id, type from public.app_notifications where entity_id = $1", [event.id]);
  assert.equal((await notes()).length, 0);
  assert.equal((await processWeatherReminders({ pool, now, mode: "deliver" })).count, 1);
  assert.equal((await processWeatherReminders({ pool, now, mode: "deliver" })).count, 0);
  const recoveryTime = new Date(day + "T19:46:00Z");
  assert.equal((await processWeatherReminders({ pool, now: recoveryTime, mode: "deliver" })).count, 1);
  let rows = await notes();
  const recovery = rows.find(row => row.type === "calendar_weather_recovery");
  assert.ok(recovery);
  assert.equal((await env.api("/api/notifications/program-push/" + recovery.id, { cookie: stranger.cookie })).status, 404);
  assert.equal((await env.api("/api/notifications/program-push/" + recovery.id, { cookie: player.cookie })).status, 200);
  assert.equal((await env.api(prefs, { method: "PUT", cookie: player.cookie, body: { hydration: true, recovery: false } })).status, 200);
  assert.equal((await env.api("/api/notifications/program-push/" + recovery.id, { cookie: player.cookie })).status, 404);
});

test("a moved occurrence supersedes the stale notice, survives a rename and is claimed only once", async () => {
  const { processWeatherReminders } = await import("../src/calendarWeatherReminders.js");
  const pool = env.appPool;
  const run = (time, mode = "deliver") => processWeatherReminders({ pool, mode, now: new Date(day + "T" + time + ":00Z") });
  const edit = async (row, body, cancel = false) => {
    const result = await env.api("/api/calendar/events/" + event.id + (cancel ? "/cancel" : ""), {
      method: cancel ? "POST" : "PATCH", cookie: admin.cookie, body: { requestKey: newKey(), expectedRevision: row.revision, reason: "Local test", ...body },
    });
    assert.equal(result.status, 200, result.text);
    return result.body.event;
  };
  const notes = async () => env.q("select id from public.app_notifications where entity_id=$1 and type='calendar_weather_hydration'", [event.id]);
  const open = async row => (await env.api("/api/notifications/program-push/" + row.id, {cookie: player.cookie})).status;
  const [old] = await notes();
  assert.equal(await open(old), 200);
  await env.q("update public.athletes set is_active=false where id=$1", [player.athleteId]);
  try {
    assert.equal(await open(old), 404);
    assert.equal((await env.api(url(), {cookie:player.cookie})).status, 404);
    assert.equal((await env.api(url(), {method:"PUT", cookie:player.cookie, body:{...jakarta,eventRevision:event.revision}})).status, 404);
  } finally {
    await env.q("update public.athletes set is_active=true where id=$1", [player.athleteId]);
  }
  const later = await edit(event, {startTime:"21:00", endTime:"22:30"});
  assert.equal(await open(old), 404);
  assert.equal((await run("17:04")).count, 0);
  assert.equal((await run("20:04","preview")).count, 1);
  assert.equal((await run("20:16","preview")).count, 0, "no late job");
  const results = await Promise.all([run("20:04"),run("20:04")]);
  assert.equal(results[0].count + results[1].count, 1);
  const latest = (await notes()).find(n => n.id !== old.id);
  assert.equal(await open(latest), 200);
  const renamed = await edit(later, {title:"Changed title"});
  assert.equal((await run("20:05")).count, 0);
  assert.equal(await open(latest), 200);
  await edit(renamed, {}, true);
  assert.equal(await open(latest), 404);
  assert.equal((await run("20:06")).count, 0);
});

test("only the scheduled instant is eligible for delivery, retries stop at expiry and a sent push stays sent", async () => {
  const { processWeatherReminders } = await import("../src/calendarWeatherReminders.js");
  const { deliverOne } = await import("../src/programPush.js");
  const pool = env.appPool;
  const before = process.env.OPTIMOVE_WEATHER_REMINDERS;
  const now = new Date();
  const offset = minutes => new Date(now.getTime() + minutes * 60_000);
  const timing = date => ({day:date.toISOString().slice(0, 10), startTime:date.toISOString().slice(11, 16)});
  const eventTypeId = (await env.api("/api/calendar/settings", {cookie:admin.cookie})).body.types.find(t => t.key === "training").id;
  const request = async (suffix, body) => {
    const res = await env.api("/api/calendar/events"+suffix,{cookie:admin.cookie, method:suffix ? "PATCH" : "POST", body:{requestKey:newKey(), ...body}});
    assert.ok([200,201].includes(res.status), res.text);
    return res.body.event;
  };
  const make = (name, fields) => request("", {eventTypeId, title:name, timezone:"UTC", targets:[{kind:"athlete",id:player.athleteId}], ...fields});
  const run = time => processWeatherReminders({pool, now:time, mode:"deliver"});
  const endpoint = "https://fcm.googleapis.com/fcm/send/calendar-test";
  // Only a synthetic device. The transport below is always injected.
  await env.q("insert into program_push_private.program_push_devices(endpoint, session_hash, p256dh, auth) select $1, token_hash, 'test', 'test' from public.auth_sessions where user_id=$2 limit 1", [endpoint,player.userId]);
  process.env.OPTIMOVE_WEATHER_REMINDERS = "deliver";
  try {
    const current = await make("Current",timing(offset(56)));
    assert.equal((await run(now)).count,1);
    let calls = 0;
    const record = async (device, body, options) => {
      assert.equal(device.endpoint,endpoint);
      assert.ok(options.TTL > 0 && options.TTL <= 300);
      calls++;
    };
    assert.equal(await deliverOne(pool,{},record),true);
    assert.equal(calls,1);
    const sent = await env.q("select delivered_at is not null as sent from calendar_weather_private.event_dispatches where event_id=$1",[current.id]);
    assert.equal(sent[0].sent,true);
    await request("/"+current.id,{expectedRevision:current.revision,...timing(offset(150)),reason:"Moving a delivered event"});
    assert.equal((await run(offset(91))).count,0);
    await make("Expired",timing(offset(39)));
    assert.equal((await run(offset(-20))).count,1);
    assert.equal(await deliverOne(pool,{},record),true);
    assert.equal(calls,1,"worker does not deliver outside the 15-minute window");
    await make("Retry",timing(offset(55)));
    assert.equal((await run(now)).count,1);
    await deliverOne(pool,{},async () => { throw Object.assign(new Error("temporary"), {statusCode:503}); });
    const [job]=await env.q("select attempts from program_push_private.program_push_jobs");
    assert.equal(job.attempts,1);
    await env.q("update program_push_private.program_push_jobs set available_at=now()");
    await deliverOne(pool,{},record);
    assert.equal(calls,2);
    assert.equal((await run(now)).count,0);
    assert.equal(await deliverOne(pool,{},record),false);
    await env.q("delete from program_push_private.program_push_devices where endpoint=$1",[endpoint]);
    assert.equal((await env.api(prefs, { method: "PUT", cookie: player.cookie, body: { hydration: false, recovery: true } })).status, 200);
    const endDay = addDays(day,6);
    await make("Long training",{day,startTime:"22:00",endDay,endTime:"00:05"});
    assert.equal((await run(new Date(endDay+"T00:21:00Z"))).count,1);
    assert.equal((await run(new Date(endDay+"T00:22:00Z"))).count,0);
  } finally {
    if (before === undefined) delete process.env.OPTIMOVE_WEATHER_REMINDERS;
    else process.env.OPTIMOVE_WEATHER_REMINDERS = before;
  }
});

test("a move while the transport is pending rejects the old HEAD and delivers the new time once", async (t) => {
  const { processWeatherReminders } = await import("../src/calendarWeatherReminders.js");
  const { deliverOne } = await import("../src/programPush.js");
  const pool = env.appPool;
  const keys = webPush.generateVAPIDKeys();
  const settings = { OPTIMOVE_PROGRAM_PUSH: "true", OPTIMOVE_WEATHER_REMINDERS: "deliver",
    OPTIMOVE_VAPID_PUBLIC_KEY: keys.publicKey, OPTIMOVE_VAPID_PRIVATE_KEY: keys.privateKey,
    OPTIMOVE_VAPID_SUBJECT: "mailto:calendar@example.invalid" };
  for (const [name, value] of Object.entries(settings)) {
    const prev = process.env[name];
    process.env[name] = value;
    t.after(() => { if (prev === undefined) delete process.env[name]; else process.env[name] = prev; });
  }
  const now = new Date();
  const when = mins => {
    const value = new Date(now.getTime() + mins * 60_000).toISOString();
    return { day: value.slice(0,10), startTime: value.slice(11,16) };
  };
  const clubId = await env.fx.makeClub("Transport");
  const athlete = await env.fx.makeAthlete("Moved while sending", {clubId});
  const owner = await env.fx.clubAdminOf(clubId);
  const pref = await env.api(prefs, {method:"PUT", cookie:athlete.cookie, body:{hydration:true,recovery:false}});
  assert.equal(pref.status,200);
  const eventTypeId = (await env.api("/api/calendar/settings", {cookie:owner.cookie})).body.types.find(t=>t.key === "training").id;
  const create = await env.api("/api/calendar/events", {method:"POST",cookie:owner.cookie,body:{
    requestKey:newKey(), eventTypeId, title:"In transit", timezone:"UTC", ...when(53), targets:[{kind:"athlete",id:athlete.athleteId}]
  }});
  assert.equal(create.status,201,create.text);
  const current = create.body.event;
  const endpoint = "https://fcm.googleapis.com/fcm/send/in-transit";
  await env.q("insert into program_push_private.program_push_devices(endpoint, session_hash, p256dh, auth) select $1, token_hash, 'test', 'test' from public.auth_sessions where user_id=$2 limit 1", [endpoint,athlete.userId]);
  const run = () => processWeatherReminders({pool, now, mode:"deliver"});
  const head = async id => (await env.api("/api/notifications/program-push/" + id, {method:"HEAD", cookie:athlete.cookie})).status;
  const rows = () => env.q("select delivered_at is not null as sent from calendar_weather_private.event_dispatches where event_id=$1 order by scheduled_for", [current.id]);
  assert.equal((await run()).count,1);
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  const first = deliverOne(pool,{}, async (device, payload) => {
    started.resolve(JSON.parse(payload).id);
    await resume.promise;
  });
  try {
    const old = await Promise.race([started.promise, first.then(()=>{throw new Error("transport did not start");})]);
    assert.equal(await head(old),200);
    const patch = await env.api("/api/calendar/events/" + current.id, {method:"PATCH", cookie:owner.cookie, body:{
      requestKey:newKey(), expectedRevision:current.revision, reason:"Moved during transport", ...when(58)
    }});
    assert.equal(patch.status,200,patch.text);
    assert.equal(await head(old),404);
  } finally {
    resume.resolve();
    await first;
  }
  assert.deepEqual(await rows(),[{sent:false}]);
  assert.equal((await run()).count,1);
  const delivered = [];
  const simulate = async (device, payload) => { delivered.push(JSON.parse(payload).id); };
  assert.equal(await deliverOne(pool,{},simulate),true);
  assert.equal(await deliverOne(pool,{},simulate),false);
  assert.equal(delivered.length,1);
  assert.equal(await head(delivered[0]),200);
  assert.deepEqual(await rows(),[{sent:false},{sent:true}]);
  assert.equal((await run()).count,0);
  await env.q("delete from program_push_private.program_push_devices where endpoint=$1",[endpoint]);
});

test("weather club lookup requires one current team club and rejects stale memberships", async () => {
  const clubId = await env.fx.makeClub("Club location");
  const teamId = await env.fx.makeTeam(clubId);
  const athlete = await env.fx.makeAthlete("Weather city", { clubId });
  const coach = await env.fx.coachOf(teamId);
  const city = async (person = athlete) => {
    const res = await env.api("/api/weather/club-location", { cookie: person.cookie });
    assert.equal(res.status, 200, res.text);
    return res.body.city;
  };
  await env.q("update public.clubs set city = 'Tuzla', country = 'BA' where id = $1", [clubId]);
  assert.equal(await city(coach), "Tuzla, BA");
  assert.equal(await city(), null, "a club-only membership does not infer a team city");
  const athleteId = athlete.athleteId;
  const membership = await env.fx.addMembership({ athleteId, clubId, teamId, startsAt: new Date(Date.now() + 86400000) });
  assert.equal(await city(), null);
  await env.q("update public.athlete_memberships set starts_at = now() - interval '2 days', ends_at = now() where id = $1", [membership]);
  assert.equal(await city(), null);
  await env.q("update public.athlete_memberships set ends_at = null, archived_at = now() where id = $1", [membership]);
  assert.equal(await city(), null);
  await env.q("update public.athlete_memberships set archived_at = null, ends_at = now() + interval '1 day' where id = $1", [membership]);
  assert.equal(await city(), "Tuzla, BA");
  const other = await env.fx.makeClub("Second club");
  const otherTeam = await env.fx.makeTeam(other);
  await env.fx.addMembership({ athleteId, clubId: other, teamId: otherTeam, startsAt: new Date(Date.now() - 86400000) });
  assert.equal(await city(), null, "two clubs are ambiguous even when one has no address");
  await env.q("update public.teams set is_active = false where id = $1", [otherTeam]);
  assert.equal(await city(), "Tuzla, BA");
  await env.q("update public.clubs set is_active = false where id = $1", [clubId]);
  assert.equal(await city(), null);
  assert.equal(await city(coach), null);
});
