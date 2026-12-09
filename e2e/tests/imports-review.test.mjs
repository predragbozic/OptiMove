// Scenario 7: the coach's Imports flow through the UI against the fake GPEXE source - the session review, linking an
// unlinked athlete from its own row, the review recomputing with the new link, and the import by an administrator.
// Invented data only; the import writes into the disposable database. 1280 and 390 px.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { prepareImports } from "../lib/imports-setup.mjs";
import { launch, openAs, openTrainingLoad, WIDTHS } from "../lib/browser.mjs";

let browser;
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
});

const G = "/api/training-load/gpexe";
// Fix flow (slice 1): a coach's row in a Fix group opens the step sheet; every other row opens the review.
const OPEN = '[data-action="training-load-gpexe-open"], [data-action="training-load-gpexe-fix"]';
const importsTab = async (page) => {
  await openTrainingLoad(page);
  await page.click('[data-action="training-load-section"][data-section="imports"]');
  await page.waitForSelector(OPEN, { timeout: 20_000 });
};
const openSession = async (page, day) => {
  await page.locator(OPEN, { hasText: day }).first().click();
  // From the Fix sheet the full review is one quiet link away (Fix flow, slice 1).
  await page.waitForSelector(".gpexe-detail .gpexe-review-table, .imports-fix.is-open .imports-fix-full-link", { timeout: 20_000 });
  if (await page.locator(".imports-fix.is-open").count()) await page.click(".imports-fix.is-open .imports-fix-full-link");
  await page.waitForSelector(".gpexe-detail .gpexe-review-table", { timeout: 20_000 });
};
const importButtonText = (page) => page.locator('[data-action="training-load-gpexe-approve"]').first().textContent().then((t) => t.trim());

