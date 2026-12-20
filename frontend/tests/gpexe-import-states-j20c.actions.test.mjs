// J20-C part b (docs/ai/j20-session-review-contract.md section 5.2): the attendance states chosen on the Session review's rows,
// saved right after a confirmed import through POST …/approvals/:approvalId/states. Driven through handleTrainingLoadAction with a
// fake fetch, like the other Imports suites.
import { test } from "node:test";
import assert from "node:assert/strict";

let confirmAnswer = true;
let confirmAsked = [];
globalThis.document = {
  querySelector: () => null,
  querySelectorAll: () => [],
  body: { classList: { contains: () => false } },
};
globalThis.window = { confirm: (q) => { confirmAsked.push(q); return confirmAnswer; }, matchMedia: () => ({ matches: false }) };
const store = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};

let fetchCalls;
let responder;
globalThis.fetch = async (url, options = {}) => {
  const call = { url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : undefined };
  fetchCalls.push(call);
  const result = await responder(call);
  if (result.throws) throw new TypeError("network");
  return { ok: result.status < 300, status: result.status, statusText: "", json: async () => { if (result.body === undefined) throw new Error("no json"); return result.body; } };
};

const { handleTrainingLoadAction } = await import("../training-load-actions.js");
const { renderTrainingLoadCoachHtml } = await import("../training-load-view.js");
const { emptyTrainingLoadState, state } = await import("../state.js");
const { clearAllViewCache } = await import("../view-cache.js");
const { setGpexePollDelayForTests } = await import("../gpexe-import-data.js");
const { setImportStatesBoundForTests } = await import("../gpexe-import-states-data.js");

setGpexePollDelayForTests(() => Promise.resolve());

const TEAM_A = "aaaaaaaa-0000-4000-8000-000000000001";
const HASH = "a".repeat(64);
const APPROVAL = "abababab-0000-4000-8000-000000000001";
const ACTIVITY = "acacacac-0000-4000-8000-000000000001";
const A1 = "a1a1a1a1-0000-4000-8000-000000000001";
const A2 = "a2a2a2a2-0000-4000-8000-000000000002";
const A3 = "a3a3a3a3-0000-4000-8000-000000000003";
const NOREC1 = "b1b1b1b1-0000-4000-8000-000000000001";
const NOREC2 = "b2b2b2b2-0000-4000-8000-000000000002";
const ATHLETES = [["101", A1, "Ana Example"], ["102", A2, "Bea Example"], ["103", A3, "Cy Example"]];
const NAMES = { [NOREC1]: "Dee <b>Example</b>", [NOREC2]: "Eve Example" };
const REASONS = [{ key: "illness", label: "Illness" }, { key: "other", label: "Other <x>" }];
const ORG = {
  teams: [{ id: TEAM_A, name: "First Team", club_name: "Club" }],
  clubs: [],
  athletes: [...ATHLETES.map(([, id, name]) => ({ id, name, memberships: [{ teamId: TEAM_A, membershipType: "team", status: "active" }] })),
    ...Object.entries(NAMES).map(([id, name]) => ({ id, name, memberships: [{ teamId: TEAM_A, membershipType: "team", status: "active" }] }))],
};

const render = () => {};
function resetState() {
  clearAllViewCache();
  state.currentUser = { id: "coach-1", activeWorkspace: { type: "team", scopeId: TEAM_A } };
  state.trainingLoad = emptyTrainingLoadState();
  fetchCalls = [];
  confirmAsked = [];
  confirmAnswer = true;
}
function status({ canApprove = true } = {}) {
  return { settings: { gpexeTeamId: "980" }, importSwitch: { enabled: true, message: "" }, lastCheck: null,
    viewer: { canApprove, approvalBasis: canApprove ? "team_grant" : null, isPlatformAdmin: false }, approvalAvailable: true };
}
function row(overrides = {}) {
  return {
    id: "cand-1", gpexeTeamSessionId: "9977001", label: "FULL TRAINING 05.10.", sessionStartedAt: "2026-10-05T16:08:12Z",
    status: "pending", previewStatus: "ready", previewHash: HASH, counts: { created: 3, athletesNotImported: 0 }, changesToImported: 0,
    firstSeenAt: "2026-10-05T18:00:00Z", lastSeenAt: "2026-10-06T18:00:00Z", importedAt: null, supersededByCandidateId: null, supersededByCheckId: null,
    snapshot: { available: true, expiresAt: "2026-11-05T00:00:00Z" }, approvalBlockers: [], blockedCode: null, blockedSourceCode: null, sessionType: "FULL TRAINING", reasons: [], ...overrides,
  };
}
function athleteEntry([gid, aid]) {
  return { gpexeAthleteId: gid, athleteId: aid, participation: { status: "recorded_by_gpexe" }, gps: { status: "measured", reason: null }, notImported: null, blocksSession: false,
    results: [{ externalId: `athlete_session:${gid}:full`, level: "full", drillIndex: null, outcome: "created", values: [{ metricDefinitionId: "def-distance", variableScope: "system", label: "Distance", unit: "m", value: "3000", sourceMetricKey: "athlete_session.total_distance", sourceValue: "3000", sourceUnit: "m", previous: null, change: "new" }] }], skippedValues: [] };
}
function previewOf(leftOut = []) {
  return { version: 3, status: "ready", blocked: null, counts: { created: 3, changesToImported: 0 }, changesToImported: [],
    athletes: ATHLETES.map((a) => (leftOut.includes(a[0]) ? { ...athleteEntry(a), notImported: { code: "left_out_by_coach", message: "" }, results: [] } : athleteEntry(a))),
    teamAthletesWithoutGpexeRecord: [{ athleteId: NOREC1 }, { athleteId: NOREC2 }], anomalies: [] };
}
let approvalRecord = null;
function detailOf(c) {
  const names = { ...Object.fromEntries(ATHLETES.map(([, aid, name]) => [aid, { name }])), ...Object.fromEntries(Object.entries(NAMES).map(([id, name]) => [id, { name }])) };
  return { ...c, athletes: names, approval: approvalRecord, preview: previewOf(approvalRecord?.excludedAthleteIds || []), helperValues: {} };
}
const approvalView = (ids = []) => ({ id: APPROVAL, candidateId: "cand-1", excludedAthleteIds: ids, subsetHash: null, import: { eventId: "ev-1", activityId: ACTIVITY, counts: {} } });
const imported = (ids = []) => ({ status: 200, body: { outcome: "imported", commitConfirmation: "confirmed", approval: { id: APPROVAL, excludedAthleteIds: ids }, import: { activityId: ACTIVITY, counts: { results: 3, values: 3 } } } });

