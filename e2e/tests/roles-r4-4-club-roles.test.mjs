// Roles R4-4, PR B (docs/ai/roles-r4-4-screens-contract.md 5.2-5.5): in the real app against the real R4-3 routes,
//  - a club's admin changes the club's version of Team coach in Settings > Roles and sees it saved;
//  - Imports, taken out of the club's licence, shows closed and locked in the role's words;
//  - OptiMove changes Team coach's default: the club's admin answers the question with Keep ours;
//  - in Settings > Users the club's admin makes a custom Team coach for one coach and then goes back to the role;
//  - at 360, 375 and 390 px no side scroll, 44 px targets and 16 px fields.
// Every name is invented.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { launch, openAs, openSettings, request, WIDTHS } from "../lib/browser.mjs";

let world;
let browser;
let coachRoleId;
const R = "/api/organization/roles";

async function asPlatform(fn) {
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: "optimove_session", value: world.accounts.find((a) => a.role === "platform_admin").sessionToken, url: world.baseUrl }]);
  try { return await fn(ctx); } finally { await ctx.close(); }
}

before(async () => {
  world = await startWorld();
  browser = await launch();
  await asPlatform(async (ctx) => {
    const roles = JSON.parse((await request(ctx, world, `${R}/clubs/${world.ids.clubA}/roles`)).text);
    coachRoleId = roles.systemRoles.find((r) => r.basicKey === "team_coach").roleId;
    const closed = await request(ctx, world, `${R}/clubs/${world.ids.clubA}/ceiling`, { method: "POST", body: { requestKey: crypto.randomUUID(), close: ["imports"], open: [], reason: "No import licence" } });
    assert.equal(closed.status, 200, closed.text);
  });
});

after(async () => {
  await browser?.close();
  await world?.stop();
});

async function openRoles(page) {
  await openSettings(page);
  await page.click('[data-action="organization-section"][data-section="roles"]');
  await page.locator("[data-club-roles]").waitFor();
  await page.locator(`[data-club-role="${coachRoleId}"]`).waitFor();
}
async function noSideScroll(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}
async function smallTargets(page, selector) {
  return page.$$eval(`${selector} button, ${selector} label.role-words-label, ${selector} summary, ${selector} select`, (els) => els
    .filter((el) => el.offsetParent !== null)
    .map((el) => ({ text: el.textContent.trim().slice(0, 40), h: el.getBoundingClientRect().height }))
    .filter((x) => x.h < 43.5));
}
async function smallFonts(page, selector) {
  return page.$$eval(`${selector} textarea, ${selector} select, ${selector} input:not([type=checkbox])`, (els) => els
    .filter((el) => el.offsetParent !== null)
    .map((el) => parseFloat(getComputedStyle(el).fontSize)).filter((f) => f < 16));
}
// The first ticked, changeable word of the open list.
const firstChangeable = (scope) => scope.locator("[data-role-word]:checked:not([disabled])").first();

test("1. a club's admin changes Team coach for the club; Imports shows closed and locked (1280 px)", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "club_admin", WIDTHS.desktop);
  try {
    await openRoles(page);
    const row = page.locator(`[data-club-role="${coachRoleId}"]`);
    assert.match(await row.textContent(), /Same as OptiMove's default/);
    assert.match(await page.locator("[data-club-roles-licence]").textContent(), /does not include: Imports/);
    await row.getByRole("button", { name: "Open" }).click();
    const editor = page.locator(`[data-club-roles-editor="${coachRoleId}"]`);
    await editor.waitFor();
    const imports = editor.locator('[data-role-words-group="imports"]');
    if (await imports.count()) {
      assert.match(await imports.textContent(), /Not in your club's licence/);
      assert.equal(await imports.locator("[data-role-word]").count(), 0, "folded");
    }
    const box = editor.getByRole("checkbox", { name: "Manage estimated values", exact: true });
    assert.equal(await box.getAttribute("data-role-word"), "load.estimates.manage");
    assert.equal(await box.isChecked(), true);
    const word = "load.estimates.manage";
    await box.uncheck();
    const save = page.locator("[data-club-roles-save]");
    await save.locator("textarea").fill("Coaches do not need this here");
    await save.getByRole("button", { name: /Save for Example Club/ }).click();
    await page.getByText("Saved for this club: Team coach.").waitFor();
    const read = JSON.parse((await request(context, world, `${R}/clubs/${world.ids.clubA}/roles`)).text);
    const coach = read.systemRoles.find((r) => r.roleId === coachRoleId);
    assert.equal(coach.state, "own_version");
    assert.ok(!coach.effectiveItems.includes(word), "the server holds it");
    await page.getByRole("button", { name: /All roles/ }).click();
    assert.match(await page.locator(`[data-club-role="${coachRoleId}"]`).textContent(), /Changed for this club/);
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
  }
});

