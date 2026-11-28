import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { launch } from "../lib/browser.mjs";
import { deliverNextScopedMessageNotification } from "../../backend/src/scopedMessageNotification.js";
import { buildDatabase, fixtures, ROLE_IDS } from "../../backend/tests/support/permission-roles-world.mjs";
import { editVariablesManageTestRole } from "../../backend/tests/support/variables-manage-grants.mjs";

const previousBuild = "20a76dc8dc3e9270144351f87e8e114ad9e0ee01";
const shipment = "/api/messages/scoped-send";
const oldUrl = process.env.DATABASE_URL;
const oldFlag = process.env.MESSAGES_SCOPED_SEND_ENABLED;
let browser, database, client, current, previous, coachToken, athleteToken, platformToken, personalId, coachId, athleteId, clubId, query;

before(async () => {
  delete process.env.MESSAGES_SCOPED_SEND_ENABLED;
  database = await buildDatabase({ label: "scoped_messages_ui", upTo: "202612271000_messages_v125_closed_send.sql" });
  client = new pg.Client({ connectionString: database.url });
  await client.connect();
  const f = fixtures(client);
  const club = await f.club("Northside");
  clubId = club;
  const team = await f.team(club, "First team");
  coachId = await f.user("Morgan Lee");
  athleteId = await f.user("Alex Rivera");
  await f.grantTeam(coachId, team);
  const platform = await f.user("Platform staff");
  await f.grantPlatform(platform);
  await f.makeAthlete(athleteId);
  const athlete = await f.one("select id from public.athletes where user_id=$1", [athleteId]);
  await client.query(`insert into public.user_athletes(user_id,athlete_id,relationship_type,is_active)
    values($1,$2,'coach',true)`, [coachId, athlete.id]);
  await client.query(`insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type)
    values($1,$2,$3,'team')`, [athlete.id, club, team]);
  await client.query(`insert into public.user_workspace_preferences(user_id,workspace_type,scope_id)
    values($1,'team',$2)`, [coachId, team]);
  await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.club_admin);
  await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.team_coach);

  const world = await import("../../backend/tests/support/permission-roles-world.mjs");
  current = await world.startServer(database.url);
  query = (await import("../../backend/src/db.js")).query;
  [coachToken, athleteToken, platformToken] = await Promise.all([current.cookieFor(coachId), current.cookieFor(athleteId), current.cookieFor(platform)]);
  const old = await current.api(athleteToken, "/api/messages/direct", { method: "POST", body: { coachUserId: coachId } });
  assert.equal(old.status, 200, old.text);
  personalId = old.body.conversationId;
  const sent = await current.api(coachToken, "/api/messages/" + personalId + "/messages", {
    method: "POST", body: { body: "Previous training note" },
  });
  assert.equal(sent.status, 201, sent.text);
  if (process.env.OPTIMOVE_MESSAGES_DARK_PREVIOUS_SERVER) {
    const archive = path.resolve(process.env.OPTIMOVE_MESSAGES_DARK_PREVIOUS_SERVER);
    const git = (...args) => execFileSync("git", ["-C", archive, ...args], { encoding: "utf8" }).trim();
    assert.equal(git("rev-parse", "HEAD"), previousBuild);
    assert.equal(git("status", "--porcelain"), "");
    const archived = await import(pathToFileURL(path.join(archive, "backend/tests/support/permission-roles-world.mjs")));
    previous = await archived.startServer(database.url);
  }
  browser = await launch();
});

after(async () => {
  await browser?.close();
  await previous?.stop();
  await current?.stop();
  await client?.end();
  await database?.drop();
  if (oldFlag === undefined) delete process.env.MESSAGES_SCOPED_SEND_ENABLED;
  else process.env.MESSAGES_SCOPED_SEND_ENABLED = oldFlag;
  process.env.DATABASE_URL = oldUrl;
});