// Each width gets its own world: the flow writes links and an import, so it cannot be repeated on the same data.
for (const [label, width] of [["1280 px", WIDTHS.desktop], ["390 px", WIDTHS.phone], ["320 px", 320]]) {
test(`7. (${label}) the coach links the unlinked athlete from the row, the review recomputes, an administrator imports the session`, async () => {
  const world = await startWorld({ fakeSource: { visibleTeams: ["7001"], sessions: "imports" } });
  try {
  const setup = await prepareImports(world);
  const needs = setup.candidates.find((c) => String(c.gpexeTeamSessionId) === "9102");
  const ready = setup.candidates.find((c) => String(c.gpexeTeamSessionId) === "9101");
  assert.deepEqual(needs.reasons.map((r) => r.code), ["athletes_not_linked"], "the session with an unlinked athlete says so");
  assert.equal(ready.reasons.length, 0);
  const hashBefore = needs.previewHash;
  const target = world.ids.athleteIds[3]; // an invented athlete of the team, not yet linked

  // The coach: review, link from the row, the review recomputes.
  const coach = await openAs(browser, world, "team_coach", width);
  try {
    await importsTab(coach.page);
    await openSession(coach.page, "05.11.");
    const rows = await coach.page.$$eval(".gpexe-review-row", (e) => e.map((x) => x.className));
    assert.ok(rows.some((c) => c.includes("is-needs_link")), "a row needs a link");
    assert.equal(rows.filter((c) => c.includes("is-needs_link")).length, 1);
    // Nothing is preselected: pressing Link without a choice sends nothing.
    const linkPosts = [];
    coach.page.on("request", (r) => { if (r.method() === "POST" && /athlete-links$/.test(r.url())) linkPosts.push(r.url()); });
    const select = coach.page.locator(".gpexe-review-link select");
    assert.equal(await select.inputValue(), "", "nothing is preselected");
    await coach.page.click('.gpexe-review-link [data-action="training-load-gpexe-link"]');
    assert.equal(linkPosts.length, 0, "no choice, no request");
    await select.selectOption(target);
    await coach.page.click('.gpexe-review-link [data-action="training-load-gpexe-link"]');
    assert.equal(linkPosts.length, 0, "choosing alone sends nothing: the confirmation comes first");
    await coach.page.click('[data-action="training-load-gpexe-link-confirm"]');
    await coach.page.waitForSelector(".gpexe-review-row.is-needs_link", { state: "detached", timeout: 20_000 });
    assert.equal(linkPosts.length, 1, "one link request");
    // The server's recomputed review: the athlete is mapped now and the hash moved.
    const detail = (await setup.call("team_coach", "GET", `${G}/teams/${setup.teamId}/candidates/${needs.id}`)).body.candidate;
    assert.notEqual(detail.previewHash, hashBefore, "the preview hash moved with the new link");
    assert.equal(detail.preview.athletes.find((a) => a.gpexeAthleteId === "121").athleteId, target);
    // A coach has no approval right: the review is read-only for them.
    assert.equal(await coach.page.locator('[data-action="training-load-gpexe-approve"]').count(), 0, "no Import button for a coach without the approval right");
  } finally {
    await coach.context.close();
  }

  // The platform administrator imports the recomputed review: all three athletes now.
  const admin = await openAs(browser, world, "platform_admin", width);
  try {
    admin.page.on("dialog", (d) => d.accept());
    await importsTab(admin.page);
    await openSession(admin.page, "05.11.");
    assert.equal(await importButtonText(admin.page), "Import 3 athletes");
    const review = admin.page.locator(".gpexe-session-review");
    assert.ok(await review.locator(".builder-section-panel-head .muted").isVisible(), "session date stays visible on mobile");
    const chips = review.locator(".gpexe-chips").first();
    assert.deepEqual(await chips.getByRole("button").allTextContents().then((items) => items.map((item) => item.replace(/\s+\d+$/, ""))), ["Needs you", "No GPS", "All athletes"]);
    const allAthletes = chips.getByRole("button", { name: /^All athletes/ });
    if (width < 600) await allAthletes.tap();
    else await allAthletes.click();
    const metrics = review.getByRole("button", { name: "GPS metrics" }).first();
    if (width < 600) await metrics.tap();
    else await metrics.press("Enter");
    assert.equal(await metrics.getAttribute("aria-expanded"), "true");
    assert.ok(await review.locator(".gpexe-review-metrics:visible").getByText("Duration").isVisible());
    if (width >= 600) assert.ok(await metrics.evaluate((button) => document.activeElement === button));
    const reviewBody = review.locator(".gpexe-detail-body");
    const footer = review.locator(".gpexe-review-footer");
    const dimensions = await reviewBody.evaluate((body) => ({ scroll: body.scrollWidth, client: body.clientWidth }));
    assert.ok(dimensions.scroll <= dimensions.client + 1, JSON.stringify(dimensions));
    for (const item of ["3 GPS athletes", "0 participation only", "0 attendance statuses", "0 estimate drafts"]) {
      assert.ok((await footer.innerText()).includes(item), item);
    }
    const footerBox = await footer.boundingBox();
    assert.ok(footerBox && footerBox.y + footerBox.height <= admin.page.viewportSize().height + 1, JSON.stringify(footerBox));
    if (process.env.OPTIMOVE_IMPORT_REVIEW_SCREENSHOTS) {
      await admin.page.screenshot({ path: process.env.OPTIMOVE_IMPORT_REVIEW_SCREENSHOTS + "/gpexe-import-review-" + width + ".png" });
    }
    await admin.page.click('[data-action="training-load-gpexe-approve"]');
    let after = null;
    for (let i = 0; i < 60; i += 1) {
      after = (await setup.call("platform_admin", "GET", `${G}/teams/${setup.teamId}/candidates/${needs.id}`)).body.candidate;
      if (after.status === "imported") break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const shown = (await admin.page.locator(".gpexe-detail").innerText()).replace(/\s+/g, " ").slice(0, 400);
    assert.equal(after.status, "imported", `the candidate is imported (status ${after.status}; screen: ${shown})`);
    // What was written: three athletes, nine results, every value with its source provenance.
    const db = new pg.Client({ connectionString: world.databaseUrl });
    await db.connect();
    try {
      const n = async (sql) => Number((await db.query(sql)).rows[0].n);
      assert.equal(await n(`select count(*) n from training_load.metric_event_participants`), 3);
      const values = await n(`select count(*) n from training_load.metric_values`);
      assert.ok(values > 0, "values were written");
      assert.equal(await n(`select count(*) n from training_load.metric_value_source_provenance`), values, "every written value has its source provenance");
      assert.equal(await n(`select count(*) n from training_load.metric_measurement_occasions`), 9, "nine results: three athletes, the whole session and two drills each");
    } finally {
      await db.end();
    }
  } finally {
    await admin.context.close();
  }
  } finally {
    await world.stop();
  }
});
}