test("1b. a new role of the club's own, made in the R3 form, is listed when the admin is back on the list", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "club_admin", WIDTHS.desktop);
  try {
    await openRoles(page);
    await page.locator("[data-club-roles]").getByRole("button", { name: "New role", exact: true }).click();
    const form = page.locator('[data-roles-form="role"]');
    await form.waitFor();
    await form.locator('[data-roles-field="name"]').fill("Video analyst");
    const word = form.locator("[data-roles-word]:not([disabled])").first();
    await word.evaluate((el) => { el.closest("details")?.setAttribute("open", ""); });
    await word.check();
    await form.getByRole("button", { name: "Create role" }).click();
    await page.locator("[data-club-own-role]").filter({ hasText: "Video analyst" }).waitFor();
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
  }
});

test("2. OptiMove changes Team coach's default: the club's admin answers Keep ours", async () => {
  await asPlatform(async (ctx) => {
    const role = JSON.parse((await request(ctx, world, `${R}/${coachRoleId}`)).text);
    assert.ok(Number.isInteger(role.revision) && Array.isArray(role.items), "the role read");
    // O6: only a word the app checks can leave a role.
    const catalog = JSON.parse((await request(ctx, world, `${R}/catalog`)).text);
    const checked = new Set(catalog.permissions.filter((p) => p.checked).map((p) => p.word));
    const drop = role.items.filter((w) => checked.has(w)).pop();
    assert.ok(drop, "Team coach holds a checked word");
    const changed = await request(ctx, world, `${R}/${coachRoleId}/change`, { method: "POST", body: { requestKey: crypto.randomUUID(), expectedRevision: role.revision, reason: "New default", items: role.items.filter((w) => w !== drop) } });
    assert.equal(changed.status, 200, changed.text);
  });
  const { context, page, pageErrors } = await openAs(browser, world, "club_admin", WIDTHS.desktop);
  try {
    await openRoles(page);
    const row = page.locator(`[data-club-role="${coachRoleId}"]`);
    assert.match(await row.textContent(), /your answer is needed/);
    await row.getByRole("button", { name: "Answer" }).click();
    const q = page.locator("[data-club-roles-question]");
    await q.waitFor();
    await q.getByRole("button", { name: "Keep ours" }).click();
    await page.getByText("Team coach keeps this club's own version.").waitFor();
    const read = JSON.parse((await request(context, world, `${R}/clubs/${world.ids.clubA}/roles`)).text);
    assert.equal(read.systemRoles.find((r) => r.roleId === coachRoleId).state, "own_version");
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
  }
});

