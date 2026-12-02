// Roles V-7 (docs/ai/roles-v-steps-plan.md, "V-7 design"): an account that holds only a new-style role of Example Club
// with org.view, athletes.view, programs.view and exercises.use, in the club's view workspace:
//  - /me offers the four words; the menu offers the Program Library and the Exercise Library, never the Builder;
//  - the Program Library lists the public template only (no "My Programs", no Requests), and its preview is read only;
//  - an athlete of the club opens its Specific programs: the published program, never the draft, with no Edit or Copy;
//  - the Exercise Library lists the system exercise only, with no Add, Edit, Copy, favourite or hide control;
//  - no horizontal scroll at 1280, 390 and 360 px, and no page error.
// Every name is invented.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { createSession, hashPassword } from "../../backend/src/auth.js";
import { startWorld } from "../lib/world.mjs";
import { launch, navTo, openAs, request, WIDTHS } from "../lib/browser.mjs";

let world;
let browser;
const R = "/api/organization/roles";
const ids = {};

before(async () => {
  world = await startWorld();
  browser = await launch();
  const client = new pg.Client({ connectionString: world.databaseUrl });
  await client.connect();
  try {
    const one = async (sql, params = []) => (await client.query(sql, params)).rows[0];
    await client.query("select calendar.seed_club_event_types($1)", [world.ids.clubA]);
    for (const scope of ["club", "team", "switching"]) {
      const email = `scout.v7.${scope}@example.invalid`;
      const viewer = await one(
        `insert into public.users (email, first_name, last_name, full_name, display_name, password_hash) values ($1,'Scout','Example','Scout Example','Scout Example',$2) returning id`,
        [email, hashPassword(`Demo-${crypto.randomBytes(9).toString("base64url")}`)]);
      world.accounts.push({ role: `${scope}_role_holder`, id: viewer.id, email, label: "Scout Example", sessionToken: await createSession(viewer.id, client) });
    }
    const admin = world.accounts.find((a) => a.role === "club_admin") || world.accounts.find((a) => a.role === "platform_admin");
    const athlete = await one(`select a.id from public.athletes a join public.athlete_memberships m on m.athlete_id = a.id
      where m.club_id = $1 and m.membership_type = 'club' and m.status = 'active' and a.athlete_id = '1' limit 1`, [world.ids.clubA]);
    assert.ok(athlete, "the seed's athlete 1 of the club");
    ids.athlete = athlete.id;
    const program = async (name, status) => (await one(`insert into plans.plans (plan_type, created_by_user_id, athlete_id, name, is_template, is_active, status)
      values ('program', $1, $2, $3, false, true, $4) returning id`, [admin.id, athlete.id, name, status])).id;
    ids.published = await program("Vseven Strength Block", "active");
    ids.draft = await program("Vseven Hidden Draft", "draft");
    ids.template = (await one(`insert into plans.plans (plan_type, created_by_user_id, name, is_template, library_scope, visibility, status, is_active, is_free)
      values ('program', $1, 'Vseven Public Template', true, 'optimove', 'public', 'active', true, true) returning id`, [admin.id])).id;
    ids.privateTemplate = (await one(`insert into plans.plans (plan_type, created_by_user_id, name, is_template, library_scope, visibility, status, is_active)
      values ('program', $1, 'Vseven Private Template', true, 'my', 'private', 'active', true) returning id`, [admin.id])).id;
    ids.exercise = (await one(`insert into library.exercises (name, owner_scope, is_active, exercise_code) values ('Vseven System Squat', 'system', true, 'V7-001') returning id`)).id;
    ids.ownExercise = (await one(`insert into library.exercises (name, owner_scope, owner_user_id, is_active) values ('Vseven Own Drill', 'user', $1, true) returning id`, [admin.id])).id;
  } finally {
    await client.end();
  }
  const pa = await browser.newContext();
  await pa.addCookies([{ name: "optimove_session", value: world.accounts.find((a) => a.role === "platform_admin").sessionToken, url: world.baseUrl }]);
  try {
    for (const [scopeType, scopeId] of [["club", world.ids.clubA], ["team", world.ids.teamA]]) {
      const role = await request(pa, world, R, { method: "POST", body: { requestKey: crypto.randomUUID(), clubId: world.ids.clubA, scopeTypes: [scopeType],
        items: ["org.view", "athletes.view", "calendar.view", "programs.view", "exercises.use"], name: `${scopeType} program scout` } });
      assert.equal(role.status, 200, role.text);
      const viewer = world.accounts.find((a) => a.role === `${scopeType}_role_holder`);
      const grant = await request(pa, world, `${R}/assignments`, { method: "POST", body: { requestKey: crypto.randomUUID(), reason: "Season", userId: viewer.id, roleId: JSON.parse(role.text).role.id, scopeType, scopeId } });
      assert.equal(grant.status, 200, grant.text);
      const switchingViewer = world.accounts.find((a) => a.role === "switching_role_holder");
      const secondGrant = await request(pa, world, `${R}/assignments`, { method: "POST", body: {
        requestKey: crypto.randomUUID(), reason: "Workspace switch fixture", userId: switchingViewer.id,
        roleId: JSON.parse(role.text).role.id, scopeType, scopeId,
      } });
      assert.equal(secondGrant.status, 200, secondGrant.text);
    }
    const club = await browser.newContext();
    try {
      await club.addCookies([{ name: "optimove_session", value: world.accounts.find((a) => a.role === "club_admin").sessionToken, url: world.baseUrl }]);
      const types = JSON.parse((await request(club, world, "/api/calendar/events/types")).text).types;
      const type = types.find((entry) => entry.kind === "training");
      assert.ok(type);
      const date = new Date();
      const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      const created = await request(club, world, "/api/calendar/events", { method: "POST", body: {
        requestKey: crypto.randomUUID(), eventTypeId: type.id, title: "Home training", day,
        startTime: "16:00", endTime: "17:00", timezone: "UTC", targets: [{ kind: "athlete", id: ids.athlete }],
      } });
      assert.equal(created.status, 201, created.text);
    } finally { await club.close(); }
  } finally {
    await pa.close();
  }
});

