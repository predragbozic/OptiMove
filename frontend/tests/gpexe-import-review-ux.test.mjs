import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("<body></body>");
globalThis.window = window;
globalThis.document = window.document;
window.matchMedia = () => ({ matches: false });

const { state, emptyTrainingLoadState } = await import("../state.js");
const { renderGpexeImportsHtml } = await import("../gpexe-import-view.js");
const { handleGpexeImportAction } = await import("../gpexe-import-actions.js");
const { openGpexeCandidate, setGpexeLeaveOut, reviewGpexeSubset } = await import("../gpexe-import-data.js");
const { stagedPlayerTypes } = await import("../gpexe-player-types.js");

const athleteId = "aaaaaaaa-0000-4000-8000-000000000001";
const gpsId = "bbbbbbbb-0000-4000-8000-000000000002";
const renderTrainingLoad = () => { document.body.innerHTML = renderGpexeImportsHtml(); };
const run = element => handleGpexeImportAction(element, { renderTrainingLoad });
const find = selector => document.querySelector(selector);

function openReview() {
  state.currentUser = { id: "coach", activeWorkspace: { type: "team", scopeId: "team" } };
  state.trainingLoad = emptyTrainingLoadState();
  state.trainingLoad.orgPickerData = { teams: [{ id: "team", name: "First team" }] };
  const gx = state.trainingLoad.gpexe;
  gx.teamId = "team";
  gx.status = { settings: { gpexeTeamId: "123" }, viewer: { canApprove: true }, importSwitch: { enabled: true }, approvalAvailable: true };
  gx.detail = {
    id: "session",
    candidate: {
      id: "session", status: "pending", label: "Training", sessionStartedAt: "2026-11-04T10:08:00Z",
      previewStatus: "ready", approvalBlockers: [], athletes: { [athleteId]: { name: "Cara Example" }, [gpsId]: { name: "Ana Example" } },
      preview: {
        version: 3, status: "ready", teamAthletesWithoutGpexeRecord: [{ athleteId }],
        athletes: [{ gpexeAthleteId: "101", athleteId: gpsId, results: [{ outcome: "created", values: [{ value: 3000, unit: "m" }] }] }],
      },
    },
  };
  renderTrainingLoad();
  return gx.detail;
}

test("Prepare estimate keeps No GPS open and puts the keyboard on this athlete's minutes", async () => {
  openReview();
  const pick = () => find(".is-no_record .gpexe-state-select");
  assert.equal(pick().value, "did_not_participate:");
  const start = find('[data-action="training-load-gpexe-start-estimate"]');
  start.focus();
  await run(start);
  assert.equal(find('[data-filter="no_data"]').getAttribute("aria-pressed"), "true");
  assert.equal(document.activeElement.dataset.action, "training-load-gpexe-prepare-estimate");
  assert.equal(document.activeElement.dataset.athleteId, athleteId);
  assert.equal(pick().value, "participated_no_values");
  assert.equal(pick().querySelector('option[value=""]').textContent, "Reset to default");
  pick().value = "";
  await run(pick());
  assert.equal(pick().value, "did_not_participate:");
  assert.equal(find(".gpexe-prepare-estimate"), null);
});

test("All athletes stays open when using Prepare estimate and an excluded recording has no automatic status", async () => {
  const detail = openReview();
  detail.leaveOut = ["101"];
  await run(find('[data-filter="all"]'));
  assert.equal(find(".is-importable .gpexe-state-select").value, "");
  assert.equal(find(".is-importable .gpexe-state-select option").textContent, "Not set");
  await run(find('.is-no_record [data-action="training-load-gpexe-start-estimate"]'));
  assert.equal(find('[data-filter="all"]').getAttribute("aria-pressed"), "true");
  assert.equal(document.activeElement.dataset.athleteId, athleteId);
});

test("No GPS rows make no claims about attendance after a confirmed or uncertain import", () => {
  const detail = openReview();
  for (const kind of ["unknown", "imported"]) {
    detail.outcome = { kind };
    renderTrainingLoad();
    const row = find(".is-no_record");
    assert.match(row.textContent, /No GPEXE record/);
    assert.doesNotMatch(row.textContent, /nothing is written/i);
    assert.equal(row.querySelector("select"), null);
  }
});

const player = verb => find(`[data-action="training-load-gpexe-player-${verb}"]`);
const approve = () => run(find('[data-action="training-load-gpexe-approve"]'));
const proof = "a".repeat(64);