test("3. Users: a custom Team coach for one coach, then back to the role", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "club_admin", WIDTHS.desktop);
  const coach = world.accounts.find((a) => a.role === "team_coach");
  try {
    await openSettings(page);
    await page.click('[data-action="organization-section"][data-section="users"]');
    const access = page.locator("[data-person-access]");
    await access.waitFor();
    await access.locator("select").selectOption(coach.id);
    const holding = access.locator("[data-person-holding]").first();
    await holding.waitFor();
    await holding.getByRole("button", { name: "Change for Coach Example" }).click();
    await firstChangeable(holding).uncheck();
    const save = holding.locator("[data-person-save]");
    await save.locator("textarea").fill("Only plans this season");
    await save.getByRole("button", { name: /Save for Coach Example/ }).click();
    await page.getByText("Saved: Team coach (custom) for Coach Example.").waitFor();
    await holding.getByText("Team coach (custom)").waitFor();
    assert.match(await holding.textContent(), /Taken away for Coach Example/);
    await holding.getByRole("button", { name: "Back to Team coach" }).click();
    const end = holding.locator("[data-person-end]");
    await end.locator("textarea").fill("Season over");
    await end.getByRole("button", { name: "Back to Team coach" }).click();
    await page.getByText("Coach Example is back to Team coach.").waitFor();
    await holding.getByText("Team coach (custom)").waitFor({ state: "detached" });
    const read = JSON.parse((await request(context, world, `${R}/users/${coach.id}/clubs/${world.ids.clubA}`)).text);
    assert.ok(read.holdings.every((h) => !h.custom?.live), "the server ended it");
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
  }
});

for (const width of [360, 375, 390]) {
  test(`4. (${width} px) Club roles and Access fit the phone: no side scroll, 44 px targets, 16 px fields`, async () => {
    const { context, page, pageErrors } = await openAs(browser, world, "club_admin", width);
    try {
      await openRoles(page);
      assert.equal(await noSideScroll(page), true, "list: no horizontal scroll");
      assert.deepEqual(await smallTargets(page, "[data-club-roles]"), [], "list: 44 px");
      await page.locator(`[data-club-role="${coachRoleId}"]`).getByRole("button", { name: "Open" }).click();
      const editor = page.locator(`[data-club-roles-editor="${coachRoleId}"]`);
      await editor.waitFor();
      await firstChangeable(editor).uncheck();
      await page.locator("[data-club-roles-save] textarea").waitFor();
      assert.equal(await noSideScroll(page), true, "editor: no horizontal scroll");
      assert.deepEqual(await smallTargets(page, "[data-club-roles]"), [], "editor: 44 px");
      assert.deepEqual(await smallFonts(page, "[data-club-roles]"), [], "editor: 16 px fields");
      await page.click('[data-action="organization-section"][data-section="users"]');
      const access = page.locator("[data-person-access]");
      await access.waitFor();
      assert.equal(await noSideScroll(page), true, "users: no horizontal scroll");
      assert.deepEqual(await smallTargets(page, "[data-person-access]"), [], "access: 44 px");
      assert.deepEqual(await smallFonts(page, "[data-person-access]"), [], "access: 16 px fields");
      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  });
}

test("Programs Assign and Publish can be changed independently in Settings", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "club_admin", WIDTHS.phone);
  try {
    await openRoles(page);
    await page.locator(`[data-club-role="${coachRoleId}"]`).getByRole("button", { name: "Open" }).click();
    const editor = page.locator(`[data-club-roles-editor="${coachRoleId}"]`);
    const programs = editor.locator('[data-role-words-group="programs"]');
    await programs.waitFor();
    const assign = programs.locator('[data-role-word="programs.assign"]');
    const publish = programs.locator('[data-role-word="programs.publish"]');
    for (const checkbox of [assign, publish]) {
      assert.ok(await checkbox.isEnabled());
      assert.ok(await checkbox.isChecked());
    }
    const save = page.locator("[data-club-roles-save]");
    const apply = async reason => {
      await save.locator("textarea").fill(reason);
      await save.getByRole("button", { name: /Save for Example Club/ }).click();
      await page.getByText("Saved for this club: Team coach.").waitFor();
    };
    const items = async () => JSON.parse((await request(context, world, `${R}/clubs/${world.ids.clubA}/roles`)).text)
      .systemRoles.find(role => role.roleId === coachRoleId).effectiveItems;
    for (const [control, word, other] of [
      [assign, "programs.assign", "programs.publish"],
      [publish, "programs.publish", "programs.assign"],
    ]) {
      await control.uncheck();
      await apply("Review program permission");
      const reduced = await items();
      assert.ok(!reduced.includes(word));
      assert.ok(reduced.includes(other) && reduced.includes("programs.edit"));
      await control.check();
      await apply("Restore program permission");
      const restored = await items();
      assert.ok(restored.includes(word) && restored.includes(other) && restored.includes("programs.edit"));
    }
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
  }
});