async function openBrowserAt(width, cookie) {
  const mobile = width < 600;
  const context = await browser.newContext({ viewport: { width, height: mobile ? 840 : 900 }, isMobile: mobile, hasTouch: mobile });
  await context.addCookies([{ name: "optimove_session", value: cookie.split("=")[1], url: current.base }]);
  const page = await context.newPage();
  await page.goto(current.base);
  const toggle = page.locator("#messageToggle");
  await toggle.waitFor({ timeout: 20_000 });
  await toggle.click();
  await page.getByRole("region", { name: "Conversations" }).waitFor();
  return { context, page };
}

async function enableOnlyThisDisposable() {
  const fixture = await readFile(new URL("../../backend/tests/support/messages-scoped-send-http.sql", import.meta.url), "utf8");
  await client.query(fixture);
  await client.query(`alter table messages_staff.admission disable trigger messages_staff_admission_keep_closed;
    alter table messages_staff.admission drop constraint messages_staff_admission_closed;
    update messages_staff.admission set enabled=true, epoch=1;
    alter table messages_staff.scope disable trigger messages_staff_scope_keep_closed;`);
  const { rows: [{marker}] } = await client.query("select pg_get_functiondef('messages_staff.guard_conversation_marker()'::regprocedure) as marker");
  const opened = marker.replace("elsif new.source_type='staff_scoped' then",
    "elsif new.source_type='staff_scoped' and not exists (select from messages_staff.admission where singleton and enabled and epoch=1) then");
  assert.notEqual(opened, marker);
  await client.query(opened);
}

test("dark deployment preserves private reads and My Coach on the archived and current server", async () => {
  const before = await current.api(coachToken, "/api/messages");
  assert.equal(before.status, 200, before.text);
  assert.equal(before.body.staffSend, undefined);
  const settingsPath = "/api/organization/roles/catalog?clubId=" + clubId;
  const settings = await current.api(platformToken, settingsPath);
  assert.equal(settings.status, 200, settings.text);
  assert.equal(settings.body.permissions.find(entry => entry.word === "messages.send")?.checked, false);

  if (previous) {
    assert.deepEqual(await previous.api(coachToken, "/api/messages"), before);
    assert.deepEqual(await previous.api(platformToken, settingsPath), settings);
    const direct = await previous.api(athleteToken, "/api/messages/direct", { method: "POST", body: { coachUserId: coachId } });
    assert.equal(direct.body.conversationId, personalId);
  }
  const closedBody = { recipientUserId: athleteId, requestId: crypto.randomUUID(), body: "Closed" };
  const beforePost = await current.api(coachToken, shipment, { method: "POST", body: closedBody });
  assert.equal(beforePost.status, 404);
  process.env.MESSAGES_SCOPED_SEND_ENABLED = "true";
  assert.deepEqual(await current.api(coachToken, "/api/messages"), before);
  assert.deepEqual(await current.api(coachToken, shipment, { method: "POST", body: closedBody }), beforePost);
  const closed = await openBrowserAt(390, coachToken);
  try { assert.equal(await closed.page.getByRole("button", { name: "New message" }).count(), 0); }
  finally { await closed.context.close(); }
  await enableOnlyThisDisposable();
  delete process.env.MESSAGES_SCOPED_SEND_ENABLED;
  assert.deepEqual(await current.api(coachToken, "/api/messages"), before);
  assert.deepEqual(await current.api(coachToken, shipment, { method: "POST", body: closedBody }), beforePost);
  process.env.MESSAGES_SCOPED_SEND_ENABLED = "true";
  assert.equal((await current.api("", shipment, { method: "POST", body: closedBody })).status, 401);
});