async function recordedReview(t, { team = "training_session", refusal, authorized = true } = {}) {
  const { candidate } = openReview();
  const gx = state.trainingLoad.gpexe;
  candidate.previewHash = "b".repeat(64);
  candidate.snapshot = { available: true };
  candidate.preview.session = { activityTypeKey: team, activityTypeSource: "team_suggestion" };
  candidate.preview.teamAthletesWithoutGpexeRecord = [];
  const data = authorized ? { eligibleIds: [gpsId], suggestions: [{ athleteId: gpsId, metric: "distance", value: 2100, median: 5800, proof }] } : undefined;
  gx.sessionTypes = { status: "ready", types: [
    { key: "training_session", label: "Training", active: true },
    { key: "rtp_session", label: "RTP", active: true },
    { key: "match", label: "Match", active: true },
    { key: "inactive", label: "Inactive", active: false },
  ] };
  const posts = [], questions = [];
  t.mock.method(window, "confirm", message => { questions.push(message); return true; });
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (options.method === "POST") posts.push(JSON.parse(options.body));
    const rejected = url.endsWith("/approve") && refusal;
    const answer = url.endsWith("/preview") ? { subset: { preview: candidate.preview, previewHash: "c", subsetHash: "d", playerTypes: data } }
      : url.endsWith("/approve") ? (rejected ? { error: refusal } : { candidate: { ...candidate, status: "imported" } })
        : url.endsWith("/session") ? { candidate, playerTypes: data } : { candidates: [] };
    return { ok: !rejected, status: rejected ? 409 : 200, json: async () => answer };
  });
  await openGpexeCandidate("session", renderTrainingLoad);
  return { gx, posts, questions };
}

test("RTP is optional, can be ignored, restored or reset, and only an accepted hint carries proof in one approval", async t => {
  const { posts, questions } = await recordedReview(t);
  assert.equal(player("type").value, "");
  assert.equal(player("type").querySelector('[value="inactive"]'), null);
  assert.match(find(".gpexe-player-suggestion").textContent, /Distance 2.1 km · team median 5.8 km/);
  assert.match(find(".gpexe-player-why").textContent, /total distance/);
  await run(find('[data-filter="no_data"]'));
  assert.match(find('[data-filter="all"]').textContent, /1 RTP suggestion/);
  await run(find('[data-filter="all"]'));
  assert.equal(document.body.innerHTML.includes(proof), false);
  await run(player("ignore"));
  assert.equal(document.activeElement.dataset.action, "training-load-gpexe-player-undo");
  await run(player("undo"));
  await run(player("use"));
  assert.equal(player("type").value, "rtp_session");
  await run(player("reset"));
  assert.equal(player("type").value, "");
  await run(player("use"));
  assert.equal(posts.length, 0);
  await approve();
  assert.match(questions[0], /Ana Example · RTP/);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].athleteTypes, [{ athleteId: gpsId, activityTypeKey: "rtp_session", proof }]);
  assert.equal(player("type"), null);
});

test("HMLD uses metres in both comparisons and the explanation names the metric", async t => {
  const { gx } = await recordedReview(t);
  Object.assign(gx.detail.playerTypes.suggestions[0], { metric: "hmld", value: 183, median: 615 });
  renderTrainingLoad();
  assert.match(find(".gpexe-player-suggestion").textContent, /HMLD 183 m · team median 615 m/);
  assert.match(find(".gpexe-player-why").textContent, /high metabolic load distance \(HMLD\)/);
  await run(player("use"));
  gx.detail.playerTypes.suggestions[0].proof = "c".repeat(64);
  assert.deepEqual(stagedPlayerTypes(gx), []);
});

test("Acc and Dec comparisons show counts, never distances", async t => {
  const { gx } = await recordedReview(t);
  for (const [metric, label] of [["acc_dec", "Acc + Dec"], ["acc", "Acc"], ["dec", "Dec"]]) {
    Object.assign(gx.detail.playerTypes.suggestions[0], { metric, value: 13, median: 38.5 });
    renderTrainingLoad();
    assert.equal(find(".gpexe-player-suggestion span").textContent, label + " 13 · team median 38.5");
    assert.ok(find(".gpexe-player-why").textContent.includes("(" + label + ")"));
  }
});

