// Only the GPS provider is simulated. Approval, athlete types and attendance use
// the application, its HTTP routes and the disposable world's PostgreSQL database.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { launch, openAs, openImportsTab, openTrainingLoad, WIDTHS } from "../lib/browser.mjs";
import { prepareImports } from "../lib/imports-setup.mjs";
import { startWorld } from "../lib/world.mjs";

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function prepareReturn(world, athleteId) {
  const { teamId, candidates, call } = await prepareImports(world, { link: [101, 102, 103, 104] });
  assert.equal(candidates.length, 2);
  const [previous, current] = candidates.sort((a, b) => a.sessionStartedAt.localeCompare(b.sessionStartedAt));
  const base = "/api/training-load/gpexe/teams/" + teamId + "/candidates/";
  const approved = await call("platform_admin", "POST", base + previous.id + "/approve",
    { previewHash: previous.previewHash, acceptChanges: false });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const roster = "/api/training-activity/" + approved.body.import.activityId + "/roster";
  const absent = await call("platform_admin", "PUT", roster + "/" + athleteId + "/decision", {
    requestKey: randomUUID(), expectedDecisionId: null, kind: "did_not_participate", reasonKey: "non_contact_injury",
  });
  assert.equal(absent.status, 200, JSON.stringify(absent.body));
  return current.id;
}

async function checkRecordedTypes(world, candidateId, expected) {
  const db = new pg.Client({ connectionString: world.databaseUrl });
  await db.connect();
  try {
    const { rows } = await db.query(
      `select distinct p.athlete_id, a.activity_type_key as team_type, x.activity_type_key as player_type
         from training_load.gpexe_import_approvals g
         join training.activities a on a.id = g.activity_id
         join training.activity_participants p on p.activity_id = a.id and p.merge_status = 'canonical'
         join training.activity_participant_metric_participant_links l on l.activity_participant_id = p.id and l.link_status = 'confirmed'
         join training_load.metric_measurement_occasions o on o.event_participant_id = l.metric_event_participant_id
           and o.entry_method = 'api_import' and o.superseded_by_occasion_id is null and o.segment_id is null
         join training_load.metric_values v on v.occasion_id = o.id and not v.is_derived
         left join training.participant_activity_types x on x.participant_id = p.id and x.ended_at is null
        where g.candidate_id = $1`, [candidateId]);
    assert.equal(rows.length, 4, "four athletes have measured GPS values");
    assert.deepEqual(new Set(rows.map(r => r.athlete_id)), new Set(world.ids.athleteIds.slice(0, 4)));
    for (const row of rows) {
      assert.equal(row.team_type, "training_session");
      assert.equal(row.player_type, expected.get(row.athlete_id) ?? null);
    }
  } finally {
    await db.end();
  }
}

