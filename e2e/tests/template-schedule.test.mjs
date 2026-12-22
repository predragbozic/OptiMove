import { test } from "node:test";
import assert from "node:assert/strict";
import { startWorld } from "../lib/world.mjs";
import { launch, navTo, openAs } from "../lib/browser.mjs";

async function seed(world) {
  const token = world.accounts.find(a => a.role === "team_coach").sessionToken;
  async function post(path, body) {
    const res = await fetch(world.baseUrl + "/api/builder/" + path, {
      method: "POST", headers: { "Content-Type": "application/json", Cookie: "optimove_session=" + token },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.ok(res.ok, data.error);
    return data;
  }
  async function session(day, name, section, exercise, amPm = "AM", bta = "B") {
    const draft = await post("blocks/" + day.id + "/sessions", { amPm, bta, name });
    const id = draft.blocks.find(d => d.id === day.id).sessions.at(-1).id;
    const tree = await post("sessions/" + id + "/nodes", { nodeType: "section", name: section });
    const part = tree.blocks.find(d => d.id === day.id).sessions.find(s => s.id === id).nodes[0];
    await post("nodes/" + part.id + "/custom-exercise", { name: exercise });
  }
  const weekly = await post("plans", { planType: "program", templateKind: "weekly", weeks: 3, name: "Pre-season · Strength & speed" });
  const add = (day, ...args) => session(weekly.blocks[day - 1], ...args);
  await add(1, "Activation", "Potentiation", "Split squat");
  await add(1, "Gym", "Lower body", "Step up", "PM", "T");
  await add(2, "Aerobic power", "Air bike", "Bike intervals", "AM", "T");
  await add(3, "Recovery", "Mobility", "Hip opener", "PM", "A");
  await add(4, "Activation", "Potentiation", "Quick hops");
  await add(5, "Gym", "Strength & core", "Plank", "PM", "T");
  await add(6, "Sprint prep", "Warm-up", "Skipping");
  const running = await post("blocks/" + weekly.blocks[7].id + "/sessions", { name: "Running", bta: "T" });
  const sessionId = running.blocks[7].sessions[0].id;
  const makeNode = body => post("sessions/" + sessionId + "/nodes", body);
  const parentId = (await makeNode({ nodeType: "category", name: "Speed" })).blocks[7].sessions[0].nodes[0].id;
  for (const distance of [10,20]) {
    const tree = await makeNode({ nodeType: "section", name: "Acceleration", parentId });
    const section = tree.blocks[7].sessions[0].nodes.filter(n => n.type === "section").at(-1);
    await post("nodes/" + section.id + "/custom-exercise", { name: "Sprint " + distance + " m" });
    if (distance === 20) await post("nodes/" + section.id + "/move", { direction: "up" });
  }
  await add(14, "Recovery", "Stretching", "Calf stretch", "PM", "A");
  const block = await post("plans", { planType: "program", name: "Return to training" });
  for (const [name, exercise] of [["Mobility", "Stretch"], ["Strength", "Squat"], ["Mobility", "Roll"]]) {
    const draft = await post("plans/" + block.plan.id + "/blocks", { name });
    await session(draft.blocks.at(-1), "Preparation", exercise, exercise);
  }
  return [weekly.plan.id, block.plan.id];
}

test("the library separates days and equal labels, and returns to the chosen week", async () => {
  const world = await startWorld();
  let browser;
  try {
    const [weekly, block] = await seed(world);
    browser = await launch();
    for (const width of [1366,390,320,360,375]) {
      const { context, page, pageErrors } = await openAs(browser, world, "team_coach", width);
      const shot = async name => {
        if (process.env.TEMPLATE_PROOF) await page.screenshot({ path: process.env.TEMPLATE_PROOF + "/" + name + "-" + width + ".png" });
      };
      const click = item => width < 600 ? item.tap() : item.click();
      page.setDefaultTimeout(7000);
      try {
        await navTo(page, 'button.sidebar-nav-button[data-library-tab="templates"]');
        const open = async id => {
          await click(page.locator(`[data-action="template-open"][data-template-id="${id}"]`).first());
          await page.locator(".ts-day").first().waitFor();
        };
        const days = page.locator(".ts-day");
        await open(weekly);
        assert.equal(await days.count(), 7);
        assert.equal(await days.first().locator(".ts-session").count(), 2);
        assert.equal(await days.nth(3).locator(".ts-session").count(), 1);
        assert.equal(await days.nth(6).locator("button").count(), 0);
        assert.equal(await page.getByRole("button", { name: /Potentiation.*Week 1, Day 4, AM.*Activation/ }).count(), 1);
        assert.ok(await page.locator(".ts-switch select").evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16));
        await shot("week");
        const measure = () => page.locator(".program-template-preview-modal").evaluate(m => {
          const checks = [document.documentElement, m, m.querySelector(".program-preview-scroll"), ...m.querySelectorAll(".ts-day,.ts-entry")];
          return checks.every(el => el.scrollWidth <= el.clientWidth + 1)
            && [...m.querySelectorAll(".template-schedule :is(button,select)")].every(el => el.offsetWidth >= 44 && el.offsetHeight >= 44);
        });
        assert.equal(await measure(), true, "fits, with reachable targets at " + width);
        const next = page.getByRole("button", { name: "Next week", exact: true });
        await click(next);
        await click(next);
        assert.equal(await page.locator(".ts-entry").count(), 0);
        await click(page.getByRole("button", { name: "Previous week", exact: true }));
        const last = days.last().locator(".ts-entry");
        if (width >= 600) await last.press("Enter");
        else await click(last);
        await page.locator(".breadcrumb").filter({ hasText: "Week 2 / Day 14" }).waitFor();
        await page.getByText("Calf stretch", { exact: true }).first().waitFor();
        if (width === 390 || width === 1366) {
          // Returning from a longer drill-down paints the cached preview first.
          // Hold only the background GET until the coach can see the last day.
          await page.setViewportSize({ width, height: 500 });
          await page.clock.setFixedTime(new Date(Date.now() + 60_000));
          const endpoint = /\/api\/templates\?scope=/;
          let release;
          const gate = new Promise(resolve => { release = resolve; });
          await page.route(endpoint, async route => { await gate; await route.continue(); });
          const response = page.waitForResponse(endpoint);
          try {
            await click(page.locator('.node-detail-footer [data-action="back"]'));
            await last.waitFor();
            assert.equal(await last.evaluate(el => document.activeElement === el), true);
          } finally { release(); }
          const refreshed = await response;
          assert.equal(refreshed.status(), 200);
          await refreshed.finished();
          await page.unroute(endpoint);
          await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
          await last.waitFor();
          await shot("refreshed");
          assert.ok(await last.evaluate(el => {
            const rect = el.getBoundingClientRect();
            const modal = el.closest(".program-preview-modal").getBoundingClientRect();
            return rect.top >= modal.top && rect.bottom <= modal.bottom && document.activeElement === el;
          }), "fresh library response keeps the selected day visible and focused");
          await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
        } else {
          await click(page.locator('.node-detail-footer [data-action="back"]'));
        }
        await last.waitFor();
        assert.equal(await page.locator(".ts-switch select").inputValue(), "1");
        assert.equal(await last.evaluate(e => document.activeElement === e), true);
        await click(days.first().locator(".ts-entry"));
        const repeated = page.locator(".node-grid .node-card");
        await repeated.nth(1).waitFor();
        assert.equal(await repeated.count(), 2);
        await click(repeated.nth(1));
        const footer = page.locator(".node-detail-footer");
        await page.getByText("Sprint 10 m", { exact: true }).first().waitFor();
        assert.equal(await footer.locator(".exercise-position").textContent(), "2 / 2");
        await click(footer.locator('[data-action="node-prev"]'));
        await page.getByText("Sprint 20 m", { exact: true }).first().waitFor();
        await click(footer.locator('[data-action="node-next"]'));
        await page.getByText("Sprint 10 m", { exact: true }).first().waitFor();
        await click(footer.locator('[data-action="back"]'));
        await repeated.first().waitFor();
        await click(footer.locator('[data-action="back"]'));
        await page.locator(".ts-switch select").selectOption("0");
        await click(days.nth(3).locator(".ts-entry"));
        await page.getByText("Quick hops", { exact: true }).first().waitFor();
        assert.equal(await page.getByText("Split squat", { exact: true }).count(), 0);
        await click(page.locator('.node-detail-footer [data-action="back"]'));
        await page.locator(".ts-entry").first().waitFor();
        await click(page.locator('.program-preview-head [data-action="template-close"]'));
        await open(block);
        assert.equal(await days.count(), 3);
        assert.match(await days.first().innerText(), /Stretch/);
        assert.match(await days.last().innerText(), /Roll/);
        assert.equal(await measure(), true);
        await shot("blocks");
        assert.deepEqual(pageErrors, []);
        console.log("Template preview OK", width);
      } catch (error) {
        await shot("failure");
        console.log("Failed at", width, pageErrors);
        throw error;
      } finally { await context.close(); }
    }
  } finally { await browser?.close(); await world.stop(); }
});
