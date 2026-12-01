import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { calendarMigrations, calendarRoleMatrix, startCalendarApp } from "./support/calendar-fixture.mjs";

const path = "/api/calendar/settings/event-defaults";
let env;
let roles;

before(async () => {
  env = await startCalendarApp({
    label: "event_defaults",
    migrations: [...calendarMigrations(), "202612011625_calendar_default_event_type.sql"],
  });
  ({ roles } = await calendarRoleMatrix(env, "Defaults"));
});

after(async () => { await env?.stop(); });

const options = account => env.api("/api/calendar/events/types", { cookie: account.cookie });
const update = (account, eventTypeId) => env.api(path, { method: "PUT", cookie: account.cookie, body: { eventTypeId } });
const find = (catalog, key) => catalog.types.find(type => type.key === key)?.id;

test("platform default is inherited via the local type, overridden per club and restored with Use platform default", async () => {
  const platformCatalog = (await options(roles.privateCoach)).body;
  const clubCatalog = (await options(roles.clubAdmin)).body;
  const otherCatalog = (await options(roles.stranger)).body;
  assert.equal((await update(roles.platformAdmin, find(platformCatalog, "match"))).status, 200);
  assert.equal((await options(roles.privateCoach)).body.defaultTypeId, find(platformCatalog, "match"));
  assert.equal((await options(roles.clubAdmin)).body.defaultTypeId, find(clubCatalog, "match"));
  assert.equal((await update(roles.clubAdmin, find(clubCatalog, "training"))).status, 200);
  assert.equal((await options(roles.teamCoach)).body.defaultTypeId, find(clubCatalog, "training"));
  assert.equal((await options(roles.stranger)).body.defaultTypeId, find(otherCatalog, "match"));
  assert.equal((await update(roles.clubAdmin, null)).status, 200);
  assert.equal((await options(roles.clubAdmin)).body.defaultTypeId, find(clubCatalog, "match"));
});

test("cross-club and platform types are refused for club writes, and team and private coaches cannot change defaults", async () => {
  const platformCatalog = (await options(roles.privateCoach)).body;
  const otherCatalog = (await options(roles.stranger)).body;
  assert.equal((await update(roles.clubAdmin, find(otherCatalog, "match"))).status, 404);
  assert.equal((await update(roles.clubAdmin, find(platformCatalog, "match"))).status, 404);
  assert.equal((await update(roles.platformAdmin, find(otherCatalog, "match"))).status, 404);
  for (const account of [roles.teamCoach, roles.privateCoach, roles.revokedAdmin]) {
    assert.equal((await update(account, null)).status, 404);
    assert.equal((await env.api(path, { cookie: account.cookie })).status, 404);
  }
  const ownClub = (await options(roles.clubAdmin)).body;
  assert.equal((await update(roles.platformInClub, find(ownClub, "training"))).status, 200);
  assert.equal((await options(roles.privateCoach)).body.defaultTypeId, find(platformCatalog, "match"));
});
