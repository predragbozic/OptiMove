// B1: the Builder outline's touch targets (CSS only).
// - a phone (390 px, touch): every action and row of the outline is at least 44 px;
// - a computer (1280 px, mouse): every action of the outline is at least 32 px (the dense look stays);
// - the narrowest phone (360 px): every option of the session's two selects fits its select.
// No horizontal overflow at any width. The drag and autosave guard is builder-drag-autosave.test.mjs.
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

// One block, one session, a domain with a section of two exercises: every kind of outline action is on screen.
async function makeProgram(context, name) {
  const { plan } = await call(context, "/api/builder/plans", "POST", { planType: "program", athleteIds: ["1"], athleteExternalIds: ["1"], name });
  let state = await call(context, `/api/builder/plans/${plan.id}/blocks`, "POST", { name: "Week 1", type: "session" });
  state = await call(context, `/api/builder/blocks/${state.blocks[0].id}/sessions`, "POST", { bta: "T", name: "Main session" });
  const sessionId = state.blocks[0].sessions[0].id;
  state = await call(context, `/api/builder/sessions/${sessionId}/nodes`, "POST", { nodeType: "domain", name: "Strength" });
  const domainId = state.blocks[0].sessions[0].nodes.find((n) => n.type === "domain").id;
  state = await call(context, `/api/builder/sessions/${sessionId}/nodes`, "POST", { nodeType: "section", name: "Lower body", parentId: domainId });
  const sectionId = state.blocks[0].sessions[0].nodes.find((n) => n.type === "section").id;
  for (const exercise of ["Back squat", "Romanian deadlift"]) await call(context, `/api/builder/nodes/${sectionId}/custom-exercise`, "POST", { name: exercise });
}

async function openDraft(page) {
  await navTo(page, '[data-library-tab="builder"]');
  await page.getByText("Continue where you left off").first().click();
  await page.getByRole("button", { name: "Continue", exact: true }).first().click();
  await page.locator(".builder-session-time-inline").first().waitFor();
  await page.waitForTimeout(500);
}

const OUTLINE_ACTIONS = ["builder-copy-block", "builder-delete-block", "builder-delete-session", "builder-start-inline-add", "builder-move-node", "builder-copy-node", "builder-delete-node", "builder-toggle-section-preview", "builder-toggle-session-quick-add"];

// The visible outline controls of each action, with their sizes.
const measure = (page, actions) => page.evaluate((actions) => {
  const grid = document.querySelector(".builder-block-grid");
  return actions.flatMap((action) => [...grid.querySelectorAll(`[data-action="${action}"]`)]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).visibility !== "hidden"; })
    .map((e) => { const r = e.getBoundingClientRect(); return { action, w: Math.round(r.width), h: Math.round(r.height) }; }));
}, actions);

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("desktop weekly scroll and arrows stay reachable deep in a long training plan", async () => {
  const { page, context, pageErrors } = await openAs(browser, world, "team_coach", 1280);
  try {
    const draft = await call(context, "/api/builder/plans", "POST", { planType: "weekly", athleteIds: ["1"], name: "Sticky navigation", weekStart: "2026-12-07" });
    for (let index = 0; index < 12; index++) {
      await call(context, `/api/builder/blocks/${draft.blocks[0].id}/sessions`, "POST", { bta: "T", name: `Training ${index + 1}` });
    }
    await navTo(page, '[data-library-tab="builder"]');
    await page.getByText("Continue where you left off").first().click();
    await page.locator(`[data-action="builder-open-draft"][data-plan-id="${draft.plan.id}"]`).click();
    const bar = page.getByRole("navigation", { name: "Plan days" });
    const slider = bar.getByRole("slider");
    await slider.waitFor();
    await page.evaluate(() => {
      const bar = document.querySelector(".builder-block-nav");
      const scrollParent = (() => {
        let item = bar.parentElement;
        while (item && !/auto|scroll/.test(getComputedStyle(item).overflowY)) item = item.parentElement;
        return item || document.scrollingElement;
      })();
      scrollParent.scrollTop += bar.getBoundingClientRect().top + 450;
    });
    await page.waitForFunction(() => Math.abs(document.querySelector(".builder-block-nav").getBoundingClientRect().top) <= 2);
    const read = () => page.locator(".builder-block-grid").evaluate(grid => grid.scrollLeft);
    await bar.getByRole("button", { name: "Next day" }).click();
    assert.ok(await read() > 0);
    assert.equal(Number(await slider.inputValue()), Math.round(await read()));
    await bar.getByRole("button", { name: "Previous day" }).click();
    assert.equal(Math.round(await read()), 0);
    await slider.fill(await slider.getAttribute("max"));
    assert.ok(await read() > 0);
    await page.setViewportSize({ width: 390, height: 820 });
    await slider.waitFor({ state: "hidden" });
    assert.equal(await bar.getByRole("button", { name: "Next day" }).isVisible(), true);
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); }
});

