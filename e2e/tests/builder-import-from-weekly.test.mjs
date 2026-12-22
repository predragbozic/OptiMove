// Import into a program and a block template FROM a weekly plan (the Builder's "Copy from another plan" dialog, owner
// order 2026-11-22), through the real app:
// - the dialog offers the weekly plan only (no Template / Specific program source) and starts at the athlete list;
// - a section's pictures button (44 px) opens that section's exercises and closes again;
// - "Copy this whole session" then Paste session appends the session to the block; "Copy this whole day" then Paste
//   replaces the block's sessions after a confirm that says "block", never "day";
// - the weekly plan the content came from is unchanged, and no horizontal page scroll at any width.
// At 1280 and 390 px, for a specific program and for a block template.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { launch, navTo, openAs } from "../lib/browser.mjs";

const SHOTS = process.env.E2E_SHOTS || "";
const cookieOf = (world, role) => `optimove_session=${world.accounts.find((a) => a.role === role).sessionToken}`;
async function call(world, method, path, body, role = "team_coach") {
  const res = await fetch(`${world.baseUrl}${path}`, { method, headers: { "Content-Type": "application/json", Cookie: cookieOf(world, role) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let parsed = {};
  try { parsed = JSON.parse(text); } catch { parsed = {}; }
  return { status: res.status, body: parsed, text };
}
const ok = (res, ...statuses) => { assert.ok((statuses.length ? statuses : [200]).includes(res.status), `${res.status} ${res.text}`); return res.body; };
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const mondayOf = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const sessionsOf = (draft) => (draft.blocks || []).flatMap((b) => (b.sessions || []).map((s) => ({ ...s, blockId: b.id })));

// A published weekly plan "Source week" with one session "Main" (a domain, a section "Lower body" and one exercise) on
// its first day, and the new draft: a specific program of the same athlete, or (template) a block template.
async function setUp(world, template) {
  const db = new pg.Client({ connectionString: world.databaseUrl });
  await db.connect();
  let ext;
  try {
    ext = (await db.query("select athlete_id from public.athletes where id = any($1::uuid[]) order by athlete_id limit 1", [world.ids.athleteIds])).rows[0].athlete_id;
  } finally {
    await db.end();
  }
  const weekly = ok(await call(world, "POST", "/api/builder/plans", { planType: "weekly", weekStart: mondayOf(localDay()), athleteIds: [ext], name: "Source week" }), 201);
  const weeklyId = weekly.plan.id;
  let draft = ok(await call(world, "POST", `/api/builder/blocks/${weekly.blocks[0].id}/sessions`, { amPm: "AM", bta: "T", time: "09:30", name: "Main" }), 201);
  const session = sessionsOf(draft).find((s) => s.name === "Main");
  draft = ok(await call(world, "POST", `/api/builder/sessions/${session.id}/nodes`, { nodeType: "domain", name: "Strength" }), 200, 201);
  const domain = (sessionsOf(draft).find((s) => s.id === session.id).nodes || []).find((n) => n.type === "domain");
  draft = ok(await call(world, "POST", `/api/builder/sessions/${session.id}/nodes`, { nodeType: "section", name: "Lower body", parentId: domain.id }), 200, 201);
  const section = (sessionsOf(draft).find((s) => s.id === session.id).nodes || []).find((n) => n.type === "section");
  ok(await call(world, "POST", `/api/builder/nodes/${section.id}/custom-exercise`, { name: "Squat import test" }), 200, 201);
  // A second section with a long unbroken name: it must wrap inside the dialog on a phone, never widen it.
  ok(await call(world, "POST", `/api/builder/sessions/${session.id}/nodes`, { nodeType: "section", name: "Supercalifragilisticexpialidocious_Strength_Block", parentId: domain.id }), 200, 201);
  ok(await call(world, "POST", `/api/builder/plans/${weeklyId}/submit`, { responseMode: "summary" }));
  const program = ok(await call(world, "POST", "/api/builder/plans", { planType: "program", ...(template ? {} : { athleteIds: [ext] }), name: template ? "Import template" : "Import program" }), 201);
  // A program or a template starts with no block: one empty "Block 1" to paste into.
  const withBlock = ok(await call(world, "POST", `/api/builder/plans/${program.plan.id}/blocks`, { name: "Block 1" }), 201);
  return { ext, weeklyId, programId: program.plan.id, targetBlockId: withBlock.blocks[0].id };
}

const weeklySnapshot = async (world, planId) => {
  const plan = ok(await call(world, "GET", `/api/builder/plans/${planId}`));
  return JSON.stringify(sessionsOf(plan).map((s) => ({ id: s.id, name: s.name, logical: s.logicalSessionId ?? s.logical_session_id ?? null, nodes: (s.nodes || []).length })));
};

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const overflow = (page, width) => page.evaluate((w) => Math.max(window.innerWidth - w, document.documentElement.scrollWidth - w), width);
async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }).catch(() => {});
}
const visibleText = (locator) => locator.evaluate((el) => el.innerText.replace(/\s+/g, " ").trim());