for (const width of [390, 1280]) {
  test(`(${width}px) real authorized Messages composer retries the exact committed request`, async () => {
    const { context, page } = await openBrowserAt(width, coachToken);
    const message = "Session notes for " + width;
    const requests = [], results = [];
    let continueFirstSend;
    const firstSendCanFinish = new Promise(resolve => { continueFirstSend = resolve; });
    try {
      await page.getByRole("button", { name: "New message" }).click();
      await page.getByLabel("To", { exact: true }).selectOption({ label: "Alex Rivera" });
      const input = page.getByRole("textbox", { name: "Message", exact: true });
      await page.route("**" + shipment, async route => {
        requests.push(route.request().postDataJSON());
        if (requests.length === 1) await firstSendCanFinish;
        const response = await route.fetch();
        results.push(response.status());
        if (requests.length === 1) await route.abort();
        else await route.fulfill({ response });
      });
      await input.fill(message);
      await page.getByRole("button", { name: "Send message" }).click();
      const busy = page.getByRole("button", { name: "Sending…" });
      await busy.waitFor();
      assert.equal(await busy.isDisabled(), true);
      continueFirstSend();
      await page.getByText("We couldn't confirm delivery. Retry this message.").waitFor();
      await page.evaluate(async () => (await import("/messages.js")).loadMessages({ silent: true }));
      assert.equal(await input.inputValue(), message);
      await page.getByRole("button", { name: "Retry message" }).click();
      await page.locator(".message-thread").getByText(message, { exact: true }).waitFor();
      assert.deepEqual(requests[0], requests[1]);
      assert.deepEqual(results, [201, 200]);
      assert.equal((await client.query("select count(*)::int n from public.messages where body=$1", [message])).rows[0].n, 1);
      assert.equal(await page.locator("#messagePanel").evaluate(node => node.scrollWidth <= node.clientWidth), true);
    } finally { continueFirstSend(); await page.unrouteAll({ behavior: "ignoreErrors" }); await context.close(); }
  });
}

test("role loss and a personal block refuse scoped sends while the participant keeps read access", async () => {
  const scoped = await query("select conversation_id from messages_staff.scope limit 1");
  const threadId = scoped.rows[0].conversation_id;
  const inbox = await current.api(athleteToken, "/api/messages/" + threadId);
  assert.equal(inbox.status, 200, inbox.text);
  assert.equal(inbox.body.conversation.scoped, true);
  assert.equal(inbox.body.staffSend, undefined);
  assert.equal(inbox.body.messages.length, 2);

  const reader = await openBrowserAt(390, athleteToken);
  try {
    await reader.page.locator(".message-row").filter({ hasText: "Session notes for 1280" }).click();
    await reader.page.locator(".message-thread").getByText("Session notes for 1280", { exact: true }).waitFor();
    await reader.page.getByText("You can read this conversation here.").waitFor();
    assert.equal(await reader.page.getByRole("textbox", { name: "Message", exact: true }).count(), 0);
  } finally { await reader.context.close(); }

  const coaching = await openBrowserAt(390, coachToken);
  try {
    await coaching.page.getByRole("button", { name: "New message" }).click();
    await coaching.page.getByLabel("To", { exact: true }).selectOption({ label: "Alex Rivera" });
    const input = coaching.page.getByRole("textbox", { name: "Message", exact: true });
    await input.fill("Preserve this draft");
    await editVariablesManageTestRole(client, "messages.send", false, ROLE_IDS.team_coach);
    await coaching.page.getByRole("button", { name: "Send message" }).click();
    await coaching.page.getByText("Sending is unavailable here. Switch to the right workspace and try again.").waitFor();
    assert.equal(await input.inputValue(), "Preserve this draft");
    assert.ok(!(await coaching.page.locator("#messagePanel").innerText()).includes("Conversation not found."));
  } finally { await coaching.context.close(); }

  await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.team_coach);
  assert.equal((await current.api(athleteToken, "/api/messages/" + personalId + "/block", {
    method: "POST", body: { blocked: true },
  })).status, 200);
  const denied = await current.api(coachToken, shipment, {
    method: "POST", body: { recipientUserId: athleteId, requestId: crypto.randomUUID(), body: "Blocked" },
  });
  assert.equal(denied.status, 403, denied.text);
  const notices = [];
  const consume = () => deliverNextScopedMessageNotification(query, (...args) => notices.push(args));
  const first = await consume();
  const second = await consume();
  assert.notEqual(first.message_id, second.message_id);
  assert.equal(await consume(), null);
  assert.equal(notices.length, 2);
});