test("Manual choice survives a matching team choice and is removed on Leave out", async t => {
  const { gx, posts } = await recordedReview(t);
  const change = async key => {
    const control = find("[data-gpexe-session-type]");
    control.value = key;
    await run(control);
  };
  player("type").value = "rtp_session";
  await run(player("type"));
  await change("rtp_session");
  assert.deepEqual(stagedPlayerTypes(gx), []);
  await change("training_session");
  assert.deepEqual(stagedPlayerTypes(gx), [{ athleteId: gpsId, activityTypeKey: "rtp_session" }]);
  const box = () => find('[data-action="training-load-gpexe-leave-out"]');
  box().checked = true;
  await run(box());
  assert.equal(player("type"), null);
  box().checked = false;
  await run(box());
  assert.equal(player("type").value, "");
  await approve();
  assert.equal(Object.hasOwn(posts.at(-1), "athleteTypes"), false);
});

test("Neither match type offers RTP suggestions, but a manual selection is permitted", async t => {
  const { posts } = await recordedReview(t, { team: "friendly_match" });
  assert.equal(player("use"), null);
  const control = find("[data-gpexe-session-type]");
  control.value = "match";
  await run(control);
  assert.equal(player("use"), null);
  const again = find("[data-gpexe-session-type]");
  again.value = "training_session";
  await run(again);
  assert.equal(player("use"), null);
  player("type").value = "rtp_session";
  await run(player("type"));
  await approve();
  assert.deepEqual(posts.at(-1).athleteTypes, [{ athleteId: gpsId, activityTypeKey: "rtp_session" }]);
  assert.equal(posts.at(-1).subsetHash, "d");
});

test("Show an existing exception instead of a misleading team default", async t => {
  const { gx } = await recordedReview(t);
  gx.detail.playerTypes.existing = { [gpsId]: "rtp_session" };
  renderTrainingLoad();
  assert.match(find(".gpexe-player-type").textContent, /RTP[\s\S]*Existing type kept/);
  assert.equal(player("type"), null);
  assert.equal(player("use"), null);
});

test("Changing the cohort names the cleared RTP, even when the remaining review has no hint", async t => {
  const { gx } = await recordedReview(t);
  await run(player("use"));
  setGpexeLeaveOut("102", true);
  renderTrainingLoad();
  assert.match(document.body.textContent, /RTP reset · Check Ana Example/);
  assert.deepEqual(stagedPlayerTypes(gx), []);
});

for (const status of [200, 403]) {
  test("A fresh subset without rights cannot restore the full injury hint after Leave out, " + status, async t => {
    const { gx } = await recordedReview(t);
    const d = gx.detail;
    d.reasonHints = { items: [{}] };
    setGpexeLeaveOut("102", true);
    t.mock.method(globalThis, "fetch", async () => ({ status, ok: status === 200,
      json: async () => ({ subset: { preview: d.candidate.preview, subsetHash: "s" } }) }));
    await reviewGpexeSubset(["102"], renderTrainingLoad);
    setGpexeLeaveOut("102", false);
    renderTrainingLoad();
    assert.equal(player("use"), null);
    assert.equal(d.reasonHints, null);
    assert.equal(d.playerTypes, null);
  });
}

test("Rechecking a stale suggestion preserves another player's eligible manual choice", async t => {
  const { gx } = await recordedReview(t, { refusal: "athlete_type_changed" });
  const d = gx.detail;
  d.candidate.preview.athletes.push({ ...d.candidate.preview.athletes[0], athleteId, gpexeAthleteId: "102" });
  d.playerTypes.eligibleIds.push(athleteId);
  await run(player("use"));
  const manual = { athleteId, activityTypeKey: "match" };
  d.playerChoices.set(athleteId, manual);
  d.playerTypes.suggestions = [];
  await approve();
  assert.deepEqual(stagedPlayerTypes(gx), [manual]);
});

test("No player controls without eligibility or approval rights", async t => {
  const { gx } = await recordedReview(t, { authorized: false });
  assert.equal(player("type"), null);
  gx.detail.playerTypes = { eligibleIds: [gpsId] };
  gx.status.viewer.canApprove = false;
  renderTrainingLoad();
  assert.equal(player("type"), null);
});

for (const refusal of ["athlete_type_changed", "athlete_type_forbidden"]) {
  test(refusal + " clears the choice, explains the refusal and never retries the import", async t => {
    const { posts } = await recordedReview(t, { refusal });
    await run(player("use"));
    await approve();
    assert.equal(posts.length, 1);
    assert.equal(player("type")?.value || "", "");
    assert.match(document.body.textContent, /Nothing imported\..*individual session types/);
  });
}