test("Tests Schedule Manage can be changed independently of Tests View in Settings", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "club_admin", WIDTHS.phone);
  try {
    await openRoles(page);
    await page.locator("[data-club-role=\"" + coachRoleId + "\"]").getByRole("button", { name: "Open" }).click();
    const editor = page.locator("[data-club-roles-editor=\"" + coachRoleId + "\"]");
    const tests = editor.locator('[data-role-words-group="tests"]');
    const schedule = tests.locator('[data-role-word="tests.schedule.manage"]');
    const view = tests.locator('[data-role-word="tests.view"]');
    await schedule.waitFor();
    assert.ok(await schedule.isEnabled());
    assert.ok(await schedule.isChecked());
    assert.ok(await view.isChecked());
    const save = page.locator("[data-club-roles-save]");
    async function apply(reason) {
      await save.locator("textarea").fill(reason);
      await save.getByRole("button", { name: /Save for Example Club/ }).click();
      await page.getByText("Saved for this club: Team coach.").waitFor();
    }
    const items = async () => {
      const response = await request(context, world, R + "/clubs/" + world.ids.clubA + "/roles");
      assert.equal(response.status, 200, response.text);
      return JSON.parse(response.text).systemRoles.find(role => role.roleId === coachRoleId).effectiveItems;
    };
    await schedule.uncheck();
    await apply("Review schedule access");
    const reduced = await items();
    assert.ok(!reduced.includes("tests.schedule.manage"));
    assert.ok(reduced.includes("tests.view") && reduced.includes("tests.results.view"));
    await schedule.check();
    await apply("Restore schedule access");
    const restored = await items();
    assert.ok(restored.includes("tests.schedule.manage") && restored.includes("tests.view") && restored.includes("tests.results.view"));
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
  }
});

test("Variables Rename and Archive is editable independently of Variables View and Manage", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "club_admin", WIDTHS.phone);
  try {
    await openRoles(page);
    await page.locator('[data-club-role="' + coachRoleId + '"]').getByRole("button", { name: "Open" }).click();
    const editor = page.locator('[data-club-roles-editor="' + coachRoleId + '"]');
    const rename = editor.locator('[data-role-word="variables.rename_archive"]');
    const view = editor.locator('[data-role-word="variables.view"]');
    await rename.waitFor();
    assert.ok(await rename.isEnabled());
    assert.ok(await rename.isChecked());
    assert.ok(await view.isChecked());
    const save = page.locator("[data-club-roles-save]");
    const apply = async reason => {
      await save.locator("textarea").fill(reason);
      await save.getByRole("button", { name: /Save for Example Club/ }).click();
      await page.getByText("Saved for this club: Team coach.").waitFor();
    };
    const items = async () => {
      const answer = await request(context, world, R + "/clubs/" + world.ids.clubA + "/roles");
      assert.equal(answer.status, 200, answer.text);
      return JSON.parse(answer.text).systemRoles.find(role => role.roleId === coachRoleId).effectiveItems;
    };
    const initial = await items();
    assert.ok(initial.includes("tests.view") && !initial.includes("variables.manage"));
    await rename.uncheck();
    await apply("Revoke variable change permission");
    assert.deepEqual(await items(), initial.filter(word => word !== "variables.rename_archive"));
    await rename.check();
    await apply("Restore variable change permission");
    assert.deepEqual(await items(), initial);
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
  }
});

