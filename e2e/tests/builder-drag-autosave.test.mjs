// The Builder's drag and autosave, in a real browser: the guard every visual Builder PR runs (design B1-B5).
// A program with one section of three exercises is made through the API; then
// - a computer (1280 px): an item field saves itself 500 ms after typing, a session field saves on change, and
//   dragging an item's grip with the mouse below the next item reorders the section;
// - a phone (390 px): dragging the grip with a finger (CDP touch) reorders the section.
// Every result is read back from the API, not from the screen.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startWorld } from "../lib/world.mjs";
import { launch, navTo, openAs } from "../lib/browser.mjs";

let world;
let browser;
before(async () => { world = await startWorld(); browser = await launch(); });
after(async () => { await browser?.close(); await world?.stop(); });

async function call(context, path, method = "GET", body) {
  const res = await context.request.fetch(`${world.baseUrl}${path}`, { method, headers: { origin: world.baseUrl }, ...(body === undefined ? {} : { data: body }) });
  const text = await res.text();
  assert.ok(res.status() < 300, `${method} ${path}: ${res.status()} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

// A fresh program: one block, one session, a section with three exercises. Returns the ids.
async function makeProgram(context, name) {
  const { plan } = await call(context, "/api/builder/plans", "POST", { planType: "program", athleteIds: ["1"], athleteExternalIds: ["1"], name });
  let state = await call(context, `/api/builder/plans/${plan.id}/blocks`, "POST", { name: "Week 1", type: "session" });
  state = await call(context, `/api/builder/blocks/${state.blocks[0].id}/sessions`, "POST", { bta: "T", name: "Main session" });
  const sessionId = state.blocks[0].sessions[0].id;
  state = await call(context, `/api/builder/sessions/${sessionId}/nodes`, "POST", { nodeType: "domain", name: "Strength" });
  const domainId = state.blocks[0].sessions[0].nodes.find((n) => n.type === "domain").id;
  state = await call(context, `/api/builder/sessions/${sessionId}/nodes`, "POST", { nodeType: "section", name: "Lower body", parentId: domainId });
  const sectionId = state.blocks[0].sessions[0].nodes.find((n) => n.type === "section").id;
  for (const exercise of ["Back squat", "Romanian deadlift", "Split squat"]) await call(context, `/api/builder/nodes/${sectionId}/custom-exercise`, "POST", { name: exercise });
  return { planId: plan.id, sessionId, sectionId };
}

// The section repaints after a save: read a box only once it exists and has stopped moving.
async function stableBox(page, locator) {
  let last = null;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const box = await locator.boundingBox().catch(() => null);
    if (box && last && box.x === last.x && box.y === last.y && box.height === last.height) return box;
    last = box;
    await page.waitForTimeout(50);
  }
  throw new Error("the element never settled");
}

async function sectionItems(context, ids) {
  const state = await call(context, `/api/builder/plans/${ids.planId}`);
  const section = state.blocks[0].sessions[0].nodes.find((n) => n.id === ids.sectionId);
  return [...section.items].sort((a, b) => a.itemOrder - b.itemOrder);
}

// Builder from the navigation, then the one unfinished draft.
async function openDraft(page) {
  await navTo(page, '[data-library-tab="builder"]');
  await page.getByText("Continue where you left off").first().click();
  await page.getByRole("button", { name: "Continue", exact: true }).first().click();
  await page.locator(".builder-session-time-inline").first().waitFor();
}

async function checkMoveArrows(page) {
  for (const [direction, sign] of [["up", -1], ["down", 1]]) {
    const icon = page.locator(".builder-section-added .builder-item-move-" + direction + " svg").filter({ visible: true }).first();
    await icon.waitFor({ timeout: 4000 });
    const vector = await icon.evaluate(svg => {
      const arrow = svg.querySelector("path");
      const matrix = arrow.getScreenCTM();
      const base = arrow.getPointAtLength(0).matrixTransform(matrix);
      const tip = arrow.getPointAtLength(13).matrixTransform(matrix);
      return { x: tip.x - base.x, y: tip.y - base.y };
    });
    assert.ok(Math.abs(vector.x) < 0.5 && sign * vector.y > 1, direction + " must point vertically");
  }
}

async function openSection(page) {
  await page.locator('[data-action="builder-select-node"]', { hasText: "Lower body" }).first().click();
  await page.locator(".builder-section-added").first().waitFor({ state: "attached" });
  await page.locator(".builder-section-library").first().waitFor();
}

test("(1280 px) an item field saves 500 ms after typing, a session field on change, and a mouse drag of the grip reorders the section", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "team_coach", 1280);
  try {
    const ids = await makeProgram(context, "Drag and autosave (computer)");
    await openDraft(page);

    // A session field saves on change.
    const sessionName = page.locator(".builder-session-time-inline [name=name]").first();
    await sessionName.fill("Main session A");
    await sessionName.press("Tab");
    await page.waitForTimeout(1200);
    let state = await call(context, `/api/builder/plans/${ids.planId}`);
    assert.equal(state.blocks[0].sessions[0].name, "Main session A", "the session name was saved on change");

    await openSection(page);
    await checkMoveArrows(page);
    const before = await sectionItems(context, ids);
    assert.deepEqual(before.map((i) => i.title), ["Back squat", "Romanian deadlift", "Split squat"]);

    // An item field saves itself 500 ms after the last key, with no blur.
    const sets = page.locator(`.builder-section-added .builder-item[data-item-id="${before[0].id}"] [name=sets]`).filter({ visible: true }).first();
    await sets.click();
    const saved = page.waitForRequest((req) => /\/api\/builder\/items\/[^/?]+(\?|$)/.test(req.url()) && req.method() === "PATCH", { timeout: 5000 });
    await sets.pressSequentially("4");
    const typedAt = Date.now();
    await saved;
    const waited = Date.now() - typedAt;
    // The item autosave waits 500 ms after the last key: not at once, and not much later.
    assert.ok(waited >= 350 && waited <= 1500, `the item was saved ${waited} ms after the last key`);
    await page.waitForTimeout(500);
    const typed = await sectionItems(context, ids);
    assert.equal(typed.find((i) => i.id === before[0].id).sets, "4", "the item's sets were saved by the 500 ms autosave");

    // Mouse drag: the first item's grip, dropped below the second item.
    const grip = page.locator(`.builder-section-added [data-builder-item-drag][data-item-id="${before[0].id}"]`).filter({ visible: true }).first();
    const second = page.locator(`.builder-section-added .builder-item[data-item-id="${before[1].id}"]`).filter({ visible: true }).first();
    const first = page.locator(`.builder-section-added .builder-item[data-item-id="${before[0].id}"]`).filter({ visible: true }).first();
    const g = await stableBox(page, grip);
    const f = await stableBox(page, first);
    const s = await stableBox(page, second);
    // The drop place follows the dragged item's own middle: move it just past the second item's middle.
    const distance = (s.y + s.height / 2) - (f.y + f.height / 2) + 8;
    const moved = page.waitForResponse((res) => /\/api\/builder\/items\/[^/]+\/move/.test(res.url()) && res.request().method() === "POST").catch((error) => ({ status: () => `none (${error.message.split("\n")[0]})` }));
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    for (let step = 1; step <= 12; step += 1) await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2 + (distance * step) / 12);
    await page.mouse.up();
    assert.ok((await moved).status() < 300, "the move was saved");
    await page.waitForTimeout(600);
    const after = await sectionItems(context, ids);
    assert.deepEqual(after.map((i) => i.title), ["Romanian deadlift", "Back squat", "Split squat"], "the dragged item is now second");
    const [firstItem, secondItem, lastItem] = after;
    const movedToEnd = await call(context, `/api/builder/items/${firstItem.id}/move`, "POST", { anchorItemId: lastItem.id, placement: "after" });
    assert.deepEqual(movedToEnd.blocks[0].sessions[0].nodes.find((n) => n.id === ids.sectionId).items.map((i) => i.id), [secondItem.id, lastItem.id, firstItem.id]);
    const stored = await sectionItems(context, ids);
    assert.deepEqual(stored.map((i) => i.id), [secondItem.id, lastItem.id, firstItem.id]);
    assert.equal(stored[0].sets, "4");
    const rejected = await context.request.post(`${world.baseUrl}/api/builder/items/${firstItem.id}/move`, {
      headers: { origin: world.baseUrl },
      data: { anchorItemId: "00000000-0000-4000-8000-000000000001", placement: "before" },
    });
    assert.equal(rejected.status(), 409);
    assert.deepEqual((await sectionItems(context, ids)).map((i) => i.id), stored.map((i) => i.id));
    await Promise.all([
      call(context, `/api/builder/items/${firstItem.id}/move`, "POST", { anchorItemId: secondItem.id, placement: "before" }),
      call(context, `/api/builder/items/${secondItem.id}/move`, "POST", { anchorItemId: lastItem.id, placement: "after" }),
    ]);
    const concurrent = await sectionItems(context, ids);
    const order = concurrent.map((i) => i.id).join(",");
    assert.ok([[firstItem.id, lastItem.id, secondItem.id], [lastItem.id, firstItem.id, secondItem.id]]
      .some((serialOrder) => serialOrder.join(",") === order), "parallel moves must have a serial outcome");
    assert.equal(concurrent.find((i) => i.id === secondItem.id).sets, "4");
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); }
});

test("(390 px) a touch drag of the grip reorders the section", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "team_coach", 390);
  try {
    const ids = await makeProgram(context, "Drag and autosave (phone)");
    await openDraft(page);
    await openSection(page);
    // On a phone the added exercises are behind Edit.
    const edit = page.getByRole("button", { name: "Edit", exact: true });
    if (await edit.isVisible().catch(() => false)) await edit.click();
    await checkMoveArrows(page);
    const before = await sectionItems(context, ids);
    const grip = page.locator(`[data-builder-item-drag][data-item-id="${before[0].id}"]`).filter({ visible: true }).first();
    await grip.waitFor();
    const second = page.locator(`[data-drag-item][data-item-id="${before[1].id}"]`).filter({ visible: true }).first();
    const first = page.locator(`[data-drag-item][data-item-id="${before[0].id}"]`).filter({ visible: true }).first();
    const g = await stableBox(page, grip);
    const f = await stableBox(page, first);
    const s = await stableBox(page, second);
    const cdp = await context.newCDPSession(page);
    const x = g.x + g.width / 2;
    const y0 = g.y + g.height / 2;
    const y1 = y0 + (s.y + s.height / 2) - (f.y + f.height / 2) + 8;
    const moved = page.waitForResponse((res) => /\/api\/builder\/items\/[^/]+\/move/.test(res.url()) && res.request().method() === "POST").catch((error) => ({ status: () => `none (${error.message.split("\n")[0]})` }));
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
    for (let step = 1; step <= 12; step += 1) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + ((y1 - y0) * step) / 12 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    assert.ok((await moved).status() < 300, "the move was saved");
    await page.waitForTimeout(600);
    const after = await sectionItems(context, ids);
    assert.deepEqual(after.map((i) => i.title), ["Romanian deadlift", "Back squat", "Split squat"], "the dragged item is now second");
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); }
});

test("session name keeps pasted text through redraw, blocks Save, and accepts a correction", async () => {
  const { context, page, pageErrors } = await openAs(browser, world, "team_coach", 1280);
  try {
    const ids = await makeProgram(context, "Session name check");
    await navTo(page, '[data-library-tab="builder"]');
    await page.getByText("Continue where you left off").first().click();
    await page.locator(".builder-draft-row", { hasText: "Session name check" }).getByRole("button", { name: "Continue", exact: true }).click();
    const field = page.locator(".builder-session-name-input").first();
    const notice = page.locator("[data-session-name-error]").first();
    const writes = [];
    page.on("request", request => {
      if (request.method() !== "GET" && /\/api\/builder\/(sessions\/[^/]+$|plans\/[^/]+\/submit)/.test(request.url())) writes.push(request.url());
    });
    const limit = "š".repeat(118) + "🏃a";
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await field.fill(limit);
      await field.fill(limit + "!");
      await field.press("Tab");
      await notice.waitFor({ state: "visible" });
      assert.match(await notice.textContent(), /121\/120/);
      assert.equal(await field.inputValue(), limit + "!");
      assert.ok(await notice.evaluate(el => {
        const box = el.getBoundingClientRect();
        return document.elementFromPoint(box.left + 3, box.bottom - 2) === el;
      }), "the warning is visible above the fixed navigation");
      const rect = await notice.boundingBox();
      assert.ok(rect.x >= 0 && rect.x + rect.width <= width + 1);
      if (process.env.HEALTH_PROOF) await page.screenshot({ path: process.env.HEALTH_PROOF + "/name-" + width + ".png" });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator('[data-action="builder-select-session"]').first().click();
    assert.equal(await field.inputValue(), limit + "!");
    await page.locator('[data-action="builder-submit-plan"]').first().click();
    assert.equal(await field.inputValue(), limit + "!");
    assert.deepEqual(writes, []);
    assert.ok(await field.evaluate(el => document.activeElement === el));
    const sessionRoute = "**/api/builder/sessions/" + ids.sessionId;
    await page.route(sessionRoute, route => route.fulfill({ status: 503, json: { error: "Test outage" } }), { times: 1 });
    await field.fill("Corrected");
    await field.press("Tab");
    await page.locator("[data-session-name-error]", { hasText: "Press Enter" }).waitFor();
    await page.locator('[data-action="builder-submit-plan"]').first().click();
    assert.equal(await field.inputValue(), "Corrected");
    assert.ok(!writes.some(path => path.endsWith("/submit")));
    const retried = page.waitForResponse(r => r.url().endsWith("/sessions/" + ids.sessionId) && r.request().method() === "PATCH");
    await field.press("Enter");
    const retry = await retried;
    assert.equal(retry.status(), 200);
    assert.equal(retry.request().postDataJSON().name, "Corrected");
    await notice.waitFor({ state: "hidden" });
    assert.equal(writes.length, 2, "one refused change followed by one explicit retry");
    await page.route(sessionRoute, route => route.fulfill({ status: 503, json: { error: "Test outage" } }), { times: 1 });
    await field.fill("Revised");
    await field.press("Enter");
    await page.locator("[data-session-name-error]", { hasText: "Press Enter" }).waitFor({ timeout: 4500 });
    const held = Promise.withResolvers();
    const arrived = Promise.withResolvers();
    await page.route(sessionRoute, async route => {
      arrived.resolve();
      await held.promise;
      await route.fulfill({ status: 503, json: { error: "Outdated" } });
    }, { times: 1 });
    await field.press("Enter");
    await arrived.promise;
    await field.fill(limit + "!");
    const rejected = page.waitForResponse(r => r.url().endsWith("/sessions/" + ids.sessionId) && r.status() === 503);
    held.resolve();
    await (await rejected).finished();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.match(await notice.textContent(), /121\/120/);
    const saved = page.waitForResponse(r => r.url().endsWith("/sessions/" + ids.sessionId) && r.request().method() === "PATCH");
    await field.fill(limit);
    await field.press("Tab");
    assert.equal((await saved).status(), 200);
    await notice.waitFor({ state: "hidden" });
    const draft = await call(context, `/api/builder/plans/${ids.planId}`);
    assert.equal(draft.blocks[0].sessions[0].name, limit);
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); }
});

for (const committed of [false, true]) {
  test("health: lost finish response " + (committed ? "after commit" : "before delivery"), async () => {
    const { context, page, pageErrors } = await openAs(browser, world, "team_coach", 1280);
    try {
      const name = committed ? "Lost reply" : "Not delivered";
      const { planId } = await makeProgram(context, name);
      const planPath = `/api/builder/plans/${planId}`;
      await navTo(page, '[data-library-tab="builder"]');
      await page.getByText("Continue where you left off").first().click();
      await page.locator(".builder-draft-row", { hasText: name }).getByRole("button", { name: "Continue", exact: true }).click();
      const save = page.locator('[data-action="builder-submit-plan"]').first();
      await save.waitFor();
      const sent = [];
      const intercepted = Promise.withResolvers();
      await page.route("**" + planPath + "/submit", async route => {
        sent.push(route.request().method());
        const status = committed ? (await route.fetch()).status() : null;
        await route.abort("failed");
        intercepted.resolve(status);
      });
      if (!committed) {
        const identity = Promise.withResolvers();
        const started = Promise.withResolvers();
        await page.route("**/api/auth/me", async route => {
          started.resolve();
          await identity.promise;
          await route.continue();
        }, { times: 1 });
        await page.evaluate(() => {
          window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
          window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        });
        await started.promise;
        try {
          await save.click();
          await page.getByText(/verify your account before saving/i).waitFor({ timeout: 3000 });
          assert.deepEqual(sent, []);
        } finally { identity.resolve(); }
        await page.locator("body.inbox-paused").waitFor({ state: "detached", timeout: 5000 });
      }
      await save.click();
      assert.equal(await intercepted.promise, committed ? 200 : null);
      const plan = await call(context, planPath);
      assert.equal(plan.plan.status, committed ? "active" : "draft");
      const check = page.getByRole("button", { name: "Check result", exact: true });
      await check.waitFor({ timeout: 4000 });
      assert.equal(await save.count(), 0);
      for (const width of [360, 375, 390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        const box = await check.boundingBox();
        assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width, "visible check control at " + width);
      }
      await check.click();
      const next = page.getByRole("button", { name: committed ? "Open plans" : "Review draft", exact: true });
      await next.waitFor({ timeout: 6000 });
      await next.click();
      if (!committed) await save.waitFor({ timeout: 5000 });
      assert.deepEqual(sent, ["POST"]);
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  });
}

test("health: Weekly resume verifies session after network loss and refuses 401 and 403", async () => {
  for (const status of [0, 401, 403]) {
    const { context, page, pageErrors } = await openAs(browser, world, "team_coach", 390);
    try {
      const athlete = page.locator('[data-action="coach-home-open-athlete"][data-mode="plan"]').first();
      await athlete.click({ timeout: 7500 });
      await page.locator('.tab[data-tab="weekly"].is-active').waitFor({ timeout: 8000 });
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
      await page.route("**/api/auth/me", route => status
        ? route.fulfill({ status, json: { error: "Denied" } }) : route.abort("failed"), { times: 1 });
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
      if (status) {
        await page.locator(".workspace-conflict").waitFor({ timeout: 5000 });
      } else {
        const retry = page.locator(".inbox-retry");
        await retry.waitFor({ timeout: 5000 });
        for (const width of [360, 375, 390]) {
          await page.setViewportSize({ width, height: 844 });
          const box = await retry.boundingBox();
          assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width,
            "reconnect at " + width + " px, height " + box.height);
        }
        await retry.click({ timeout: 5000 });
        await page.locator(".inbox-retry").waitFor({ state: "detached", timeout: 5000 });
        assert.equal(await page.locator('.tab[data-tab="weekly"].is-active').count(), 1);
      }
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  }
});