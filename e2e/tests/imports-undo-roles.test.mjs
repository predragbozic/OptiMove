import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { launch, openAs, openSettings, openSettingsSection, request, WIDTHS } from "../lib/browser.mjs";
import { startWorld } from "../lib/world.mjs";

let world;
let browser;
before(async () => {
  world = await startWorld();
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await world?.stop();
});

for (const width of [WIDTHS.phone, WIDTHS.desktop]) {
  test(`Set one club administrator's Import undo in Settings (${width}px)`, async () => {
    const target = world.accounts.find((account) => account.role === "club_admin");
    const { context, page, pageErrors } = await openAs(browser, world, "platform_admin", width);
    const path = `/api/organization/roles/users/${target.id}/clubs/${world.ids.clubA}`;
    const read = async () => {
      const result = await request(context, world, path);
      assert.equal(result.status, 200, result.text);
      const holding = JSON.parse(result.text).holdings.find((row) => row.scopeType === "club" && row.source === "basic");
      assert.ok(holding?.importsClubException);
      return holding.importsClubException;
    };
    try {
      const workspace = await request(context, world, "/api/auth/workspace", { method: "PUT", body: { type: "platform", scopeId: null } });
      assert.equal(workspace.status, 200, workspace.text);
      const initial = await read();
      assert.equal(initial.undoEnforcementActive, true);
      assert.equal(initial.undoAllowed, true);
      await page.reload();
      await openSettings(page);
      await openSettingsSection(page, "users");
      await page.getByRole("button", { name: "Manage account", exact: true }).and(page.locator(`[data-user-id="${target.id}"]`)).click();
      const profile = page.getByRole("dialog", { name: "Manage account" });
      await profile.locator(`[data-action="organization-account-customize-access"][data-club-id="${world.ids.clubA}"]`).click();
      const access = page.locator("[data-person-access]");
      assert.equal(await access.getByRole("combobox", { name: "Person" }).inputValue(), target.id);
      const undo = access.locator("[data-person-import-undo]");
      const change = async (label, reason) => {
        await undo.getByRole("button", { name: label, exact: true }).click();
        await undo.getByRole("textbox", { name: /Reason/ }).fill(reason);
        await undo.getByRole("button", { name: label, exact: true }).click();
      };
      await change("Restrict import undo", "Reserve Undo for active team staff");
      await undo.getByText(/Import undo · Restricted/).waitFor();
      const restricted = await read();
      assert.equal(restricted.undoAllowed, false);
      assert.equal(restricted.approveAllowed, initial.approveAllowed);
      await change("Allow import undo", "Restore scoped club access");
      await undo.getByText(/Import undo · Allowed/).waitFor();
      const restored = await read();
      assert.equal(restored.undoAllowed, true);
      assert.equal(restored.approveAllowed, initial.approveAllowed);
      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  });
}

test("Edit and save Undo imports directly in Settings Roles", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "platform_admin", WIDTHS.desktop);
  try {
    const workspace = await request(context, world, "/api/auth/workspace", { method: "PUT", body: { type: "platform", scopeId: null } });
    assert.equal(workspace.status, 200, workspace.text);
    await page.reload();
    await openSettings(page);
    await openSettingsSection(page, "roles");
    const coach = page.locator(".roles-row").filter({ has: page.getByText("Team coach", { exact: true }) });
    const edit = coach.getByRole("button", { name: "Edit", exact: true });
    const form = page.locator('[data-roles-form="role"]');
    const undo = form.getByRole("checkbox", { name: "Undo imports", exact: true });
    const approve = form.getByRole("checkbox", { name: "Approve imports", exact: true });
    const save = async (reason) => {
      await form.getByRole("textbox", { name: /Reason/ }).fill(reason);
      const saved = page.waitForResponse((response) =>
        response.request().method() === "POST" && /\/api\/organization\/roles\/[^/]+\/change$/.test(new URL(response.url()).pathname));
      await form.getByRole("button", { name: "Save changes", exact: true }).click();
      const response = await saved;
      assert.equal(response.status(), 200, await response.text());
      await edit.click();
      await undo.waitFor();
    };
    await edit.click();
    await undo.waitFor();
    assert.equal(await undo.isChecked(), true);
    assert.equal(await approve.isChecked(), true);
    await undo.uncheck();
    await save("Test removal of Undo rights");
    assert.equal(await undo.isChecked(), false);
    assert.equal(await approve.isChecked(), true);
    await undo.check();
    await save("Restore Undo rights");
    assert.equal(await undo.isChecked(), true);
    assert.equal(await approve.isChecked(), true);
    assert.deepEqual(pageErrors, []);
  } finally {
    await context.close();
  }
});