for (const [width, metric, expectedComparison] of [
  [WIDTHS.phone, "distance", "Distance 1.5 km · team median 3.0 km"],
  [WIDTHS.desktop, "hmld", "HMLD 100 m · team median 400 m"],
  [320, "acc_dec", "Acc + Dec 16 · team median 38"],
  [360, "acc", "Acc 10 · team median 20"],
  [375, "dec", "Dec 7 · team median 18"],
]) {
  test(`Imports (${width} px) review a returning player's RTP suggestion and approve individual session types`, async () => {
    const world = await startWorld({ fakeSource: { visibleTeams: ["7001"], sessions: "rtp-" + metric } });
    try {
      const [peer, , , returning] = world.ids.athleteIds;
      const candidateId = await prepareReturn(world, returning);
      const { page, context } = await openAs(browser, world, "platform_admin", width);
      try {
        const shots = process.env.E2E_SHOT_DIR;
        const shot = async stage => {
          if (shots) await page.screenshot({ path: `${shots}/rtp-${stage}-${width}.png` });
        };
        const press = target => width < 600 ? target.tap() : target.press("Space");
        const control = (verb, id = returning) =>
          page.locator(`[data-action="training-load-gpexe-player-${verb}"][data-athlete-id="${id}"]`);
        const confirms = [], approvals = [];
        page.on("dialog", d => { confirms.push(d.message()); return d.accept(); });
        page.on("request", req => {
          if (req.method() === "POST" && req.url().endsWith("/approve")) approvals.push(req.postDataJSON());
        });
        await openTrainingLoad(page);
        await page.click('[data-action="training-load-section"][data-section="imports"]');
        await openImportsTab(page, "ready");
        await page.locator('[data-action="training-load-gpexe-open"]', { hasText: "04.11." }).first().click();
        const hint = page.locator(".gpexe-player-suggestion");
        await hint.waitFor({ timeout: 15_000 });
        assert.equal(await page.locator('select[data-action="training-load-gpexe-player-type"]:visible').count(), 4);
        assert.equal(await hint.locator("span").innerText(), expectedComparison);
        assert.equal(await control("type").inputValue(), "");
        assert.equal(await control("use").innerText(), "Use RTP");
        assert.equal(await control("ignore").innerText(), "Ignore");
        await hint.evaluate(node => node.closest(".gpexe-review-row").scrollIntoView({ block: "center", behavior: "instant" }));
        await shot("suggestion");
        const bounds = await hint.boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width);
        await press(hint.locator("summary"));
        assert.match(await hint.innerText(), /Injury recorded last session/);
        await press(hint.locator("summary"));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
        await press(control("ignore"));
        await control("undo").waitFor();
        assert.equal(await hint.count(), 0);
        assert.equal(await control("type").inputValue(), "");
        await press(control("undo"));
        await hint.waitFor();
        await control("type").selectOption("compensation_session");
        await control("reset").waitFor();
        assert.equal(await control("type").inputValue(), "compensation_session");
        assert.equal(await hint.count(), 0);
        await press(control("reset"));
        await hint.waitFor();
        await press(control("use"));
        await control("reset").waitFor();
        assert.equal(await control("type").inputValue(), "rtp_session");
        await shot("chosen");
        const expected = new Map([[returning, "rtp_session"]]);
        if (width === WIDTHS.desktop) {
          await control("type", peer).selectOption("compensation_session");
          await control("reset", peer).waitFor();
          expected.set(peer, "compensation_session");
          await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
          assert.equal(await page.locator(".gpexe-player-type").count(), 0);
          await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
          await control("reset", peer).waitFor({ timeout: 10000 });
          assert.equal(await control("type").inputValue(), "rtp_session");
          assert.equal(await control("type", peer).inputValue(), "compensation_session");
        }
        assert.deepEqual(approvals, [], "all choices remain a draft until approval");
        const [response] = await Promise.all([
          page.waitForResponse(r => r.url().endsWith("/candidates/" + candidateId + "/approve") && r.request().method() === "POST"),
          press(page.locator('[data-action="training-load-gpexe-approve"]')),
        ]);
        const result = await response.json();
        assert.equal(response.status(), 200, JSON.stringify(result));
        assert.equal(result.outcome, "imported");
        assert.equal(result.import.activityTypeKey, "training_session");
        assert.equal(confirms.length, 1);
        assert.match(confirms[0], /Individual session types[\s\S]*RTP/);
        await page.waitForFunction(() => /8 attendance states saved\./.test(document.body.innerText));
        assert.equal(approvals.length, 1);
        const choices = approvals[0].athleteTypes;
        assert.equal(choices.length, expected.size);
        assert.ok(choices.find(c => c.athleteId === returning)?.proof);
        if (expected.has(peer)) assert.equal(choices.find(c => c.athleteId === peer)?.proof, undefined);
        await checkRecordedTypes(world, candidateId, expected);
        await shot("saved");
      } finally {
        await context.close();
      }
    } finally {
      await world.stop();
    }
  });
}
