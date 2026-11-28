import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import pg from "pg";
import { launch } from "../lib/browser.mjs";
import { scopedMessageSendHandler } from "../../backend/src/scopedMessageSend.js";
import { buildDatabase, fixtures, ROLE_IDS } from "../../backend/tests/support/permission-roles-world.mjs";
import { editVariablesManageTestRole } from "../../backend/tests/support/variables-manage-grants.mjs";

const express = createRequire(new URL("../../backend/package.json", import.meta.url))("express");
const entry = "/__test/scoped-messages";
const shipment = "/api/messages/scoped-send";
const oldUrl = process.env.DATABASE_URL;
let browser, database, client, httpServer, appPool, baseUrl, coachToken, athleteToken, personalId, coachId, athleteId;

const pageHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Messages</title><link rel="stylesheet" href="/styles.css"></head>
<body><main id="composer"></main>
<script type="module">
import { api } from "/api.js";
import { mountIsland, ScopedMessagesPanel } from "/react-build/islands.js";
const context = await api("${entry}/context");
let conversationId = new URLSearchParams(location.search).get("conversation") || null;
async function refresh() {
  const result = conversationId ? await api("/api/messages/" + encodeURIComponent(conversationId)) : { messages: [] };
  const compose = context.compose ? { ...context.compose, conversationId } : null;
  mountIsland(document.querySelector("#composer"), ScopedMessagesPanel, {
    name: context.name,
    scopeName: context.scopeName,
    compose,
    messages: result.messages.map(item => ({ id: item.id, senderName: item.sender_name, body: item.body })),
    onSent: async receipt => { conversationId = receipt.conversationId; await refresh(); },
  }, { name: "scoped_messages" });
}
window.setTestConversation = id => { conversationId = id; return refresh(); };
await refresh();
</script></body></html>`;

before(async () => {
  database = await buildDatabase({ label: "scoped_messages_ui", upTo: "202612251000_messages_v123_closed_scope.sql" });
  client = new pg.Client({ connectionString: database.url });
  await client.connect();
  const f = fixtures(client);
  const club = await f.club("Northside");
  const team = await f.team(club, "First team");
  coachId = await f.user("Morgan Lee");
  athleteId = await f.user("Alex Rivera");
  await f.grantTeam(coachId, team);
  await f.makeAthlete(athleteId);
  const athlete = await f.one("select id from public.athletes where user_id=$1", [athleteId]);
  await client.query(`insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type)
    values($1,$2,$3,'team')`, [athlete.id, club, team]);
  await client.query(`insert into public.user_workspace_preferences(user_id,workspace_type,scope_id)
    values($1,'team',$2)`, [coachId, team]);
  personalId = (await f.one("insert into public.message_conversations(conversation_type,created_by_user_id) values('direct',$1) returning id", [coachId])).id;
  await client.query(`insert into public.message_participants(conversation_id,user_id,participant_role)
    values($1,$2,'owner'),($1,$3,'member')`, [personalId, coachId, athleteId]);
  await client.query("insert into public.messages(conversation_id,sender_user_id,body) values($1,$2,'Previous training note')", [personalId, coachId]);

  await client.query(await readFile(new URL("../../docs/runbooks/messages-scoped-send-apply.draft.sql", import.meta.url), "utf8"));
  await client.query(await readFile(new URL("../../backend/tests/support/messages-scoped-send-http.sql", import.meta.url), "utf8"));
  await client.query(`alter table messages_staff.admission disable trigger messages_staff_admission_keep_closed;
    alter table messages_staff.admission drop constraint messages_staff_admission_closed;
    update messages_staff.admission set enabled=true, epoch=1;
    alter table messages_staff.scope disable trigger messages_staff_scope_keep_closed;`);
  const { marker } = await f.one("select pg_get_functiondef('messages_staff.guard_conversation_marker()'::regprocedure) as marker");
  const opened = marker.replace("elsif new.source_type='staff_scoped' then",
    "elsif new.source_type='staff_scoped' and not exists (select from messages_staff.admission where singleton and enabled and epoch=1) then");
  assert.notEqual(opened, marker);
  await client.query(opened);
  await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.club_admin);
  await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.team_coach);

  process.env.DATABASE_URL = database.url;
  const { authMiddleware, requireAuth, createSession } = await import("../../backend/src/auth.js");
  const { app: legacy } = await import("../../backend/src/server.js");
  const { query, pool } = await import("../../backend/src/db.js");
  appPool = pool;
  assert.equal((await query("select current_database() as name")).rows[0].name, new URL(database.url).pathname.slice(1));
  const app = express();
  app.get(entry, authMiddleware, requireAuth, (_req, res) => res.type("html").send(pageHtml));
  app.get(entry + "/context", authMiddleware, requireAuth, async (req, res) => {
    const standing = req.user.id === coachId && (await query(`select exists(
      select from public.user_workspace_preferences w
      where w.user_id=$1 and w.workspace_type='team' and w.scope_id=$2
        and public.user_has_permission($1,'messages.send','team',$2)
        and exists(select from messages_staff.admission where singleton and enabled and epoch=1)
      ) as allowed`, [coachId, team])).rows[0].allowed;
    res.json({
      name: req.user.id === coachId ? "Alex Rivera" : "Morgan Lee",
      scopeName: standing ? "First team" : null,
      compose: standing ? { contextKey: team + ":" + athleteId, recipientUserId: athleteId } : null,
    });
  });
  app.post(shipment, express.json(), authMiddleware, requireAuth, scopedMessageSendHandler(query));
  app.use(legacy);
  httpServer = http.createServer(app);
  await new Promise(resolve => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = "http://127.0.0.1:" + httpServer.address().port;
  [coachToken, athleteToken] = await Promise.all([createSession(coachId), createSession(athleteId)]);
  browser = await launch();
});

after(async () => {
  await browser?.close();
  if (httpServer) {
    httpServer.closeAllConnections();
    await new Promise(resolve => httpServer.close(resolve));
  }
  await appPool?.end();
  await client?.end();
  await database?.drop();
  process.env.DATABASE_URL = oldUrl;
});

async function openBrowserAt(width, token, thread = "") {
  const isMobile = width < 600;
  const context = await browser.newContext({ viewport: { width, height: isMobile ? 840 : 900 }, isMobile, hasTouch: isMobile });
  await context.addCookies([{ name: "optimove_session", value: token, url: baseUrl }]);
  const page = await context.newPage();
  await page.goto(baseUrl + entry + (thread ? "?conversation=" + thread : ""));
  return { context, page };
}

for (const width of [390, 1280]) {
  test(`(${width}px) a native coach can recover a lost send without duplicating the message`, async () => {
    const { context, page } = await openBrowserAt(width, coachToken);
    const message = "Session notes for " + width;
    const requests = [];
    const results = [];
    let continueFirstSend;
    const firstSendCanFinish = new Promise(resolve => { continueFirstSend = resolve; });
    try {
      await page.getByRole("heading", { name: "Alex Rivera" }).waitFor();
      assert.equal(await page.locator("main").evaluate(node => node.scrollWidth <= node.clientWidth), true);
      const input = page.getByRole("textbox", { name: "Message" });
      const send = page.getByRole("button", { name: "Send message" });
      assert.equal(await send.isDisabled(), true);
      await page.route("**" + shipment, async route => {
        requests.push(route.request().postDataJSON());
        if (requests.length === 1) await firstSendCanFinish;
        const response = await route.fetch();
        results.push(response.status());
        if (requests.length === 1) await route.abort();
        else await route.fulfill({ response });
      });
      await input.fill(message);
      const folder = process.env.MESSAGES_SCOPED_SCREENSHOTS;
      if (folder) await page.screenshot({ path: path.join(folder, `messages-scoped-draft-${width}.png`) });
      await send.click();
      const busy = page.getByRole("button", { name: "Sending…" });
      await busy.waitFor();
      assert.equal(await busy.isDisabled(), true);
      continueFirstSend();
      await page.getByText("We couldn't confirm delivery. Retry this message.").waitFor();
      assert.equal(await input.inputValue(), message);
      assert.equal(await input.getAttribute("readonly"), "");
      if (width === 390) {
        await page.evaluate(id => window.setTestConversation(id), personalId);
        await page.getByText("Return to the previous conversation to retry your message.").waitFor();
        assert.equal(await page.getByRole("button", { name: "Retry message" }).count(), 0);
        await page.evaluate(() => window.setTestConversation(null));
        assert.equal(await input.inputValue(), message);
      }
      await page.getByRole("button", { name: "Retry message" }).click();
      await page.getByText("Message sent.", { exact: true }).waitFor();
      await page.getByText(message, { exact: true }).waitFor();
      assert.equal(await input.inputValue(), "");
      assert.deepEqual(requests[0], requests[1]);
      assert.deepEqual(results, [201, 200]);
      assert.equal((await client.query("select count(*)::int n from public.messages where body=$1", [message])).rows[0].n, 1);
      if (folder) await page.screenshot({ path: path.join(folder, `messages-scoped-${width}.png`) });
    } finally {
      continueFirstSend();
      await context.close();
    }
  });
}

test("a participant can read their existing conversation and a fresh refusal keeps the draft with plain copy", async () => {
  const readOnly = await openBrowserAt(390, athleteToken, personalId);
  try {
    await readOnly.page.getByText("Previous training note").waitFor();
    await readOnly.page.getByText("You can read this conversation here.").waitFor();
    assert.equal(await readOnly.page.getByRole("textbox", { name: "Message" }).count(), 0);
  } finally {
    await readOnly.context.close();
  }

  const coaching = await openBrowserAt(390, coachToken);
  try {
    const input = coaching.page.getByRole("textbox", { name: "Message" });
    await input.fill("Preserve this draft");
    await editVariablesManageTestRole(client, "messages.send", false, ROLE_IDS.team_coach);
    await coaching.page.getByRole("button", { name: "Send message" }).click();
    await coaching.page.getByText("Sending is unavailable here. Switch to the right workspace and try again.").waitFor();
    assert.equal(await input.inputValue(), "Preserve this draft");
    assert.ok(!(await coaching.page.locator("main").innerText()).includes("Conversation not found."));
  } finally {
    await coaching.context.close();
  }
});