test("Mappings Manage and Variables Manage can be edited independently for Club admin", async () => {
  const fixture = new pg.Client({ connectionString: world.databaseUrl });
  await fixture.connect();
  try {
    const platformId = world.accounts.find(account => account.role === "platform_admin").id;
    await fixture.query("insert into public.user_club_roles (user_id, club_id, role, is_active) values ($1, $2, 'club_admin', true)", [platformId, world.ids.clubA]);
  } finally {
    await fixture.end();
  }
  const { context, page, pageErrors } = await openAs(browser, world, "platform_admin", WIDTHS.phone);
  try {
    const switched = await request(context, world, "/api/auth/workspace", { method: "PUT", body: { type: "club", scopeId: world.ids.clubA } });
    assert.equal(switched.status, 200, switched.text);
    await page.reload();
    await openRoles(page);
    const response = await request(context, world, R + "/clubs/" + world.ids.clubA + "/roles");
    assert.equal(response.status, 200, response.text);
    const clubRoleId = JSON.parse(response.text).systemRoles.find(role => role.basicKey === "club_admin").roleId;
    await page.locator('[data-club-role="' + clubRoleId + '"]').getByRole("button", { name: "Open" }).click();
    const editor = page.locator('[data-club-roles-editor="' + clubRoleId + '"]');
    const manage = editor.locator('[data-role-word="variables.manage"]');
    const mapping = editor.locator('[data-role-word="mappings.manage"]');
    const view = editor.locator('[data-role-word="variables.view"]');
    await manage.waitFor();
    assert.ok(await manage.isEnabled());
    assert.ok(await manage.isChecked());
    assert.ok(await view.isChecked());
    assert.ok(await mapping.isEnabled());
    assert.ok(await mapping.isChecked());
    const save = page.locator("[data-club-roles-save]");
    const apply = async reason => {
      await save.locator("textarea").fill(reason);
      await save.getByRole("button", { name: /Save for Example Club/ }).click();
      await page.getByText("Saved for this club: Club admin.").waitFor();
    };
    const items = async () => {
      const answer = await request(context, world, R + "/clubs/" + world.ids.clubA + "/roles");
      assert.equal(answer.status, 200, answer.text);
      return JSON.parse(answer.text).systemRoles.find(role => role.roleId === clubRoleId).effectiveItems;
    };
    const initial = await items();
    assert.ok(["tests.view", "variables.view", "variables.rename_archive", "variables.manage"].every(word => initial.includes(word)));
    await manage.uncheck();
    await apply("Revoke full Variables Manage");
    assert.deepEqual(await items(), initial.filter(word => word !== "variables.manage"));
    await manage.check();
    await apply("Restore full Variables Manage");
    assert.deepEqual(await items(), initial);
    await mapping.uncheck();
    await apply("Remove Mappings Manage");
    assert.deepEqual(await items(), initial.filter(word => word !== "mappings.manage"));
    assert.ok(await manage.isChecked() && await view.isChecked());
    await mapping.check();
    await apply("Restore Mappings Manage");
    assert.deepEqual(await items(), initial);
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
  }
});