function server({ canApprove = true, candidate = row(), onApprove, onStates, roster, onSubset, rosterFail, rosterRows, canDecideRoster = true, preview, attendanceSuggestions } = {}) {
  return async (call) => {
    if (call.url === "/api/organization") return { status: 200, body: ORG };
    if (call.url === `/api/training-activity/${ACTIVITY}/roster`) {
      if (rosterFail && rosterFail()) return { status: 503, body: { error: "database_busy" } };
      return { status: 200, body: { viewer: { canDecideRoster }, athletes: rosterRows ?? (roster || [NOREC1, NOREC2, A1, A2, A3]).map((id) => ({ athleteId: id, group: [A1, A2, A3].includes(id) ? "done" : "needs_state" })) } };
    }
    const m = call.url.match(/^\/api\/training-load\/gpexe\/teams\/([^/]+)(\/.*)$/);
    if (!m) return { status: 404, body: { error: "notFound" } };
    const [, , rest] = m;
    if (rest === "/status") return { status: 200, body: status({ canApprove }) };
    if (rest === "/source-athletes") return { status: 200, body: { athletes: [], units: {}, lastSeenRule: "" } };
    if (rest === "/athlete-links" && call.method === "GET") return { status: 200, body: { links: [] } };
    if (rest === "/candidates") return { status: 200, body: { candidates: [candidate] } };
    if (rest === `/approvals/${APPROVAL}/states`) return onStates(call);
    if (rest === `/approvals/${APPROVAL}`) return { status: 200, body: { approval: approvalView() } };
    const sub = rest.match(/^\/candidates\/([^/]+)\/preview$/);
    if (sub) return onSubset(call);
    const approve = rest.match(/^\/candidates\/([^/]+)\/approve$/);
    if (approve) return onApprove(call);
    const detail = rest.match(/^\/candidates\/([^/?]+)$/);
    if (detail) return { status: 200, body: { candidate: { ...detailOf(candidate), ...(preview ? { preview } : {}) }, participationReasons: REASONS, attendanceSuggestions } };
    return { status: 404, body: { error: "notFound" } };
  };
}