after(async () => {
  await browser?.close();
  await world?.stop();
});

const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const WRITES = [
  '[data-action="template-assign"]', '[data-action="template-settings-toggle"]', '[data-action="template-use"]',
  '[data-action="builder-edit-plan"]', '[data-action="builder-duplicate-plan"]', '[data-action="builder-delete-source-plan"]',
  '[data-action="weekly-create-plan"]', '[data-action="exercise-add-open"]', '[data-action="exercise-edit-open"]',
  '[data-action="exercise-copy-open"]', '[data-action="exercise-toggle-favorite"]', '[data-action="exercise-hide"]',
  '[data-action="exercise-blocks-open"]', '[data-action="exercise-tags"]',
].join(", ");
const visibleWrites = (page) => page.locator(WRITES).evaluateAll((els) => els.filter((e) => e.offsetParent !== null).map((e) => e.dataset.action));

for (const [scope, width] of [["club", WIDTHS.desktop], ["club", WIDTHS.phone], ["club", 360], ["team", WIDTHS.desktop], ["team", WIDTHS.phone]]) {
  test(`(${scope} view, ${width} px) Home, the Program Library, an athlete's programs and the Exercise Library remain read only`, async () => {
    const { context, page, pageErrors } = await openAs(browser, world, `${scope}_role_holder`, width);
    try {
      const me = JSON.parse((await request(context, world, "/api/auth/me")).text).user;
      assert.equal(me.activeWorkspace.type, `${scope}_view`);
      assert.deepEqual([...me.permissions].sort(), ["athletes.view", "calendar.view", "exercises.use", "org.view", "programs.view"]);
      await page.waitForSelector(".coach-home-view");
      assert.equal(await page.locator('[data-library-tab="builder"]').first().isVisible(), false, "no Builder in the menu");

      // Show the scoped training day, searchable plans and public programs directly on the viewer Home.
      const home = page.locator(".coach-home-view");
      await home.locator(`[data-coach-home-section="day"] [data-athlete-uuid="${ids.athlete}"]`).waitFor({ timeout: 8000 }).catch(async (error) => {
        throw new Error(`${error.message}\nHome: ${await home.innerText()}\nPage errors: ${pageErrors.join(", ")}`);
      });
      assert.equal(await home.locator('[data-action="view-home-open-settings"][data-section="athletes"]').count(), 1);
      await home.locator('[data-action="coach-home-picker-open"][data-mode="plan"]').click();
      const picker = page.locator("dialog.coach-home-picker[open]");
      await picker.getByRole("searchbox").fill((await home.locator(`[data-coach-home-section="day"] [data-athlete-uuid="${ids.athlete}"] strong`).textContent()).trim());
      assert.deepEqual(await visibleWrites(page), [], "Home stays read only");
      assert.equal(await noSideScroll(page), true, "no horizontal scroll (Home)");
      const weekly = page.waitForResponse((response) => response.url().includes("/program-data?program=__weekly__"), { timeout: 15000 });
      await picker.locator(`[data-athlete-uuid="${ids.athlete}"]`).click();
      assert.equal((await weekly).status(), 200, "the viewer can open the athlete's weekly plan");
      await page.locator('.tab[data-tab="weekly"].is-active').waitFor();
      assert.deepEqual(await visibleWrites(page), [], "the weekly plan remains read only");
      await page.goBack();
      await home.waitFor();
      await home.locator(`[data-action="coach-home-open-program"][data-template-id="${ids.template}"]`).click();
      await page.locator(".program-template-preview-modal").getByText("It cannot be changed or assigned from this workspace.").waitFor();
      await page.locator('[data-action="template-close"]').last().click();

      // The Program Library: the public template only, its preview read only.
      await navTo(page, '.sidebar-nav-button[data-library-tab="templates"]');
      await page.getByText("Vseven Public Template").first().waitFor();
      assert.equal(await page.getByText("Vseven Private Template").count(), 0, "never a private template");
      assert.equal(await page.locator('[data-program-library-section="requests"]:visible').count(), 0, "no Requests");
      await page.locator('[data-action="template-open"]', { hasText: "Vseven Public Template" }).first().click();
      await page.waitForSelector(".program-template-preview-modal");
      await page.locator(".program-template-preview-modal").getByText("It cannot be changed or assigned from this workspace.").waitFor();
      assert.deepEqual(await visibleWrites(page), [], "a read-only preview");
      assert.equal(await noSideScroll(page), true, "no horizontal scroll (Program Library)");
      await page.locator('[data-action="template-close"]').last().click();

      // An athlete of the club: its Specific programs, the published one only.
      await navTo(page, "#athletesToggle");
      await page.locator("#athleteList button.athlete-button").first().waitFor();
      await page.locator("#athleteList button.athlete-button", { hasText: "ID 1" }).first().click();
      const layoutControls = page.getByRole("group", { name: "Weekly plan layout" });
      await layoutControls.waitFor();
      const horizontal = layoutControls.getByRole("button", { name: "Horizontal" });
      const vertical = layoutControls.getByRole("button", { name: "Vertical" });
      await vertical.click();
      assert.equal(await vertical.getAttribute("aria-pressed"), "true");
      assert.equal(await page.locator(".calendar-grid").getAttribute("data-weekly-layout"), "vertical");
      const verticalDays = await page.locator(".calendar-day").evaluateAll((days) =>
        days.map((day) => day.getBoundingClientRect().top));
      assert.equal(verticalDays.length, 7);
      assert.ok(verticalDays.every((top, index) => index === 0 || top > verticalDays[index - 1]));
      await horizontal.click();
      assert.equal(await horizontal.getAttribute("aria-pressed"), "true");
      const horizontalDays = await page.locator(".calendar-day").evaluateAll((days) =>
        days.map((day) => day.getBoundingClientRect().top));
      assert.equal(new Set(horizontalDays).size, 1);
      assert.deepEqual(await visibleWrites(page), [], "layout is available without a write control");
      assert.equal(await noSideScroll(page), true, "horizontal layout scrolls within the week only");
      await page.locator('[data-tab="programs"]').first().click();
      await page.getByText("Vseven Strength Block").first().waitFor();
      assert.equal(await page.getByText("Vseven Hidden Draft").count(), 0, "never a draft");
      assert.deepEqual(await visibleWrites(page), [], "no Edit, Copy or Delete of a plan");
      assert.equal(await noSideScroll(page), true, "no horizontal scroll (athlete programs)");

      // The Exercise Library: the system exercise only, read only.
      await navTo(page, '[data-library-tab="exercises"]');
      await page.getByText("Vseven System Squat").first().waitFor();
      assert.equal(await page.getByText("Vseven Own Drill").count(), 0, "never someone's own exercise");
      assert.deepEqual(await visibleWrites(page), [], "no exercise control");
      assert.equal(await noSideScroll(page), true, "no horizontal scroll (Exercise Library)");

      // The server still decides: the Builder and a write are refused.
      assert.equal((await request(context, world, "/api/builder/drafts")).status, 403);
      assert.equal((await request(context, world, "/api/exercises", { method: "POST", body: { name: "Nope" } })).status, 403);
      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  });
}

for (const endpoint of ["program", "reviews"]) {
  test(`a delayed Home program ${endpoint} response cannot open a preview in another workspace`, { timeout: 40_000 }, async () => {
    const { context, page, pageErrors } = await openAs(browser, world, "switching_role_holder", WIDTHS.desktop);
    const homeTile = page.locator(`[data-action="coach-home-open-program"][data-template-id="${ids.template}"]`);
    const modal = page.locator(".program-template-preview-modal");
    const path = endpoint === "program" ? `/api/plans/${ids.template}/program` : `/api/templates/${ids.template}/reviews`;
    const requested = Promise.withResolvers();
    const release = Promise.withResolvers();
    try {
      const me = JSON.parse((await request(context, world, "/api/auth/me")).text).user;
      const next = me.activeWorkspace.type === "club_view" ? "team_view" : "club_view";
      const workspace = page.locator('[data-action="workspace-toggle"]');
      await page.route(`**${path}`, async (route) => {
        const original = await route.fetch();
        requested.resolve(original.status());
        await release.promise;
        await route.fulfill({ response: original });
      }, { times: 1 });
      await homeTile.click();
      assert.equal(await requested.promise, 200, `the old workspace was authorized to fetch ${endpoint}`);
      await workspace.click();
      await page.getByRole("option").and(page.locator(`[data-workspace-type="${next}"]`)).click();
      await workspace.filter({ hasText: next === "team_view" ? "Team" : "Club" }).waitFor();
      const publicTemplate = page.locator('[data-action="template-open"]', { hasText: "Vseven Public Template" }).first();
      await publicTemplate.waitFor();
      assert.equal(await modal.count(), 0, "the switch clears the old preview immediately");
      const received = page.waitForResponse((response) => new URL(response.url()).pathname === path);
      release.resolve();
      assert.equal((await received).status(), 200);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await modal.count(), 0, `the released ${endpoint} reply did not reopen the old preview`);
      await publicTemplate.click();
      await modal.getByText("It cannot be changed or assigned from this workspace.").waitFor();
      await page.locator('[data-action="template-close"]').last().click();
      assert.equal(await modal.count(), 0);
      assert.deepEqual(pageErrors, []);
    } finally {
      release.resolve();
      await context.close();
    }
  });
}
test("a native team coach sees separate Add and Archive actions after a Roles change", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "team_coach", WIDTHS.phone);
  const admin = await browser.newContext();
  const platform = world.accounts.find(account => account.role === "platform_admin");
  await admin.addCookies([{ name: "optimove_session", value: platform.sessionToken, url: world.baseUrl }]);
  const rolePath = R + "/00000000-0000-4000-8000-000000000843";
  const openLibrary = async () => {
    await navTo(page, '[data-library-tab="exercises"]');
    await page.getByText("Native Coach Exercise").first().waitFor();
  };
  const save = async (revision, items) => {
    const response = await request(admin, world, rolePath + "/change", {
      method: "POST", body: { expectedRevision: revision, requestKey: crypto.randomUUID(), reason: "Exercise grant browser fixture", items },
    });
    assert.equal(response.status, 200, response.text);
    return JSON.parse(response.text).role;
  };
  try {
    const created = await request(context, world, "/api/exercises", { method: "POST", body: { name: "Native Coach Exercise" } });
    assert.equal(created.status, 201, created.text);
    await openLibrary();
    await page.locator('[data-action="exercise-add-open"]').first().waitFor({ state: "visible" });
    assert.ok(await page.locator('[data-action="exercise-copy-open"]').count());
    assert.ok(await page.locator('[data-action="exercise-archive"]').count());

    const prior = await request(admin, world, rolePath);
    assert.equal(prior.status, 200, prior.text);
    const role = JSON.parse(prior.text);
    const withoutAdd = await save(role.revision, role.items.filter(word => word !== "exercises.add"));
    try {
      await page.reload();
      await openLibrary();
      assert.equal(await page.locator('[data-action="exercise-add-open"], [data-action="exercise-copy-open"], [data-action="exercise-edit-open"]').count(), 0);
      assert.ok(await page.locator('[data-action="exercise-archive"]').count());
      assert.ok(await page.locator('[data-action="exercise-toggle-favorite"]').count());
      assert.deepEqual(pageErrors, []);
    } finally { await save(withoutAdd.revision, role.items); }
  } finally {
    await admin.close();
    await context.close();
  }
});