let made = false;
async function openBuilder(width, { touch } = {}) {
  let opened;
  if (touch === undefined) opened = await openAs(browser, world, "team_coach", width);
  else {
    // A wide touch screen (a tablet): the (pointer: coarse) branch alone, at a width above 760 px.
    const account = world.accounts.find((a) => a.role === "team_coach");
    const context = await browser.newContext({ viewport: { width, height: 820 }, isMobile: touch, hasTouch: touch });
    await context.addCookies([{ name: "optimove_session", value: account.sessionToken, url: world.baseUrl }]);
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    await page.goto(world.baseUrl);
    await page.getByText("Sign out").first().waitFor({ timeout: 20_000 });
    opened = { context, page, pageErrors };
  }
  const { context, page, pageErrors } = opened;
  if (!made) { await makeProgram(context, "Outline touch"); made = true; }
  await openDraft(page);
  return { context, page, pageErrors };
}

test("(390 px, a phone) every action and row of the Builder outline is at least 44 px; nothing overflows", async () => {
  const { context, page, pageErrors } = await openBuilder(390);
  try {
    const controls = await measure(page, [...OUTLINE_ACTIONS, "builder-select-node", "builder-select-session"]);
    for (const action of OUTLINE_ACTIONS) assert.ok(controls.some((c) => c.action === action), `${action} is on screen`);
    for (const { action, w, h } of controls) assert.ok(w >= 44 && h >= 44, `${action}: ${w}x${h}`);
    // Each "+" badge stays on its icon's corner (4 px past it), as before B1, not on the bigger box's corner.
    const badges = await page.evaluate(() => [...document.querySelectorAll(".builder-block-grid .builder-add-node-trigger")].map((t) => {
      const icon = t.querySelector(".builder-node-level").getBoundingClientRect();
      const plus = t.querySelector(".builder-add-node-plus").getBoundingClientRect();
      return [Math.round(plus.right - icon.right), Math.round(plus.bottom - icon.bottom)];
    }));
    assert.ok(badges.length >= 3);
    for (const offset of badges) assert.deepEqual(offset, [4, 4]);
    // The add-session form's Confirm and Cancel.
    await page.locator('.builder-block-grid [data-action="builder-toggle-session-quick-add"]').first().click();
    await page.locator('[data-action="builder-quick-add-session"]').first().waitFor();
    const form = await measure(page, ["builder-quick-add-session", "builder-toggle-session-quick-add"]);
    assert.equal(form.length, 2, JSON.stringify(form));
    for (const { action, w, h } of form) assert.ok(w >= 44 && h >= 44, `${action}: ${w}x${h}`);
    assert.ok(await overflow(page) <= 0, "no horizontal overflow");
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); }
});

test("(1180 px, a touch tablet) the coarse-pointer branch alone makes the outline's actions 44 px", async () => {
  const { context, page, pageErrors } = await openBuilder(1180, { touch: true });
  try {
    const controls = await measure(page, OUTLINE_ACTIONS);
    for (const action of OUTLINE_ACTIONS.filter((a) => a !== "builder-toggle-session-quick-add")) assert.ok(controls.some((c) => c.action === action), `${action} is on screen`);
    for (const { action, w, h } of controls) assert.ok(w >= 44 && h >= 44, `${action}: ${w}x${h}`);
    assert.ok(await overflow(page) <= 0, "no horizontal overflow");
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); }
});

test("(844 x 390, a phone on its side) the session row does not stick, so it never covers most of the screen", async () => {
  const { context, page, pageErrors } = await openBuilder(844, { touch: true });
  try {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".builder-block-grid .builder-session-row")).position), "static");
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); }
});

test("(1280 px, a computer) every action of the Builder outline is at least 32 px; nothing overflows", async () => {
  const { context, page, pageErrors } = await openBuilder(1280);
  try {
    const controls = await measure(page, OUTLINE_ACTIONS);
    // Every action of the outline is on screen.
    for (const action of OUTLINE_ACTIONS) assert.ok(controls.some((c) => c.action === action), `${action} is on screen`);
    for (const { action, w, h } of controls) assert.ok(w >= 32 && h >= 32, `${action}: ${w}x${h}`);
    assert.ok(await overflow(page) <= 0, "no horizontal overflow");
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); }
});

test("(360 px, the narrowest phone) every option of the session's two selects fits its select", async () => {
  const { context, page, pageErrors } = await openBuilder(360);
  try {
    // The option's text against the select's inner width less the native arrow (about 22 px).
    const clipped = await page.evaluate(() => {
      const ctx = document.createElement("canvas").getContext("2d");
      return ["amPm", "bta"].flatMap((name) => {
        const select = document.querySelector(`.builder-session-time-inline select[name="${name}"]`);
        const cs = getComputedStyle(select);
        ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const room = select.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 22;
        return [...select.options].filter((o) => ctx.measureText(o.text).width > room).map((o) => `${name}: "${o.text}" > ${Math.round(room)}`);
      });
    });
    assert.deepEqual(clipped, []);
    assert.ok(await overflow(page) <= 0, "no horizontal overflow");
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); }
});