async function act(action, dataset = {}, extra = {}) {
  await handleTrainingLoadAction({ dataset: { action, ...dataset }, ...extra }, { renderTrainingLoad: render });
}
const html = () => renderTrainingLoadCoachHtml();
const gx = () => state.trainingLoad.gpexe;
const choose = (athleteId, value) => act("training-load-gpexe-state", { athleteId }, { value });
const choosers = (page = html()) => [...page.matchAll(/data-action="training-load-gpexe-state" data-athlete-id="([^"]+)"/g)].map((m) => m[1]);
const statesCalls = () => fetchCalls.filter((c) => c.url.endsWith("/states"));
const okStates = (call) => ({ status: 200, body: { decisions: call.body.athletes.map((a) => ({ athleteId: a.athleteId })) } });
async function openReview(opts = {}) {
  resetState();
  store.clear();
  approvalRecord = null;
  responder = server({ onApprove: async () => imported(), onStates: async (call) => okStates(call), ...opts });
  await act("training-load-section", { section: "imports" });
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const priorReview = {
  rosterRows: [NOREC1, NOREC2].map(athleteId => ({ athleteId, group: "needs_state", state: "unknown", attendanceRevision: [] })),
  attendanceSuggestions: [NOREC1, NOREC2].map((athleteId, i) => ({ athleteId, reasonKey: "illness", proof: (i ? "c" : "b").repeat(64) })),
};
test("a link refresh replaces prior reasons and retains the review's reason catalog", async () => {
  await openReview();
  const fallback = responder;
  responder = call => call.url.endsWith("/cand-1/preview")
    ? { status: 200, body: { candidate: detailOf(row({ previewHash: "a".repeat(64) })), attendanceSuggestions: priorReview.attendanceSuggestions } }
    : fallback(call);
  await act("training-load-gpexe-review-update");
  assert.match(html(), /Apply 2 reasons/);
  await act("training-load-gpexe-prior-apply");
  await act("training-load-gpexe-review-filter", { filter: "no_data" });
  assert.match(html(), /did_not_participate:illness" selected/);
});

for (const status of [200, 403, 503]) test(`a link refresh hides stale reasons while pending and after ${status} without new history`, async () => {
  await openReview(priorReview);
  await act("training-load-gpexe-prior-apply");
  await choose(NOREC2, "participated_no_values");
  await act("training-load-gpexe-review-filter", { filter: "no_data" });
  assert.match(html(), /did_not_participate:illness" selected/);
  const fallback = responder;
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  responder = call => call.url.endsWith("/cand-1/preview") ? delayed : fallback(call);
  const refreshing = act("training-load-gpexe-review-update");
  await flush();
  assert.equal(gx().detail.updating, true);
  assert.doesNotMatch(html(), /Suggested reasons|did_not_participate:illness" selected/);
  release({ status, body: status === 200 ? { candidate: detailOf(row()) } : { error: "refused" } });
  await refreshing;
  assert.doesNotMatch(html(), /Suggested reasons|did_not_participate:illness" selected/);
  assert.equal(gx().detail.states.choices[NOREC1], undefined);
  assert.equal(gx().detail.states.choices[NOREC2].kind, "participated_no_values");
});

test("closing and reopening the same session ignores an older response with private reasons", async () => {
  await openReview();
  await act("training-load-gpexe-close");
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  let notify;
  const requested = new Promise(resolve => { notify = resolve; });
  const old = server(priorReview);
  responder = async call => {
    if (call.url.endsWith("/candidates/cand-1")) { notify(); await delayed; }
    return old(call);
  };
  const opening = act("training-load-gpexe-open", { candidateId: "cand-1" });
  await requested;
  await act("training-load-gpexe-close");
  responder = server();
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  assert.equal(gx().detail.reasonHints.items, undefined);
  release();
  await opening;
  assert.equal(gx().detail.reasonHints.items, undefined);
  assert.doesNotMatch(html(), /Suggested reasons/);
});

test("a pending approval never restores a previous reason after losing history access", async () => {
  await openReview({ ...priorReview, onApprove: async () => ({ throws: true }) });
  await act("training-load-gpexe-prior-apply");
  await act("training-load-gpexe-approve");
  assert.match([...store.values()].join(""), /prior1/);
  resetState();
  responder = server({ rosterRows: priorReview.rosterRows, onApprove: async () => imported(), onStates: async call => okStates(call) });
  await act("training-load-section", { section: "imports" });
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  await act("training-load-gpexe-review-filter", { filter: "no_data" });
  assert.doesNotMatch(html(), /Suggested reasons|did_not_participate:illness" selected/);
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(statesCalls().length, 1);
  assert.equal(statesCalls()[0].body.reasonKey, null);
  assert.equal(statesCalls()[0].body.suggestionProofs, undefined);
});

test("a new detail after refusal removes previous suggestions if no longer authorized", async () => {
  await openReview({ ...priorReview, onApprove: async () => {
    responder = server();
    return { status: 409, body: { error: "not_approvable" } };
  }});
  await act("training-load-gpexe-prior-apply");
  await act("training-load-gpexe-approve");
  await flush();
  assert.doesNotMatch(html(), /Suggested reasons|did_not_participate:illness" selected/);
  assert.equal(statesCalls().length, 0);
});

test("a damaged prior receipt is not replayed as an ordinary absence", async () => {
  await openReview({ ...priorReview, onStates: async () => ({ throws: true }) });
  await act("training-load-gpexe-prior-apply");
  await act("training-load-gpexe-approve");
  await flush();
  const [key, raw] = [...store.entries()].find(([,value]) => value.includes("prior1"));
  const data = JSON.parse(raw);
  delete data.groups["did_not_participate|illness|prior1"].body.suggestionProofs;
  store.set(key, JSON.stringify(data));
  resetState();
  approvalRecord = approvalView();
  responder = server({ candidate: row({ status: "imported" }), onStates: async call => okStates(call) });
  await act("training-load-section", { section: "imports" });
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  assert.match(html(), /can&#039;t be checked from here/);
  await act("training-load-gpexe-states-check");
  assert.equal(statesCalls().length, 0);
});

test("a stale refusal counts only sent players, excluding a row already settled meanwhile", async () => {
  await openReview({ ...priorReview, rosterRows: [priorReview.rosterRows[0], { athleteId: NOREC2, group: "done" }],
    onStates: async () => ({ status: 409, body: { error: "suggestion_changed" } }) });
  await act("training-load-gpexe-prior-apply");
  await act("training-load-gpexe-approve");
  await flush();
  assert.match(html(), /1 athlete skipped/);
  assert.match(html(), /Check 1 unsaved status in Roster/);
});

test("previous reasons are only suggestions, including when the coach skips Apply", async () => {
  await openReview(priorReview);
  assert.match(html(), /Apply 2 reasons/);
  assert.match(html(), /2 absent · no reason/);
  assert.doesNotMatch(html(), /Dee <b>Example/);
  await act("training-load-gpexe-approve");
  await flush();
  assert.match(confirmAsked[0], /2 suggestions will be skipped/);
  assert.equal(statesCalls().length, 1);
  const { reasonKey, automaticAbsence, suggestionProofs } = statesCalls()[0].body;
  assert.equal(reasonKey, null);
  assert.equal(automaticAbsence, true);
  assert.equal(suggestionProofs, undefined);
});

test("manual overrides outlive undo and don't acquire another player's proof", async () => {
  await openReview(priorReview);
  await act("training-load-gpexe-prior-apply");
  await choose(NOREC1, "participated_no_values");
  assert.doesNotMatch([...store.values()].join(""), /illness|proof/);
  await act("training-load-gpexe-prior-undo");
  assert.match(html(), /Apply 1 reason/);
  assert.match(html(), /1 absent · no reason · 1 participated/);
  await act("training-load-gpexe-prior-apply");
  confirmAnswer = false;
  await act("training-load-gpexe-approve");
  assert.equal(statesCalls().length, 0);
  assert.match(confirmAsked[0], /Eve Example · Illness/);
  assert.doesNotMatch(confirmAsked[0], /Dee|will be skipped/);
  confirmAnswer = true;
  await act("training-load-gpexe-approve");
  await flush();
  const calls = statesCalls().map(c => c.body);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.find(c => c.reasonKey === "illness").suggestionProofs, { [NOREC2]: "c".repeat(64) });
  assert.equal(calls.find(c => c.kind === "participated_no_values").suggestionProofs, undefined);
});

test("a lost reply replays only the confirmed group and identical proofs", async () => {
  let n = 0;
  await openReview({ ...priorReview, onStates: async call => ++n === 1 ? { throws: true } : okStates(call) });
  await act("training-load-gpexe-prior-apply");
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(statesCalls().length, 1);
  assert.deepEqual(statesCalls()[0].body.suggestionProofs, { [NOREC1]: "b".repeat(64), [NOREC2]: "c".repeat(64) });
  await act("training-load-gpexe-states-check");
  assert.deepEqual(statesCalls()[1].body, statesCalls()[0].body);
  assert.match(html(), /2 attendance states saved/);
});

test("changed proof stays unsaved and is never retried as an automatic or manual absence", async () => {
  await openReview({ ...priorReview, onStates: async () => ({ status: 409, body: { error: "suggestion_changed" } }) });
  await act("training-load-gpexe-prior-apply");
  await act("training-load-gpexe-approve");
  await flush();
  assert.match(html(), /Earlier attendance changed. Check 2 unsaved statuses in Roster/);
  assert.equal(statesCalls().length, 1);
  assert.doesNotMatch(html(), /Save them again/);
});

test("1. the chooser sits on the rows without a GPEXE record (with the reasons, escaped) and only for a viewer who may approve; nothing is sent before the import", async () => {
  await openReview();
  assert.deepEqual(choosers().sort(), [NOREC1, NOREC2].sort());
  const page = html();
  assert.match(page, /Participated · no device data/);
  assert.match(page, /Did not participate · Illness/);
  assert.match(page, /Did not participate · Other &lt;x&gt;/);
  assert.doesNotMatch(page, /Other <x>/);
  assert.match(page, /aria-label="Attendance for Dee &lt;b&gt;Example&lt;\/b&gt;"/);
  await choose(NOREC1, "participated_no_values");
  assert.equal(statesCalls().length, 0);
  assert.match(page, /data-filter="needs"[^>]*aria-pressed="false">Needs you <span class="gpexe-chip-count">0<\/span>/);
  assert.match(page, /data-filter="no_data"[^>]*aria-pressed="true">No GPS <span class="gpexe-chip-count">2<\/span>/);
  await openReview({ canApprove: false });
  assert.deepEqual(choosers(), []);
  assert.match(html(), /data-filter="needs"[^>]*>Needs you <span class="gpexe-chip-count">0<\/span>/);
});

test("2. a choice is kept in the browser (ids, kinds and reasons only); the button and the question name the states; the keys exist before the approval is sent", async () => {
  await openReview({ onApprove: async () => {
    const saved = JSON.parse([...store.values()][0]);
    assert.equal(Object.keys(saved.groups).length, 2, "one key per kind + reason, made before the approval");
    return imported();
  } });
  await choose(NOREC1, "participated_no_values");
  await choose(NOREC2, "did_not_participate:illness");
  const saved = [...store.values()][0];
  assert.doesNotMatch(saved, /Example/, "no name is kept");
  assert.match(html(), /After the import, OptiMove also saves 2 attendance states\./);
  await act("training-load-gpexe-approve");
  assert.match(confirmAsked[0], /Then it saves 2 attendance states\./);
});

test("3. after the confirmed import: the roster is read, then one request per group with its own key; the result says how many were saved", async () => {
  await openReview();
  await choose(NOREC1, "participated_no_values");
  await choose(NOREC2, "did_not_participate:illness");
  await act("training-load-gpexe-approve");
  await flush();
  const calls = statesCalls();
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].body.requestKey, calls[1].body.requestKey);
  const byKind = Object.fromEntries(calls.map((c) => [c.body.kind, c.body]));
  assert.deepEqual(byKind.participated_no_values.athletes, [{ athleteId: NOREC1, expectedDecisionId: null }]);
  assert.equal(byKind.participated_no_values.reasonKey, undefined);
  assert.deepEqual(byKind.did_not_participate.athletes, [{ athleteId: NOREC2, expectedDecisionId: null }]);
  assert.equal(byKind.did_not_participate.reasonKey, "illness");
  const rosterRead = fetchCalls.findIndex((c) => c.url.endsWith("/roster"));
  assert.ok(rosterRead >= 0 && rosterRead < fetchCalls.indexOf(calls[0]), "the roster is read first");
  assert.match(html(), /2 attendance states saved\./);
});

test("untouched players default only after approval, skipping decisions, late data, flagged or unreadable rows", async () => {
  for (const protectedFields of [
    { group: "done", state: "participated_no_values" }, { attendanceRevision: ["kept"] }, { flags: ["decisions_disagree"] },
    { values: [{ value: 1 }] }, { sourceReason: "record_unusable" }, { attendanceRevision: undefined }, { state: null },
  ]) {
    const undecided = { state: "unknown", group: "needs_state", attendanceRevision: [] };
    await openReview({ rosterRows: [{ ...undecided, athleteId: NOREC1 }, { ...undecided, athleteId: NOREC2, ...protectedFields }] });
    confirmAnswer = false;
    await act("training-load-gpexe-approve");
    assert.equal(statesCalls().length, 0);
    confirmAnswer = true;
    await act("training-load-gpexe-approve");
    await flush();
    assert.equal(statesCalls().length, 1);
    const { athletes, kind, reasonKey } = statesCalls()[0].body;
    assert.deepEqual(athletes, [{ athleteId: NOREC1, expectedDecisionId: null }]);
    assert.equal(kind, "did_not_participate");
    assert.equal(reasonKey, null);
  }
});

test("reasonless absence survives reopening and sends explicit null after import", async () => {
  await openReview();
  assert.match(html(), /value="did_not_participate:" selected>Did not participate<\/option>/);
  await choose(NOREC1, "did_not_participate:");
  await act("training-load-gpexe-close");
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  await act("training-load-gpexe-review-filter", { filter: "no_data" });
  assert.match(html(), /value="did_not_participate:" selected/);
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(statesCalls().length, 1);
  assert.equal(statesCalls()[0].body.kind, "did_not_participate");
  assert.equal(statesCalls()[0].body.reasonKey, null);
});

test("4. an athlete who got a state in the Roster tab meanwhile is not sent (never overwritten) and is named as kept", async () => {
  await openReview({ roster: [NOREC2] });
  await choose(NOREC1, "participated_no_values");
  await choose(NOREC2, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.deepEqual(statesCalls()[0].body.athletes, [{ athleteId: NOREC2, expectedDecisionId: null }]);
  assert.match(html(), /1 athlete skipped\. Check attendance in Roster\./);
});

test("5. a lost states answer: never 'not saved'; Check the result repeats exactly the same request with the same key", async () => {
  let n = 0;
  await openReview({ onStates: async (call) => (++n === 1 ? { throws: true } : okStates(call)) });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.match(html(), /We can&#039;t tell yet whether 1 attendance state was saved\. The import itself is done\./);
  assert.doesNotMatch(html(), /not saved:/);
  await act("training-load-gpexe-states-check");
  const calls = statesCalls();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].body, calls[0].body);
  assert.match(html(), /1 attendance state saved\./);
});

test("6. a refusal the server answered (the attendance changed): not saved; Save them again reads the roster again and sends with the same key", async () => {
  let n = 0;
  await openReview({ onStates: async (call) => (++n === 1 ? { status: 409, body: { error: "bulk_conflict", message: "", failed: [] } } : okStates(call)) });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.match(html(), /1 attendance state was not saved: the attendance changed meanwhile\. Nothing was written; the import is done\./);
  const rosterReads = () => fetchCalls.filter((c) => c.url.endsWith("/roster")).length;
  const before = rosterReads();
  await act("training-load-gpexe-states-again");
  // The states' own read before the send, and 6b-C2's read of who may get an estimate once the states settled.
  assert.equal(rosterReads(), before + 2);
  const calls = statesCalls();
  assert.equal(calls[1].body.requestKey, calls[0].body.requestKey, "a refused request wrote nothing: its key stays");
  assert.match(html(), /1 attendance state saved\./);
});

test("7. after the window (or an undo): not saved with the import, set them in the Roster tab; no retry is offered", async () => {
  await openReview({ onStates: async () => ({ status: 409, body: { error: "import_states_window_closed", message: "" } }) });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  const page = html();
  assert.match(page, /1 attendance state was not saved with the import\. Set it in the session&#039;s Roster tab\./);
  assert.doesNotMatch(page, /training-load-gpexe-states-again|training-load-gpexe-states-check/);
});

test("8. an import whose answer was lost: no state is sent until Check the result confirms the import; then they follow with the recorded approval", async () => {
  let candidateNow = row();
  await openReview({ onApprove: async () => ({ status: 503, body: { error: "import_outcome_unknown", verify: { approvalId: APPROVAL, candidateId: "cand-1" } } }) });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(statesCalls().length, 0);
  approvalRecord = approvalView();
  candidateNow = { ...row(), status: "imported" };
  responder = server({ candidate: candidateNow, onStates: async (call) => okStates(call) });
  await act("training-load-gpexe-verify");
  await flush();
  assert.equal(statesCalls().length, 1);
  assert.ok(statesCalls()[0].url.includes(`/approvals/${APPROVAL}/states`));
});

test("9. a reload: the choice and its key survive; a reopened imported session shows the states not saved yet with Save them", async () => {
  await openReview({ onApprove: async () => ({ status: 200, body: { outcome: "imported", approval: { id: APPROVAL }, import: { counts: {} } } }) });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(statesCalls().length, 0, "no activity in the answer: nothing sent");
  const kept = [...store.entries()];
  // A reload: new state, the same browser storage.
  resetState();
  for (const [k, v] of kept) store.set(k, v);
  approvalRecord = approvalView();
  responder = server({ candidate: { ...row(), status: "imported" }, onStates: async (call) => okStates(call) });
  await act("training-load-section", { section: "imports" });
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  assert.match(html(), /2 attendance states are not saved yet\./);
  await act("training-load-gpexe-states-again");
  assert.equal(statesCalls().length, 1);
  assert.equal(statesCalls()[0].body.requestKey, JSON.parse(kept[0][1]).groups["participated_no_values|"].requestKey);
});

test("10. a ticked Leave out row gets a chooser too (the left-out athlete may get a state); untick removes it", async () => {
  await openReview();
  await act("training-load-gpexe-leave-out", { gpexeAthleteId: "102" }, { checked: true });
  assert.ok(choosers().includes(A2));
  await act("training-load-gpexe-leave-out", { gpexeAthleteId: "102" }, { checked: false });
  assert.ok(!choosers().includes(A2));
});

test("11. (F1) a failed roster read: nothing is sent, the text says so (never 'can't tell'), and Save them reads the roster again and sends", async () => {
  let r = 0;
  await openReview({ rosterFail: () => ++r === 1 });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(statesCalls().length, 0);
  assert.match(html(), /2 attendance states are not saved yet\. The session(?:&#039;)s roster could not be read; nothing was sent\./);
  assert.doesNotMatch(html(), /can&#039;t tell/);
  await act("training-load-gpexe-states-again");
  assert.equal(statesCalls().length, 1);
  assert.match(html(), /1 attendance state saved\./);
});

test("12. (F2) a reload while a states request is in flight: never 'not saved'; Check the result sends the same body and key", async () => {
  let first = true;
  setImportStatesBoundForTests(300);
  await openReview({ onStates: () => (first ? new Promise(() => {}) : null) });
  await choose(NOREC1, "participated_no_values");
  const pending = act("training-load-gpexe-approve");
  for (let i = 0; i < 5; i += 1) await flush();
  assert.equal(statesCalls().length, 1, "the request is in flight");
  const kept = [...store.entries()];
  first = false;
  resetState();
  store.clear();
  for (const [k, v] of kept) store.set(k, v);
  approvalRecord = approvalView();
  responder = server({ candidate: { ...row(), status: "imported" }, onStates: async (call) => okStates(call) });
  await act("training-load-section", { section: "imports" });
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  assert.doesNotMatch(html(), /not saved/);
  assert.match(html(), /We can&#039;t tell yet whether 1 attendance state was saved/);
  await act("training-load-gpexe-states-check");
  const calls = statesCalls();
  assert.equal(calls.length, 1, "after the reset only the resend is counted");
  assert.deepEqual(calls[0].body, JSON.parse(kept[0][1]).groups["participated_no_values|"].body);
  setImportStatesBoundForTests(null);
  void pending;
});

test("13. (F3) an unknown send, then a refusal the server gives before its replay check (404, 403): never 'not saved', no body rebuilt, the Roster tab named", async () => {
  for (const refusal of [{ status: 404, body: { error: "notFound" } }, { status: 403, body: { error: "not_a_team_coach", message: "" } }]) {
    let n = 0;
    await openReview({ onStates: async () => (++n === 1 ? { throws: true } : refusal) });
    await choose(NOREC1, "participated_no_values");
    await act("training-load-gpexe-approve");
    await flush();
    await act("training-load-gpexe-states-check");
    const page = html();
    assert.doesNotMatch(page, /not saved/, refusal.body.error);
    assert.match(page, /it can&#039;t be checked from here\. Look at the session&#039;s Roster tab\./);
    assert.doesNotMatch(page, /training-load-gpexe-states-again/);
    const calls = statesCalls();
    assert.deepEqual(calls[1].body, calls[0].body, "the same body: never rebuilt for a key that may be saved");
  }
});

test("14. (F4) a choice on a Leave out row that was unticked before the import is neither sent nor counted", async () => {
  await openReview({ rosterRows: [NOREC1, NOREC2, A2].map(athleteId => ({ athleteId, group: "needs_state", state: "unknown", attendanceRevision: [] })) });
  await act("training-load-gpexe-leave-out", { gpexeAthleteId: "102" }, { checked: true });
  await choose(A2, "participated_no_values");
  await act("training-load-gpexe-leave-out", { gpexeAthleteId: "102" }, { checked: false });
  await choose(NOREC1, "participated_no_values");
  assert.match(html(), /After the import, OptiMove also saves 2 attendance states\./);
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(statesCalls()[0].body.kind, "did_not_participate");
  assert.deepEqual(statesCalls().map(c => c.body.athletes), [
    [{ athleteId: NOREC2, expectedDecisionId: null }], [{ athleteId: NOREC1, expectedDecisionId: null }],
  ]);
  assert.doesNotMatch(html(), /athlete skipped/);
});

test("15. (F5) after a refusal that carries names and notes, the stored states hold no name, note or server message", async () => {
  await openReview({ onStates: async () => ({ status: 409, body: { error: "bulk_conflict", message: "Nothing was saved: some athletes changed.", failed: [{ athleteId: NOREC1, error: "decision_changed", current: { decision: { decidedBy: { name: "Coach Zed" }, note: "knee" } } }] } }) });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  const stored = [...store.values()].join(" ");
  assert.ok(stored.length > 0);
  assert.doesNotMatch(stored, /Coach Zed|knee|some athletes changed|Example/);
});

test("16. (F6) states chosen, then the session imported elsewhere (no keys were made): the reopened session says they were not saved", async () => {
  await openReview();
  await choose(NOREC1, "participated_no_values");
  const kept = [...store.entries()];
  resetState();
  for (const [k, v] of kept) store.set(k, v);
  approvalRecord = approvalView();
  responder = server({ candidate: { ...row(), status: "imported" }, onStates: async (call) => okStates(call) });
  await act("training-load-section", { section: "imports" });
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  assert.match(html(), /1 attendance state you chose was not saved with this import\. Set it in the session&#039;s Roster tab\./);
  assert.equal(statesCalls().length, 0);
});

test("17. (F7) a refusal that a retry cannot fix (unknown_reason, the import undone): no Save them again, a sentence per case", async () => {
  await openReview({ onStates: async () => ({ status: 400, body: { error: "unknown_reason", message: "" } }) });
  await choose(NOREC1, "did_not_participate:illness");
  await act("training-load-gpexe-approve");
  await flush();
  assert.doesNotMatch(html(), /training-load-gpexe-states-again/);
  assert.match(html(), /1 attendance state was not saved\. Nothing was written; set it in the session&#039;s Roster tab\./);
  await openReview({ onStates: async () => ({ status: 409, body: { error: "import_undone", message: "" } }) });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.match(html(), /The import was undone, so its attendance states were not saved\./);
});

test("18. (F8) once every state is saved the stored item is removed; a hung request ends as 'can't tell yet' at the client bound", async () => {
  await openReview();
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(store.size, 0);
  assert.match(html(), /1 attendance state saved\./);
  setImportStatesBoundForTests(5);
  const realFetch = globalThis.fetch;
  try {
    responder = null;
    await openReview({ onStates: () => new Promise(() => {}) });
    globalThis.fetch = ((orig) => async (url, options = {}) => {
      if (String(url).endsWith("/states")) {
        fetchCalls.push({ url, method: options.method, body: JSON.parse(options.body) });
        return new Promise((_, reject) => options.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
      }
      return orig(url, options);
    })(globalThis.fetch);
    await choose(NOREC1, "participated_no_values");
    await act("training-load-gpexe-approve");
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.match(html(), /We can&#039;t tell yet whether 1 attendance state was saved/);
  } finally {
    globalThis.fetch = realFetch;
    setImportStatesBoundForTests(null);
  }
});

test("19. (NEW-1) an import refused for certain frees the choices: the changed choice is what is sent; while keys exist the chooser is disabled", async () => {
  let n = 0;
  await openReview({ onApprove: async () => (++n === 1 ? { status: 409, body: { error: "preview_changed", message: "" } } : imported()) });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(statesCalls().length, 0);
  await choose(NOREC1, "did_not_participate:illness");
  assert.deepEqual(gx().detail.states.choices[NOREC1], { kind: "did_not_participate", reasonKey: "illness" }, "the change is taken");
  assert.deepEqual(gx().detail.states.groups, {}, "no keys after a certain refusal");
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(statesCalls().length, 1);
  assert.equal(statesCalls()[0].body.kind, "did_not_participate");
  assert.equal(statesCalls()[0].body.reasonKey, "illness");
  // An unknown import outcome keeps the keys: the chooser is disabled, a change is not taken.
  await openReview({ onApprove: async () => ({ status: 503, body: { error: "import_outcome_unknown" } }) });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.ok(Object.keys(gx().detail.states.groups).length > 0);
  assert.doesNotMatch(html(), /data-action="training-load-gpexe-state" data-athlete-id="[^"]+" aria-label="[^"]*" >/, "no enabled chooser");
  await choose(NOREC2, "participated_no_values");
  assert.equal(gx().detail.states.choices[NOREC2], undefined, "a change is not taken while keys exist");
});

test("20. after a certain refusal the next send is a first send again: a later refusal reads as not saved, never 'can't be checked'", async () => {
  let n = 0;
  await openReview({ onStates: async () => (++n === 1 ? { status: 409, body: { error: "bulk_conflict", message: "", failed: [] } } : { status: 403, body: { error: "not_a_team_coach", message: "" } }) });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  await act("training-load-gpexe-states-again");
  assert.match(html(), /not saved\. Nothing was written/);
  assert.doesNotMatch(html(), /can&#039;t be checked from here/);
});

test("21. already_imported (the import exists) keeps the keys: the reopened review offers Save them, with the same key", async () => {
  let key = null;
  await openReview({ onApprove: async () => {
    key = Object.values(gx().detail.states.groups).map(group => group.requestKey);
    approvalRecord = approvalView();
    responder = server({ candidate: { ...row(), status: "imported" }, onStates: async (call) => okStates(call) });
    return { status: 409, body: { error: "already_imported", message: "" } };
  } });
  await choose(NOREC1, "participated_no_values");
  await act("training-load-gpexe-approve");
  await flush();
  assert.ok(key, "keys were made at the confirm");
  assert.deepEqual(Object.values(gx().detail.states.groups).map((x) => x.requestKey), key, "kept, not dropped");
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  assert.match(html(), /data-action="training-load-gpexe-states-again">Save them</);
  await act("training-load-gpexe-states-again");
  assert.equal(statesCalls().length, 1);
  assert.equal(statesCalls()[0].body.requestKey, key[1]);
});

test("22. keys restored after a reload (no outcome in memory) lock the chooser: it is drawn disabled and a change is not taken", async () => {
  const k = "c0c0c0c0-0000-4000-8000-000000000001";
  resetState();
  store.clear();
  store.set(`optimove.gpexe.importStates.v1.coach-1.${TEAM_A}.cand-1`, JSON.stringify({ choices: { [NOREC1]: { kind: "participated_no_values" } },
    groups: { "participated_no_values|": { requestKey: k, status: "pending", athleteIds: [NOREC1] } } }));
  approvalRecord = null;
  responder = server({ onApprove: async () => imported(), onStates: async (call) => okStates(call) });
  await act("training-load-section", { section: "imports" });
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  await act("training-load-gpexe-review-filter", { filter: "all" });
  assert.match(html(), new RegExp(`data-athlete-id="${NOREC1}" aria-label="[^"]*" disabled`));
  await choose(NOREC1, "did_not_participate:illness");
  assert.equal(gx().detail.states.choices[NOREC1].kind, "participated_no_values");
});

test("23. the stored choices belong to the signed-in user: another user in the same tab starts empty and never sends them", async () => {
  await openReview();
  await choose(NOREC1, "participated_no_values");
  assert.equal(store.size, 1);
  assert.match([...store.keys()][0], /\.coach-1\./);
  const kept = [...store.entries()];
  resetState();
  for (const [k, v] of kept) store.set(k, v);
  state.currentUser = { id: "coach-2", activeWorkspace: { type: "team", scopeId: TEAM_A } };
  responder = server({ onApprove: async () => imported(), onStates: async (call) => okStates(call) });
  await act("training-load-section", { section: "imports" });
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  assert.deepEqual(gx().detail.states.choices, {});
  await act("training-load-gpexe-approve");
  await flush();
  assert.equal(statesCalls().length, 0);
});

test("24. a reason the loaded catalog does not hold (or not in the catalog's key shape) is not taken, and a stored one is dropped on read", async () => {
  await openReview();
  await choose(NOREC1, "did_not_participate:retired");
  await choose(NOREC2, "did_not_participate:a|b");
  assert.deepEqual(gx().detail.states.choices, {});
  resetState();
  store.clear();
  store.set(`optimove.gpexe.importStates.v1.coach-1.${TEAM_A}.cand-1`, JSON.stringify({ choices: { [NOREC1]: { kind: "did_not_participate", reasonKey: "A|b" } },
    groups: { "did_not_participate|A|b": { requestKey: "c0c0c0c0-0000-4000-8000-000000000002", status: "pending", athleteIds: [NOREC1] } } }));
  responder = server({ onApprove: async () => imported(), onStates: async (call) => okStates(call) });
  await act("training-load-section", { section: "imports" });
  await act("training-load-gpexe-open", { candidateId: "cand-1" });
  assert.deepEqual(gx().detail.states.choices, {});
  assert.deepEqual(gx().detail.states.groups, {});
});

test("25. (INFO 2) leaving between two groups does not send the next one: the review closed, or the team's state replaced, while the first group is in flight", async () => {
  for (const leave of ["close", "replace"]) {
    let release;
    let first = true;
    await openReview({
      onStates: async (call) => {
        if (first) {
          first = false;
          await new Promise((resolve) => { release = resolve; });
        }
        return okStates(call);
      },
    });
    await choose(NOREC1, "participated_no_values");
    await choose(NOREC2, "did_not_participate:illness");
    const approving = act("training-load-gpexe-approve");
    while (!release) await flush();
    assert.equal(statesCalls().length, 1, `${leave}: the first group is in flight`);
    if (leave === "close") {
      confirmAnswer = false;
      await act("training-load-gpexe-close");
      assert.ok(gx().detail);
      assert.match(confirmAsked.at(-1), /Attendance is still saving/);
      confirmAnswer = true;
      await act("training-load-gpexe-close");
      assert.equal(gx().detail, null, "the review is closed");
      assert.match(gx().notice, /Attendance may be incomplete/);
    } else {
      // What a workspace switch does: the old object's generation is bumped and the object replaced.
      state.trainingLoad.gpexe.generation += 1;
      state.trainingLoad.gpexe = emptyTrainingLoadState().gpexe;
    }
    release();
    await approving;
    for (let i = 0; i < 5; i += 1) await flush();
    assert.equal(statesCalls().length, 1, `${leave}: the second group is never sent after leaving`);
  }
});

test("bulk attendance stages one choice per selected athlete and preserves review scroll", async () => {
  await openReview();
  const oldPane = { scrollTop: 260 };
  const newPane = { scrollTop: 0 };
  const doc = globalThis.document;
  const query = doc.querySelector;
  doc.querySelector = selector => selector === ".gpexe-detail-body" ? newPane : query?.call(doc, selector);
  const closest = selector => selector === ".gpexe-detail-body" ? oldPane : null;
  try {
    await act("training-load-gpexe-attendance-select", { athleteId: NOREC1 }, { checked: true, closest });
    await act("training-load-gpexe-attendance-select", { athleteId: NOREC2 }, { checked: true, closest });
    assert.match(html(), /2 selected/);
    await act("training-load-gpexe-attendance-bulk", {}, { value: "participated_no_values", closest });
    assert.equal(newPane.scrollTop, 260);
    assert.equal(statesCalls().length, 0);
    assert.match(html(), /0 selected/);
    assert.equal(gx().detail.attendanceSelection.length, 0);
    await act("training-load-gpexe-approve");
    assert.deepEqual(statesCalls().flatMap(call => call.body.athletes.map(row => row.athleteId)).sort(), [NOREC1, NOREC2].sort());
  } finally { doc.querySelector = query; }
});

test("select all eligible and cancel bulk attendance keep the staged review unchanged", async () => {
  await openReview();
  await act("training-load-gpexe-attendance-all");
  assert.deepEqual(gx().detail.attendanceSelection.slice().sort(), [NOREC1, NOREC2].sort());
  confirmAnswer = false;
  await act("training-load-gpexe-attendance-bulk", {}, { value: "participated_no_values" });
  assert.match(html(), /2 selected/);
  assert.equal(statesCalls().length, 0);
  await act("training-load-gpexe-attendance-clear");
  assert.deepEqual(gx().detail.attendanceSelection, []);
});

test("an explicit absence after a cleared status and a default absence stay separate, including in storage", async () => {
  const rosterRows = [NOREC1, NOREC2].map(athleteId => ({ athleteId, group: "needs_state", state: "unknown",
    attendanceRevision: athleteId === NOREC1 ? ["cleared"] : [] }));
  let stored;
  await openReview({ rosterRows, onApprove: async () => {
    stored = JSON.parse([...store.values()][0]);
    return imported();
  } });
  await choose(NOREC1, "did_not_participate:");
  await act("training-load-gpexe-approve");
  await flush();
  const bodies = statesCalls().map(call => call.body);
  assert.equal(bodies.length, 2);
  assert.ok(bodies.every(b => b.kind === "did_not_participate" && b.reasonKey === null));
  assert.deepEqual(bodies.find(b => !b.automaticAbsence).athletes.map(a => a.athleteId), [NOREC1]);
  assert.deepEqual(bodies.find(b => b.automaticAbsence).athletes.map(a => a.athleteId), [NOREC2]);
  assert.notEqual(bodies[0].requestKey, bodies[1].requestKey);
  assert.deepEqual(stored.groups["did_not_participate||auto1"].athleteIds, [NOREC2]);
  assert.deepEqual(stored.groups["did_not_participate|"].athleteIds, [NOREC1]);
  assert.equal(store.size, 0, "both confirmed, no stale retry");
});

test("unmatched recording or missing roster permission never defaults a player to absent", async () => {
  const preview = previewOf();
  preview.athletes.push({ ...athleteEntry(["989", null]), notImported: { code: "athlete_not_linked", message: "Check link" }, results: [] });
  const rosterRows = [NOREC1, NOREC2].map(athleteId => ({ athleteId, group: "needs_state", state: "unknown", attendanceRevision: [] }));
  for (const opts of [{ preview }, { canDecideRoster: false }]) {
    await openReview({ rosterRows, ...opts });
    if (opts.preview) assert.match(html(), /Check unmatched recordings/);
    await act("training-load-gpexe-approve");
    await flush();
    assert.equal(statesCalls().length, 0);
  }
});

test("new confirmation drops old automatic choices and batches large rosters by 60", async () => {
  const preview = previewOf();
  const rosterRows = Array.from({ length: 61 }, () => ({ athleteId: globalThis.crypto.randomUUID(), group: "needs_state", state: "unknown", attendanceRevision: [] }));
  preview.teamAthletesWithoutGpexeRecord = rosterRows.map(({ athleteId }) => ({ athleteId }));
  await openReview({ preview, rosterRows: [...rosterRows, { ...rosterRows[0], athleteId: A2 }] });
  gx().detail.states.groups = { "did_not_participate|": { requestKey: globalThis.crypto.randomUUID(), status: "pending", athleteIds: [A2], sentOnce: false } };
  await act("training-load-gpexe-approve");
  await flush();
  const sent = statesCalls().map(c => c.body);
  assert.deepEqual(sent.map(i => i.athletes.length), [60, 1]);
  assert.equal(new Set(sent.map(i => i.requestKey)).size, 2);
  assert.ok(sent.every(i => i.automaticAbsence && i.reasonKey === null));
  assert.deepEqual(sent.flatMap(i => i.athletes.map(a => a.athleteId)).sort(), rosterRows.map(r => r.athleteId).sort());
});

test("bulk reset closes the minute editor and a new estimate without minutes still records participation", async () => {
  await openReview({ rosterRows: [NOREC1, NOREC2].map(athleteId => ({ athleteId, group: "needs_state", state: "unknown", attendanceRevision: [] })) });
  const start = () => act("training-load-gpexe-start-estimate", { athleteId: NOREC1 });
  await start();
  await act("training-load-gpexe-prepare-estimate", { athleteId: NOREC1 }, { value: "36" });
  await act("training-load-gpexe-attendance-all");
  await act("training-load-gpexe-attendance-bulk", {}, { value: "clear" });
  assert.equal(gx().detail.estimateEditorAthleteId, null);
  assert.equal(gx().detail.estimateDrafts.has(NOREC1), false);
  assert.doesNotMatch(html(), /Minutes for estimate/);
  await start();
  assert.match(html(), /Minutes for estimate/);
  await act("training-load-gpexe-approve");
  await flush();
  assert.deepEqual(statesCalls().map(c => [c.body.kind, c.body.athletes.map(a => a.athleteId)]), [
    ["did_not_participate", [NOREC2]], ["participated_no_values", [NOREC1]],
  ]);
});

test("GPEXE review prepares minutes locally for a participant without GPS", async () => {
  await openReview();
  const prepare = value => act("training-load-gpexe-prepare-estimate", { athleteId: NOREC1 }, { value });
  await prepare("25");
  assert.equal(gx().detail.estimateDrafts, undefined, "requires participated without GPS");
  await act("training-load-gpexe-start-estimate", { athleteId: NOREC1 });
  assert.match(html(), /Minutes for estimate/);
  await prepare("25.5");
  assert.equal(gx().detail.estimateDrafts.get(NOREC1), 25.5);
  assert.equal(fetchCalls.filter(c => c.method === "POST").length, 0);
  await prepare("601");
  assert.equal(gx().detail.estimateDrafts.has(NOREC1), false);
  await prepare("25");
  await choose(NOREC1, "did_not_participate:illness");
  assert.equal(gx().detail.estimateDrafts.has(NOREC1), false, "changing attendance removes the draft");
});