for (const width of [WIDTHS.desktop, WIDTHS.phone]) {
  test(`Import approval fits Settings Users and replays an unconfirmed save (${width}px)`, async () => {
    const administrator = world.accounts.find((account) => account.role === "club_admin");
    const { context, page, pageErrors } = await openAs(browser, world, "platform_admin", width);
    const fixture = new pg.Client({ connectionString: world.databaseUrl });
    await fixture.connect();
    try {
      await fixture.query(
        `insert into public.user_club_roles (user_id, club_id, role, is_active) values ($1, $2, 'club_admin', true)
         on conflict (user_id, club_id, role) do nothing`, [administrator.id, world.ids.clubB],
      );
    } finally {
      await fixture.end();
    }
    const personPath = `${R}/users/${administrator.id}/clubs/${world.ids.clubB}`;
    const holdingVersion = "opaque-holding-version";
    const holdingId = crypto.randomUUID();
    let allowed = true;
    let revision = 0;
    const payloads = [];
    try {
      // The browser exercises the real Settings/Users shell and person read. Simulate the optional capability
      // and write receipt so this presentation check also runs with the management stage closed.
      await page.route(`**${R}/users/${administrator.id}/clubs/${world.ids.clubA}`, async (route) => {
        const response = await route.fetch();
        const payload = await response.json();
        for (const holding of payload.holdings) holding.actions = { change: true };
        await route.fulfill({ response, json: payload });
      });
      await page.route(`**${personPath}`, async (route) => {
        const response = await route.fetch();
        const payload = await response.json();
        for (const holding of payload.holdings) {
          if (holding.scopeType === "club" && holding.source === "basic") {
            holding.importsClubException = {
              canManage: true, holdingId, holdingVersion, revision, approveAllowed: allowed,
              availableOperations: ["approve"], enforcementActive: true, effectiveImportsClosed: true,
            };
          }
        }
        await route.fulfill({ response, json: payload });
      });
      await page.route(`**${personPath}/native-holdings/${holdingId}/import-operations`, async (route) => {
        const body = route.request().postDataJSON();
        payloads.push(body);
        if (payloads.length === 1) {
          allowed = body.allowed;
          revision += 1;
          await route.fulfill({ status: 503, json: { error: "outcome_unknown" } });
        } else {
          await route.fulfill({ json: { canManage: true, approveAllowed: allowed, revision, replayed: true } });
        }
      });
      // Browser contexts share the account's saved workspace with earlier tests.
      const workspace = await request(context, world, "/api/auth/workspace", { method: "PUT", body: { type: "platform", scopeId: null } });
      assert.equal(workspace.status, 200, workspace.text);
      assert.equal(JSON.parse(workspace.text).activeWorkspace.type, "platform");
      await page.reload();
      await openSettings(page);
      await page.locator(".settings-tab[data-section=users]").click();
      const access = page.locator("[data-person-access]");
      const accountRow = page.getByRole("button", { name: "Manage account" }).and(page.locator(`[data-user-id="${administrator.id}"]`));
      await accountRow.click();
      const dialog = page.getByRole("dialog", { name: "Manage account" });
      const firstShortcut = dialog.locator(`[data-action="organization-manage-account-edit-access"][data-club-id="${world.ids.clubA}"]`);
      const shortcut = dialog.locator(`[data-action="organization-manage-account-edit-access"][data-club-id="${world.ids.clubB}"]`);
      await firstShortcut.waitFor();
      await shortcut.press("Enter");
      assert.equal(await page.getByRole("dialog", { name: "Manage account" }).getByText(administrator.label, { exact: true }).count(), 1);
      const approval = access.locator("[data-person-import-approval]");
      await approval.getByText(/Import approval · Allowed/).waitFor();
      assert.equal(await approval.getByText("Imports are closed for this club.").count(), 1);
      const restrict = approval.getByRole("button", { name: "Restrict import approval", exact: true });
      const reason = approval.getByRole("textbox", { name: /Reason/ });
      await restrict.press("Enter");
      assert.equal(await reason.evaluate((el) => document.activeElement === el), true);
      await approval.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
      await restrict.waitFor();
      assert.equal(await restrict.evaluate((el) => document.activeElement === el), true);
      await dialog.getByRole("button", { name: "Back to account" }).press("Enter");
      await shortcut.waitFor();
      assert.equal(await shortcut.evaluate((el) => document.activeElement === el), true);
      assert.equal(await firstShortcut.evaluate((el) => document.activeElement === el), false);
      await shortcut.press("Enter");
      await restrict.press("Enter");
      await reason.fill("Approval is reserved for team staff");
      assert.equal(await noSideScroll(page), true);
      assert.deepEqual(await smallTargets(page, "[data-person-import-approval]"), []);
      assert.deepEqual(await smallFonts(page, "[data-person-import-approval]"), []);
      await approval.getByRole("button", { name: "Restrict import approval", exact: true }).click();
      await access.getByText("Result not confirmed.").waitFor();
      assert.equal(await approval.getByRole("button", { name: "Restrict import approval", exact: true }).isDisabled(), true);
      await access.getByRole("button", { name: "Check result" }).click();
      await approval.getByRole("button", { name: "Allow import approval", exact: true }).waitFor();
      assert.equal(payloads.length, 2);
      assert.deepEqual(payloads[0], payloads[1]);
      const { requestKey, ...write } = payloads[0];
      assert.match(requestKey, /^[\da-f-]{36}$/i);
      assert.deepEqual(write, { expectedHoldingVersion: holdingVersion, expectedRevision: 0, operation: "approve", allowed: false, reason: "Approval is reserved for team staff" });
      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  });
}

test("Platform admin changes one Team coach's permissions from Manage account", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "platform_admin", WIDTHS.phone);
  const coach = world.accounts.find((account) => account.role === "team_coach");
  const personPath = `${R}/users/${coach.id}/clubs/${world.ids.clubA}`;
  try {
    const workspace = await request(context, world, "/api/auth/workspace", {
      method: "PUT", body: { type: "platform", scopeId: null },
    });
    assert.equal(workspace.status, 200, workspace.text);
    const original = await request(context, world, personPath);
    assert.equal(original.status, 200, original.text);
    const team = JSON.parse(original.text).holdings.find((holding) => holding.scopeType === "team" && holding.source === "basic");
    assert.equal(team.actions.change, true);
    const teamRolePath = `/api/organization/users/${coach.id}/team-roles/${team.scopeId}/team_coach`;
    const inactive = await request(context, world, teamRolePath, { method: "DELETE" });
    assert.equal(inactive.status, 200, inactive.text);
    await page.reload();
    await openSettings(page);
    await page.locator(".settings-tab[data-section=users]").click();
    await page.getByRole("button", { name: "Manage account" }).and(page.locator(`[data-user-id="${coach.id}"]`)).click();
    const dialog = page.getByRole("dialog", { name: "Manage account" });
    const shortcut = dialog.getByRole("button", { name: "Edit access" }).and(dialog.locator(`[data-team-id="${team.scopeId}"]`));
    assert.equal(await shortcut.count(), 0);
    await dialog.locator('[data-manage-account-add="team"] select').selectOption(team.scopeId);
    await dialog.getByRole("button", { name: "Add team coach" }).click();
    await shortcut.click();
    const holding = dialog.locator("[data-person-holding]");
    await holding.getByRole("button", { name: "Change for Coach Example" }).click();
    assert.equal(await holding.count(), 1);
    const checkbox = firstChangeable(holding);
    const word = await checkbox.getAttribute("data-role-word");
    await checkbox.uncheck();
    const save = holding.locator("[data-person-save]");
    await save.locator("textarea").fill("Keep this season focused");
    await save.getByRole("button", { name: /Save for Coach Example/ }).click();
    await dialog.getByText("Saved: Team coach (custom) for Coach Example.").waitFor();
    const actual = await request(context, world, personPath);
    assert.equal(actual.status, 200, actual.text);
    const updated = JSON.parse(actual.text).holdings.find((item) => item.roleId === team.roleId && item.scopeId === team.scopeId);
    assert.ok(updated.custom.removed.includes(word));
    await holding.getByRole("button", { name: "Back to Team coach" }).click();
    const end = holding.locator("[data-person-end]");
    await end.locator("textarea").fill("Restore standard team access");
    await end.getByRole("button", { name: "Back to Team coach" }).click();
    await dialog.getByText("Coach Example is back to Team coach.").waitFor();
    await dialog.getByRole("button", { name: "Back to account" }).click();
    await shortcut.waitFor();
    assert.equal(await shortcut.evaluate((element) => document.activeElement === element), true);
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
  }
});