// The dialog down to the weekly plan's day: athlete, plan, the day that holds the session.
async function walkToDay(page, ext) {
  await page.locator('[data-action="builder-open-block-picker"]').first().click();
  await page.locator('[data-action="builder-block-picker-choose-athlete"]').first().waitFor();
  assert.equal(await page.locator('[data-action="builder-block-picker-choose-source-type"]').count(), 0, "no other source is offered");
  assert.equal(await page.locator('[data-action="builder-block-picker-back-to-source"]').count(), 0, "no way back to a source choice");
  await page.locator(`[data-action="builder-block-picker-choose-athlete"][data-athlete-id="${ext}"]`).click();
  await page.locator('[data-action="builder-block-picker-choose-plan"]', { hasText: "Source week" }).click();
  await page.locator('[data-action="builder-block-picker-drill-block"]', { hasText: "1 session" }).first().click();
}

for (const width of [390, 320, 1280]) {
  test(`(${width} px) Weekly template copies from a template and a specific program into week two`, async () => {
    const world = await startWorld();
    try {
      const { ext, weeklyId, programId, targetBlockId } = await setUp(world, false);
      const template = ok(await call(world, "POST", "/api/builder/plans", { planType: "program", name: "Strength template" }), 201);
      const withBlock = ok(await call(world, "POST", `/api/builder/plans/${template.plan.id}/blocks`, { name: "Strength block" }), 201);
      const original = ok(await call(world, "GET", `/api/builder/plans/${weeklyId}`));
      for (const [id, block] of [[programId, targetBlockId], [template.plan.id, withBlock.blocks[0].id]]) {
        ok(await call(world, "POST", `/api/builder/blocks/${original.blocks[0].id}/copy-into/${block}`, {}));
        ok(await call(world, "POST", `/api/builder/plans/${id}/submit`, { responseMode: "summary" }));
      }
      const sources = [programId, template.plan.id];
      const snapshots = () => Promise.all(sources.map(id => weeklySnapshot(world, id)));
      const before = await snapshots();
      const draft = ok(await call(world, "POST", "/api/builder/plans", { planType: "program", templateKind: "weekly", weeks: 5, name: "Winter weeks" }), 201);
      const day = draft.blocks[7].id;
      const { context, page, pageErrors } = await openAs(browser, world, "team_coach", width);
      try {
        const action = name => page.locator(`[data-action="builder-${name}"]`);
        const choose = async (source, id) => {
          const open = action("open-block-picker");
          assert.equal(await visibleText(open), "Copy from another plan");
          await open.click();
          const options = action("block-picker-choose-source-type");
          await options.first().waitFor();
          assert.equal(await options.count(), 3);
          assert.equal(await overflow(page, width), 0);
          if (source === "template" && SHOTS && !(await page.locator(".builder-copy-hint").count())) await page.screenshot({ path: `${SHOTS}/sources-${width}.png` });
          await page.locator(`[data-source-type="${source}"]`).click();
          if (source === "program") await page.locator(`[data-action="builder-block-picker-choose-athlete"][data-athlete-id="${ext}"]`).click();
          await page.locator(`[data-action="builder-block-picker-choose-plan"][data-plan-id="${id}"]`).waitFor();
          assert.equal(await page.locator(`[data-action="builder-block-picker-choose-plan"][data-plan-id="${draft.plan.id}"]`).count(), 0);
          await page.locator(`[data-action="builder-block-picker-choose-plan"][data-plan-id="${id}"]`).click();
          await action("block-picker-drill-block").first().click();
        };
        await navTo(page, '[data-library-tab="builder"]');
        await page.getByText("Continue where you left off").first().click();
        await page.locator(".builder-draft-row", { hasText: "Winter weeks" }).getByRole("button", { name: "Continue", exact: true }).click();
        await action("tw-select-week").nth(4).click();
        await action("open-block-picker").click();
        await action("block-picker-choose-source-type").first().waitFor();
        const close = page.locator('button[data-action="builder-close-block-picker"][aria-label="Close"]');
        await close.focus();
        await page.keyboard.press("Shift+Tab");
        assert.ok(await action("block-picker-choose-source-type").last().evaluate(el => el === document.activeElement));
        await page.keyboard.press("Tab");
        assert.ok(await close.evaluate(el => el === document.activeElement));
        await page.keyboard.press("Escape");
        await page.locator(".builder-block-picker-modal").waitFor({ state: "detached" });
        assert.ok(await action("open-block-picker").evaluate(el => el === document.activeElement));
        await page.waitForFunction(() => {
          const strip = document.querySelector(".builder-week-tabs").getBoundingClientRect();
          const active = document.querySelector(".builder-week-tab.is-active");
          const rect = active.getBoundingClientRect();
          return active.dataset.week === "5" && rect.left >= strip.left - 1 && rect.right <= strip.right + 1;
        });
        await action("tw-select-week").nth(1).click();
        await choose("template", template.plan.id);
        await action("block-picker-copy-whole-block").click();
        await action("paste-day").first().waitFor();
        assert.equal(await action("paste-day").count(), 7);
        assert.equal(await overflow(page, width), 0);
        await action("open-block-picker").evaluate(el => el.scrollIntoView({ block: "start" }));
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/paste-${width}.png` });
        const pasteDay = page.locator(`[data-action="builder-paste-day"][data-day-id="${day}"]`);
        await pasteDay.click();
        await page.locator(".builder-block").first().getByText(/Main/).first().waitFor();
        await choose("program", programId);
        await action("block-picker-drill-session").first().click();
        await action("block-picker-copy-whole-session").click();
        await page.locator(`[data-action="builder-paste-session"][data-day-id="${day}"]`).click();
        await page.locator(".builder-block").first().getByText(/Main/).nth(1).waitFor();
        assert.equal(await overflow(page, width), 0);
        const saved = () => call(world, "GET", `/api/builder/plans/${draft.plan.id}`).then(res => ok(res));
        const after = await saved();
        assert.equal(after.blocks[7].sessions.length, 2);
        assert.equal(sessionsOf(after).length, 2);
        assert.equal(after.blocks[7].sessions[0].nodes.length, 3);
        assert.equal(await page.locator(".builder-week-tab.is-active strong").textContent(), "Week 2");
        await choose("template", template.plan.id);
        await action("block-picker-copy-whole-block").click();
        await pasteDay.click();
        await page.getByRole("alertdialog", { name: "Replace sessions in Week 2, Day 8?" }).waitFor();
        await page.keyboard.press("Shift+Tab");
        assert.ok(await action("overwrite-day-confirm").evaluate(el => el === document.activeElement));
        await page.keyboard.press("Tab");
        await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
        assert.ok(await pasteDay.evaluate(el => document.activeElement === el));
        assert.equal((await saved()).blocks[7].sessions.length, 2);
        await pasteDay.click();
        const release = Promise.withResolvers();
        await page.route("**/blocks/*/copy-into/*", async route => {
          await release.promise;
          await route.continue();
        }, { times: 1 });
        try {
          await action("overwrite-day-confirm").click();
          const dialog = page.getByRole("alertdialog");
          await dialog.getByRole("status").waitFor();
          assert.equal(await action("overwrite-day-cancel").count(), 0);
          await page.keyboard.press("Escape");
          assert.ok(await dialog.isVisible());
        } finally {
          release.resolve();
        }
        await page.locator(".builder-overwrite-day-confirm-modal").waitFor({ state: "detached" });
        const replaced = (await saved()).blocks[7].sessions;
        assert.equal(replaced.length, 1);
        // Copy just a section into the session that survived the overwrite.
        await choose("program", programId);
        await action("block-picker-drill-session").first().click();
        await action("block-picker-choose-node").filter({ hasText: "Lower body" }).click();
        const pasteSection = page.locator(`[data-action="builder-paste-node"][data-session-id="${replaced[0].id}"][data-parent-id=""]`);
        const copied = page.waitForResponse(res => res.url().endsWith("/copy") && res.request().method() === "POST");
        await pasteSection.click();
        const result = await copied;
        assert.equal(result.status(), 201, await result.text());
        await page.locator(".builder-block").first().getByText("Lower body", { exact: true }).nth(1).waitFor();
        const submitted = page.waitForResponse(res => res.url().endsWith(`/plans/${draft.plan.id}/submit`) && res.request().method() === "POST");
        await action("submit-plan").first().click();
        const response = await submitted;
        assert.equal(response.status(), 200, await response.text());
        const reopened = ok(await call(world, "POST", `/api/builder/plans/${draft.plan.id}/edit`, {}));
        assert.equal(reopened.plan.templateKind, "weekly");
        assert.equal(reopened.blocks.length, 35);
        assert.equal(reopened.blocks[7].sessions[0].nodes.filter(n => n.name === "Lower body").length, 2);
        assert.equal(sessionsOf(reopened).length, 1);
        assert.deepEqual(await snapshots(), before);
        assert.deepEqual(pageErrors, []);
      } finally { await context.close(); }
    } finally { await world.stop(); }
  });
}

for (const width of [1280, 390, 375, 360]) {
  for (const template of [false, true]) {
    test(`(${width} px) ${template ? "a block template" : "a specific program"} imports a weekly plan's session and day, with the pictures button and the block wording`, async () => {
      const world = await startWorld();
      try {
        const { ext, weeklyId, programId, targetBlockId } = await setUp(world, template);
        const before = await weeklySnapshot(world, weeklyId);
        const { context, page, pageErrors } = await openAs(browser, world, "team_coach", width);
        try {
          await navTo(page, '[data-library-tab="builder"]');
          await page.getByText("Continue where you left off").first().click();
          await page.getByRole("button", { name: "Continue", exact: true }).first().click();
          await page.locator(".builder-program-bar").first().waitFor();

          // The Import button is on the outline of a program and a template too.
          const importButton = page.locator('[data-action="builder-open-block-picker"]').first();
          assert.equal(await importButton.isVisible(), true, "Import is offered");
          const importBox = await importButton.boundingBox();
          assert.ok(importBox && importBox.height >= 40, `Import is a real target (${importBox?.height})`);

          // 1. One session: drill into the day, then the session, open a section's pictures.
          await walkToDay(page, ext);
          await page.locator('[data-action="builder-block-picker-drill-session"]').first().click();
          const thumbsButton = page.locator('[data-action="builder-block-picker-toggle-thumbs"]').first();
          await thumbsButton.waitFor({ timeout: 20_000 });
          const box = await thumbsButton.boundingBox();
          assert.ok(box && box.width >= 44 && box.height >= 44, `the pictures button is a 44 px target (${box?.width}x${box?.height})`);
          // Every row of the tree, the long unbroken name's included, stays inside the screen.
          const rowsInside = await page.evaluate((w) => [...document.querySelectorAll(".builder-block-picker-node-line")].map((line) => line.getBoundingClientRect().right <= w + 0.5), width);
          assert.ok(rowsInside.length >= 2 && rowsInside.every(Boolean), `every section row fits the screen: ${JSON.stringify(rowsInside)}`);
          assert.equal(await thumbsButton.getAttribute("aria-expanded"), "false");
          assert.match(await thumbsButton.getAttribute("aria-label"), /Show pictures of the exercises in Lower body/);
          await thumbsButton.click();
          const thumbs = page.locator(".builder-block-picker-thumbs");
          await thumbs.waitFor();
          assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-action")), "builder-block-picker-toggle-thumbs", "the keyboard stays on the pictures button after the dialog is drawn again");
          assert.match(await visibleText(thumbs), /Squat import test/);
          assert.equal(await thumbsButton.getAttribute("aria-expanded"), "true");
          assert.equal(await overflow(page, width), 0, "no horizontal page scroll with the pictures open");
          await shot(page, `import-pictures-${template ? "template" : "program"}-${width}`);
          await thumbsButton.click();
          assert.equal(await page.locator(".builder-block-picker-thumbs").count(), 0, "the pictures close again");
          // The copy button of the section is its own control: copying a whole session works from here.
          await page.locator('[data-action="builder-block-picker-copy-whole-session"]').click();

          // 2. Paste session: appended to the (empty) target block.
          const pasteSession = page.locator(`[data-action="builder-paste-session"][data-day-id="${targetBlockId}"]`);
          await pasteSession.waitFor({ timeout: 20_000 });
          // The block's head with its action buttons (copy, paste, delete): 44 px targets on a phone, the name keeps room.
          const head = await page.evaluate((id) => {
            const paste = document.querySelector(`[data-action="builder-paste-session"][data-day-id="${id}"]`);
            const actions = paste.closest(".builder-block-head-actions");
            const text = actions.parentElement.querySelector(".builder-block-head-text") || actions.previousElementSibling;
            return {
              buttons: [...actions.querySelectorAll("button")].map((b) => { const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) }; }),
              nameWidth: Math.round(text.getBoundingClientRect().width),
            };
          }, targetBlockId);
          assert.ok(head.buttons.length >= 3, `copy, paste and delete: ${JSON.stringify(head)}`);
          assert.ok(head.buttons.every((b) => b.right <= width), `the buttons stay on the screen: ${JSON.stringify(head)}`);
          if (width < 600) {
            assert.ok(head.buttons.every((b) => b.w >= 44 && b.h >= 44), `44 px targets on a phone: ${JSON.stringify(head)}`);
            assert.ok(head.nameWidth >= 90, `the block's name keeps room: ${JSON.stringify(head)}`);
          }
          await shot(page, `import-head-${template ? "template" : "program"}-${width}`);
          await pasteSession.click();
          await page.locator(".builder-sessions", { hasText: "Main" }).first().waitFor({ timeout: 20_000 });
          let target = ok(await call(world, "GET", `/api/builder/plans/${programId}`));
          assert.deepEqual(sessionsOf(target).map((s) => s.name), ["Main"], "the session came into the block");
          assert.equal(await weeklySnapshot(world, weeklyId), before, "the weekly plan is unchanged");
          assert.equal(await overflow(page, width), 0, "no horizontal page scroll after the paste");

          // 3. Paste day: the block has a session now, so it asks first, in block words.
          await walkToDay(page, ext);
          await page.locator('[data-action="builder-block-picker-copy-whole-block"]').click();
          const pasteDay = page.locator(`[data-action="builder-paste-day"][data-day-id="${targetBlockId}"]`);
          await pasteDay.waitFor({ timeout: 20_000 });
          await pasteDay.click();
          const confirm = page.locator(".builder-overwrite-day-confirm-modal");
          await confirm.waitFor();
          const words = await visibleText(confirm);
          assert.match(words, /Replace this block's content\?/);
          assert.match(words, /This block already has sessions\./);
          assert.doesNotMatch(words, /\bday\b/i, "no day wording on a block");
          await shot(page, `import-confirm-${template ? "template" : "program"}-${width}`);
          await confirm.locator('[data-action="builder-overwrite-day-confirm"]').click();
          await confirm.waitFor({ state: "detached" });
          target = ok(await call(world, "GET", `/api/builder/plans/${programId}`));
          assert.deepEqual(sessionsOf(target).map((s) => s.name), ["Main"], "the block's content was replaced, not doubled");
          assert.equal(await weeklySnapshot(world, weeklyId), before, "the weekly plan is still unchanged");
          assert.equal(await overflow(page, width), 0, "no horizontal page scroll after the replace");
          assert.deepEqual(pageErrors, []);
        } finally {
          await context.close();
        }
      } finally {
        await world.stop();
      }
    });
  }
}

