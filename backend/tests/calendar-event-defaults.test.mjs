import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { calendarMigrations, calendarRoleMatrix, newKey, startCalendarApp } from "./support/calendar-fixture.mjs";

const path = "/api/calendar/settings/event-defaults";
let env;
let roles;

before(async () => {
  env = await startCalendarApp({
    label: "event_defaults",
    migrations: [...calendarMigrations(), "202701151215_calendar_default_event_type.sql"],
  });
  ({ roles } = await calendarRoleMatrix(env, "Defaults"));
});

test("an archived override can be cleared and restoring the type does not revive it", async () => {
  const { cookie } = roles.clubAdmin;
  const root = "/api/calendar/settings";
  const read = () => env.api(path, { cookie });
  const { body: catalog } = await env.api(root, { cookie });
  const training = catalog.types.find(type => type.key === "training");
  const match = find(catalog, "match");
  const platform = (await options(roles.privateCoach)).body;
  assert.equal((await update(roles.platformAdmin, find(platform, "match"))).status, 200);
  const change = (action, expectedRevision) => env.api(`${root}/types/${training.id}/${action}`, {
    cookie, method: "POST", body: { requestKey: newKey(), expectedRevision },
  });
  assert.equal((await update(roles.clubAdmin, training.id)).status, 200);
  const archived = await change("archive", training.revision);
  assert.equal(archived.status, 200, archived.text);
  const saved = (await read()).body;
  assert.equal(saved.selectedId, training.id);
  assert.equal(saved.effectiveId, match);
  assert.ok(!saved.types.some(type => type.id === training.id));
  assert.equal((await update(roles.clubAdmin, null)).status, 200);
  const restored = await change("restore", archived.body.type.revision);
  assert.equal(restored.status, 200, restored.text);
  const inherited = (await read()).body;
  assert.equal(inherited.selectedId, null);
  assert.equal(inherited.effectiveId, match);
  assert.equal((await options(roles.clubAdmin)).body.defaultTypeId, match);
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