// A private weekly edit draft can still be listed when its creator opens a club.
// Switch explicitly, keep the copied day and never retry a write automatically.
test("Weekly template pastes a day from the workspace that owns the draft", { timeout: 120000 }, async () => {
  const world = await startWorld();
  try {
    const role = "platform_admin";
    const actor = world.accounts.find(a => a.role === role);
    const db = new pg.Client({ connectionString: world.databaseUrl });
    await db.connect();
    try {
      await db.query("insert into public.user_club_roles(user_id,club_id,role,is_active) values ($1,$2,'club_admin',true)", [actor.id, world.ids.clubA]);
      await db.query("insert into public.user_global_roles(user_id,role,is_active) values ($1,'independent_coach',true) on conflict do nothing", [actor.id]);
    } finally { await db.end(); }
    const request = (method, path, body) => call(world, method, "/api/" + path, body, role);
    const post = async (part, body = {}) => ok(await request("POST", "builder/" + part, body), 200, 201);
    const read = async id => ok(await request("GET", "builder/plans/" + id));
    const setSpace = async (type, scopeId) => ok(await request("PUT", "auth/workspace", { type, scopeId }));
    await setSpace("private_coach", null);
    const create = name => post("plans", { planType: "program", templateKind: "weekly", weeks: 1, name });
    const source = await create("Source template");
    const original = await create("Private week");
    const add = async (day, name, amPm) => {
      const draft = await post("blocks/" + day.id + "/sessions", { name, amPm, bta: "T" });
      const session = sessionsOf(draft).find(s => s.name === name);
      const tree = await post("sessions/" + session.id + "/nodes", { nodeType: "section", name: "Technique" });
      const section = sessionsOf(tree).find(s => s.id === session.id).nodes.find(n => n.type === "section");
      await post("nodes/" + section.id + "/custom-exercise", { name: "Movement " + name });
    };
    await add(source.blocks[0], "Other template", "AM");
    await add(original.blocks[2], "Morning", "AM");
    await add(original.blocks[2], "Evening", "PM");
    for (const draft of [source, original]) await post("plans/" + draft.plan.id + "/submit", { responseMode: "summary" });
    const edit = await post("plans/" + original.plan.id + "/edit");
    assert.equal(edit.plan.editWorkspaceType, "private_coach");
    const [first, second, third] = edit.blocks;
    const otherDay = (await read(source.plan.id)).blocks[0];
    await setSpace("club", world.ids.clubA);
    // A stale tab cannot change another user's workspace.
    const rejected = await fetch(world.baseUrl + "/api/auth/workspace", {
      method: "PUT", headers: { "Content-Type": "application/json", Cookie: cookieOf(world, role),
        "X-OptiMove-Actor": world.accounts.find(a => a.role === "team_coach").id },
      body: JSON.stringify({ type: "private_coach" }),
    });
    assert.equal(rejected.status, 409);
    assert.equal(ok(await request("GET", "auth/me")).user.activeWorkspace.scopeId, world.ids.clubA);
    // A client bypassing the UI still cannot paste into the personal draft from the club.
    for (const path of ["days/" + third.id, "blocks/" + otherDay.id]) {
      const res = await request("POST", "builder/" + path + "/copy-into/" + first.id, {});
      assert.equal(res.status, 404, res.text);
    }
    assert.equal((await read(edit.plan.id)).blocks[0].sessions.length, 0);
    const club = await openAs(browser, world, role, 1280);
    try {
      const { page } = club;
      page.setDefaultTimeout(6500);
      await navTo(page, 'button.sidebar-nav-button[data-library-tab="templates"]');
      await page.locator(`[data-action="template-open"][data-template-id="${original.plan.id}"]`).first().click();
      await page.getByLabel("template actions", { exact: true }).click();
      if (SHOTS) await page.screenshot({ path: SHOTS + "/editing-copy.png" });
      await page.locator('[data-action="builder-duplicate-plan"]').click();
      const createCopy = page.getByRole("button", { name: "Create editable copy" });
      await createCopy.waitFor();
      if (SHOTS) await page.screenshot({ path: SHOTS + "/reusable-template.png" });
      const finished = page.waitForResponse(r => r.url().includes("/duplicate"));
      await createCopy.click();
      const response = await finished;
      const copy = ok({ status: response.status(), body: await response.json() }, 200, 201);
      assert.equal(copy.plan.templateKind, "weekly");
      assert.equal(copy.plan.editWorkspaceType, "club");
      await page.locator(".builder-program-bar").getByText("Club template", { exact: true }).waitFor();
      assert.notEqual(copy.plan.id, edit.plan.id);
      assert.equal(copy.blocks[2].sessions.length, 2);
      const verify = new pg.Client({ connectionString: world.databaseUrl });
      await verify.connect();
      try {
        const { rows } = await verify.query("select owner_scope, owner_club_id from training_load.plan_workspace_ownership where plan_id=$1", [copy.plan.id]);
        assert.deepEqual(rows, [{ owner_scope: "club", owner_club_id: world.ids.clubA }]);
      } finally { await verify.end(); }
      await page.locator(`[data-action="builder-copy-day"][data-day-id="${copy.blocks[2].id}"]`).click();
      await page.locator(`[data-action="builder-paste-day"][data-day-id="${copy.blocks[0].id}"]`).click();
      await page.locator(`[data-builder-paste-result="${copy.blocks[0].id}"]`, { hasText: "Pasted" }).waitFor();
      assert.equal((await read(copy.plan.id)).blocks[0].sessions.length, 2);
      assert.equal((await read(edit.plan.id)).blocks[0].sessions.length, 0);
      if (SHOTS) await page.screenshot({ path: SHOTS + "/club-copy.png" });
      const persisted = page.waitForResponse(r => r.url().includes("/submit"));
      await page.locator('[data-action="builder-submit-plan"]').first().click();
      assert.equal((await persisted).status(), 200);
      const reopened = await post("plans/" + copy.plan.id + "/edit");
      assert.equal(reopened.plan.editWorkspaceType, "club");
      assert.equal(reopened.blocks[0].sessions.length, 2);
      assert.equal(reopened.blocks[2].sessions.length, 2);
      assert.deepEqual(club.pageErrors, []);
    } finally { await club.context.close(); }
    const { context, page, pageErrors } = await openAs(browser, world, role, 1280);
    try {
      page.setDefaultTimeout(8500);
      const action = name => page.locator(`[data-action="builder-${name}"]`);
      const onDay = (name, day) => page.locator(`[data-action="builder-${name}"][data-day-id="${day.id}"]`);
      const copied = [];
      page.on("request", req => { if (req.url().includes("/copy-into/")) copied.push(req.url()); });
      await navTo(page, '[data-library-tab="builder"]');
      await page.getByText("Continue where you left off").first().click();
      await page.locator(`[data-action="builder-open-draft"][data-plan-id="${edit.plan.id}"]`).click();
      await onDay("copy-day", third).click();
      const change = page.locator(".builder-template-copy-row").getByRole("button", { name: "Switch to Private coaching" });
      await change.waitFor();
      assert.match(await page.locator(".builder-program-bar").innerText(), /Private coaching/);
      assert.equal(await action("open-block-picker").count(), 0);
      assert.equal(await action("paste-day").count(), 0);
      if (SHOTS) await page.screenshot({ path: SHOTS + "/choose-workspace.png" });
      await page.route("**/api/auth/workspace", route => {
        assert.equal(route.request().headers()["x-optimove-actor"], actor.id);
        return route.fulfill({ status: 403, json: { error: "WORKSPACE_NOT_AVAILABLE" } });
      }, { times: 1 });
      await change.click();
      await page.locator('[data-builder-workspace-hint][role="alert"]', { hasText: "no longer available" }).waitFor();
      assert.equal(await action("paste-day").count(), 0);
      assert.deepEqual(copied, []);
      await change.click();
      await onDay("paste-day", first).waitFor();
      assert.deepEqual(copied, []);
      const paste = async (day, kind) => {
        const response = page.waitForResponse(r => r.url().includes("/builder/" + kind + "/") && r.url().endsWith("/copy-into/" + day.id));
        await onDay("paste-day", day).click();
        assert.equal((await response).status(), 200);
        await page.locator(`[data-builder-paste-result="${day.id}"]`, { hasText: "Pasted" }).waitFor();
      };
      await paste(first, "days");
      if (SHOTS) await page.screenshot({ path: SHOTS + "/day-three-to-day-one.png" });
      await action("open-block-picker").click();
      await page.locator('[data-source-type="template"]').click();
      await page.locator(`[data-action="builder-block-picker-choose-plan"][data-plan-id="${source.plan.id}"]`).click();
      await action("block-picker-drill-block").first().click();
      await action("block-picker-copy-whole-block").click();
      await paste(second, "blocks");
      assert.equal(copied.length, 2);
      const result = await read(edit.plan.id);
      const items = day => day.sessions.map(s => [s.name, s.amPm, s.nodes.flatMap(n => n.items.map(i => i.title))]);
      assert.deepEqual(items(result.blocks[0]), [["Morning", "AM", ["Movement Morning"]], ["Evening", "PM", ["Movement Evening"]]]);
      assert.deepEqual(items(result.blocks[2]), items(third));
      assert.notEqual(result.blocks[0].sessions[0].id, third.sessions[0].id);
      assert.deepEqual(items(result.blocks[1]), items(otherDay));
      assert.deepEqual(items((await read(source.plan.id)).blocks[0]), items(otherDay));
      assert.equal((await read(original.plan.id)).blocks[0].sessions.length, 0);
      // Another tab signs in as someone else during the switch. Even if the
      // workspace matches, no old template may remain visible to the new user.
      await page.route("**/api/auth/me", async route => {
        const response = await route.fetch();
        const body = await response.json();
        body.user.id = world.accounts.find(a => a.role === "team_coach").id;
        await route.fulfill({ response, json: body });
      }, { times: 1 });
      await page.locator("#workspaceToggle").click();
      await page.locator('#workspacePanel [data-workspace-type="club"]').first().click();
      await page.getByRole("button", { name: "Reload workspace" }).waitFor();
      assert.equal(await page.locator(".builder-workspace").count(), 0);
      assert.equal(copied.length, 2);
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  } finally { await world.stop(); }
});
