// GPEXE import from the app, phase F3a: the "GPEXE imports" view in Training
// Load -> Data & Analysis, driven through handleTrainingLoadAction with a
// fake fetch, the same way the other Training Load suites do. It proves what
// the screens send to the F1/F2 routes and how they show each answer - in
// particular that "not imported", "imported" and "outcome unknown" are never
// confused, and that changes to imported results must be accepted first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewMadeBeforeLinkChange } from "../gpexe-import-data.js";

let queried = {};
let confirmAnswer = true;
let confirmQuestions = [];
globalThis.document = {
  querySelector: (sel) => queried[sel] || null,
  querySelectorAll: () => [],
  body: { classList: { contains: () => false } },
};
globalThis.window = { confirm: (q) => { confirmQuestions.push(q); return confirmAnswer; }, matchMedia: () => ({ matches: false }) };

let fetchCalls;
function installFetchMock(responder) {
  fetchCalls = [];
  globalThis.fetch = async (url, options = {}) => {
    const call = { url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : undefined };
    fetchCalls.push(call);
    const result = await responder(call);
    return { ok: result.status < 300, status: result.status, statusText: "", json: async () => result.body };
  };
}

const { handleTrainingLoadAction, resetTrainingLoadForWorkspaceChange } = await import("../training-load-actions.js");
const { renderTrainingLoadCoachHtml: renderTrainingLoadPage } = await import("../training-load-view.js");
// IMP1: the Imports screen shows one tab at a time. These tests check what the Imports screen holds (rows, sentences,
// buttons), so on the Imports section, with no dialog open, they read the page on the tab it is on and then the panel
// of every other tab in the screen's order (Needs you, Ready, Imported, Stays out, Athletes, Search). The calendar is
// read once. The tab the screen is on is left as it was. Every check still runs over the whole Imports content.
const IMPORT_TABS_IN_ORDER = ["attention", "ready", "imported", "out", "athletes", "search"];
function renderTrainingLoadCoachHtml() {
  const page = renderTrainingLoadPage();
  const gx = state.trainingLoad.gpexe;
  if (state.trainingLoad.section !== "imports" || !page.includes('class="imports-tab-panel"') || gx.detail || gx.mapping?.open) return page;
  const keep = gx.tab;
  const shown = page.match(/data-imports-tab="(\w+)"/)?.[1];
  const panels = [];
  for (const tab of IMPORT_TABS_IN_ORDER) {
    if (tab === shown || (tab === "athletes" && gx.status?.viewer?.canLink === false)) continue;
    gx.tab = tab;
    const other = renderTrainingLoadPage();
    const at = other.indexOf('<div class="imports-tab-panel"');
    // P4c: a tab this viewer does not have (Imported, Stays out for a coach) falls back to another one - skip it.
    const got = other.match(/data-imports-tab="(\w+)"/)?.[1];
    if (got !== tab) {
      if (!platformViewOn && (tab === "imported" || tab === "out")) continue;
      throw new Error(`tab ${tab} fell back to ${got}`);
    }
    panels.push(other.slice(at)
      .replace(/<section class="gpexe-panel imports-period"[\s\S]*?<\/section>/, ""));
  }
  gx.tab = keep;
  return `${page}\n${panels.join("\n")}`;
}
const { emptyTrainingLoadState, state } = await import("../state.js");
const { clearAllViewCache } = await import("../view-cache.js");
const { setGpexePollDelayForTests } = await import("../gpexe-import-data.js");

setGpexePollDelayForTests(() => Promise.resolve());

const TEAM_A = "aaaaaaaa-0000-4000-8000-000000000001";
const TEAM_B = "bbbbbbbb-0000-4000-8000-000000000002";
const HASH = "a".repeat(64);
// The organization data the page already loads: the teams, and the team's
// athletes with their memberships (what "Link athletes" offers to choose).
const member = (teamId) => ({ teamId, membershipType: "team", status: "active" });
const ORG = {
  teams: [{ id: TEAM_A, name: "First Team", club_name: "Club" }, { id: TEAM_B, name: "U19", club_name: "Club" }],
  clubs: [],
  athletes: [
    { id: "ath-1", name: "Ana Example", memberships: [member(TEAM_A)] },
    { id: "ath-2", name: "Bo Example", memberships: [member(TEAM_A)] },
    { id: "ath-3", name: "Dario Petrov Example", memberships: [member(TEAM_A)] },
    { id: "ath-4", name: "Sam Same", memberships: [member(TEAM_A)] },
    { id: "ath-5", name: "Sam Same", memberships: [member(TEAM_A)] },
    { id: "ath-6", name: "Former Member", memberships: [{ teamId: TEAM_A, membershipType: "team", status: "inactive" }] },
    { id: "ath-9", name: "Other Team Athlete", memberships: [member(TEAM_B)] },
  ],
};

// One source athlete as GET /source-athletes returns it (phase 3a).
// The screens show a session's start in the viewer's local time
// (gpexe-import-view.js fmtDateTime); the expected text is built from the
// same instant the same way, so the tests pass in any time zone - a UTC
// cloud machine as well as a workstation in Belgrade.
function localStampPattern(iso) {
  const d = new Date(iso);
  const two = (n) => String(n).padStart(2, "0");
  return `${two(d.getDate())}\\.${two(d.getMonth() + 1)}\\.${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
const LAST_SEEN_STAMP = localStampPattern("2026-09-14T16:08:12Z");

function sourceAthlete(overrides = {}) {
  return {
    gpexeAthleteId: "104", status: "unlinked", link: null,
    lastSeen: { candidateId: "cand-1", gpexeTeamSessionId: "7001", sessionStartedAt: "2026-09-14T16:08:12Z", sessionLabel: "FULL TRAINING", sessionType: "FULL TRAINING", candidateStatus: "pending", lastSeenAt: "2026-09-18T10:00:00Z", evidence: "preview", sessionDrillsCount: 2 },
    values: { duration: 74, distance: 5230, maxSpeed: 29.5 },
    ...overrides,
  };
}
// The default answer names only the linked athlete 101: a page with an
// unlinked GPEXE athlete makes "link them" the next step, which the tests
// of the other next steps do not want. The Link athletes tests add 104.
const DEFAULT_SOURCE_ATHLETES = [
  sourceAthlete({ gpexeAthleteId: "101", status: "linked", link: { id: "link-1", athleteId: "ath-1", athleteName: "Ana Example", linkedAt: "2026-09-10T10:00:00Z" }, values: { duration: 40, distance: 3000, maxSpeed: 27 } }),
];

function fakeAction(dataset, extra = {}) {
  return { dataset, ...extra };
}

let renders;
function render() {
  renders += 1;
}

function resetState(workspace = { type: "club", scopeId: "club-1" }) {
  adminViewOn = false;
  platformViewOn = false;
  clearAllViewCache();
  state.currentUser = { id: "coach-1", activeWorkspace: workspace };
  state.trainingLoad = emptyTrainingLoadState();
  queried = {};
  confirmAnswer = true;
  confirmQuestions = [];
  renders = 0;
}

// A test that reads the administrator's Technical details calls adminView(); resetState() ends it.
let adminViewOn = false;
// P1: the platform admin keeps the full review (owner 2026-11-13, O1); the club admin (adminView) gets the coach's.
let platformViewOn = false;
function platformView() { adminViewOn = true; platformViewOn = true; }
function adminView() { adminViewOn = true; }
function status({ enabled = false, canApprove = true, settings = { gpexeTeamId: "980" }, lastCheck = null, identityAdmin = adminViewOn, canCheck, canLink } = {}) {
  return {
    settings,
    importSwitch: { enabled, message: enabled ? "Approved imports can write results and activities in this environment." : "Import writing is switched off in this environment: checks and previews are saved, but no result or activity can be written." },
    lastCheck,
    // The team's own coach gets identityNames from the real server (plan coach-gpexe-name); the J20-A2 coach tests model it.
    viewer: { canApprove, canCheck, canLink, approvalBasis: canApprove ? "team_grant" : null, isPlatformAdmin: platformViewOn, ...(identityAdmin ? { identityAdmin: true } : { identityNames: true }) },
    approvalAvailable: true,
  };
}

function candidateSummary(overrides = {}) {
  return {
    id: "cand-1", gpexeTeamSessionId: "7001", label: "FULL TRAINING 14.09.", sessionStartedAt: "2026-09-14T16:08:12Z",
    // A clean session by default: every recorded athlete linked. Tests that
    // need a left-out athlete say so.
    status: "pending", previewStatus: "ready", counts: { created: 4, athletesNotImported: 0 }, changesToImported: 0,
    snapshot: { available: true, expiresAt: "2026-10-14T00:00:00Z" }, approvalBlockers: [],
    // Phase 2b: the list's own reasons.
    blockedCode: null, blockedSourceCode: null, sessionType: "FULL TRAINING", reasons: [], ...overrides,
  };
}

// The neutral blocked code the server derives from each adapter code
// (backend/src/gpexeImportReasons.js); a test that serves a blocked session
// serves both, as the server does.
const NEUTRAL = {
  unsupported_category: "unsupported_session_type", identities_missing_from_source: "earlier_import_left_behind",
  thresholds_not_valid_for_session: "source_thresholds_unavailable", thresholds_missing: "source_thresholds_unavailable",
  session_stats_invalid: "source_marks_session_invalid", no_importable_participants: "no_importable_athlete",
  track_missing: "source_data_inconsistent", binding_conflict: "conflicts_with_existing_data",
};
function blockedSummary(sourceCode, over = {}) {
  return { status: "blocked", previewStatus: "blocked", approvalBlockers: ["blocked"], blockedCode: NEUTRAL[sourceCode], blockedSourceCode: sourceCode, ...over };
}

// Preview v3 (9-B) by default: every value comes through the team's mapping
// activations and is named by its variable's label, with the GPEXE field and
// the GPEXE value beside it (a coach's answer carries no activation, mapping
// version or parameter fingerprint). { previewVersion: 2 } serves a preview
// stored before 9-B, which the screen still shows the old way.
const V3_DISTANCE = { metricDefinitionId: "def-distance", variableKey: "var_distance_key", variableScope: "system", label: "Distance", unit: "m", value: "3000", sourceMetricKey: "athlete_session.total_distance", sourceValue: "3000", sourceUnit: "m" };
function candidateDetail(overrides = {}) {
  const changes = overrides.changes ?? [];
  const v2 = overrides.previewVersion === 2;
  const values = v2
    ? [{ metricKey: "gpexe_total_distance", label: "TotDist", unit: "m", previous: null, value: 3000, change: "new" }]
    : [{ ...V3_DISTANCE, previous: null, change: "new" }];
  const skippedValues = v2
    ? [{ metricKey: "gpexe_burst_events", reason: "details_not_fetched" }]
    : [{ level: "full", drillIndex: null, variableKey: "var_bursts_key", variableScope: "system", label: "Bursts", unit: "n", sourceMetricKey: "details.tot_burst_events", reason: "details_not_fetched", message: "GPEXE has no value for this." }];
  return {
    ...candidateSummary({ changesToImported: changes.length, ...(overrides.summary || {}) }),
    previewHash: overrides.previewHash ?? HASH,
    athletes: { "ath-1": { name: "Ana Example" }, "ath-2": { name: "Bo Example" } },
    approval: overrides.approval ?? null,
    // R12: the helper values the server reads from the session's snapshot (v3 reviews only).
    ...(v2 ? {} : { helperValues: { "101": { duration: 40, distance: 3000, maxSpeed: 27, drillRows: 0 }, "104": { duration: null, distance: null, maxSpeed: null, drillRows: 0 } } }),
    preview: {
      version: v2 ? 2 : 3, status: "ready", blocked: overrides.blocked ?? null,
      counts: { created: 4, changesToImported: changes.length },
      changesToImported: changes,
      athletes: [
        { gpexeAthleteId: "101", athleteId: "ath-1", participation: { status: "recorded_by_gpexe" }, gps: { status: "measured", reason: null }, notImported: null, blocksSession: false,
          results: [{ externalId: "athlete_session:1:full", level: "full", drillIndex: null, outcome: "created", values }],
          skippedValues },
        { gpexeAthleteId: "104", athleteId: null, participation: { status: "recorded_by_gpexe" }, gps: { status: "measured", reason: null },
          notImported: { code: "athlete_not_linked", message: "This GPEXE athlete is not linked to an OptiMove athlete of the team." }, blocksSession: false, results: [], skippedValues: [] },
      ],
      teamAthletesWithoutGpexeRecord: [{ athleteId: "ath-2", participation: { status: "unknown" }, gps: { status: "no_record", reason: null } }],
      anomalies: [],
    },
  };
}

// A GPEXE server fake: per-team status/candidates/links, and handlers for
// candidate detail and approve.
function gpexeServer({ onApprove, onCandidate, onApproval, teamStatus = {}, checks, sourceAthletes, onLink, links, candidateList } = {}) {
  return async (call) => {
    if (call.url === "/api/organization") return { status: 200, body: ORG };
    const m = call.url.match(/^\/api\/training-load\/gpexe\/teams\/([^/]+)(\/.*)$/);
    if (!m) return { status: 404, body: { error: "notFound" } };
    const [, team, rest] = m;
    if (rest === "/status") return { status: 200, body: status(teamStatus[team] || {}) };
    if (rest === "/source-athletes") {
      const answer = typeof sourceAthletes === "function" ? sourceAthletes(call) : sourceAthletes || DEFAULT_SOURCE_ATHLETES;
      if (answer && answer.status) return answer;
      return { status: 200, body: { athletes: answer, units: { duration: "min", distance: "m", maxSpeed: "km/h" }, lastSeenRule: "newest session date" } };
    }
    if (rest === "/athlete-links" && call.method === "GET" && links) return { status: 200, body: { links: typeof links === "function" ? links(call) : links } };
    if (rest === "/athlete-links" && call.method === "POST" && onLink) return onLink(call);
    if (rest.startsWith("/candidates?") || rest === "/candidates") return { status: 200, body: { candidates: candidateList ?? [candidateSummary({ label: `session of ${team}` })] } };
    if (rest === "/athlete-links" && call.method === "GET") return { status: 200, body: { links: [{ id: "link-1", gpexeAthleteId: "101", athleteId: "ath-1", athleteName: "Ana Example" }] } };
    if (rest === "/athlete-links" && call.method === "POST") return { status: 201, body: { link: { id: "link-2" } } };
    if (/\/athlete-links\/[^/]+\/unlink$/.test(rest)) return { status: 200, body: { ok: true } };
    if (/^\/candidates\/[^/]+\/approve$/.test(rest)) return onApprove(call);
    if (/^\/candidates\/[^/]+$/.test(rest)) return onCandidate ? onCandidate(call) : { status: 200, body: { candidate: candidateDetail() } };
    if (/^\/approvals\/[^/]+$/.test(rest)) return onApproval(call);
    if (rest === "/checks" && call.method === "POST") return checks.start(call);
    if (/^\/checks\/[^/]+$/.test(rest)) return checks.poll(call);
    return { status: 404, body: { error: "notFound" } };
  };
}

async function openImports() {
  await handleTrainingLoadAction(fakeAction({ action: "training-load-section", section: "imports" }), { renderTrainingLoad: render });
}

async function openCandidate(id = "cand-1") {
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-open", candidateId: id }), { renderTrainingLoad: render });
}

async function approve() {
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-approve" }), { renderTrainingLoad: render });
}

function approveCalls() {
  return fetchCalls.filter((c) => c.url.endsWith("/approve"));
}

// ---------------------------------------------------------------------------

test("GPEXE imports: a Data & Analysis sub-tab that loads status, candidates and links for the team, with the server's own switch sentence", async () => {
  resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
  installFetchMock(gpexeServer({}));
  await openImports();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /data-section="imports"[^>]*>Imports</);
  assert.equal(state.trainingLoad.lastDataAnalysisSection, "imports");
  assert.equal(state.trainingLoad.gpexe.teamId, TEAM_A);
  const urls = fetchCalls.map((c) => c.url);
  for (const path of ["/status", "/candidates", "/athlete-links"]) assert.ok(urls.includes(`/api/training-load/gpexe/teams/${TEAM_A}${path}`), path);
  assert.match(html, /Importing is switched off in this environment\./);
  assert.match(html, /checks and previews are saved, but no result or activity can be written/);
  assert.ok(!/backup/i.test(html), "the screen never says anything about a backup");
  // Manager, 2026-11-15: a control that does nothing is not shown - no Filter and no line about it on Imports.
  assert.doesNotMatch(html, /training-load-filter-button/, "no shell filter on Imports");
  assert.doesNotMatch(html, /filters do not apply to Imports/);
  assert.match(html, /Session of/);
  assert.ok(state.trainingLoad.gpexe.links.some((l) => l.athleteName === "Ana Example"), "the links are loaded (they are listed on the Link athletes screen)");
  assert.ok(!/GPEXE athletes linked to this team/.test(html), "U6a: no list of linked athletes on the daily screen");
});

test("GPEXE imports: in a team workspace only that team is shown; in a club workspace switching team reloads, and an answer for the old team is dropped", async () => {
  resetState({ type: "team", scopeId: TEAM_B });
  installFetchMock(gpexeServer({}));
  await openImports();
  assert.equal(state.trainingLoad.gpexe.teamId, TEAM_B);
  assert.ok(!/<select[^>]*training-load-gpexe-team/.test(renderTrainingLoadCoachHtml()));

  resetState();
  let releaseOld;
  const oldGate = new Promise((resolve) => { releaseOld = resolve; });
  const base = gpexeServer({});
  installFetchMock(async (call) => {
    if (call.url === `/api/training-load/gpexe/teams/${TEAM_A}/status`) await oldGate;
    return base(call);
  });
  const first = openImports();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(renderTrainingLoadCoachHtml(), /<select[^>]*data-action="training-load-gpexe-team"/);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-team" }, { value: TEAM_B }), { renderTrainingLoad: render });
  releaseOld();
  await first;
  assert.equal(state.trainingLoad.gpexe.teamId, TEAM_B);
  assert.equal(state.trainingLoad.gpexe.candidates[0].label, `session of ${TEAM_B}`, "the older team's answer did not paint over the newer one");
});

test("GPEXE imports: the review shows participation and GPS apart, a left-out value is never a zero, and team athletes without a record are listed (a v2 preview stored before 9-B keeps its rendering)", async () => {
  resetState();
  // P1: the per-athlete list with each athlete's own sentence is the platform admin's (the coach's is folded, see P1 1).
  platformView();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { identityAdmin: true } },  onCandidate: () => ({ status: 200, body: { candidate: candidateDetail({ previewVersion: 2 }) } }) }));
  await openImports();
  await openCandidate();
  await act("training-load-gpexe-review-filter", { filter: "all" });
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /role="dialog"/);
  assert.match(html, /Participation: recorded by GPEXE · GPS: Measured/);
  assert.match(html, /Left out \(1\) - a left-out value is not a zero:/);
  assert.match(html, /<li>Whole session · Bursts \(GPEXE definition not confirmed yet\) - drill details not in GPEXE yet<\/li>/, "each left-out value: level, metric and reason");
  const mainText = html.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "");
  for (const raw of ["details_not_fetched", "TotDist", "gpexe_total_distance", "gpexe_burst_events"]) assert.ok(!mainText.includes(raw), `${raw} only in Technical details`);
  assert.match(html, /<details class="gpexe-tech">[\s\S]*Distance = TotDist \(gpexe_total_distance\)/);
  assert.match(html, /<td>Distance<\/td><td>3,000 m<\/td>/);
  assert.match(html, /GPEXE athlete \d+/);
  assert.match(html, /<summary>[\s\S]*?Not imported: This GPEXE athlete is not linked/, "the per-athlete summary keeps its own sentence");
  assert.match(html, /Session review \(\d+ athletes\)/);
  assert.match(html, /<th scope="row" data-label="Athlete" role="rowheader">(?:<label[^>]*><input[^>]*><\/label>)?Bo Example<\/th>\s*<td data-label="Status" role="cell"><span class="gpexe-badge ">No GPEXE record<\/span>/);
  assert.match(html, /Bo Example/);
  assert.match(html, /3,000 m/);
});

test("preview v3: each value is named by its variable, in the server's order, with Imported and GPEXE value; the GPEXE field (and an administrator's activation, mapping version and parameters) only under Technical details; the variable's key never", async () => {
  resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
  const d = candidateDetail();
  const a101 = { ...d.preview.athletes[0], results: [{ ...d.preview.athletes[0].results[0], values: [
    { metricDefinitionId: "def-speed", variableKey: "var_speed_key", variableScope: "system", label: "Top speed", unit: "km/h", value: "29.52", sourceMetricKey: "athlete_session.max_v", sourceValue: "8.2", sourceUnit: "m/s",
      activationId: "act-0001", mappingVersionId: "mv-0001", sourceParameterFingerprint: "fp0001", previous: null, change: "new" },
    { ...V3_DISTANCE, previous: null, change: "new" },
  ] }] };
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { identityAdmin: true } },  onCandidate: () => ({ status: 200, body: { candidate: { ...d, preview: { ...d.preview, athletes: [a101, d.preview.athletes[1]] } } } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  // UX M4 (9-B): the value is not imported before the approval, so the header never says "Imported".
  assert.match(html, /<thead><tr><th scope="col">Variable<\/th><th scope="col">OptiMove value<\/th><th scope="col">GPEXE value<\/th><\/tr><\/thead>/);
  assert.ok(!/<th scope="col">Imported<\/th>/.test(html));
  assert.match(html, /<tr><td>Top speed<\/td><td>29\.52 km\/h<\/td><td>8\.2 m\/s<\/td><\/tr><tr><td>Distance<\/td><td>3,000 m<\/td><td>3,000 m<\/td><\/tr>/, "the server's order, not the old metric order");
  assert.match(html, /<li>Whole session · Bursts - drill details not in GPEXE yet<\/li>/);
  const mainText = html.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "");
  for (const raw of ["athlete_session.max_v", "athlete_session.total_distance", "details.tot_burst_events", "details_not_fetched", "act-0001", "mv-0001", "fp0001", "def-speed", "def-distance"]) assert.ok(!mainText.includes(raw), `${raw} only in Technical details`);
  for (const key of ["var_speed_key", "var_distance_key", "var_bursts_key"]) assert.ok(!html.includes(key), `the variable's key ${key} is never shown`);
  assert.match(html, /<dt>GPEXE fields<\/dt><dd>Top speed = athlete_session\.max_v · parameters fp0001 · activation act-0001 · mapping version mv-0001; Distance = athlete_session\.total_distance; Bursts = details\.tot_burst_events<\/dd>/);
  assert.ok(!/GPEXE metric names|Other GPEXE value/.test(html), "no v2 wording on a v3 preview");
});

test("preview v3: a left-out value is named by its variable with its reason - the C110 words for an administrator's code, the server's plain words for a coach, an extractor's reason as before; a missing code is left out of Technical details", async () => {
  resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
  const d = candidateDetail();
  const skipped = [
    { level: "full", drillIndex: null, label: "Distance", unit: "m", sourceMetricKey: "athlete_session.total_distance", reason: "required_value_missing", sourceReason: "total_distance_missing", message: "Required value missing." },
    { level: "drill", drillIndex: 1, label: "Top speed", unit: "km/h", sourceMetricKey: "athlete_session.max_v", reason: "canonical_value_out_of_range", sourceReason: "canonical_value_out_of_range", message: "Outside the variable's limits." },
    // A coach's answer: no C110 code and no source reason, only the plain words.
    { level: "full", drillIndex: null, label: "Time", unit: "min", sourceMetricKey: "athlete_session.total_time", message: "Required value missing." },
    { level: "full", drillIndex: null, label: "Bursts", unit: "n", sourceMetricKey: "details.tot_burst_events", reason: "details_not_fetched", message: "GPEXE has no value for this." },
  ];
  const a101 = { ...d.preview.athletes[0], skippedValues: skipped };
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { identityAdmin: true } },  onCandidate: () => ({ status: 200, body: { candidate: { ...d, preview: { ...d.preview, athletes: [a101, d.preview.athletes[1]] } } } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /Left out \(4\) - a left-out value is not a zero:/);
  assert.match(html, /<li>Whole session · Distance - required value missing<\/li>/);
  assert.match(html, /<li>Drill 2 · Top speed - outside the variable&#039;s limits<\/li>/);
  assert.match(html, /<li>Whole session · Time - Required value missing<\/li>/);
  assert.match(html, /<li>Whole session · Bursts - drill details not in GPEXE yet<\/li>/);
  assert.ok(!/other reason/.test(html));
  const mainText = html.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "");
  for (const code of ["required_value_missing", "canonical_value_out_of_range", "total_distance_missing"]) assert.ok(!mainText.includes(code), `${code} only in Technical details`);
  assert.match(html, /<dt>Left-out codes<\/dt><dd>required_value_missing, canonical_value_out_of_range, details_not_fetched<\/dd>/);
  assert.match(html, /<dt>Left-out source codes<\/dt><dd>total_distance_missing, canonical_value_out_of_range<\/dd>/);
  assert.ok(!/<dd>[^<]*undefined|, ,|, <\/dd>/.test(html), "a missing code leaves no gap");
});

test("preview v3 (D29): an athlete the import keeps whose every value was left out reads 'All values left out' with the reasons - never as imported with data", async () => {
  resetState();
  const d = candidateDetail();
  const a101 = { ...d.preview.athletes[0], allValuesLeftOut: true,
    results: [{ externalId: "athlete_session:1:full", level: "full", drillIndex: null, outcome: "created", values: [] }],
    skippedValues: [{ level: "full", drillIndex: null, label: "Distance", unit: "m", sourceMetricKey: "athlete_session.total_distance", message: "Required value missing." }] };
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: { ...d, preview: { ...d.preview, athletes: [a101, d.preview.athletes[1]] } } } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  const start = html.indexOf('<details class="gpexe-athlete');
  const athlete = html.slice(start, html.indexOf('<details class="gpexe-athlete', start + 1));
  const summary = athlete.match(/<summary>([\s\S]*?)<\/summary>/)[1];
  assert.match(summary, /Ana Example/);
  assert.match(summary, /Participation: recorded by GPEXE · GPS: Measured · All values left out/);
  assert.ok(!/new result|Values added|Imported/.test(summary), "never shown as imported with data");
  assert.ok(!/gpexe-result/.test(athlete), "no result with values is shown");
  assert.match(athlete, /participation is recorded, but no value is imported for this athlete/);
  assert.match(athlete, /<li>Whole session · Distance - Required value missing<\/li>/);
});

test("preview v3: the GPEXE fields not switched on for the team - an administrator's answer names them, a coach's carries only their count, nothing without either", async () => {
  const cases = [
    [{ unactivatedSourceMetrics: ["Max acceleration", "Speed <zone> 3"], unactivatedSourceMetricCount: 2 }, /2 GPEXE fields are not switched on for this team, so their values are not imported: Max acceleration, Speed &lt;zone&gt; 3\. To import one, set up its mapping and switch it on for this team under Training Load &gt; Data configuration &gt; Mappings\.</],
    // UX L1 (9-B): a coach reads no administrator's word ("switched on"), only that the fields are not set up.
    [{ unactivatedSourceMetricCount: 2 }, /2 more GPEXE fields are not set up for import for this team; their values are not imported\.</],
    [{ unactivatedSourceMetricCount: 1 }, /1 more GPEXE field is not set up for import for this team; its values are not imported\.</],
    [{ unactivatedSourceMetricCount: 0 }, null],
    [{}, null],
  ];
  for (const [fields, expected] of cases) {
    resetState();
    const d = candidateDetail();
    installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: { ...d, preview: { ...d.preview, unactivatedSourceMetricCount: undefined, ...fields } } } }) }));
    await openImports();
    await openCandidate();
    const html = renderTrainingLoadCoachHtml();
    if (expected) assert.match(html, expected, JSON.stringify(fields));
    else assert.ok(!/not switched on|not set up for import/.test(html), JSON.stringify(fields));
    if (!fields.unactivatedSourceMetrics) assert.ok(!/Max acceleration/.test(html), "a count never carries a label");
  }
});

test("approve: changes to imported results are listed, and nothing is sent until they are accepted", async () => {
  resetState();
  const changes = [{ gpexeAthleteId: "101", athleteId: "ath-1", externalId: "athlete_session:1:full", level: "full", drillIndex: null, outcome: "corrected", effect: "replaces_current_values", newVersionBecomesCurrent: true,
    message: "GPEXE reports newer values; the imported values are replaced (the old ones stay in the history).",
    values: [{ ...V3_DISTANCE, value: "3100", sourceValue: "3100", previous: "3000", change: "changed" }] }];
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onCandidate: () => ({ status: 200, body: { candidate: candidateDetail({ changes }) } }),
    onApprove: () => ({ status: 200, body: { outcome: "imported", commitConfirmation: "confirmed", approval: { id: "appr-1" }, import: { counts: { corrected: 1 } }, candidate: candidateDetail({ changes, summary: { status: "imported" }, approval: { id: "appr-1", approvedAt: "2026-09-18T10:00:00Z", basis: "team_grant", import: { counts: { corrected: 1 } } } }) } }),
  }));
  await openImports();
  await openCandidate();
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /Changes to results that were already imported \(1\)/);
  assert.match(html, /<th scope="col">Before<\/th>/);
  assert.match(html, /3,000 m<\/td><td>3,100 m/);
  assert.match(html, /<th scope="col">Variable<\/th><th scope="col">Before<\/th><th scope="col">New value<\/th><th scope="col">GPEXE value<\/th>/);
  assert.match(html, /<td>Distance<\/td><td>3,000 m<\/td><td>3,100 m<\/td><td>3,100 m<\/td>/);
  assert.match(html, /I accept the 1 change to results that were already imported\./);
  // The checkbox sits in the same (sticky) bar as the button, so the button never scrolls away from it.
  assert.match(html, /<div class="gpexe-approve-bar">\s*<label class="gpexe-accept">[\s\S]*?<\/label>\s*<button[^>]*training-load-gpexe-approve/);

  await approve();
  assert.equal(approveCalls().length, 0, "not accepted: nothing sent");
  assert.match(renderTrainingLoadCoachHtml(), /Tick the box to accept those changes, then approve\./);

  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-accept" }, { checked: true }), { renderTrainingLoad: render });
  await approve();
  assert.equal(approveCalls().length, 1);
  assert.deepEqual(approveCalls()[0].body, { previewHash: HASH, acceptChanges: true });
  assert.match(confirmQuestions.at(-1), /It also changes 1 result that was already imported\./);
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /<strong>Imported\.<\/strong> 1 result with values replaced\./);
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(html), "no second approval offered");
});

test("approve: a declined confirmation sends nothing; without changes no acceptChanges is sent", async () => {
  resetState();
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onApprove: () => ({ status: 200, body: { outcome: "imported", commitConfirmation: "verified_after_commit_error", approval: { id: "appr-1" }, import: { counts: { created: 4 } }, candidate: null, candidateReadError: { error: "candidate_read_failed", message: "The import was committed; only reading the candidate afterwards failed. Open the candidate again to see it." } } }),
  }));
  await openImports();
  await openCandidate();
  confirmAnswer = false;
  await approve();
  assert.equal(approveCalls().length, 0);
  confirmAnswer = true;
  await approve();
  assert.deepEqual(approveCalls()[0].body, { previewHash: HASH });
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /<strong>Imported\.<\/strong>/);
  assert.match(html, /The database's confirmation did not arrive in time, but the server found the import committed\./);
  assert.match(html, /The import was committed; only reading the candidate afterwards failed/);
});

test("approve: 409 preview_changed says nothing was imported and offers to review again, which reloads the candidate", async () => {
  resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
  let detailLoads = 0;
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onCandidate: () => { detailLoads += 1; return { status: 200, body: { candidate: candidateDetail({ previewHash: detailLoads > 1 ? "b".repeat(64) : HASH }) } }; },
    onApprove: () => ({ status: 409, body: { error: "preview_changed", message: "What this import would do has changed since the preview was made; nothing was imported. Review the candidate again.", reviewAgain: { candidateId: "cand-1", href: "/api/training-load/gpexe/teams/x/candidates/cand-1" } } }),
  }));
  await openImports();
  await openCandidate();
  await approve();
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /Not imported: the data changed since you opened this session\. Review it again, then approve\./);
  assert.match(html, /<details class="gpexe-tech"><summary>Technical details<\/summary>[\s\S]*preview_changed/, "the code is only in the technical details");
  assert.ok(!/<p>[^<]*preview_changed/.test(html));
  assert.match(html, /data-action="training-load-gpexe-open" data-candidate-id="cand-1">Review again/);
  await openCandidate("cand-1");
  assert.equal(detailLoads, 2);
  assert.equal(state.trainingLoad.gpexe.detail.candidate.previewHash, "b".repeat(64));
  assert.equal(state.trainingLoad.gpexe.detail.outcome, null, "a fresh review, no stale answer");
});

test("approve: after a 503 import_outcome_unknown, approval 404 + candidate pending is only 'not visible yet' - never 'not imported'; a confirmed import is final; approving again never duplicates", async () => {
  const verify = { candidateId: "cand-1", candidateHref: "/c", approvalId: "appr-9", approvalHref: "/a", imported: "...", notImported: "...", retry: "..." };
  for (const scenario of ["pending", "imported"]) {
    resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
    let approvals = 0;
    installFetchMock(gpexeServer({
      teamStatus: { [TEAM_A]: { enabled: true } },
      onCandidate: () => ({ status: 200, body: { candidate: candidateDetail((scenario === "imported" && approvals > 0) || approvals > 1 ? { summary: { status: "imported", approvalBlockers: ["already_imported"] }, approval: { id: "appr-9", approvedAt: "2026-09-18T10:00:00Z", basis: "team_grant", import: { counts: { created: 4 } } } } : {}) } }),
      onApprove: () => {
        approvals += 1;
        // The first approval's answer is lost (503); the server imports a
        // candidate only once, so a later approval is refused.
        return approvals === 1
          ? { status: 503, body: { error: "import_outcome_unknown", message: "The database did not confirm the import, and it could not be verified yet.", verify } }
          : { status: 409, body: { error: "already_imported", message: "This candidate has already been imported." } };
      },
      onApproval: () => (scenario === "imported"
        ? { status: 200, body: { approval: { id: "appr-9", candidateId: "cand-1", approvedAt: "2026-09-18T10:00:00Z", basis: "team_grant" } } }
        : { status: 404, body: { error: "notFound" } }),
    }));
    await openImports();
    await openCandidate();
    await approve();
    let html = renderTrainingLoadCoachHtml();
    assert.match(html, /We can't tell yet whether this session was imported\./, scenario);
    const outcomeBlock = html.slice(html.indexOf('class="gpexe-unknown"'));
    assert.ok(!/not imported/i.test(outcomeBlock.slice(0, outcomeBlock.indexOf("</div>"))), "an unknown outcome is never 'not imported'");
    assert.ok(!/data-action="training-load-gpexe-approve"/.test(html), "no approve button before the result is checked");
    assert.match(html, /<details class="gpexe-tech">[\s\S]*import_outcome_unknown[\s\S]*appr-9/, "the code and the approval id are in the technical details");
    await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-verify" }), { renderTrainingLoad: render });
    assert.ok(fetchCalls.some((c) => c.url.endsWith("/approvals/appr-9")));
    html = renderTrainingLoadCoachHtml();
    if (scenario === "imported") {
      assert.match(html, /<strong>Imported\.<\/strong> Checked: the import is in OptiMove\./);
      assert.ok(!/data-action="training-load-gpexe-approve"/.test(html), "a confirmed import is final");
      assert.ok(!/data-action="training-load-gpexe-verify"/.test(html));
    } else {
      assert.equal(state.trainingLoad.gpexe.detail.outcome.verified, "not_visible_yet");
      assert.match(html, /The import is not visible yet; we are still checking the result\./);
      assert.ok(!/it was not imported/i.test(html));
      assert.match(html, /data-action="training-load-gpexe-verify"[^>]*>Check again/);
      // Approving again is offered and safe: here the first approval did
      // commit after all, and the server refuses a second one.
      assert.match(html, /data-action="training-load-gpexe-approve"/);
      await approve();
      assert.equal(approveCalls().length, 2);
      html = renderTrainingLoadCoachHtml();
      assert.match(html, /class="gpexe-success" role="status"><p><strong>Already imported\.<\/strong> Nothing more was written\./, "already imported is a success, not a refusal");
      assert.ok(!/class="gpexe-refused"/.test(html));
      assert.ok(!/data-action="training-load-gpexe-approve"/.test(html));
      assert.equal(state.trainingLoad.gpexe.uncertain["cand-1"], undefined, "the outcome is final now");
    }
  }
});

test("approve: a coach without the right sees why, and no approve button", async () => {
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true, canApprove: false } } }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /You can(?:'|&#039;)t import this session\. Ask your club administrator\./, "P1: who to ask, in a coach's words, always true");
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(html));
});

test("check now: sends the chosen window, follows the check until it ends, then reloads the candidates", async () => {
  resetState();
  let polls = 0;
  installFetchMock(gpexeServer({
    checks: {
      start: () => ({ status: 202, body: { check: { id: "chk-1", status: "running", window: { from: "2026-09-01", to: "2026-09-14" }, sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0 } } }),
      poll: () => {
        polls += 1;
        return { status: 200, body: { check: { id: "chk-1", status: polls < 2 ? "running" : "succeeded", window: { from: "2026-09-01", to: "2026-09-14" }, finishedAt: "2026-09-18T10:00:00Z", sessionsSeen: 2, candidatesNew: 1, candidatesChanged: 0, candidatesUnchanged: 1, error: null } } };
      },
    },
  }));
  await openImports();
  const before = fetchCalls.filter((c) => c.url.includes("/candidates")).length;
  // P4: the days come with the button (the period chooser's "Search ..."), never from a field.
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-check", from: "2026-09-01", to: "2026-09-14" }), { renderTrainingLoad: render });
  const start = fetchCalls.find((c) => c.url.endsWith("/checks") && c.method === "POST");
  assert.deepEqual(start.body, { from: "2026-09-01", to: "2026-09-14" });
  assert.equal(polls, 2);
  assert.equal(state.trainingLoad.gpexe.check.status, "succeeded");
  assert.ok(fetchCalls.filter((c) => c.url.includes("/candidates")).length > before, "candidates reloaded after the check");
  assert.match(renderTrainingLoadCoachHtml(), /2 sessions in GPEXE: 1 not seen by OptiMove before, 0 changed, 1 unchanged/);
});

test("workspace switch: the GPEXE view starts over, and a check still being followed for the old workspace stops", async () => {
  resetState();
  installFetchMock(gpexeServer({}));
  await openImports();
  const old = state.trainingLoad.gpexe;
  const oldGeneration = old.generation;
  resetTrainingLoadForWorkspaceChange();
  assert.equal(old.generation, oldGeneration + 1, "the old object's generation is bumped, so its polling stops");
  assert.equal(state.trainingLoad.gpexe.teamId, "");
  assert.equal(state.trainingLoad.gpexe.candidates, null);
});

// ---------------------------------------------------------------------------
// Internal review of F3a (code-reviewer): section loading from app.js, lost
// answers, a check left mid-way, closing while approving, refusal refresh.
// ---------------------------------------------------------------------------

test("entering Training Load or switching workspace while on 'imports' loads GPEXE, never the weekly loader", async () => {
  const { loadTrainingLoadSectionData } = await import("../training-load-actions.js");
  resetState({ type: "team", scopeId: TEAM_B });
  installFetchMock(gpexeServer({}));
  state.trainingLoad.section = "imports";
  resetTrainingLoadForWorkspaceChange();
  await loadTrainingLoadSectionData(state.trainingLoad.section, render);
  assert.ok(fetchCalls.some((c) => c.url === `/api/training-load/gpexe/teams/${TEAM_B}/status`));
  assert.ok(!fetchCalls.some((c) => c.url.startsWith("/api/training-load/weekly")));
  assert.ok(!/No team in this workspace/.test(renderTrainingLoadCoachHtml()));
  // app.js uses the same helper for the tab entry and the workspace switch.
  const { readFileSync } = await import("node:fs");
  const appSource = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(appSource, /loadTrainingLoadSectionData\(state\.trainingLoad\.section, renderTrainingLoad\)/);
  assert.ok(!/: loadTrainingLoadWeekly\(state\.trainingLoad\.section/.test(appSource), "no weekly fallback for every other section left in app.js");
});

test("approve: a lost answer (fetch throws) or a 502 without JSON is never 'nothing was imported', and the check reads the candidate", async () => {
  for (const kind of ["throw", "502"]) {
    resetState();
    let approved = false;
    const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
    installFetchMock(async (call) => {
      if (call.url.endsWith("/approve")) {
        approved = true;
        if (kind === "throw") throw new TypeError("Failed to fetch");
        return { status: 502, body: undefined };
      }
      if (/\/candidates\/cand-1$/.test(call.url) && approved) {
        return { status: 200, body: { candidate: candidateDetail({ summary: { status: "imported" }, approval: { id: "appr-5", approvedAt: "2026-09-18T10:00:00Z", basis: "team_grant", import: { counts: { created: 4 } } } }) } };
      }
      return base(call);
    });
    await openImports();
    await openCandidate();
    await approve();
    let html = renderTrainingLoadCoachHtml();
    assert.match(html, /We can't tell yet whether this session was imported\./, kind);
    assert.ok(!/Nothing was imported/.test(html), kind);
    assert.ok(!/data-action="training-load-gpexe-approve"/.test(html), kind);
    await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-verify" }), { renderTrainingLoad: render });
    assert.ok(!fetchCalls.some((c) => c.url.includes("/approvals/")), "no approval id to read after a lost answer");
    html = renderTrainingLoadCoachHtml();
    assert.match(html, /Checked: the import is in OptiMove\./, kind);
  }
});

test("approve: only a 4xx with a JSON error, or the server's own internal_error, counts as 'nothing was imported'", async () => {
  const { isDefiniteRefusal } = await import("../gpexe-import-data.js");
  assert.equal(isDefiniteRefusal({ status: 409, data: { error: "preview_changed" } }), true);
  assert.equal(isDefiniteRefusal({ status: 403, data: { error: "not_an_approver" } }), true);
  assert.equal(isDefiniteRefusal({ status: 500, data: { error: "internal_error" } }), true);
  assert.equal(isDefiniteRefusal({ status: 500, data: { error: "serverError" } }), false);
  assert.equal(isDefiniteRefusal({ status: 503, data: { error: "import_outcome_unknown" } }), false);
  assert.equal(isDefiniteRefusal({ status: 502, data: null }), false);
  assert.equal(isDefiniteRefusal({ status: 0, data: null }), false);
});

test("check: leaving the tab mid-check and coming back resumes it, and a finished check unlocks Check now", async () => {
  resetState();
  let serverCheck = { id: "chk-1", status: "running", window: { from: "2026-09-05", to: "2026-09-18" }, sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0 };
  const base = gpexeServer({
    checks: {
      start: () => ({ status: 202, body: { check: serverCheck } }),
      poll: () => ({ status: 200, body: { check: serverCheck } }),
    },
  });
  installFetchMock(async (call) => {
    if (call.url.endsWith("/status")) return { status: 200, body: { ...status(), lastCheck: serverCheck } };
    return base(call);
  });
  await openImports();
  // During the first wait between polls the coach goes to Overview.
  setGpexePollDelayForTests(async () => { state.trainingLoad.section = "overview"; });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-check" }), { renderTrainingLoad: render });
  setGpexePollDelayForTests(() => Promise.resolve());
  assert.equal(state.trainingLoad.gpexe.check.status, "running", "left while running");
  serverCheck = { ...serverCheck, status: "succeeded", finishedAt: "2026-09-18T10:00:00Z", sessionsSeen: 1, candidatesNew: 1 };
  await openImports();
  assert.equal(state.trainingLoad.gpexe.check.status, "succeeded");
  assert.ok(renderTrainingLoadCoachHtml().includes('data-action="training-load-gpexe-period-toggle" aria-expanded="false" aria-controls="imports-period" >Find new sessions'), "the check button is enabled again");
});

test("check (J19 U1): a failed poll keeps the running search on screen with a note, is tried again a bounded number of times, and then stops without clearing the search", async () => {
  resetState();
  const running = { id: "chk-2", status: "running", startedAt: "2026-09-18T09:58:00Z", window: { from: "2026-09-05", to: "2026-09-18" }, sessionsSeen: 4, candidatesNew: 1, candidatesChanged: 0, candidatesUnchanged: 3 };
  let polls = 0;
  installFetchMock(gpexeServer({
    checks: { start: () => ({ status: 202, body: { check: running } }), poll: () => { polls += 1; return { status: 500, body: { error: "serverError" } }; } },
  }));
  await openImports();
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-check" }), { renderTrainingLoad: render });
  assert.equal(polls, 4, "the first failure and three retries, then polling stops");
  const page = renderTrainingLoadCoachHtml();
  assert.match(page, /Finding sessions/, "the running search is still shown");
  // IMP1: what is honestly known while a search runs - the sessions read so far (a running check gives no total).
  assert.match(page, /Reading sessions from GPEXE\.\.\. 4 sessions found so far\./);
  assert.match(page, /role="progressbar"/);
  assert.match(page, /Progress is no longer refreshing\. The search may still be running - do not start another one; use Refresh status\./);
  assert.match(page, /data-action="training-load-gpexe-period-toggle"[^>]*disabled/, "Find new sessions stays off while the search is running");
  assert.match(page, /data-action="training-load-gpexe-refresh-status"[^>]*>Refresh status</);
  assert.equal(state.trainingLoad.gpexe.check?.id, "chk-2", "the check is not cleared");
});

test("check (J19 U1): a poll that recovers clears the note and the failure count", async () => {
  resetState();
  const running = { id: "chk-3", status: "running", startedAt: "2026-09-18T09:58:00Z", window: { from: "2026-09-05", to: "2026-09-18" }, sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0 };
  let polls = 0;
  installFetchMock(gpexeServer({
    checks: {
      start: () => ({ status: 202, body: { check: running } }),
      poll: () => {
        polls += 1;
        if (polls <= 2) return { status: 500, body: { error: "serverError" } };
        return { status: 200, body: { check: { ...running, status: "succeeded", finishedAt: "2026-09-18T10:00:00Z", sessionsSeen: 2, error: null } } };
      },
    },
  }));
  await openImports();
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-check" }), { renderTrainingLoad: render });
  assert.equal(polls, 3);
  assert.equal(state.trainingLoad.gpexe.check.status, "succeeded");
  assert.equal(state.trainingLoad.gpexe.pollFailures, 0);
  assert.equal(state.trainingLoad.gpexe.pollNote, "");
  assert.ok(!/Could not refresh|no longer refreshing/.test(renderTrainingLoadCoachHtml()));
});

test("approve: the dialog cannot be closed while the approval is running, so its answer is never lost", async () => {
  resetState();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onApprove: async () => {
      await gate;
      return { status: 503, body: { error: "import_outcome_unknown", message: "...", verify: { candidateId: "cand-1", approvalId: "appr-7", candidateHref: "/c", approvalHref: "/a" } } };
    },
  }));
  await openImports();
  await openCandidate();
  const approving = approve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(renderTrainingLoadCoachHtml(), /data-action="training-load-gpexe-close"[^>]*disabled/);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-close" }), { renderTrainingLoad: render });
  assert.ok(state.trainingLoad.gpexe.detail, "still open");
  release();
  await approving;
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /We can't tell yet whether this session was imported\./);
  assert.match(html, /data-action="training-load-gpexe-verify"/);
});

test("approve: a 409 already_imported refreshes the candidate, so no Approve button is left next to the refusal", async () => {
  resetState();
  let refused = false;
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onCandidate: () => ({ status: 200, body: { candidate: candidateDetail(refused ? { summary: { status: "imported", approvalBlockers: ["already_imported"] }, approval: { id: "appr-1", approvedAt: "2026-09-18T10:00:00Z", basis: "platform_admin", import: { counts: {} } } } : {}) } }),
    onApprove: () => { refused = true; return { status: 409, body: { error: "already_imported", message: "This candidate has already been imported." } }; },
  }));
  await openImports();
  await openCandidate();
  await approve();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /<strong>Already imported\.<\/strong> Nothing more was written\./);
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(html));
});

test("dates are shown on the local clock: day and time from the same clock", async () => {
  resetState();
  const utcLate = "2026-09-16T22:30:00Z";
  const local = new Date(utcLate);
  // U6a-2 (D5): the row reads "Wed 16.09. · <title>" and the time beside it - both from the local clock.
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][local.getDay()];
  const expected = `${day} ${String(local.getDate()).padStart(2, "0")}.${String(local.getMonth() + 1).padStart(2, "0")}.`;
  const time = `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
  const base = gpexeServer({});
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) return { status: 200, body: { candidates: [candidateSummary({ sessionStartedAt: utcLate })] } };
    return base(call);
  });
  await openImports();
  assert.ok(renderTrainingLoadCoachHtml().includes(expected), expected);
  assert.ok(renderTrainingLoadCoachHtml().includes(`<span class="muted">${time}</span>`), time);
});

test("approve: after a lost answer a still-pending candidate is never 'checked: not imported' - the first approval may still be running", async () => {
  resetState();
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onApprove: () => { throw new TypeError("Failed to fetch"); },
  }));
  await openImports();
  await openCandidate();
  await approve();
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-verify" }), { renderTrainingLoad: render });
  const html = renderTrainingLoadCoachHtml();
  assert.ok(!/it was not imported/.test(html), "a single read after a lost answer proves nothing");
  assert.match(html, /The import is not visible yet; we are still checking the result\./);
  assert.match(html, /data-action="training-load-gpexe-approve"/, "approving again is offered: the server refuses a duplicate");
  assert.equal(state.trainingLoad.gpexe.detail.outcome.verified, "not_visible_yet");
});

test("main screen speaks to the coach: check for new sessions, needs a decision, imported, and one next step per session", async () => {
  resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) {
      return { status: 200, body: { candidates: [
        candidateSummary({ id: "c-new", label: "Training A" }),
        candidateSummary({ id: "c-chg", label: "Training B", changesToImported: 2, reasons: [{ code: "changes_to_imported_results", count: 2 }] }),
        // A blocked row whose answer carries no code (an older server): the
        // row still asks to be opened, never a raw code.
        candidateSummary({ id: "c-blk", label: "Match C", status: "blocked", previewStatus: "blocked", approvalBlockers: ["blocked"], blockedCode: undefined }),
        candidateSummary({ id: "c-imp", label: "Training D", status: "imported", approvalBlockers: ["already_imported"] }),
      ] } };
    }
    return base(call);
  });
  await openImports();
  await new Promise((resolve) => setImmediate(resolve));
  const html = renderTrainingLoadCoachHtml();
  // U6a: the state bar and the buckets say what the old next-step line said; there is no second line.
  assert.ok(!/class="gpexe-next"/.test(html), "no next-step line repeats the list");
  assert.match(html, /<h3>Ready to import \(1\)<\/h3>/, "the ready session is listed");
  assert.ok(html.indexOf('class="imports-statusbar"') < html.indexOf('Needs you ('), "the state bar comes before the buckets");
  const mainScreen = html.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "");
  assert.ok(!/GPEXE team 980|Reads GPEXE team/.test(mainScreen), "the GPEXE team id is only in Technical details");
  assert.match(html, /<dt>GPEXE team id<\/dt><dd>980<\/dd>/);
  assert.ok(!/candidates/i.test(mainScreen.replace(/data-[a-z-]+="[^"]*"/g, "")), "no 'candidates' jargon");
  assert.match(html, />Find new sessions</);
  assert.match(html, /<h3>Needs you \(2\)<\/h3>/);
  assert.match(html, /<h3>Ready to import \(1\)<\/h3>/);
  assert.match(html, /<h3>Imported \(1\)<\/h3>/);
  const readyRow = html.slice(html.indexOf('data-candidate-id="c-new"'), html.indexOf("</button>", html.indexOf('data-candidate-id="c-new"')));
  assert.ok(!/gpexe-candidate-next/.test(readyRow), "a ready session carries no step - there is nothing to decide");
  assert.match(html, /Training B[\s\S]*2 changes to results already imported - review and accept them, then import\./);
  assert.match(html, /Match C[\s\S]*Open it to see what is in the way\./);
  assert.ok(!/Show replaced versions/.test(mainScreen), "the replaced-versions switch lives under Technical details only");
  for (const code of ["preview_changed", "changes_need_acceptance", "import_outcome_unknown", "already_imported", "snapshot_expired_check_again"]) {
    assert.ok(!html.includes(code), `no API code on the main screen: ${code}`);
  }
});

test("blocked steps speak to the coach: no field names or runbook paths in the main text, the server's wording only in Technical details", async () => {
  resetState();
  platformView(); // P1: the platform admin's own wording (O5); the coach's is P1 3
  const serverStep = 'Make the OptiMove athlete (previousAthleteId) an active member of the team again, then press "Check now". Or a platform admin undoes the earlier import of this session (docs/runbooks/gpexe-undo-imported-session.md; for a persistent database that needs its own approval first), and the session is checked again.';
  installFetchMock(gpexeServer({
    onCandidate: () => ({ status: 200, body: { candidate: candidateDetail({
      summary: blockedSummary("identities_missing_from_source"),
      blocked: { code: "identities_missing_from_source", message: "Results imported earlier would be left behind.", gpexeAthleteIds: ["101"],
        resolution: [{ gpexeAthleteId: "101", previousAthleteId: "ath-1", cause: "athlete_not_in_team", action: "restore_team_membership", step: serverStep }] },
    }) } }),
  }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  const ol = html.slice(html.indexOf("<ol>"), html.indexOf("</ol>"));
  assert.match(ol, /Make Ana Example an active member of the team again, then find new sessions\. Or ask a platform admin to undo the earlier import\./);
  assert.ok(!/previousAthleteId|docs\/runbooks|Check now/.test(ol), ol);
  assert.match(html, /Technical details[\s\S]*restore_team_membership: [\s\S]*docs\/runbooks\/gpexe-undo-imported-session\.md/);
});

test("a failed outcome check is listed in Technical details", async () => {
  resetState();
  platformView(); // P1: the platform admin's own wording (O5); the coach's is P1 3
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onApprove: () => ({ status: 503, body: { error: "import_outcome_unknown", message: "...", verify: { candidateId: "cand-1", approvalId: "appr-3", candidateHref: "/c", approvalHref: "/a" } } }),
    onApproval: () => ({ status: 500, body: { error: "internal_error" } }),
  }));
  await openImports();
  await openCandidate();
  await approve();
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-verify" }), { renderTrainingLoad: render });
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /Still not clear\. Check again in a moment\./);
  assert.match(html, /Technical details[\s\S]*Check error<\/dt><dd>500 internal_error/);
  assert.ok(!/Ask a platform admin to check this import/.test(html), "not after one check");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-verify" }), { renderTrainingLoad: render });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-verify" }), { renderTrainingLoad: render });
  assert.match(renderTrainingLoadCoachHtml(), /Still not confirmed after 3 checks\.<\/strong> Ask a platform admin to check this import/);
});

test("blocked sessions: the coach reads why and what to do; the server's message (with GPEXE ids) is only in Technical details", async () => {
  const cases = [
    { code: "unsupported_category", message: 'team_session 8002 category "OFFICIAL MATCH" is not importable in the pilot.', session: { categoryName: "OFFICIAL MATCH" },
      reason: /&quot;OFFICIAL MATCH&quot; sessions are not imported from GPEXE\./, step: /No action needed - it stays out of OptiMove\./ },
    { code: "thresholds_not_valid_for_session", message: "thresholds 1473 (valid 2025-01-01 – open) do not cover session start 2024-12-01T10:00:00.000Z.",
      reason: /thresholds \(speed and power zones\) are missing or don(?:'|&#039;)t cover this session(?:'|&#039;)s date\./, step: /Check the team thresholds in GPEXE, then find new sessions\./ },
    { code: "track_missing", message: "track 9005 for athlete 104 was not fetched.",
      reason: /GPEXE sent incomplete or inconsistent data for this session\./, step: /Find new sessions again later\./ },
    { code: "binding_conflict", message: "event 3f2c... is bound to a different threshold set.",
      reason: /conflicts with data already in OptiMove/, step: /Ask a platform admin to look at it/ },
  ];
  for (const k of cases) {
    resetState();
  platformView(); // P1: the platform admin's own wording (O5); the coach's is P1 3
    installFetchMock(gpexeServer({
      onCandidate: () => ({ status: 200, body: { candidate: { ...candidateDetail({ summary: blockedSummary(k.code, { label: "GPEXE OFFICIAL MATCH 2026-09-16T17:00:00", sessionType: k.session?.categoryName || null }) }),
        preview: { ...candidateDetail().preview, status: "blocked", blocked: { code: k.code, message: k.message }, session: k.session || {}, athletes: [], teamAthletesWithoutGpexeRecord: [] } } } }),
    }));
    await openImports();
    await openCandidate();
    const html = renderTrainingLoadCoachHtml();
    const block = html.slice(html.indexOf('class="gpexe-blocked"'), html.indexOf('<details class="gpexe-tech">', html.indexOf('class="gpexe-blocked"')));
    assert.match(block, k.reason, k.code);
    assert.match(block, k.step, k.code);
    assert.ok(!block.includes(k.message) && !block.includes(k.code), `${k.code}: no server message or code in the main text`);
    assert.ok(html.includes(`<dt>Server message</dt><dd>${k.message.replaceAll('"', "&quot;")}</dd>`), `${k.code}: server message in Technical details`);
    assert.match(html, /aria-label="Official match · \d\d\.\d\d\.\d{4} \d\d:\d\d"/, "a plain-words title and a DD.MM.YYYY date, no raw timestamp");
  }
});

// J17 section 6 (9-B): the eight codes of a mapped import that block a whole session, with the server's sentences
// (backend/src/gpexeImportPreview.js BLOCK_MESSAGES) and the coach's one sentence (gpexeImportAudience.js).
const SETUP_BLOCKS = {
  mapping_not_usable: "This session can't be imported through the team's mappings and GPEXE binding as they stand.",
  source_threshold_contract_mismatch: "GPEXE's team thresholds or zones for this session are not the ones a mapping is defined for.",
  source_unit_mismatch: "A mapping's source unit is not the proven unit of its GPEXE field.",
  source_shape_mismatch: "GPEXE sent a mapped value in another shape than its field has.",
  no_mapped_values: "No value of this session can be imported: either no mapping switched on for this team gives a value for this session, or every mapped value was left out (see Left out under each athlete).",
  source_instance_held: "Another team's GPEXE source instance holds this GPEXE team.",
  source_instance_changed: "This team's GPEXE source instance names another GPEXE team.",
  session_imported_under_another_instance: "This session was imported earlier under another GPEXE source instance.",
};
const COACH_SETUP = "This session can't be imported until an administrator finishes its data setup.";
const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
function setupServer(sourceCode, message) {
  const summary = { id: "c-setup", label: "Training setup", status: "blocked", previewStatus: "blocked", approvalBlockers: ["blocked"], blockedCode: "data_setup_incomplete", blockedSourceCode: sourceCode, previewHash: null };
  return gpexeServer({
    candidateList: [candidateSummary(summary)],
    onCandidate: () => {
      const d = candidateDetail({ summary });
      return { status: 200, body: { candidate: { ...d, previewHash: null, preview: { ...d.preview, status: "blocked", blocked: message === undefined ? { code: sourceCode } : { code: sourceCode, message }, athletes: [], teamAthletesWithoutGpexeRecord: [] } } } };
    },
  });
}
// U6a: a row is found by its own open button (U6a-2 adds group buttons with the same id).
// Fix flow (slice 1): a coach's row in a Fix group opens the step sheet, every other row the review.
const rowIdx = (h, id) => Math.max(h.indexOf(`class="gpexe-candidate" data-action="training-load-gpexe-open" data-candidate-id="${id}"`), h.indexOf(`class="gpexe-candidate" data-action="training-load-gpexe-fix" data-candidate-id="${id}"`));
const setupRowStep = (h) => {
  const at = rowIdx(h, "c-setup");
  return h.slice(at, h.indexOf("</button>", at)).match(/<span class="gpexe-candidate-next">([^<]+)<\/span>/)?.[1];
};
const setupBlock = (h) => h.slice(h.indexOf('class="gpexe-blocked"'), h.indexOf('<details class="gpexe-tech">', h.indexOf('class="gpexe-blocked"')));

test("data setup (9-B): an administrator reads each mapping block's precise sentence (the server's own when the review has it) and step, the same step on the row and in the review - never the coach's sentence or a conflict with data already in OptiMove", async () => {
  const steps = {};
  for (const [code, message] of Object.entries(SETUP_BLOCKS)) {
    resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
    installFetchMock(setupServer(code, `${message} [server]`));
    await openImports();
    let html = renderTrainingLoadCoachHtml();
    const step = setupRowStep(html);
    assert.ok(step, `${code}: a step on the row`);
    assert.ok(!/look at it/.test(step), `${code}: not the conflict step`);
    steps[code] = step;
    await openCandidate("c-setup");
    html = renderTrainingLoadCoachHtml();
    const block = setupBlock(html);
    assert.ok(block.includes(esc(`${message} [server]`)), `${code}: the server's sentence for the precise code`);
    assert.ok(!block.includes(esc(COACH_SETUP)), `${code}: not the coach's sentence`);
    assert.ok(!/conflicts with data already in OptiMove/.test(html), `${code}: never a conflict`);
    assert.equal(block.match(/<strong>What to do:<\/strong> ([^<]+)<\/p>/)?.[1], step, `${code}: the row's step is the review's`);
    assert.ok(!block.includes(code), `${code}: the code only under Technical details`);
    assert.match(html, new RegExp(`<dt>Code</dt><dd>${code}</dd>`));
    // Without the server's sentence, the screen's own one for that code.
    resetState();
    installFetchMock(setupServer(code));
    await openImports();
    await openCandidate("c-setup");
    assert.ok(setupBlock(renderTrainingLoadCoachHtml()).includes(esc(message)), `${code}: the screen's own sentence`);
  }
  assert.match(steps.mapping_not_usable, /Training Load &gt; Data configuration &gt; Mappings/);
  // UX M1 (9-B): no_mapped_values also covers "every mapped value left out", so the step names both.
  assert.match(steps.no_mapped_values, /Check which mappings are switched on for this team and the levels they cover .*, and any reasons under Left out; then find new sessions\./);
  // UX M2: mapping_not_usable is a catch-all - the step names the binding too and the way out.
  assert.match(steps.mapping_not_usable, /Settings &gt; Source connections/);
  // Phase 7h (J14 section 8) and 7h-F (decision 1 at 7h-B's GO: the
  // ux-design-reviewer's wording): who fixes what - the club's admin its own
  // mappings there, a platform administrator system mappings and field
  // confirmations.
  assert.match(steps.mapping_not_usable, /then find new sessions\. The club&#039;s admin changes the club&#039;s own mappings there\. If both look right, ask a platform administrator, who handles system mappings and field confirmations \(give them the Technical details\)\./);
  // UX L3: a shape or instance problem is a platform administrator's step, never a screen where nothing is wrong.
  assert.match(steps.source_shape_mismatch, /ask a platform administrator to check that GPEXE field/);
  assert.match(steps.source_instance_held, /Ending a held source instance is a platform administrator(?:'|&#039;)s step/);
  for (const code of ["source_instance_held", "source_instance_changed"]) assert.match(steps[code], /Settings &gt; Source connections/, code);
  // UX re-review LOW-c: ending an instance never lifts this one, so its step sends nobody there.
  assert.match(steps.session_imported_under_another_instance, /OptiMove never imports one GPEXE session twice, so this session stays out; ending or changing a source instance does not change that\./);
  assert.ok(!/Ending a held source instance/.test(steps.session_imported_under_another_instance));
});

test("data setup (9-B): a coach reads one sentence and one step for every mapping block - never a precise sentence, a code or a conflict with data already in OptiMove", async () => {
  resetState();
  installFetchMock(setupServer("data_setup_incomplete", COACH_SETUP));
  await openImports();
  let html = renderTrainingLoadCoachHtml();
  const step = setupRowStep(html);
  assert.equal(step, "Ask your club administrator to finish the data setup of this team, then find new sessions.", "P1 (O5): a coach asks the club administrator");
  await openCandidate("c-setup");
  html = renderTrainingLoadCoachHtml();
  const block = setupBlock(html);
  assert.ok(block.includes(`<strong>Can't be imported yet.</strong> ${esc(COACH_SETUP)}`), block);
  assert.equal(block.match(/<strong>What to do:<\/strong> ([^<]+)<\/p>/)?.[1], step);
  for (const message of Object.values(SETUP_BLOCKS)) assert.ok(!html.includes(esc(message)), `no administrator sentence: ${message}`);
  assert.ok(!/conflicts with data already in OptiMove/.test(html));
  assert.ok(!html.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "").includes("data_setup_incomplete"), "the code only under Technical details");
});

test("nothing new: a session whose linked athletes are imported is under Imported; one in which nobody is linked yet asks for links instead of reading as done", async () => {
  resetState();
  platformViewOn = true; // P4c: the Imported and Stays out lists are the platform admin's only
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) return { status: 200, body: { candidates: [
      candidateSummary({ id: "c-same", label: "Training E", previewStatus: "no_changes", counts: { created: 0, unchanged: 5, athletesNotImported: 0 } }),
      candidateSummary({ id: "c-nolink", label: "Training F", previewStatus: "no_changes", counts: { created: 0, unchanged: 0, athletesNotImported: 3 }, reasons: [{ code: "no_linked_athlete", count: 3 }] }),
    ] } };
    return base(call);
  });
  await openImports();
  const html = renderTrainingLoadCoachHtml();
  const imported = html.slice(html.indexOf("<h3>Imported (1)</h3>"));
  assert.match(imported, /Training E[\s\S]*nothing new/);
  assert.ok(!/Training F/.test(imported.slice(0, imported.indexOf("</section>"))), "a session with nobody linked is not 'done'");
  const attention = html.slice(html.indexOf("Needs you (1)"), html.indexOf("Ready to import ("));
  assert.match(attention, /Link the GPEXE athletes of this session to the athletes of your team\./);
  assert.match(attention, /Training F[\s\S]*no linked athlete/, "the row keeps its fact; the group gives the step (P3)");
  assert.match(html, /<h3>Ready to import \(0\)<\/h3>/);
  assert.ok(!/Up to date/.test(html.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "")), "no 'up to date' group any more");
});

test("blocked sessions in the list: sorted from the list's own code with no detail read; a session that stays out for good asks for nothing, every other block shows the detail's own step", async () => {
  resetState();
  platformViewOn = true; // P4c: the Imported and Stays out lists are the platform admin's only
  const blockedCases = {
    "c-match": { code: "unsupported_category", message: 'team_session 8002 category "OFFICIAL MATCH" is not importable in the pilot.', categoryName: "OFFICIAL MATCH" },
    "c-thr": { code: "thresholds_not_valid_for_session", message: "thresholds 1473 do not cover session start." },
    "c-stats": { code: "session_stats_invalid", message: "team_session 8003 has is_stats_valid=false." },
    "c-none": { code: "no_importable_participants", message: "team_session 8004 has no importable athlete." },
    "c-data": { code: "track_missing", message: "track 9005 for athlete 104 was not fetched." },
    "c-conf": { code: "binding_conflict", message: "event bound to a different threshold set." },
  };
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) {
      return { status: 200, body: { candidates: [
        candidateSummary({ id: "c-ok", label: "Training OK" }),
        ...Object.keys(blockedCases).map((id) => candidateSummary({ id, label: `Session ${id}`, ...blockedSummary(blockedCases[id].code, { sessionType: blockedCases[id].categoryName || null }), lastSeenAt: "2026-09-18T10:00:00Z" })),
      ] } };
    }
    const m = call.url.match(/\/candidates\/(c-[a-z]+)$/);
    if (m && blockedCases[m[1]]) {
      const k = blockedCases[m[1]];
      const detail = candidateDetail({ summary: { id: m[1], ...blockedSummary(k.code, { sessionType: k.categoryName || null }) } });
      return { status: 200, body: { candidate: { ...detail, preview: { ...detail.preview, status: "blocked", blocked: { code: k.code, message: k.message }, session: { categoryName: k.categoryName || null }, athletes: [], teamAthletesWithoutGpexeRecord: [] } } } };
    }
    return base(call);
  });
  await openImports();
  await new Promise((resolve) => setImmediate(resolve));
  let html = renderTrainingLoadCoachHtml();
  assert.equal(fetchCalls.filter((c) => /\/candidates\/[^/?]+$/.test(c.url)).length, 0, "the list is sorted without reading any session's detail");

  // The match: its own collapsed group, badge "Not imported", no call to act.
  assert.match(html, /<h3>Ready to import \(1\)<\/h3>/, "only the approvable session is ready");
  assert.match(html, /<h3>Stays out \(1\)<\/h3>/);
  const out = html.slice(html.indexOf("<h3>Stays out"));
  assert.match(out, /Session types OptiMove does not import\. Nothing to do\.[\s\S]*Session c-match/);
  assert.ok(!/fix|Next:|gpexe-candidate-next/.test(out.slice(0, out.indexOf("</section>"))), "the excluded session asks for nothing");

  // Every other block is in Needs attention, and the row's step is exactly
  // the detail's "What to do".
  assert.match(html, /<h3>Needs you \(5\)<\/h3>/);
  assert.ok(!/class="gpexe-next"/.test(html), "no next-step line repeats the list");
  for (const id of ["c-thr", "c-stats", "c-none", "c-data", "c-conf"]) {
    const row = html.slice(rowIdx(html, id), html.indexOf("</button>", rowIdx(html, id)));
    const rowStep = row.match(/<span class="gpexe-candidate-next">([^<]+)<\/span>/)?.[1];
    assert.ok(rowStep, `${id}: a next step in the list`);
    await openCandidate(id);
    const detailHtml = renderTrainingLoadCoachHtml();
    const detailStep = detailHtml.match(/<strong>What to do:<\/strong> ([^<]+)<\/p>/)?.[1];
    assert.equal(rowStep.toLowerCase(), detailStep.toLowerCase(), `${id}: the list's next step is the detail's step`);
    assert.match(detailHtml, /<strong>Can't be imported yet\.<\/strong>/, id);
    assert.match(detailHtml, /gpexe-detail-meta">\s*<span class="gpexe-badge is-blocked">Can&#039;t be imported yet<\/span>/, `${id}: the review's badge is the list's`);
    assert.ok(!/gpexe-approve-note|Cannot be approved/.test(detailHtml), `${id}: no approve note under a block`);
    await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-close" }), { renderTrainingLoad: render });
  }

  // And the match's detail says the same as its row.
  await openCandidate("c-match");
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /<strong>Not imported\.<\/strong> &quot;OFFICIAL MATCH&quot; sessions are not imported from GPEXE\./);
  assert.match(html, /<strong>What to do:<\/strong> No action needed - it stays out of OptiMove\./);
  assert.match(html, /gpexe-detail-meta">\s*<span class="gpexe-badge is-excluded">Stays out<\/span>/, "the review's badge is the list's (P1: the tab's word)");
  assert.ok(!/gpexe-approve-note|Cannot be approved|Blocked - open it/.test(html), "the match asks for nothing");
});

test("when nothing needs a decision but some sessions can't be imported yet, the next-step line says so", async () => {
  resetState();
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) return { status: 200, body: { candidates: [candidateSummary({ id: "c-thr", ...blockedSummary("thresholds_missing") })] } };
    return base(call);
  });
  await openImports();
  assert.ok(!/class="gpexe-next"/.test(renderTrainingLoadCoachHtml()), "no next-step line repeats the list");
  assert.match(renderTrainingLoadCoachHtml(), /<h3>Needs you \(1\)<\/h3>/);
  assert.match(renderTrainingLoadCoachHtml(), /Check the team thresholds in GPEXE, then find new sessions\./);
});

test("after a check ends, a newly blocked session is sorted from the list answer alone - no detail read", async () => {
  resetState();
  platformViewOn = true; // P4c: the Imported and Stays out lists are the platform admin's only
  let afterCheck = false;
  const base = gpexeServer({
    checks: {
      start: () => ({ status: 202, body: { check: { id: "chk-9", status: "running", window: { from: "2026-09-05", to: "2026-09-18" }, sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0 } } }),
      poll: () => { afterCheck = true; return { status: 200, body: { check: { id: "chk-9", status: "succeeded", window: { from: "2026-09-05", to: "2026-09-18" }, finishedAt: "2026-09-18T10:00:00Z", sessionsSeen: 1, candidatesNew: 1, candidatesChanged: 0, candidatesUnchanged: 0, error: null } } }; },
    },
  });
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) {
      return { status: 200, body: { candidates: afterCheck ? [candidateSummary({ id: "c-m", label: "GPEXE OFFICIAL MATCH", ...blockedSummary("unsupported_category", { sessionType: "OFFICIAL MATCH" }) })] : [] } };
    }
    return base(call);
  });
  await openImports();
  let paintedOut = false;
  const paint = () => { if (/Stays out \(1\)/.test(renderTrainingLoadCoachHtml())) paintedOut = true; };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-check" }), { renderTrainingLoad: paint });
  for (let i = 0; i < 20 && !paintedOut; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(paintedOut, "the match is under Stays out as soon as the list after the check is painted");
  assert.equal(fetchCalls.filter((c) => c.url.endsWith("/candidates/c-m")).length, 0, "no detail read for it");
});

// ---------------------------------------------------------------------------
// UX review of F3a (owner decision (b), 2026-09-19): linking an unknown GPEXE
// athlete is two steps with both sides shown, nothing is preselected, the
// session's values only help to find the athlete in GPEXE, and a review made
// before a link change is never approved. An uncertain outcome stays visible.
// ---------------------------------------------------------------------------

// Athlete 104 is not linked; GPEXE recorded a whole-session result and two
// drills for them. Team athletes without a record: Bo Example (ath-2) and
// Dario Example (ath-3, full name "Dario Petrov Example").
function linkDetail({ previewVersion = 3 } = {}) {
  const d = candidateDetail({ previewVersion });
  // A v2 preview's link context reads these values; a v3 preview's reads the
  // candidate's helperValues (R12) below, never its mapped values.
  const values = previewVersion === 2 ? [
    { metricKey: "gpexe_total_distance", label: "TotDist", unit: "m", previous: null, value: 5230, change: "added" },
    { metricKey: "gpexe_max_speed", label: "SPEEDmax", unit: "km/h", previous: null, value: 29.5, change: "added" },
    { metricKey: "gpexe_time_min", label: "TIME", unit: "min", previous: null, value: 74, change: "added" },
  ] : [{ ...V3_DISTANCE, value: "1111", sourceValue: "1111", previous: null, change: "added" }];
  const a104 = {
    ...d.preview.athletes[1],
    results: [
      { externalId: "athlete_session:4:full", level: "full", drillIndex: null, outcome: "not_imported", values },
      { externalId: "athlete_session:4:drill:0", level: "drill", drillIndex: 0, outcome: "not_imported", values: [] },
      { externalId: "athlete_session:4:drill:1", level: "drill", drillIndex: 1, outcome: "not_imported", values: [] },
    ],
  };
  return {
    ...d,
    ...(previewVersion === 2 ? {} : { helperValues: { ...d.helperValues, "104": { duration: 74, distance: 5230, maxSpeed: 29.5, drillRows: 2 } } }),
    athletes: { ...d.athletes, "ath-3": { name: "Dario Petrov Example" } },
    preview: {
      ...d.preview,
      athletes: [d.preview.athletes[0], a104],
      teamAthletesWithoutGpexeRecord: [
        { athleteId: "ath-2", participation: { status: "unknown" }, gps: { status: "no_record", reason: null } },
        { athleteId: "ath-3", participation: { status: "unknown" }, gps: { status: "no_record", reason: null } },
      ],
    },
  };
}

function linkPosts() {
  return fetchCalls.filter((c) => c.url.endsWith("/athlete-links") && c.method === "POST");
}

async function act(action, extra = {}) {
  await handleTrainingLoadAction(fakeAction({ action, ...extra }), { renderTrainingLoad: render });
}

test("link: no athlete is preselected, the session's values only help to find the athlete, and choosing alone sends nothing", async () => {
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) }));
  await openImports();
  await openCandidate();
  let html = renderTrainingLoadCoachHtml();
  const select = html.match(/<select class="gpexe-select"[^>]*data-gpexe-link-select="104"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(select, /<option value="" selected>Choose an athlete of the team<\/option>/);
  assert.equal((select.match(/selected/g) || []).length, 1, "only the empty choice is selected");
  // P1: the how-to is said once above the table, not on every row.
  assert.match(html, /Link each GPEXE athlete to the right athlete of your team\. The values on the row help you find them in GPEXE; if you are not sure, check there first\./);
  assert.ok(!/Link only if you are sure|They do not prove who it is/.test(html), "no per-row repetition");
  // J20-A2 follow-up: the link box in the review row is light; the values the server read
  // are in the row's own cells, not repeated in the box.
  const rowOf = html.slice(html.indexOf('class="gpexe-review-row is-needs_link"'));
  assert.match(rowOf, /5,230/);
  assert.match(rowOf, /29\.5/);
  assert.match(rowOf, /74/);
  assert.ok(!/gpexe-link-context/.test(html), "the row's link box does not repeat Time / Distance / Top speed");
  assert.ok(!/SPEEDmax|TotDist/.test(html));

  // Pressing "Link..." without a choice: nothing sent.
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  assert.equal(linkPosts().length, 0);
  assert.match(renderTrainingLoadCoachHtml(), /Choose the team athlete first\./);

  // A choice in the picker, then "Link...": still nothing sent - only the
  // confirmation is shown.
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  assert.equal(linkPosts().length, 0, "choosing an athlete does not link");
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /class="gpexe-review-row is-needs_link"[\s\S]*gpexe-link-confirm/, "the confirmation sits in the athlete's own row while linking");
  assert.match(html, /data-action="training-load-gpexe-link-cancel"[^>]*>Cancel<\/button>/);
  assert.match(html, /data-action="training-load-gpexe-link-confirm"[^>]*>Confirm link<\/button>/);
});

test("link values: a v3 review shows the helper values the server read from the session (helperValues) in the athlete's row, never the mapped values; a v2 review stored before 9-B still reads its own results; the link box does not repeat them", async () => {
  const rowOf = (h) => h.slice(h.indexOf('class="gpexe-review-row is-needs_link"'), h.indexOf("gpexe-review-link"));
  resetState();
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) }));
  await openImports();
  await openCandidate();
  let html = renderTrainingLoadCoachHtml();
  let row = rowOf(html);
  assert.match(row, /74/);
  assert.match(row, /5,230/);
  assert.match(row, /29\.5/);
  assert.ok(!/1,111/.test(row), "never the mapped value");
  assert.ok(!/gpexe-link-context/.test(html));

  resetState();
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: linkDetail({ previewVersion: 2 }) } }) }));
  await openImports();
  await openCandidate();
  // A review stored before 9-B has no helperValues: the row cannot show them, so the link box keeps them.
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /<li><span>Distance<\/span> <strong>5,230 m<\/strong><\/li><li><span>Top speed<\/span> <strong>29\.5 km\/h<\/strong><\/li><li><span>Time<\/span> <strong>74 min<\/strong><\/li>/);

  // Nothing the server could read for the athlete: no value is invented, no zero.
  resetState();
  const empty = linkDetail();
  empty.helperValues = { ...empty.helperValues, "104": { duration: null, distance: null, maxSpeed: null, drillRows: 0 } };
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: empty } }) }));
  await openImports();
  await openCandidate();
  html = renderTrainingLoadCoachHtml();
  assert.ok(!/gpexe-link-context/.test(html));
  assert.ok(!/5,230|29\.5/.test(rowOf(html)));
});

test("link: the confirmation names the GPEXE athlete by its list position and the athlete's full name together; Cancel sends nothing; Confirm sends exactly that link", async () => {
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) }));
  await openImports();
  await openCandidate();
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /<p class="gpexe-link-pair"><strong>GPEXE athlete 2<\/strong> → <strong>Dario Petrov Example<\/strong><\/p>/);
  // The consequence covers this session AND every session imported later.
  assert.match(html, /<p>Link GPEXE athlete 2 to Dario Petrov Example\? The review updates right away\. When this session is imported, this GPEXE athlete(?:'|&#039;)s results in this session, and in every GPEXE session imported later, will be imported as Dario Petrov Example\.<\/p>/);
  assert.match(html, /<p>You can unlink it before the session is imported\. Unlinking doesn(?:'|&#039;)t change results that are already imported: if the link turns out wrong after an import, those results can(?:'|&#039;)t be changed here — ask your club administrator\.<\/p>/, "P1: a coach asks the club administrator");
  assert.ok(!/Future GPEXE sessions/.test(html), "not only 'future' sessions");
  assert.ok(!/move their results|correct wrongly/.test(html), "no promise of a move or correct function");

  await act("training-load-gpexe-link-cancel");
  assert.equal(linkPosts().length, 0, "Cancel sends nothing");
  html = renderTrainingLoadCoachHtml();
  assert.ok(!/gpexe-link-confirm/.test(html));
  assert.match(html, /data-gpexe-link-select="104"/, "back to the picker");

  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  await act("training-load-gpexe-link-confirm");
  assert.equal(linkPosts().length, 1);
  assert.deepEqual(linkPosts()[0].body, { gpexeAthleteId: "104", athleteId: "ath-3" });
  assert.equal(confirmQuestions.length, 0, "no browser dialog: the confirmation is in the review");
});

test("link: after linking the old review can't be approved until a new check, and the wrong link can be removed right there", async () => {
  resetState();
  let checked = false;
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onCandidate: () => ({ status: 200, body: { candidate: { ...linkDetail(), lastSeenAt: checked ? "2026-09-19T10:00:05Z" : "2026-09-18T08:00:00Z" } } }),
    checks: {
      start: () => ({ status: 202, body: { check: { id: "chk-l", status: "running", startedAt: "2026-09-19T10:00:00Z", window: { from: "2026-09-05", to: "2026-09-18" }, sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0 } } }),
      poll: () => { checked = true; return { status: 200, body: { check: { id: "chk-l", status: "succeeded", startedAt: "2026-09-19T10:00:00Z", window: { from: "2026-09-05", to: "2026-09-18" }, finishedAt: "2026-09-19T10:00:10Z", sessionsSeen: 1, candidatesNew: 0, candidatesChanged: 1, candidatesUnchanged: 0, error: null } } }; },
    },
  }));
  await openImports();
  await openCandidate();
  assert.match(renderTrainingLoadCoachHtml(), /data-action="training-load-gpexe-approve"/, "approvable before the link");
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  await act("training-load-gpexe-link-confirm");

  let html = renderTrainingLoadCoachHtml();
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(html), "no Approve on a review made before the link");
  assert.match(html, /Athlete links changed after this review was made\.<\/strong> Update the review[\s\S]*find new sessions/);
  assert.match(html, /GPEXE athlete 2 is now linked to Dario Petrov Example\./);
  assert.match(html, /data-action="training-load-gpexe-unlink" data-link-id="link-2"[^>]*>Unlink Dario Petrov Example<\/button>/, "the way back is right there");

  // Even a stray approve action sends nothing.
  await approve();
  assert.equal(approveCalls().length, 0);

  // Closing and reopening the same (old) review does not bring Approve back,
  // and the list says what to do.
  await act("training-load-gpexe-close");
  html = renderTrainingLoadCoachHtml();
  // U6a-2: the "Review out of date" group says it; the row's step is to update the review (no search needed).
  assert.ok(!/class="gpexe-next"/.test(html), "the groups say it, the next-step line does not repeat it");
  assert.match(html, /Needs you \(1\)[\s\S]*?Review out of date[\s\S]*?Athlete links changed after this session was reviewed\. Update its review before importing\.[\s\S]*?>Update the review</, "the stale session is an attention item; its group gives the step once (P3)");
  assert.match(html, /<h3>Ready to import \(0\)<\/h3>/);
  await openCandidate();
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(renderTrainingLoadCoachHtml()));

  // A check that started after the link: the reviews are current again.
  await act("training-load-gpexe-close");
  await act("training-load-gpexe-check");
  assert.ok(checked);
  await openCandidate();
  assert.match(renderTrainingLoadCoachHtml(), /data-action="training-load-gpexe-approve"/, "approvable again after the new check");
});

test("link: a check that was already running when the link was made does not make the old review approvable", async () => {
  resetState();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }),
    checks: {
      start: () => ({ status: 202, body: { check: { id: "chk-r", status: "running", window: { from: "2026-09-05", to: "2026-09-18" }, sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0 } } }),
      poll: async () => { await gate; return { status: 200, body: { check: { id: "chk-r", status: "succeeded", window: { from: "2026-09-05", to: "2026-09-18" }, finishedAt: "2026-09-19T10:00:00Z", sessionsSeen: 1, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 1, error: null } } }; },
    },
  }));
  await openImports();
  const checking = act("training-load-gpexe-check");
  await new Promise((resolve) => setImmediate(resolve));
  await openCandidate();
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  await act("training-load-gpexe-link-confirm");
  release();
  await checking;
  await openCandidate();
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(renderTrainingLoadCoachHtml()), "the check started before the link");
});

test("unlink from the link notice removes exactly the link just made (after a question) and clears the notice", async () => {
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) }));
  await openImports();
  await openCandidate();
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  await act("training-load-gpexe-link-confirm");
  confirmAnswer = false;
  await act("training-load-gpexe-unlink", { linkId: "link-2" });
  assert.equal(fetchCalls.filter((c) => c.url.endsWith("/unlink")).length, 0, "declined: nothing sent");
  assert.equal(confirmQuestions.at(-1), "Unlink GPEXE athlete 2 from Dario Petrov Example? In sessions not imported yet, that GPEXE athlete will be left out until linked again. Results already imported stay with Dario Petrov Example; if they are wrong, they can't be changed here — ask your club administrator.", "the link just made is named even if the link list does not have it yet");
  confirmAnswer = true;
  await act("training-load-gpexe-unlink", { linkId: "link-2" });
  assert.equal(fetchCalls.filter((c) => c.url.endsWith("/athlete-links/link-2/unlink")).length, 1);
  const html = renderTrainingLoadCoachHtml();
  assert.ok(!/is now linked to/.test(html));
  assert.match(html, /The link is removed\. Find new sessions to update the review\./);
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(html), "an unlink changes the links too");
});

test("uncertain outcome: it stays visible after the review is closed - in the list and when reopened - until a check confirms it", async () => {
  resetState();
  let imported = false;
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onCandidate: () => ({ status: 200, body: { candidate: candidateDetail(imported ? { summary: { status: "imported", approvalBlockers: ["already_imported"] }, approval: { id: "appr-4", approvedAt: "2026-09-19T10:00:00Z", basis: "team_grant", import: { counts: { created: 4 } } } } : {}) } }),
    onApprove: () => ({ status: 503, body: { error: "import_outcome_unknown", message: "...", verify: { candidateId: "cand-1", approvalId: "appr-4", candidateHref: "/c", approvalHref: "/a" } } }),
    onApproval: () => (imported ? { status: 200, body: { approval: { id: "appr-4", candidateId: "cand-1", approvedAt: "2026-09-19T10:00:00Z", basis: "team_grant" } } } : { status: 404, body: { error: "notFound" } }),
  }));
  await openImports();
  await openCandidate();
  await approve();
  await act("training-load-gpexe-close");
  let html = renderTrainingLoadCoachHtml();
  assert.ok(!state.trainingLoad.gpexe.detail);
  const row = html.slice(rowIdx(html, "cand-1"), html.indexOf("</button>", rowIdx(html, "cand-1")));
  assert.match(row, /<span class="gpexe-badge is-unknown">Result not confirmed<\/span>/);
  assert.ok(!/gpexe-candidate-next/.test(row), "the row does not repeat its group's step (P3)");
  assert.ok(!/gpexe-badge is-pending">Not imported yet/.test(row), "not shown as simply waiting (the badge P1 calls Not imported yet)");
  assert.ok(!/class="gpexe-next"/.test(html), "no next-step line repeats the list");
  assert.match(html, /The answer to an import did not arrive\. Check the result before doing anything else\.[\s\S]*?>Check the result</);

  await openCandidate();
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /We can't tell yet whether this session was imported\./, "reopened: the same uncertain outcome");
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(html));
  assert.match(html, /data-action="training-load-gpexe-verify"/);

  imported = true;
  await act("training-load-gpexe-verify");
  assert.match(renderTrainingLoadCoachHtml(), /Checked: the import is in OptiMove\./);
  await act("training-load-gpexe-close");
  html = renderTrainingLoadCoachHtml();
  assert.ok(!/Result not confirmed/.test(html), "confirmed: the mark is gone");
  assert.equal(state.trainingLoad.gpexe.uncertain["cand-1"], undefined);
});

test("check: a refused start says what to do - wrong dates, no GPEXE access, no GPEXE team", async () => {
  const cases = [
    { status: 400, error: "invalid_window", text: /Check the dates: From must not be after To, To must not be in the future, and at most 31 days can be searched at once\./ },
    { status: 503, error: "gpexe_token_missing", text: /OptiMove has no access to GPEXE set up yet\. Ask a platform admin to set it up\./ },
    { status: 409, error: "gpexe_team_not_configured", text: /This team is not connected to a GPEXE team yet\. Ask a platform admin to connect it in Settings &gt; Data sources\./ },
  ];
  for (const k of cases) {
    resetState();
    installFetchMock(gpexeServer({ checks: { start: () => ({ status: k.status, body: { error: k.error, message: "server text" } }) } }));
    await openImports();
    await act("training-load-gpexe-check");
    const html = renderTrainingLoadCoachHtml();
    assert.match(html, k.text, k.error);
    assert.ok(!/Try again in a moment/.test(html.slice(html.indexOf('aria-label="Data source GPEXE"'))), `${k.error}: not a generic "try again"`);
  }
});

// ---------------------------------------------------------------------------
// code-reviewer, F3a UX round: staleness is per session (a check only
// refreshes sessions inside its dates), a name shared by two athletes can't be
// confirmed, and a lost link answer closes the confirmation.
// ---------------------------------------------------------------------------

test("link: a check whose dates leave out the session does not make its old review approvable", async () => {
  resetState();
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    // The session is outside the check's dates: GPEXE does not return it, so
    // its review keeps the lastSeenAt from before the link.
    onCandidate: () => ({ status: 200, body: { candidate: { ...linkDetail(), lastSeenAt: "2026-08-28T08:00:00Z" } } }),
    checks: {
      start: () => ({ status: 202, body: { check: { id: "chk-w", status: "running", startedAt: "2026-09-19T10:00:00Z", window: { from: "2026-09-06", to: "2026-09-19" }, sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0 } } }),
      poll: () => ({ status: 200, body: { check: { id: "chk-w", status: "succeeded", startedAt: "2026-09-19T10:00:00Z", window: { from: "2026-09-06", to: "2026-09-19" }, finishedAt: "2026-09-19T10:00:10Z", sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0, error: null } } }),
    },
  }));
  await openImports();
  await openCandidate();
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  await act("training-load-gpexe-link-confirm");
  await act("training-load-gpexe-close");
  await act("training-load-gpexe-check");
  assert.equal(state.trainingLoad.gpexe.check.status, "succeeded");
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(html), "the check did not see this session");
  assert.match(html, /Athlete links changed after this review was made\./);
  await approve();
  assert.equal(approveCalls().length, 0);
});

test("link: two team athletes with the same name can't be confirmed without telling them apart", async () => {
  resetState();
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onCandidate: () => { const d = linkDetail(); return { status: 200, body: { candidate: { ...d, athletes: { ...d.athletes, "ath-2": { name: "Dario" }, "ath-3": { name: "Dario" } } } } }; },
  }));
  await openImports();
  await openCandidate();
  // The option says so before it is pressed: disabled, with one line under the chooser (#562 follow-up).
  assert.match(renderTrainingLoadCoachHtml(), /<option value="ath-3" disabled>Dario \(same name as another athlete\)<\/option>/);
  assert.match(renderTrainingLoadCoachHtml(), /An athlete whose name another team athlete shares can(?:'|&#039;)t be chosen\. Give them different names in Settings > Athletes, then link\./);
  // The confirmation still refuses it (a stale or scripted choice).
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  const html = renderTrainingLoadCoachHtml();
  assert.ok(!/gpexe-link-confirm/.test(html), "no confirmation for an ambiguous name");
  assert.match(html, /More than one athlete of the team is called Dario\. Give them different names in Settings &gt; Athletes first, then link\./);
  assert.equal(linkPosts().length, 0);
});

test("link: a lost answer closes the confirmation, treats the links as changed and points to the link list", async () => {
  resetState();
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) });
  installFetchMock(async (call) => {
    if (call.url.endsWith("/athlete-links") && call.method === "POST") return { status: 502, body: undefined };
    return base(call);
  });
  await openImports();
  await openCandidate();
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  await act("training-load-gpexe-link-confirm");
  const html = renderTrainingLoadCoachHtml();
  assert.ok(!/gpexe-link-confirm/.test(html), "the confirmation is closed");
  assert.match(html, /We can(?:'|&#039;)t tell whether the link was made\. Check the linked athletes under Link athletes, and unlink it there if it is wrong\./);
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(html), "the link may have been made: no Approve on the old review");
});

// ---------------------------------------------------------------------------
// ux-design-reviewer (PR #111 agent), F3a final texts: where the coach is told
// what a link does and that results already imported can't be changed here.
// ---------------------------------------------------------------------------

const ADMIN = "can't be changed here — contact a platform administrator.";
// O5: a coach is told to ask their club administrator.
const COACH_ASK = "can't be changed here — ask your club administrator.";

test("approve: a calm note to check the athletes shows when the session imports a linked athlete", async () => {
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  const approveArea = html.slice(html.indexOf('class="gpexe-approve"'));
  assert.match(approveArea, /<p class="muted gpexe-approve-names">Check that each athlete is the right person\. If one is wrong after the import, ask your club administrator\.<\/p>/);
  assert.ok(approveArea.indexOf("gpexe-approve-names") < approveArea.indexOf('data-action="training-load-gpexe-approve"'), "before the Approve button");
  // D32: the values left out are named before an approval, like the athletes.
  assert.match(approveArea, /<p class="muted">Import adds this session to Training Load as shown\. Athletes left out stay out\.<\/p>/);
  assert.ok(!/gpexe-warning/.test(approveArea.slice(0, approveArea.indexOf("</div>"))), "not styled as a warning");
});

test("9-B internal review (UX M3, L2, D32; mobile note on fmtValue): the review names the values left out on the athlete's summary and in the approval note, a result with no value says so, and a non-zero value never reads as 0", async () => {
  for (const [left, sentence] of [
    [3, /Approving imports this whole session exactly as shown\. 3 values are left out \(listed under each athlete\); they are not imported and never stored as a zero\. Athletes left out stay out\./],
    [1, /Approving imports this whole session exactly as shown\. 1 value is left out \(listed under each athlete\); it is not imported and never stored as a zero\. Athletes left out stay out\./],
  ]) {
    resetState();
    platformView(); // P1: the full review and its sentence are the platform admin's; the coach's is P1 3
    const d = candidateDetail();
    const a101 = {
      ...d.preview.athletes[0],
      results: [
        { externalId: "athlete_session:1:full", level: "full", drillIndex: null, outcome: "created", values: [{ ...V3_DISTANCE, value: "0.004", sourceValue: "0.004", previous: null, change: "new" }] },
        { externalId: "athlete_session:1:drill:0", level: "drill", drillIndex: 0, outcome: "created", values: [] },
      ],
      skippedValues: [
        { level: "drill", drillIndex: 0, label: "Distance", unit: "m", sourceMetricKey: "athlete_session.total_distance", reason: "total_distance_missing", message: "GPEXE has no value for this." },
        { level: "full", drillIndex: null, label: "Bursts", unit: "n", sourceMetricKey: "details.tot_burst_events", reason: "details_not_fetched", message: "GPEXE has no value for this." },
      ],
    };
    installFetchMock(gpexeServer({
      teamStatus: { [TEAM_A]: { enabled: true } },
      onCandidate: () => ({ status: 200, body: { candidate: { ...d, preview: { ...d.preview, counts: { created: 2, skippedValues: left, changesToImported: 0 }, athletes: [a101, d.preview.athletes[1]] } } } }),
    }));
    await openImports();
    await openCandidate();
    const html = renderTrainingLoadCoachHtml();
    // M3: the closed athlete card's summary names the athlete's own values left out.
    const summary = html.match(/<summary>[\s\S]*?Participation: recorded by GPEXE[^<]*<\/span>/)[0];
    assert.match(summary, /· 2 values left out<\/span>/);
    // D32 / M3: the approval note names the session's count.
    const approveArea = html.slice(html.indexOf('class="gpexe-approve"'));
    assert.match(approveArea, sentence);
    // L2: a result the import keeps with no value never reads as a result with data.
    assert.match(html, /<p>Drill 1 · [^<]* · no value imported \(see Left out\)<\/p>/);
    assert.ok(!/<p>Whole session · [^<]*no value imported/.test(html), "a result with a value has no such note");
    // A non-zero exact decimal below 0.005 keeps its digits.
    assert.match(html, /<td>Distance<\/td><td>0\.004 m<\/td><td>0\.004 m<\/td>/);
  }
});

test("fmtValue (9-B code re-review): a non-zero value below 0.005 keeps three significant digits, a negative one too, zero stays 0, and 0.005 rounds as before", async () => {
  resetState();
  const d = candidateDetail();
  const row = (value) => ({ ...V3_DISTANCE, value, sourceValue: value, previous: null, change: "new" });
  const a101 = { ...d.preview.athletes[0], results: [{ externalId: "athlete_session:1:full", level: "full", drillIndex: null, outcome: "created", values: [row("0.0012345"), row("0"), row("-0.004"), row("0.005")] }] };
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: { ...d, preview: { ...d.preview, athletes: [a101, d.preview.athletes[1]] } } } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /<td>Distance<\/td><td>0\.00123 m<\/td><td>0\.00123 m<\/td>/);
  assert.match(html, /<td>Distance<\/td><td>0 m<\/td><td>0 m<\/td>/);
  assert.match(html, /<td>Distance<\/td><td>-0\.004 m<\/td><td>-0\.004 m<\/td>/);
  assert.match(html, /<td>Distance<\/td><td>0\.01 m<\/td><td>0\.01 m<\/td>/);
});

test("approve: no athlete note when no athlete is imported through a link (unlinked or left out)", async () => {
  resetState();
  const d = candidateDetail();
  const leftOut = { ...d.preview.athletes[0], notImported: { code: "athlete_not_in_team", message: "The linked OptiMove athlete is no longer an active member of the team." } };
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onCandidate: () => ({ status: 200, body: { candidate: { ...d, preview: { ...d.preview, athletes: [leftOut, d.preview.athletes[1]] } } } }),
  }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /data-action="training-load-gpexe-approve"/);
  assert.ok(!/gpexe-approve-names|Check that each athlete is the right person/.test(html));
});

test("approve: the final question names how many athletes and what is written", async () => {
  resetState();
  confirmAnswer = false;
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } }));
  await openImports();
  await openCandidate();
  await approve();
  assert.equal(confirmQuestions.at(-1), "Import this session for 1 athlete under the names shown? This writes their results and the activity.");
  assert.equal(approveCalls().length, 0);
});

test("unlink: the question names the GPEXE athlete by its list position and the athlete from the link list", async () => {
  resetState();
  installFetchMock(gpexeServer({}));
  await openImports();
  confirmAnswer = false;
  await act("training-load-gpexe-unlink", { linkId: "link-1" });
  assert.equal(confirmQuestions.at(-1), `Unlink GPEXE athlete 1 from Ana Example? In sessions not imported yet, that GPEXE athlete will be left out until linked again. Results already imported stay with Ana Example; if they are wrong, they ${COACH_ASK}`);
  assert.equal(fetchCalls.filter((c) => c.url.endsWith("/unlink")).length, 0, "declined: nothing sent");
  confirmAnswer = true;
  await act("training-load-gpexe-unlink", { linkId: "link-1" });
  assert.equal(fetchCalls.filter((c) => c.url.endsWith("/athlete-links/link-1/unlink")).length, 1);
});

test("unlink: a link not in the list gets the generic question, and still only that link is sent", async () => {
  resetState();
  installFetchMock(gpexeServer({}));
  await openImports();
  confirmAnswer = false;
  await act("training-load-gpexe-unlink", { linkId: "link-unknown" });
  assert.equal(confirmQuestions.at(-1), `Unlink this GPEXE athlete? Their next GPEXE sessions will be left out until linked again. Results already imported ${COACH_ASK}`);
  assert.ok(!/undefined|null/.test(confirmQuestions.at(-1)));
  assert.equal(fetchCalls.filter((c) => c.url.endsWith("/unlink")).length, 0);
  confirmAnswer = true;
  await act("training-load-gpexe-unlink", { linkId: "link-unknown" });
  assert.deepEqual(fetchCalls.filter((c) => c.url.endsWith("/unlink")).map((c) => c.url), [`/api/training-load/gpexe/teams/${TEAM_A}/athlete-links/link-unknown/unlink`]);
});

test("texts shown in the review never point to a list 'below' - the link list is behind the dialog", async () => {
  // (a) every team athlete without a record is already linked
  resetState();
  const d = candidateDetail();
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: d } }) }));
  await openImports();
  state.trainingLoad.gpexe.links = [{ id: "link-9", gpexeAthleteId: "109", athleteId: "ath-2", athleteName: "Bo Example" }];
  await openCandidate();
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /If this GPEXE athlete is one of them, close this review and check the linked athletes under Link athletes\./);

  // (b) a lost answer to a link and (c) to an unlink
  resetState();
  const base = gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) });
  installFetchMock(async (call) => {
    if (call.url.endsWith("/athlete-links") && call.method === "POST") return { status: 502, body: undefined };
    if (call.url.endsWith("/unlink")) return { status: 502, body: undefined };
    return base(call);
  });
  await openImports();
  await openCandidate();
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  await act("training-load-gpexe-link-confirm");
  html = renderTrainingLoadCoachHtml();
  const dialog = () => { const h = renderTrainingLoadCoachHtml(); return h.slice(h.indexOf('class="gpexe-detail-body"')); };
  assert.ok(!/ below/.test(dialog().replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "").replace(/Do the step below/g, "")), "no 'below' in the dialog after a lost link answer");
  await act("training-load-gpexe-unlink", { linkId: "link-1" });
  assert.match(dialog(), /We can(?:'|&#039;)t tell whether the link was removed\. Check the linked athletes under Link athletes\./);
  assert.ok(!/linked to this team&quot; below/.test(renderTrainingLoadCoachHtml()));
});
test("unlink from the link notice names the pair even when the link list could not be read again", async () => {
  resetState();
  let linked = false;
  const base = gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) });
  installFetchMock(async (call) => {
    if (call.url.endsWith("/athlete-links") && call.method === "POST") { linked = true; return base(call); }
    if (call.url.endsWith("/athlete-links") && call.method === "GET" && linked) return { status: 502, body: undefined };
    return base(call);
  });
  await openImports();
  await openCandidate();
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  await act("training-load-gpexe-link-confirm");
  assert.ok(!state.trainingLoad.gpexe.links.some((l) => l.id === "link-2"), "the list was not read again");
  confirmAnswer = false;
  await act("training-load-gpexe-unlink", { linkId: "link-2" });
  assert.match(confirmQuestions.at(-1), /^Unlink GPEXE athlete 2 from Dario Petrov Example\? /);
  assert.equal(fetchCalls.filter((c) => c.url.endsWith("/unlink")).length, 0);
});

test("a team with no GPEXE connection points the coach at the tab that actually holds it", async () => {
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { settings: null } } }));
  await openImports();
  const html = renderTrainingLoadCoachHtml();
  // Both places that name the location, not just the refusal text a check
  // answers with (covered above).
  assert.match(html, /A platform admin connects it in Settings &gt; Data sources\./);
  assert.match(html, /connect this team to a data source \(Settings &gt; Data sources\)/);
});

// ---------------------------------------------------------------------------
// Phase 2 shell (Imports, source-neutral): the no-team message, the Ready
// header in review-only states, and what stays under Technical details.
// ---------------------------------------------------------------------------

test("Imports: with no team in the workspace there is one sentence and the existing workspace menu - no second team picker", async () => {
  resetState();
  installFetchMock(async (call) => {
    if (call.url === "/api/organization") return { status: 200, body: { teams: [], clubs: [], athletes: [] } };
    return { status: 404, body: { error: "notFound" } };
  });
  // A coach who also has a team workspace to switch to: the button opens
  // the existing workspace menu.
  state.currentUser = { ...(state.currentUser || {}), activeWorkspace: { type: "private_coach", scopeId: null }, availableWorkspaces: [{ type: "private_coach" }, { type: "team", scopeId: TEAM_A }] };
  await openImports();
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /Imports work in a team or club workspace\. Switch to one from the workspace menu\./);
  assert.match(html, /data-action="workspace-toggle"[^>]*>Choose a workspace</);
  assert.ok(!/No team in this workspace/.test(html), "the old, second message is gone");
  assert.ok(!/gpexe-select|data-org-select-filter/.test(html), "no team picker of its own");
  assert.ok(!/the team is chosen below/.test(html), "the filter note does not promise a team picker");

  // A coach with no team or club workspace at all: told so, no dead button.
  state.currentUser = { ...state.currentUser, availableWorkspaces: [{ type: "private_coach" }] };
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /This account has no team or club workspace yet - ask your club or platform admin to add you to a team\./);
  assert.ok(!/workspace-toggle/.test(html), "no button that would open nothing");
});

test("Imports: the Ready tab says once, at its top, why it is review only - in plain words per viewer; the platform admin keeps the rule words", async () => {
  const cases = [
    [null, { enabled: false, canApprove: true }, /You can review these\. Importing is not turned on yet\./],
    [null, { enabled: true, canApprove: false }, /You can review these\. Ask your club administrator to import them\./],
    [adminView, { enabled: true, canApprove: false }, /You can review these\. Contact OptiMove support to import them\./],
    [platformView, { enabled: false, canApprove: true }, /Review only - importing waits until it is turned on in this environment\./],
    [platformView, { enabled: true, canApprove: false }, /Review only - an approver imports these \(a platform admin, or a coach with approval rights for this team\)\./],
  ];
  for (const [as, teamStatus, phrase] of cases) {
    resetState();
    if (as) as();
    installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: teamStatus } }));
    await openImports();
    const html = renderTrainingLoadCoachHtml();
    const top = html.slice(html.indexOf("<h3>Ready to import"), html.indexOf('class="gpexe-candidate-list"'));
    assert.match(top, phrase);
    assert.equal((html.match(/class="imports-review-only"/g) || []).length, 1, "said once");
    if (!as || as === adminView) assert.ok(!/approver|approval rights/i.test(html.replace(/data-[a-z-]+="[^"]*"/g, "")), "no 'approver' for a coach or a club admin");
  }
  // A viewer who may approve, with the switch on: no note at all.
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true, canApprove: true } } }));
  await openImports();
  const html = renderTrainingLoadCoachHtml();
  assert.ok(!/imports-review-only/.test(html), "no review-only note for an approver with the switch on");
});

test("Imports: the source card shows the source name, the connection, when sessions were found and one button; ids, statuses and the server's sentence stay under Technical details", async () => {
  resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: false } } }));
  await openImports();
  const html = renderTrainingLoadCoachHtml();
  // IMP1: the source card is now the banner (the search, the dates, a running or failed search) plus the Search tab.
  const card = sourceCard(html);
  assert.match(card, /<strong>GPEXE<\/strong>/);
  assert.match(card, /imports-state is-on">Connected</);
  assert.match(card, /Sessions from the last successful search are listed below\./, "no search recorded, but sessions are listed");
  // P4: one button opens the period chooser; the From/To fields are gone.
  assert.ok(card.includes('data-action="training-load-gpexe-period-toggle" aria-expanded="false" aria-controls="imports-period" >Find new sessions'), "one button: Find new sessions");
  assert.ok(!/Choose dates|data-gpexe-field/.test(card), "no From/To fields");
  const open = card.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "");
  assert.ok(!/980|approvalBasis|team_grant|pending|Show replaced versions/.test(open), "nothing technical in the open");
  assert.match(card, /<dt>GPEXE team id<\/dt><dd>980<\/dd>/);
  assert.match(card, /<dt>Import switch<\/dt><dd>Import writing is switched off in this environment/, "the switch's state is named as the switch, never as a server message");
  assert.doesNotMatch(card, /<dt>Server message<\/dt><dd>Import writing is switched off/);
  // IMP1: the way to the replaced or no longer found versions is in the Stays out tab, not in this card.
  assert.doesNotMatch(card, /Show replaced or no longer found versions/);
  assert.match(html.slice(html.indexOf('data-imports-tab="out"')), /aria-label="Stays out"[\s\S]*Show replaced or no longer found versions/);
});

test("Imports: a failed check shows its own code and message beside its status; the import switch's sentence is never presented as the check's reason; the next step never says 'nothing found' after a failed search", async () => {
  resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
  const failed = {
    id: "check-failed-1", status: "failed", window: { from: "2026-09-22", to: "2026-10-05" }, startedAt: "2026-10-05T14:30:00Z", finishedAt: "2026-10-05T14:31:00Z",
    sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0,
    error: { code: "drill_set_incomplete", message: "The source did not answer every drill of a session; that session was not recorded and the check stopped." },
  };
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: false, lastCheck: failed } }, candidateList: [], sourceAthletes: [] }));
  await openImports();
  const html = renderTrainingLoadCoachHtml();
  // IMP1: the source card is now the banner (the search, the dates, a running or failed search) plus the Search tab.
  const card = sourceCard(html);
  const cardTech = card.slice(card.lastIndexOf('<details class="gpexe-tech">'));
  assert.match(cardTech, /<dt>Last check status<\/dt><dd>failed<\/dd><dt>Last check code<\/dt><dd>drill_set_incomplete<\/dd><dt>Last check message<\/dt><dd>The source did not answer every drill/, "the check's own reason sits beside its status");
  assert.match(cardTech, /<dt>Import switch<\/dt><dd>Import writing is switched off/);
  assert.doesNotMatch(cardTech, /<dt>(Server message|Last check message)<\/dt><dd>Import writing is switched off/, "the switch's sentence is never the check's reason");
  // The red box names the same code.
  assert.match(card, /The last search \(.*\) did not finish\./);
  assert.match(card, /<dt>Code<\/dt><dd>drill_set_incomplete<\/dd>/);
  assert.match(html, /The last search did not finish - its reason is in the box above\./);
  assert.doesNotMatch(html, /Nothing found yet\. Find new sessions/);
  // A coach gets the server's masked code and sentence, shown as they arrive - never unmasked.
  resetState();
  const masked = { ...failed, error: { code: "source_connection_unavailable", message: "The team's source connection cannot be used right now; contact an administrator." } };
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: false, lastCheck: masked } }, candidateList: [], sourceAthletes: [] }));
  await openImports();
  const coachHtml = renderTrainingLoadCoachHtml();
  // P2 (O1): a coach reads the sentence and no Technical details at all.
  assert.ok(!/gpexe-tech|Last check code|source_connection_unavailable/.test(coachHtml), "no code for a coach");
  assert.match(coachHtml, /The team(?:'|&#039;)s GPEXE connection can(?:'|&#039;)t be used right now\. Ask your club administrator\./);
  assert.doesNotMatch(coachHtml, /source_auth_rejected|binding_|connection_not_usable/);
  // A succeeded check shows no check code at all.
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: false, lastCheck: { ...failed, status: "succeeded", error: null } } }, candidateList: [], sourceAthletes: [] }));
  await openImports();
  const ok = renderTrainingLoadCoachHtml();
  assert.doesNotMatch(ok, /Last check code|Last check message/);
  assert.ok(!/gpexe-tech/.test(ok), "P2: no Technical details for a coach");
});

test("Imports: while importing is off, or the viewer may not approve, the Ready tab says once that it is for review, with who imports", async () => {
  for (const [teamStatus, phrase] of [
    [{ enabled: false, canApprove: true }, /<p class="imports-review-only">You can review these\. Importing is not turned on yet\.<\/p>/],
    [{ enabled: true, canApprove: false }, /<p class="imports-review-only">You can review these\. Ask your club administrator to import them\.<\/p>/],
    [{ enabled: true, canApprove: true }, /<h3>Ready to import \(1\)<\/h3>/],
  ]) {
    resetState();
    installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: teamStatus } }));
    await openImports();
    const page = renderTrainingLoadCoachHtml();
    assert.match(page, phrase);
    assert.ok((page.match(/You can review these/g) || []).length <= 1, "the reason is said once");
    assert.ok(!/class="gpexe-next"/.test(page));
  }
});

test("Imports: a search that found nothing says so with its dates; a running or failed search never denies the sessions listed below", async () => {
  resetState();
  const empty = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) return { status: 200, body: { candidates: [] } };
    if (call.url.endsWith("/status")) return { status: 200, body: { ...status({ enabled: true }), lastCheck: { id: "chk-0", status: "succeeded", window: { from: "2026-09-01", to: "2026-09-14" }, finishedAt: "2026-09-14T10:00:00Z", sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0 } } };
    return empty(call);
  });
  await openImports();
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /No sessions in GPEXE for [0-9.]+ - [0-9.]+\. Choose other dates and find again\./);
  assert.ok(!/Nothing found yet/.test(html), "a finished search is not 'nothing yet'");

  resetState();
  installFetchMock(async (call) => {
    if (call.url.endsWith("/status")) return { status: 200, body: { ...status({ enabled: true }), lastCheck: { id: "chk-f", status: "failed", window: { from: "2026-09-01", to: "2026-09-14" }, startedAt: "2026-09-14T10:00:00Z", error: { code: "gpexe_unreachable", message: "x" } } } };
    return gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } })(call);
  });
  await openImports();
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /Sessions from the last successful search are shown in the calendar\./, "P4c: a coach has no list of every session");
  assert.ok(!/No sessions found yet/.test(html), "the failed search does not deny the listed sessions");
  assert.match(html, /did not finish\. Try again in a moment\./);
});

test("Imports: a stale review after a link change says so on its row, and the dates for finding it again are filled in and opened", async () => {
  resetState();
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) return { status: 200, body: { candidates: [candidateSummary({ id: "c-left", label: "Training L", sessionStartedAt: "2026-09-14T16:08:12Z", counts: { created: 4, athletesNotImported: 2 }, reasons: [{ code: "athletes_not_linked", count: 2 }] })] } };
    return base(call);
  });
  await openImports();
  await openCandidate("c-left");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-link", gpexeAthleteId: "104" }), { renderTrainingLoad: render });
  state.trainingLoad.gpexe.linkConfirm = { gpexeAthleteId: "104", athleteId: "ath-2", athleteName: "Bo Example" };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-link-confirm" }), { renderTrainingLoad: render });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-close" }), { renderTrainingLoad: render });
  const html = renderTrainingLoadCoachHtml();
  // U6a-2: the review is updated in place (J20-A1), so no dates are set for it and no search is asked for.
  assert.match(html, /Athlete links changed after this session was reviewed\. Update its review before importing\./);
  // P4: nothing needs other dates, so opening the chooser chooses no days.
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-period-toggle" }), { renderTrainingLoad: render });
  assert.ok(!/class="period-range"/.test(renderTrainingLoadCoachHtml()), "a stale review needs no dates");
});

test("Imports: a team with no connection shows neither the dates nor a search hint - only the one sentence and the Next step", async () => {
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { settings: null } } }));
  await openImports();
  const html = renderTrainingLoadCoachHtml();
  // IMP1: the source card is now the banner (the search, the dates, a running or failed search) plus the Search tab.
  const card = sourceCard(html);
  assert.match(card, /imports-state is-off">Not connected</);
  assert.ok(!/Choose dates|last 14 days|data-gpexe-field/.test(card), "no search controls for an unconnected team");
  assert.match(html, /A platform admin needs to connect this team to a data source \(Settings &gt; Data sources\)\./);
  assert.ok(!/Nothing is ready to import\. Find new sessions/.test(html), "no second, impossible instruction");
});

// The owner's Ready rule, through the real render path with an explicit
// fixture (the suite's default session is deliberately clean; this is the
// one place the unlinked case is proved).
test("Imports: a pending session with an unlinked recorded athlete is Needs attention, never Ready - and a row with two reasons shows both", async () => {
  resetState();
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) return { status: 200, body: { candidates: [
      candidateSummary({ id: "c-left", label: "Training L", counts: { created: 3, athletesNotImported: 1 }, reasons: [{ code: "athletes_not_linked", count: 1 }] }),
      candidateSummary({ id: "c-both", label: "Training M", counts: { created: 2, athletesNotImported: 2 }, changesToImported: 1, reasons: [{ code: "athletes_not_linked", count: 2 }, { code: "changes_to_imported_results", count: 1 }] }),
      candidateSummary({ id: "c-mix", label: "Training G", previewStatus: "no_changes", counts: { created: 0, unchanged: 5, athletesNotImported: 3 }, reasons: [{ code: "athletes_not_linked", count: 1 }, { code: "athletes_need_manual_review", count: 1 }, { code: "athletes_marked_invalid_by_source", count: 1 }] }),
    ] } };
    return base(call);
  });
  await openImports();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /<h3>Needs you \(3\)<\/h3>/);
  assert.match(html, /<h3>Ready to import \(0\)<\/h3>/);
  const ready = html.slice(html.indexOf("Ready to import ("), html.indexOf("</section>", html.indexOf("Ready to import (")));
  assert.ok(!/Training L|Training M|Training G/.test(ready), "none of them is ready");
  assert.match(html, /Training L[\s\S]*1 athlete not linked/);
  assert.match(html, /Link the GPEXE athletes of these sessions to the athletes of your team\./, "the group gives the step once (P3)");
  const both = html.slice(html.indexOf('data-candidate-id="c-both"'), html.indexOf("</button>", html.indexOf('data-candidate-id="c-both"')));
  assert.match(both, /2 athletes not linked · 1 change to imported results/, "every reason is a fact on the row, in the list's order");
  assert.ok(!/gpexe-candidate-next/.test(both), "linking comes first: the row is in the unlinked group, which gives the step (P3)");
  // Some imported, some unlinked: the reasons, never "nobody linked yet".
  const mix = html.slice(html.indexOf('data-candidate-id="c-mix"'), html.indexOf("</button>", html.indexOf('data-candidate-id="c-mix"')));
  assert.match(mix, /1 athlete not linked · 1 athlete needs manual review · 1 athlete marked not valid/);
  assert.ok(!/gpexe-candidate-next/.test(mix), "the unlinked group gives the step (P3)");
  assert.ok(!/No linked athlete in this session yet/.test(mix));
  // A list answer without reasons (older server) still keeps such a session
  // out of Ready, from the counts it carries.
  resetState();
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) return { status: 200, body: { candidates: [candidateSummary({ id: "c-old", label: "Training O", counts: { created: 3, athletesNotImported: 1 }, reasons: undefined })] } };
    return base(call);
  });
  await openImports();
  const old = renderTrainingLoadCoachHtml();
  assert.match(old, /<h3>Needs you \(1\)<\/h3>/);
  assert.match(old, /Training O[\s\S]*1 recorded athlete is left out - open it to see who and why\./);
});

test("Imports: every kind of row is sorted into its bucket from the list answer alone - zero detail reads, and no raw code on the screen", async () => {
  resetState();
  platformView(); // P1: the platform admin's own wording (O5); the coach's is P1 3
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) return { status: 200, body: { candidates: [
      candidateSummary({ id: "r-clean", label: "Training clean" }),
      candidateSummary({ id: "a-link", label: "Training unlinked", counts: { created: 2, athletesNotImported: 1 }, reasons: [{ code: "athletes_not_linked", count: 1 }] }),
      candidateSummary({ id: "a-team", label: "Training left team", counts: { created: 2, athletesNotImported: 1 }, reasons: [{ code: "athletes_not_in_team", count: 1 }] }),
      candidateSummary({ id: "a-data", label: "Training two tracks", counts: { created: 2, athletesNotImported: 2 }, reasons: [{ code: "athletes_need_manual_review", count: 1 }, { code: "athletes_marked_invalid_by_source", count: 1 }] }),
      candidateSummary({ id: "a-thr", label: "Training thresholds", ...blockedSummary("thresholds_missing") }),
      candidateSummary({ id: "a-earlier", label: "Training earlier import", ...blockedSummary("identities_missing_from_source") }),
      candidateSummary({ id: "a-other", label: "Training unknown block", status: "blocked", previewStatus: "blocked", approvalBlockers: ["blocked"], blockedCode: "other", blockedSourceCode: "something_new" }),
      // 9-B: a mapping block as a coach's list carries it (the stable code only).
      candidateSummary({ id: "a-setup", label: "Training data setup", status: "blocked", previewStatus: "blocked", approvalBlockers: ["blocked"], blockedCode: "data_setup_incomplete", blockedSourceCode: "data_setup_incomplete" }),
      candidateSummary({ id: "o-match", label: "Match", ...blockedSummary("unsupported_category", { sessionType: "OFFICIAL MATCH" }) }),
      candidateSummary({ id: "i-same", label: "Training same", previewStatus: "no_changes", counts: { created: 0, unchanged: 5, athletesNotImported: 0 } }),
      candidateSummary({ id: "i-done", label: "Training done", status: "imported", importedAt: "2026-09-15T10:00:00Z", approvalBlockers: ["already_imported"] }),
      candidateSummary({ id: "h-old", label: "Training replaced", status: "superseded", approvalBlockers: ["superseded_by_newer_data"] }),
      candidateSummary({ id: "a-exp", label: "Training expired", sessionStartedAt: "2026-08-20T10:00:00Z", snapshot: { available: false, reason: "expired", expiresAt: "2026-09-19T00:00:00Z" }, previewStatus: null, counts: null, changesToImported: null, sessionType: null }),
    ] } };
    return base(call);
  });
  await openImports();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetchCalls.filter((c) => /\/candidates\/[^/?]+$/.test(c.url)).length, 0, "no session detail was read");
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /<h3>Needs you \(8\)<\/h3>/);
  assert.match(html, /<h3>Ready to import \(1\)<\/h3>/);
  assert.match(html, /<h3>Stays out \(1\)<\/h3>/);
  assert.match(html, /<h3>Imported \(2\)<\/h3>/);
  assert.ok(!/Training replaced/.test(html), "a replaced version is hidden");
  const row = (id) => html.slice(rowIdx(html, id), html.indexOf("</button>", rowIdx(html, id)));
  const step = (id) => row(id).match(/<span class="gpexe-candidate-next">([^<]+)<\/span>/)?.[1];
  // P3: a row in a group whose sentence gives the step (unlinked, not confirmed, out of date, needs a new search) has
  // no step of its own; "Needs a look" and "Problem in the GPEXE data" rows keep theirs, they differ per session.
  assert.equal(step("a-link"), undefined);
  assert.equal(step("a-team"), "1 linked athlete is no longer in the team - open it to see who.");
  // Two source anomalies share this reason: the row names no single cause.
  assert.equal(step("a-data"), "1 athlete needs manual review - open it to see who and why.");
  assert.ok(!/more than one track/.test(row("a-data")));
  assert.match(row("a-data"), /1 athlete needs manual review · 1 athlete marked not valid/);
  assert.equal(step("a-thr"), "Check the team thresholds in GPEXE, then find new sessions.");
  assert.equal(step("a-earlier"), "Do the step below for each athlete, then find new sessions.");
  assert.equal(step("a-other"), "Ask a platform admin to look at it (give them the Technical details).");
  assert.equal(step("a-setup"), "Ask a club or platform administrator to finish the data setup of this team, then find new sessions.");
  assert.equal(step("a-exp"), undefined);
  assert.match(html, />Find new sessions for 20\.08\.2026</, "the group's button names the dates");
  assert.ok(!/gpexe-candidate-next/.test(row("r-clean")), "a ready row carries no step");
  const mainScreen = html.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "");
  for (const code of ["thresholds_missing", "identities_missing_from_source", "something_new", "unsupported_category", "source_thresholds_unavailable", "earlier_import_left_behind", "athletes_not_linked", "no_changes", "data_setup_incomplete"]) {
    assert.ok(!mainScreen.includes(code), `no code on the screen: ${code}`);
  }
});

test("Imports: a club workspace without a team gets no dead 'Choose a workspace' button - it is told a team is missing", async () => {
  resetState();
  installFetchMock(async (call) => {
    if (call.url === "/api/organization") return { status: 200, body: { teams: [], clubs: [{ id: "club-1", name: "Club" }], athletes: [] } };
    return { status: 404, body: { error: "notFound" } };
  });
  state.currentUser = { ...(state.currentUser || {}), activeWorkspace: { type: "club", scopeId: "club-1" }, availableWorkspaces: [{ type: "club", scopeId: "club-1" }] };
  await openImports();
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /This club has no team yet\. Add one in Settings &gt; Teams, then come back here\./);
  assert.ok(!/workspace-toggle/.test(html), "the header menu would not open for one workspace");

  // Only one workspace, and it is a team or club: the header menu never
  // opens, so no button either.
  state.currentUser = { ...state.currentUser, activeWorkspace: { type: "private_coach", scopeId: null }, availableWorkspaces: [{ type: "club", scopeId: "club-1" }] };
  html = renderTrainingLoadCoachHtml();
  assert.ok(!/workspace-toggle/.test(html), "one workspace: the menu has nothing to offer");
});

test("Imports: the pre-filled dates never exceed the 31-day search limit, and a stale session without a date does not claim the dates are set", async () => {
  resetState();
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) return { status: 200, body: { candidates: [
      candidateSummary({ id: "c-old", label: "Training old", sessionStartedAt: "2026-08-01T10:00:00Z", snapshot: { available: false, expiresAt: "2026-08-31T00:00:00Z" } }),
      candidateSummary({ id: "c-left", label: "Training L", sessionStartedAt: "2026-09-14T16:08:12Z", counts: { created: 4, athletesNotImported: 2 }, reasons: [{ code: "athletes_not_linked", count: 2 }] }),
      candidateSummary({ id: "c-late", label: "Training late", sessionStartedAt: "2026-09-14T10:00:00Z", snapshot: { available: false, expiresAt: "2026-10-14T00:00:00Z" } }),
    ] } };
    return base(call);
  });
  await openImports();
  // U6a-2: two expired sessions 45 days apart (a stale review no longer sets dates: it is updated in place). P4: opening
  // the chooser chooses the latest 31 days and says so; the search button carries exactly those days.
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-period-toggle" }), { renderTrainingLoad: render });
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /data-action="training-load-gpexe-check" data-from="2026-08-15" data-to="2026-09-14"/);
  assert.match(html, /The latest 31 days of the sessions that need finding again; search the earlier ones afterwards\./);
  assert.match(html, /class="period-range-text">[^<]*31 days</);

  // A stale session with no start date: the sentence does not point at dates that are not set.
  resetState();
  installFetchMock(async (call) => {
    if (/\/candidates(\?|$)/.test(call.url)) return { status: 200, body: { candidates: [candidateSummary({ id: "c-nodate", label: "Training N", sessionStartedAt: null, counts: { created: 1, athletesNotImported: 1 }, reasons: [{ code: "athletes_not_linked", count: 1 }] })] } };
    return base(call);
  });
  await openImports();
  await openCandidate("c-nodate");
  state.trainingLoad.gpexe.linkConfirm = { gpexeAthleteId: "104", athleteId: "ath-2", athleteName: "Bo Example" };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-link-confirm" }), { renderTrainingLoad: render });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-close" }), { renderTrainingLoad: render });
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /Athlete links changed after this session was reviewed\. Update its review before importing\./);
  assert.ok(!/The dates are set above/.test(html), "next step: " + (html.match(/class="gpexe-next"[^>]*>([^<]*)/) || [])[1]);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-period-toggle" }), { renderTrainingLoad: render });
  assert.ok(!/class="period-range"/.test(renderTrainingLoadCoachHtml()), "no days chosen for a session without a date");
});

test("Imports: the notice after an import never points to a bucket the row is not in, and is gone after another review is opened", async () => {
  resetState();
  let listReads = 0;
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    onApprove: () => ({ status: 200, body: { approval: { id: "apr-1" }, import: { counts: { created: 4 } }, candidate: candidateDetail({ summary: { status: "imported" } }) } }),
  }));
  const server = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    // After the import, the list read fails once: the row stays pending on screen.
    if (/\/candidates(\?|$)/.test(url) && listReads++ >= 1) return { ok: false, status: 500, statusText: "", json: async () => ({ error: "internal_error" }) };
    return server(url, options);
  };
  await openImports();
  await openCandidate("cand-1");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-approve" }), { renderTrainingLoad: render });
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-close" }), { renderTrainingLoad: render });
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /is imported\. The list is being refreshed\./);
  assert.ok(!/listed under Imported below/.test(html), "the list does not show it as imported yet");

  // Opening another review clears the old notice.
  globalThis.fetch = server;
  await openCandidate("cand-1");
  assert.equal(state.trainingLoad.gpexe.notice, "");
});

// ---------------------------------------------------------------------------
// Whole-team linking ("Link athletes", Imports phase 3b): every GPEXE athlete
// the team's snapshots have seen, once, with the last session's values as a
// help; the coach chooses, nothing is sent until Confirm; one result per
// pair; Unlink right there.
// ---------------------------------------------------------------------------

async function openMapping() {
  await openImports();
  await act("training-load-gpexe-map-open");
}

function chooseFor(gpexeAthleteId, value) {
  return handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-map-choose", gpexeAthleteId }, { value }), { renderTrainingLoad: render });
}

function sourceCard(html) {
  const part = (cls) => html.slice(html.indexOf(cls), html.indexOf("</section>", html.indexOf(cls)));
  return `${part('class="gpexe-panel imports-source')}\n${html.includes('class="gpexe-panel imports-search"') ? part('class="gpexe-panel imports-search"') : ""}`;
}

function mappingHtml() {
  const html = renderTrainingLoadCoachHtml();
  const start = html.indexOf('class="panel builder-athlete-picker gpexe-detail gpexe-map"');
  assert.ok(start > 0, "the Link athletes screen is open");
  return html.slice(start);
}

test("Link athletes: the way in shows how many are not linked; the screen lists every GPEXE athlete once with the last session's values, no name for an unlinked one, ids only under Technical details, and sends nothing", async () => {
  resetState();
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    sourceAthletes: [
      ...DEFAULT_SOURCE_ATHLETES,
      sourceAthlete(),
      sourceAthlete({ gpexeAthleteId: "105", lastSeen: { ...sourceAthlete().lastSeen, candidateId: "cand-m", gpexeTeamSessionId: "7005", sessionType: "OFFICIAL MATCH", candidateStatus: "blocked", evidence: "raw_snapshot", sessionDrillsCount: null }, values: { duration: null, distance: null, maxSpeed: null } }),
      sourceAthlete({ gpexeAthleteId: "102", status: "linked_inactive", link: { id: "link-6", athleteId: "ath-6", athleteName: "Former Member", linkedAt: "2026-09-01T10:00:00Z" }, lastSeen: null, values: { duration: null, distance: null, maxSpeed: null } }),
    ],
  }));
  await openImports();
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /data-action="training-load-gpexe-map-open"[^>]*>Link athletes \(2\)<\/button>/);
  assert.match(html, /<p class="imports-links-facts">1 link points to an athlete no longer in the team\.<\/p>/, "the count is on the button, only the other fact is a line");
  assert.ok(!/class="gpexe-next"/.test(html), "the unlinked athletes are named by the Link athletes button, not by a second line");
  assert.ok(!/gpexe-map"/.test(html), "closed until opened");

  await act("training-load-gpexe-map-open");
  html = mappingHtml();
  assert.match(html, /aria-label="Link GPEXE athletes - First Team"/);
  assert.match(html, /<p class="gpexe-map-summary">1 linked · 2 not linked · 1 no longer in the team<\/p>/);
  assert.match(html, /<h4>Not linked \(2\)<\/h4>[\s\S]*<h4>Linked to an athlete no longer in the team \(1\)<\/h4>[\s\S]*<h4>Linked \(1\)<\/h4>/, "the work first");
  // The unlinked row: number, last session, values, no name anywhere.
  const row104 = html.slice(html.indexOf('data-gpexe-athlete-id="104"') - 900, html.indexOf('data-gpexe-athlete-id="104"'));
  assert.match(row104, /<strong>GPEXE athlete 2<\/strong>/);
  assert.match(row104, new RegExp(`Last seen ${LAST_SEEN_STAMP} · Full training`), "the same title and time as the inbox row");
  assert.match(row104, /Time 74 min · Distance 5,230 m · Top speed 29\.5 km\/h · Drills 2/);
  // The raw-only row: the values GPEXE did not give are "—", never 0, and the row says where it was seen.
  const row105 = html.slice(html.indexOf('data-gpexe-athlete-id="105"') - 900, html.indexOf('data-gpexe-athlete-id="105"'));
  assert.match(row105, /this session can(?:'|&#039;)t be imported, so it gives no values/);
  assert.ok(!/OFFICIAL MATCH/.test(row105.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "")), "the raw session type stays in Technical details");
  assert.match(row105, /Time — · Distance — · Top speed — · Drills —/);
  assert.ok(!/Time 0|Distance 0|Drills 0/.test(row105));
  // The linked row: the name from the link and Unlink; the inactive one says so.
  assert.match(html, new RegExp(`<strong>Ana Example</strong>[\\s\\S]{0,200}GPEXE athlete 1 · Last seen ${LAST_SEEN_STAMP} · Full training`));
  assert.match(html, /<strong>Former Member<\/strong>[\s\S]{0,200}GPEXE athlete 4 · no longer in the team · Not seen in any session that is still available\./);
  assert.match(html, /data-action="training-load-gpexe-unlink" data-link-id="link-1"/);
  assert.match(html, /data-action="training-load-gpexe-unlink" data-link-id="link-6"/);
  // Choices: the team's active athletes not yet linked; same-name athletes cannot be chosen; nothing preselected.
  assert.match(html, /data-gpexe-athlete-id="104" aria-label="Link GPEXE athlete 2, /);
  const select = html.match(/<select class="gpexe-select" data-action="training-load-gpexe-map-choose" data-gpexe-athlete-id="104"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.match(select, /<option value="" selected>Not now<\/option>/);
  assert.ok(!/ath-1"/.test(select), "Ana is linked already");
  assert.ok(!/ath-6"|ath-9"/.test(select), "not an active member of this team");
  assert.match(select, /<option value="ath-4"[^>]*disabled[^>]*>Sam Same \(same name as another athlete\)<\/option>/);
  assert.match(select, /<option value="ath-3"[^>]*>Dario Petrov Example<\/option>/);
  assert.equal((select.match(/selected/g) || []).length, 1);
  // Ids only under Technical details.
  const open = html.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "").replace(/data-[a-z-]+="[^"]*"/g, "");
  assert.ok(!/cand-1|cand-m|link-1|raw_snapshot|linked_inactive|7001/.test(open), "no id or code in the open text");
  assert.ok(!/gpexe-tech/.test(html), "P2: a coach has no Technical details; the ids stay out of the screen");
  assert.match(html, /data-action="training-load-gpexe-map-confirm" disabled>Review links<\/button>/);
  assert.match(html, /Choosing sends nothing: the links are made only when you press Link on the next step\./);
  assert.equal(linkPosts().length, 0);
});

test("Link athletes: choosing stages only, Confirm shows every pair, Back keeps the choices, Link sends them one by one with exactly those bodies, and afterwards the reviews wait for a new search", async () => {
  resetState();
  const linkedNow = [];
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    sourceAthletes: () => [...DEFAULT_SOURCE_ATHLETES, ...(linkedNow.includes("104") ? [] : [sourceAthlete()]), ...(linkedNow.includes("105") ? [] : [sourceAthlete({ gpexeAthleteId: "105", values: { duration: 61, distance: 4100, maxSpeed: 25.1 } })]),
      ...linkedNow.map((id) => sourceAthlete({ gpexeAthleteId: id, status: "linked", link: { id: `link-${id}`, athleteId: id === "104" ? "ath-3" : "ath-2", athleteName: id === "104" ? "Dario Petrov Example" : "Bo Example" } }))],
    onLink: (call) => { linkedNow.push(call.body.gpexeAthleteId); return { status: 201, body: { link: { id: `link-${call.body.gpexeAthleteId}` } } }; },
  }));
  await openMapping();
  await chooseFor("104", "ath-3");
  await chooseFor("105", "ath-2");
  assert.equal(linkPosts().length, 0, "choosing sends nothing");
  const paints = renders;
  await chooseFor("104", "ath-3");
  assert.equal(renders, paints, "an unchanged value (a click on the select) repaints nothing");
  let html = mappingHtml();
  assert.match(html, /data-gpexe-athlete-id="104"[^>]*>[\s\S]*?<option value="ath-3" selected/, "a repaint keeps the choice");
  assert.match(html, /data-action="training-load-gpexe-map-confirm" >Review 2 links<\/button>/);

  await act("training-load-gpexe-map-confirm");
  html = mappingHtml();
  assert.match(html, /<strong>Link 2 athletes\?<\/strong>/);
  assert.match(html, /<strong>GPEXE athlete 2<\/strong> → <strong>Dario Petrov Example<\/strong>/);
  assert.match(html, /<strong>GPEXE athlete 3<\/strong> → <strong>Bo Example<\/strong>/);
  assert.match(html, /in the sessions already found and in every session found later/);
  assert.ok(!/other GPEXE athlete/.test(html), "both unlinked athletes are chosen: nothing stays out");
  assert.match(html, /can(?:'|&#039;)t be changed here — contact a platform administrator/);
  assert.equal(linkPosts().length, 0, "the confirmation sends nothing");

  await act("training-load-gpexe-map-back");
  html = mappingHtml();
  assert.match(html, /<option value="ath-3" selected/, "Back keeps the choices");
  await act("training-load-gpexe-map-confirm");
  await act("training-load-gpexe-map-send");
  assert.deepEqual(linkPosts().map((c) => c.body), [{ gpexeAthleteId: "104", athleteId: "ath-3" }, { gpexeAthleteId: "105", athleteId: "ath-2" }]);
  html = mappingHtml();
  assert.match(html, /<h4>Result<\/h4>/);
  assert.match(html, /GPEXE athlete 2 → Dario Petrov Example<\/strong>: linked/);
  assert.match(html, /GPEXE athlete 3 → Bo Example<\/strong>: linked/);
  assert.match(html, /Find new sessions to update the reviews - approving waits until then\./);
  assert.equal(confirmQuestions.length, 0, "no browser dialog");
  // The reviews on screen were made with the old links.
  const gx = state.trainingLoad.gpexe;
  assert.equal(gx.linkSeq, 1);
  assert.ok(reviewMadeBeforeLinkChange(gx.candidates[0], gx));
  assert.deepEqual(gx.mapping.choices, {}, "the linked pairs leave the staged choices");
  assert.equal(gx.lastLink, null, "no single-link notice for a batch");
  assert.match(renderTrainingLoadCoachHtml(), /2 athletes are linked\. Find new sessions to update the reviews - approving waits until then\./);

  await act("training-load-gpexe-map-done");
  html = mappingHtml();
  assert.match(html, /<p class="gpexe-map-summary">3 linked · 0 not linked<\/p>/, "the list was read again");
  assert.match(html, /<strong>Dario Petrov Example<\/strong>[\s\S]{0,200}GPEXE athlete 2/);
});

test("Link athletes: the same athlete chosen twice is refused before anything is sent; a server refusal keeps that pair staged while a lost answer counts as possibly made", async () => {
  resetState();
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    sourceAthletes: [...DEFAULT_SOURCE_ATHLETES, sourceAthlete(), sourceAthlete({ gpexeAthleteId: "105" }), sourceAthlete({ gpexeAthleteId: "106" })],
    onLink: (call) => {
      if (call.body.gpexeAthleteId === "105") return { status: 409, body: { error: "already_linked", message: "This GPEXE athlete or this OptiMove athlete is already linked in this team." } };
      if (call.body.gpexeAthleteId === "106") throw new TypeError("Failed to fetch");
      return { status: 201, body: { link: { id: "link-104" } } };
    },
  }));
  await openMapping();
  await chooseFor("104", "ath-3");
  await act("training-load-gpexe-map-confirm");
  let html = mappingHtml();
  assert.match(html, /2 other GPEXE athletes stay not linked \(Not now\); their sessions keep needing attention until they are linked\./, "the sheet says what stays out");
  await act("training-load-gpexe-map-back");
  await chooseFor("105", "ath-3");
  await act("training-load-gpexe-map-confirm");
  html = mappingHtml();
  assert.match(html, /Dario Petrov Example is chosen for GPEXE athlete 2 and GPEXE athlete 3\. One athlete can be linked to one GPEXE athlete only\./);
  assert.ok(!/<h4>Result<\/h4>|Link 2 athletes\?/.test(html));
  assert.equal(linkPosts().length, 0);

  await chooseFor("105", "ath-2");
  await chooseFor("106", "ath-4");
  await act("training-load-gpexe-map-confirm");
  html = mappingHtml();
  assert.match(html, /More than one athlete of the team is called Sam Same\./, "a same-name athlete cannot be confirmed");
  await chooseFor("106", "ath-5");
  await act("training-load-gpexe-map-confirm");
  assert.match(mappingHtml(), /More than one athlete of the team is called Sam Same\./);
  await chooseFor("106", "");
  await act("training-load-gpexe-map-confirm");
  await act("training-load-gpexe-map-send");
  html = mappingHtml();
  assert.match(html, /GPEXE athlete 2 → Dario Petrov Example<\/strong>: linked/);
  assert.match(html, /GPEXE athlete 3 → Bo Example<\/strong>: not linked: this GPEXE athlete, or the athlete you chose, is already linked\. Press Done to see the current list, then choose another athlete or Not now\./);
  assert.ok(!/already_linked|gpexe-tech/.test(html), "P2: no code and no Technical details for a coach");
  const gx = state.trainingLoad.gpexe;
  assert.deepEqual(gx.mapping.choices, { 105: "ath-2" }, "the refused pair stays staged");
  assert.equal(gx.linkSeq, 1);

  // A lost answer: the link may exist; the pair leaves the staged choices and the reviews wait.
  await act("training-load-gpexe-map-done");
  await chooseFor("105", "");
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    sourceAthletes: [...DEFAULT_SOURCE_ATHLETES, sourceAthlete({ gpexeAthleteId: "106" })],
    onLink: () => { throw new TypeError("Failed to fetch"); },
  }));
  await chooseFor("106", "ath-3");
  await act("training-load-gpexe-map-confirm");
  await act("training-load-gpexe-map-send");
  html = mappingHtml();
  assert.match(html, /GPEXE athlete 2 → Dario Petrov Example<\/strong>: not confirmed - the answer was lost, so we can(?:'|&#039;)t tell whether the link was made\. Press Done: if GPEXE athlete 2 now appears under Linked, it was\./);
  assert.equal(state.trainingLoad.gpexe.linkSeq, 2, "possibly made: the reviews are stale");
  assert.equal(state.trainingLoad.gpexe.mapping.choices["106"], undefined);
  assert.match(renderTrainingLoadCoachHtml(), /1 link is not confirmed \(the answer was lost\) - open Link athletes to check whether it was made\. Find new sessions to update the reviews - approving waits until then\./);
  assert.ok(!/0 athletes are linked/.test(renderTrainingLoadCoachHtml()), "never a false 'nothing was linked'");
});

test("Link athletes: closing with choices asks first (declined keeps them); Unlink from the screen asks the same question as elsewhere and reads the list again; no linkable athlete left says so", async () => {
  resetState();
  const links = [{ id: "link-1", gpexeAthleteId: "101", athleteId: "ath-1", athleteName: "Ana Example" }];
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, links: () => links, sourceAthletes: [...DEFAULT_SOURCE_ATHLETES, sourceAthlete()] }));
  await openMapping();
  await chooseFor("104", "ath-3");
  confirmAnswer = false;
  await act("training-load-gpexe-map-close");
  assert.equal(confirmQuestions.at(-1), "Leave without linking the athletes you chose? Nothing was sent.");
  assert.match(mappingHtml(), /<option value="ath-3" selected/, "declined: still open with the choice");
  confirmAnswer = true;
  await act("training-load-gpexe-map-close");
  assert.ok(!/gpexe-map"/.test(renderTrainingLoadCoachHtml()), "closed");
  assert.deepEqual(state.trainingLoad.gpexe.mapping.choices, {});
  assert.equal(linkPosts().length, 0);

  // Unlink from the screen.
  await act("training-load-gpexe-map-open");
  await act("training-load-gpexe-unlink", { linkId: "link-1" });
  assert.equal(confirmQuestions.at(-1), "Unlink GPEXE athlete 1 from Ana Example? In sessions not imported yet, that GPEXE athlete will be left out until linked again. Results already imported stay with Ana Example; if they are wrong, they can't be changed here — ask your club administrator.");
  assert.equal(fetchCalls.filter((c) => c.url.endsWith("/athlete-links/link-1/unlink")).length, 1);
  assert.ok(fetchCalls.filter((c) => c.url.endsWith("/source-athletes")).length >= 2, "the source athletes were read again after the change");
  assert.equal(state.trainingLoad.gpexe.linkSeq, 1);

  // Every active athlete linked: the screen says so instead of an empty picker.
  resetState();
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    sourceAthletes: [sourceAthlete({ gpexeAthleteId: "107" })],
    links: [1, 2, 3, 4, 5].map((n) => ({ id: `l${n}`, gpexeAthleteId: `10${n}`, athleteId: `ath-${n}`, athleteName: ORG.athletes[n - 1].name })),
  }));
  await openMapping();
  const html = mappingHtml();
  assert.match(html, /Every active athlete of the team is already linked\. Add the athlete to the team in Settings &gt; Athletes first, or unlink the wrong one below\./);
  assert.ok(!/data-action="training-load-gpexe-map-choose" data-gpexe-athlete-id="107"/.test(html), "no dead select when there is nobody to choose");
  assert.match(html, /No athlete to choose\./);
});

test("Link athletes: a team with no active athlete is told to add them, not to look for a wrong link", async () => {
  resetState();
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, sourceAthletes: [sourceAthlete({ gpexeAthleteId: "104" })], links: [] });
  installFetchMock(async (call) => {
    if (call.url === "/api/organization") return { status: 200, body: { ...ORG, athletes: ORG.athletes.filter((a) => !a.memberships.some((m) => m.teamId === TEAM_A && m.status === "active")) } };
    return base(call);
  });
  await openMapping();
  const html = mappingHtml();
  assert.match(html, /This team has no active athletes yet\. Add them in Settings &gt; Athletes, then come back to link\./);
  assert.ok(!/Every active athlete of the team is already linked/.test(html));
});

test("Link athletes: a choice the re-read list no longer supports (another coach linked first) leaves the staging, so Review never counts an invisible choice", async () => {
  resetState();
  const linkedNow = [];
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    sourceAthletes: () => linkedNow.includes("105")
      ? [...DEFAULT_SOURCE_ATHLETES, sourceAthlete({ gpexeAthleteId: "105", status: "linked", link: { id: "link-x", athleteId: "ath-4", athleteName: "Sam Same" } })]
      : [...DEFAULT_SOURCE_ATHLETES, sourceAthlete({ gpexeAthleteId: "105" })],
    onLink: () => { linkedNow.push("105"); return { status: 409, body: { error: "already_linked", message: "already" } }; },
  }));
  await openMapping();
  await chooseFor("105", "ath-2");
  await act("training-load-gpexe-map-confirm");
  await act("training-load-gpexe-map-send");
  let html = mappingHtml();
  assert.match(html, /GPEXE athlete 2 → Bo Example<\/strong>: not linked: this GPEXE athlete, or the athlete you chose, is already linked/);
  assert.deepEqual(state.trainingLoad.gpexe.mapping.choices, {}, "the re-read shows 105 linked: the stale choice is dropped");
  await act("training-load-gpexe-map-done");
  html = mappingHtml();
  assert.match(html, /data-action="training-load-gpexe-map-confirm" disabled>Review links<\/button>/);
  assert.ok(!/data-gpexe-athlete-id="105"/.test(html.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "")), "105 is linked now: no chooser for it");
  // Closing asks nothing: there is no staged choice any more.
  await act("training-load-gpexe-map-close");
  assert.equal(confirmQuestions.length, 0);
});

test("Link athletes: a failed source-athletes read degrades only that screen - the inbox and Find new sessions stay; Link athletes is off with the reason; the next successful read clears it", async () => {
  resetState();
  let sourcesFail = true;
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    sourceAthletes: () => (sourcesFail ? { status: 500, body: { error: "internal_error", message: "boom" } } : [...DEFAULT_SOURCE_ATHLETES, sourceAthlete()]),
  }));
  await openImports();
  let html = renderTrainingLoadCoachHtml();
  // 1-2: the inbox and the search are there, no page-level error.
  assert.equal(state.trainingLoad.gpexe.error, null, "no page-level error");
  assert.ok(!/class="gpexe-error"/.test(html), "no page-level error block");
  assert.match(html, /<h3>Ready to import \(1\)<\/h3>/, "the candidates are listed");
  assert.ok(html.includes('data-action="training-load-gpexe-period-toggle" aria-expanded="false" aria-controls="imports-period" >Find new sessions'), "the search is available");
  assert.ok(state.trainingLoad.gpexe.links.length > 0, "the links are still loaded");
  assert.match(html, /<strong>Ana Example<\/strong>[\s\S]*?data-action="training-load-gpexe-unlink"/, "U6a: while Link athletes is off, the links are listed here with Unlink");
  assert.match(html, /<h3>Ready to import \(1\)<\/h3>/, "the ready session is listed; nothing about linking replaces it");
  assert.ok(!/class="gpexe-next"/.test(html), "no second line about the next step");
  // 3: Link athletes is off, and the coach reads why - in the coach's words.
  assert.match(html, /data-action="training-load-gpexe-map-open" disabled>Link athletes<\/button>/);
  assert.match(html, /The list of GPEXE athletes is not available right now, so Link athletes is off\. The sessions, the search and the links below still work\./);
  assert.match(html, /data-action="training-load-gpexe-sources-retry" >Try again<\/button>/);
  assert.ok(!/No GPEXE athlete has been seen yet/.test(html), "a failed read is not 'nothing seen'");
  assert.ok(!/internal_error|boom/.test(html.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "")), "the code only under Technical details");
  await act("training-load-gpexe-map-open");
  assert.ok(!/gpexe-map"/.test(renderTrainingLoadCoachHtml()), "a stale click opens nothing");
  // 4-5: the next successful read clears the error and the screen works.
  sourcesFail = false;
  await act("training-load-gpexe-sources-retry");
  html = renderTrainingLoadCoachHtml();
  assert.ok(!/is not available right now/.test(html), "the error is gone");
  assert.match(html, /data-action="training-load-gpexe-map-open" >Link athletes \(1\)<\/button>/);
  assert.equal(state.trainingLoad.gpexe.sourceAthletesError, null);
  await act("training-load-gpexe-map-open");
  assert.match(mappingHtml(), /<p class="gpexe-map-summary">1 linked · 1 not linked<\/p>/);
  assert.match(mappingHtml(), /data-gpexe-athlete-id="104" aria-label="Link GPEXE athlete 2, /);
  // A later failure while a list is already there keeps the list as context,
  // marked: it may be out of date, so the way in is off until a read succeeds.
  await act("training-load-gpexe-map-close");
  sourcesFail = true;
  await act("training-load-gpexe-sources-retry");
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /data-action="training-load-gpexe-map-open" disabled>Link athletes \(1\)<\/button>/, "the last good list stays as context, the way in is off");
  assert.match(html, /could not be refreshed, so it may be out of date\. Link athletes is off until it is read again/);
  assert.match(html, /data-action="training-load-gpexe-sources-retry" >Try again<\/button>/);
  await act("training-load-gpexe-map-open");
  assert.ok(!/gpexe-map"/.test(renderTrainingLoadCoachHtml()), "a stale click opens nothing while the list may be out of date");
});

test("Link athletes: a link made but the refresh failed - the result stays, the cached list is marked out of date, no new link/unlink until Try again succeeds; the Unlink refresh uses the same guard", async () => {
  resetState();
  confirmAnswer = true;
  const linkedNow = [];
  let sourcesFail = false;
  installFetchMock(gpexeServer({
    teamStatus: { [TEAM_A]: { enabled: true } },
    links: () => [
      { id: "link-1", gpexeAthleteId: "101", athleteId: "ath-1", athleteName: "Ana Example" },
      ...linkedNow.map((id) => ({ id: `link-${id}`, gpexeAthleteId: id, athleteId: "ath-3", athleteName: "Dario Petrov Example" })),
    ],
    sourceAthletes: () => {
      if (sourcesFail) return { status: 500, body: { error: "internal_error", message: "refresh failed" } };
      return [
        ...DEFAULT_SOURCE_ATHLETES,
        linkedNow.includes("104")
          ? sourceAthlete({ status: "linked", link: { id: "link-104", athleteId: "ath-3", athleteName: "Dario Petrov Example", linkedAt: "2026-09-24T10:00:00Z" } })
          : sourceAthlete(),
      ];
    },
    onLink: (call) => { linkedNow.push(call.body.gpexeAthleteId); return { status: 201, body: { link: { id: `link-${call.body.gpexeAthleteId}` } } }; },
  }));
  const gx = () => state.trainingLoad.gpexe;
  // 1-2: the link succeeds; the final links read succeeds, the source-athletes refresh fails.
  await openMapping();
  await chooseFor("104", "ath-3");
  await act("training-load-gpexe-map-confirm");
  sourcesFail = true;
  await act("training-load-gpexe-map-send");
  assert.deepEqual(linkedNow, ["104"], "the link was made");
  assert.equal(gx().links.length, 2, "the links read succeeded");
  assert.ok(gx().sourceAthletesError, "the failed refresh is recorded");
  // 3: the result stays visible, with the warning and Try again right there.
  let html = mappingHtml();
  assert.match(html, /GPEXE athlete 2 → Dario Petrov Example<\/strong>: linked/);
  assert.match(html, /could not be refreshed after the last change, so it may be out of date: an athlete you just linked may still show as not linked/);
  assert.match(html, /data-action="training-load-gpexe-sources-retry" >Try again<\/button>/);
  // 4: after Done the cached list still shows 104 as not linked - marked, and nothing new can be linked or unlinked.
  await act("training-load-gpexe-map-done");
  html = mappingHtml();
  assert.match(html, /<p class="gpexe-map-summary">1 linked · 1 not linked<\/p>/, "the cached list stays as context");
  assert.match(html, /could not be refreshed after the last change/);
  assert.match(html, /data-gpexe-athlete-id="104" aria-label="Link GPEXE athlete 2, [^"]*to" disabled>/, "no new choice");
  assert.match(html, /data-action="training-load-gpexe-map-confirm" disabled>Review links<\/button>/, "no review");
  assert.match(html, /data-link-id="link-1" disabled>Unlink<\/button>/, "no unlink");
  const callsBefore = fetchCalls.length;
  await chooseFor("104", "ath-2");
  assert.deepEqual(gx().mapping.choices, {}, "a stale change stages nothing");
  await act("training-load-gpexe-map-confirm");
  assert.equal(gx().mapping.confirming, false, "no review on a list that may be out of date");
  assert.match(mappingHtml(), /Press Try again first\./);
  await act("training-load-gpexe-unlink", { linkId: "link-1" });
  assert.equal(fetchCalls.length, callsBefore, "nothing was sent");
  // IMP1: the way in is the Athletes tab's.
  state.trainingLoad.gpexe.tab = "athletes";
  assert.match(renderTrainingLoadCoachHtml(), /data-action="training-load-gpexe-map-open" disabled>Link athletes \(1\)<\/button>/, "the way in behind the screen is off too");
  // 5-6: Try again succeeds - the athlete is under Linked, the warning is gone, the actions are back.
  sourcesFail = false;
  await act("training-load-gpexe-sources-retry");
  html = mappingHtml();
  assert.equal(gx().sourceAthletesError, null);
  assert.equal(gx().sourceAthletesRetrying, false);
  assert.ok(!/could not be refreshed/.test(html), "the warning is gone");
  assert.match(html, /<p class="gpexe-map-summary">2 linked · 0 not linked<\/p>/);
  assert.match(html, /<h4>Linked \(2\)<\/h4>/);
  assert.ok(!/<h4>Not linked/.test(html), "104 is not under Not linked any more");
  assert.match(html, /data-link-id="link-104" >Unlink<\/button>/, "Unlink works again");
  assert.match(html, /data-action="training-load-gpexe-map-close" >Close<\/button>/);
  // 7: the Unlink refresh uses the same guard.
  sourcesFail = true;
  await act("training-load-gpexe-unlink", { linkId: "link-104" });
  assert.ok(fetchCalls.some((c) => c.url.endsWith("/athlete-links/link-104/unlink")), "the unlink was sent");
  html = mappingHtml();
  assert.match(html, /could not be refreshed after the last change/);
  assert.match(html, /data-link-id="link-1" disabled>Unlink<\/button>/);
  assert.match(renderTrainingLoadCoachHtml(), /data-action="training-load-gpexe-map-open" disabled>/);
});

test("Link athletes: a stalled source-athletes read never delays the inbox - the mandatory data is painted as soon as it is here", async () => {
  resetState();
  let releaseSources;
  const gate = new Promise((resolve) => { releaseSources = resolve; });
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (call.url.endsWith("/source-athletes")) { await gate; return { status: 500, body: { error: "internal_error", message: "late" } }; }
    return base(call);
  });
  const loading = openImports();
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /<h3>Ready to import \(1\)<\/h3>/, "the inbox is painted while the helper read is still pending");
  assert.ok(!/>Loading\.\.\.</.test(html), "no 'Loading...' held by the helper read");
  assert.match(html, /data-action="training-load-gpexe-map-open" disabled>Link athletes<\/button>/);
  assert.equal(state.trainingLoad.gpexe.loading, false);
  releaseSources();
  await loading;
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /is not available right now/, "the late failure is shown where it belongs");
  assert.match(html, /<h3>Ready to import \(1\)<\/h3>/);
});

test("Link athletes: a source-athletes answer for the old team never lands in the new team's state (load and Try again)", async () => {
  resetState();
  let releaseA;
  const gateA = new Promise((resolve) => { releaseA = resolve; });
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true }, [TEAM_B]: { enabled: true } } });
  installFetchMock(async (call) => {
    if (call.url.includes(`/teams/${TEAM_A}/source-athletes`)) { await gateA; return { status: 500, body: { error: "internal_error", message: "old team" } }; }
    return base(call);
  });
  const first = openImports();
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-team" }, { value: TEAM_B }), { renderTrainingLoad: render });
  releaseA();
  await first;
  const gx = state.trainingLoad.gpexe;
  assert.equal(gx.teamId, TEAM_B);
  assert.equal(gx.sourceAthletesError, null, "the old team's failure is dropped");
  assert.ok(Array.isArray(gx.sourceAthletes), "the new team's list is there");

  // Try again for team B, then a switch back to A before the answer.
  let releaseB;
  const gateB = new Promise((resolve) => { releaseB = resolve; });
  installFetchMock(async (call) => {
    if (call.url.includes(`/teams/${TEAM_B}/source-athletes`)) { await gateB; return { status: 500, body: { error: "internal_error", message: "late B" } }; }
    return base(call);
  });
  gx.sourceAthletes = null;
  gx.sourceAthletesError = { status: 500, code: "internal_error", message: "x", data: null };
  const retry = act("training-load-gpexe-sources-retry");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(renderTrainingLoadCoachHtml(), /data-action="training-load-gpexe-sources-retry" disabled>Trying again\.\.\.<\/button>/, "busy while pending");
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-team" }, { value: TEAM_A }), { renderTrainingLoad: render });
  releaseB();
  await retry;
  assert.equal(state.trainingLoad.gpexe.teamId, TEAM_A);
  assert.equal(state.trainingLoad.gpexe.sourceAthletesError, null, "team B's late failure never reaches team A");
  assert.equal(state.trainingLoad.gpexe.sourceAthletesRetrying, false);
});

test("check (J19 U1): Refresh status reads the status again, never starts a search, resumes polling while it runs and shows the finished state when it ended", async () => {
  resetState();
  const running = { id: "chk-4", status: "running", startedAt: "2026-09-18T09:58:00Z", window: { from: "2026-09-05", to: "2026-09-18" }, sessionsSeen: 1, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 1 };
  const finished = { ...running, status: "succeeded", finishedAt: "2026-09-18T10:00:00Z", sessionsSeen: 3, error: null };
  let down = true;
  let starts = 0;
  const teamStatus = { [TEAM_A]: {} };
  installFetchMock(gpexeServer({
    teamStatus,
    checks: { start: () => { starts += 1; return { status: 202, body: { check: running } }; }, poll: () => (down ? { status: 500, body: { error: "serverError" } } : { status: 200, body: { check: finished } }) },
  }));
  await openImports();
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-check" }), { renderTrainingLoad: render });
  assert.equal(starts, 1);
  assert.equal(state.trainingLoad.gpexe.pollStopped, true);
  teamStatus[TEAM_A] = { lastCheck: running };
  down = false;
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-refresh-status" }), { renderTrainingLoad: render });
  assert.equal(starts, 1, "Refresh status never starts a search");
  assert.equal(state.trainingLoad.gpexe.pollStopped, false);
  assert.equal(state.trainingLoad.gpexe.check.status, "succeeded");
  assert.ok(!/refresh-status/.test(renderTrainingLoadCoachHtml()));
});

test("check (J19 U1): when polling is started again after it gave up, it gets the full retry allowance and no stale note", async () => {
  resetState();
  const running = { id: "chk-5", status: "running", startedAt: "2026-09-18T09:58:00Z", window: { from: "2026-09-05", to: "2026-09-18" }, sessionsSeen: 0, candidatesNew: 0, candidatesChanged: 0, candidatesUnchanged: 0 };
  let polls = 0;
  installFetchMock(gpexeServer({
    checks: {
      start: () => ({ status: 202, body: { check: running } }),
      poll: () => { polls += 1; return polls <= 4 || polls === 5 ? { status: 500, body: { error: "serverError" } } : { status: 200, body: { check: { ...running, status: "succeeded", finishedAt: "2026-09-18T10:00:00Z", error: null } } }; },
    },
  }));
  await openImports();
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-check" }), { renderTrainingLoad: render });
  assert.equal(polls, 4);
  assert.equal(state.trainingLoad.gpexe.pollStopped, true);
  const { pollGpexeCheck } = await import("../gpexe-import-data.js");
  state.trainingLoad.gpexe.polling = null;
  await pollGpexeCheck(render);
  assert.equal(polls, 6, "one failure was tolerated, then the poll succeeded");
  assert.equal(state.trainingLoad.gpexe.check.status, "succeeded");
  assert.equal(state.trainingLoad.gpexe.pollNote, "");
});

// ---------------------------------------------------------------------------
// J20-A2: the Session review table
// ---------------------------------------------------------------------------

function reviewRows(html) {
  const start = html.indexOf('class="gpexe-review-table');
  const section = html.slice(start, html.indexOf("</section>", start) < 0 ? undefined : html.indexOf("</section>", start));
  return [...section.matchAll(/<tr class="gpexe-review-row is-([a-z_]+)"[^>]*>\s*<th scope="row"[^>]*>(?:<label[^>]*><input[^>]*><\/label>)?([^<]*)<\/th>/g)].map((m) => ({ status: m[1], name: m[2] }));
}

test("J20-A2: one row per athlete with one status each; the button names the athletes it imports (Importable and Participation only)", async () => {
  resetState();
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: candidateDetail() } }) }));
  await openImports();
  await openCandidate();
  await act("training-load-gpexe-review-filter", { filter: "all" });
  const html = renderTrainingLoadCoachHtml();
  assert.deepEqual(reviewRows(html).map((r) => r.status), ["needs_link", "no_record", "importable"], "attention first");
  assert.equal(reviewRows(html)[2].name, "Ana Example");
  assert.match(html, /1 athlete is ready to import\. 1 athlete needs a link first\./);
  assert.match(html, /data-action="training-load-gpexe-approve"[^>]*>Import 1 athlete<\/button>/);
  assert.ok(!/Approve import/.test(html), "the old label is gone");
});

test("J20-A2: nobody to import - the button is off and says why", async () => {
  resetState();
  const d = candidateDetail();
  const only104 = { ...d, preview: { ...d.preview, athletes: [d.preview.athletes[1]] } };
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: only104 } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /No athlete can be imported yet\./);
  assert.match(html, /data-action="training-load-gpexe-approve" disabled>Import 0 athletes<\/button>/);
  assert.match(html, /No athlete can be imported: every athlete needs a link, is blocked or has nothing to import\./);
});

test("J20-A2: an athlete whose values are all left out is 'Participation only' and counts toward the import", async () => {
  resetState();
  const d = candidateDetail();
  const a101 = { ...d.preview.athletes[0], allValuesLeftOut: true, results: [] };
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: { ...d, preview: { ...d.preview, athletes: [a101] } } } }) }));
  await openImports();
  await openCandidate();
  await act("training-load-gpexe-review-filter", { filter: "all" });
  const html = renderTrainingLoadCoachHtml();
  assert.deepEqual(reviewRows(html).map((r) => r.status), ["no_record", "participation"]);
  assert.match(html, /1 athlete is ready to import \(1 participation only\)\./);
  assert.match(html, />Import 1 athlete<\/button>/);
});

test("J20-A2: a change to an already imported result shows in that athlete's row; the accept checkbox stays in the approve block", async () => {
  resetState();
  const change = { athleteId: "ath-1", gpexeAthleteId: "101", externalId: "athlete_session:1:full", level: "full", drillIndex: null, outcome: "corrected", message: "Changes the imported value.", manualCorrectionKept: false, values: [] };
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: candidateDetail({ changes: [change] }) } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  const ana = html.slice(html.indexOf("Ana Example</th>"), html.indexOf("</tr>", html.indexOf("Ana Example</th>")));
  assert.match(ana, /Changes 1 imported result/);
  assert.match(ana, /The change must be accepted before the import\./);
  assert.match(html, /<input type="checkbox" data-gpexe-accept/);
  assert.ok(html.indexOf("data-gpexe-accept") > html.indexOf('class="gpexe-review-table"'));
});

test("J20-A2: a coach's review carries no Technical details at all - no field names, codes or raw values; an administrator's still does", async () => {
  resetState();
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: candidateDetail({ changes: [] }) } }) }));
  await openImports();
  await openCandidate();
  const coach = renderTrainingLoadCoachHtml();
  const dialog = coach.slice(coach.indexOf('role="dialog"'));
  assert.ok(!/gpexe-tech|Technical details/.test(dialog.slice(0, dialog.indexOf('class="gpexe-approve"') === -1 ? undefined : dialog.indexOf('class="gpexe-approve"'))), "no Technical details in the review above the approve block");
  for (const raw of ["athlete_session.", "details.tot_", "details_not_fetched", "GPEXE athlete id", "def-distance", "sourceMetricKey"]) assert.ok(!coach.includes(raw), `${raw} is not in a coach's review`);
  resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { identityAdmin: true } }, onCandidate: () => ({ status: 200, body: { candidate: candidateDetail() } }) }));
  await openImports();
  await openCandidate();
  assert.match(renderTrainingLoadCoachHtml(), /<details class="gpexe-tech">/);
});

test("J20-A2: every date the review shows is DD.MM.YYYY", async () => {
  resetState();
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: candidateDetail() } }) }));
  await openImports();
  await openCandidate();
  const dialog = renderTrainingLoadCoachHtml();
  const review = dialog.slice(dialog.indexOf('role="dialog"'));
  assert.ok(!/\b\d{4}-\d{2}-\d{2}\b/.test(review.replace(/data-[a-z-]+="[^"]*"/g, "")), "no ISO date in the visible review");
});

test("J20-A2: an athlete whose results all write nothing (unchanged) is 'Nothing new', not Importable, and is not counted", async () => {
  resetState();
  const d = candidateDetail();
  const a105 = { gpexeAthleteId: "105", athleteId: "ath-3", participation: { status: "recorded_by_gpexe" }, gps: { status: "measured", reason: null }, notImported: null, blocksSession: false, skippedValues: [],
    results: [{ externalId: "athlete_session:5:full", level: "full", drillIndex: null, outcome: "unchanged", values: [{ ...V3_DISTANCE, previous: "3000", change: "same" }] }] };
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: { ...d, athletes: { ...d.athletes, "ath-3": { name: "Cy Example" } }, preview: { ...d.preview, athletes: [...d.preview.athletes, a105] } } } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.ok(reviewRows(html).some((r) => r.status === "nothing_new" && r.name === "Cy Example"));
  assert.match(html, />Import 1 athlete<\/button>/);
});

test("J20-A2 (owner: a coach, not an engineer): a coach's session review shows no code, server message, step or id, and since P1 no line about them either; an administrator sees them as before", async () => {
  const blocked = { code: "other", message: "Server says no (athlete 104).", resolution: [{ action: "relink_athlete", step: "do it" }] };
  const sentence = "Your administrator can see the technical details of this session.";
  for (const admin of [false, true]) {
    resetState();
    if (admin) platformView(); // P2: Technical details are the platform admin's only
    installFetchMock(gpexeServer({
      teamStatus: { [TEAM_A]: { enabled: true } },
      onCandidate: () => ({ status: 200, body: { candidate: candidateDetail({ blocked }) } }),
      onApprove: () => ({ status: 409, body: { error: "preview_changed", message: "Changed; nothing was imported." } }),
    }));
    await openImports();
    await openCandidate();
    const blockedView = renderTrainingLoadCoachHtml();
    const dialog = blockedView.slice(blockedView.indexOf('role="dialog"'));
    if (admin) {
      assert.match(dialog, /<dt>Server message<\/dt>/);
      assert.match(dialog, /give them the Technical details/);
    } else {
      assert.ok(!/gpexe-tech|Server message|Server says no|relink_athlete|give them the Technical details/.test(dialog), `nothing technical for a coach: ${(dialog.match(/gpexe-tech|Server message|Server says no|relink_athlete|give them the Technical details/) || [])[0]} near ${dialog.slice(Math.max(0, dialog.search(/gpexe-tech|Server message|Server says no|relink_athlete|give them the Technical details/) - 150), dialog.search(/gpexe-tech|Server message|Server says no|relink_athlete|give them the Technical details/) + 60)}`);
      assert.ok(!dialog.includes(sentence), "P1: no line about technical details for a coach");
    }
  }
  // An approval outcome in the same dialog follows the same rule.
  for (const admin of [false, true]) {
    resetState();
    if (admin) platformView(); // P2: Technical details are the platform admin's only
    installFetchMock(gpexeServer({
      teamStatus: { [TEAM_A]: { enabled: true } },
      onCandidate: () => ({ status: 200, body: { candidate: candidateDetail() } }),
      onApprove: () => ({ status: 409, body: { error: "preview_changed", message: "Changed; nothing was imported." } }),
    }));
    await openImports();
    await openCandidate();
    await approve();
    const html = renderTrainingLoadCoachHtml();
    const dialog = html.slice(html.indexOf('role="dialog"'));
    if (admin) assert.match(dialog, /<dd>preview_changed<\/dd>/);
    else assert.ok(!/preview_changed/.test(dialog) && !dialog.includes(sentence), "no code, and no line about it, in a coach's outcome");
  }
});

// J20-A2, H1: link from the row, then ONE server recompute replaces the review.
function recomputedAfterLink() {
  const d = linkDetail();
  const a104 = { ...d.preview.athletes[1], athleteId: "ath-3", notImported: null,
    results: [{ externalId: "athlete_session:4:full", level: "full", drillIndex: null, outcome: "created", values: [{ ...V3_DISTANCE, value: "5230", sourceValue: "5230", previous: null, change: "new" }] }] };
  return { ...d, previewHash: "c".repeat(64), preview: { ...d.preview, athletes: [d.preview.athletes[0], a104], teamAthletesWithoutGpexeRecord: [d.preview.teamAthletesWithoutGpexeRecord[0]] } };
}
function previewPosts() {
  return fetchCalls.filter((c) => c.url.endsWith("/preview") && c.method === "POST");
}
function serverWithRecompute(onPreview, extra = {}) {
  const base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }), onApprove: () => ({ status: 200, body: { result: { import: { counts: { created: 1 } } }, candidate: linkDetail() } }), ...extra });
  return async (call) => (call.url.endsWith("/preview") && call.method === "POST" ? onPreview(call) : base(call));
}
async function linkRow104() {
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  await act("training-load-gpexe-link-confirm");
}

test("J20-A2 H1: Link to... sits in the athlete's row; after the link ONE recompute replaces the review (new hash, row in its new kind); the coach is never told to find new sessions", async () => {
  resetState();
  installFetchMock(serverWithRecompute(() => ({ status: 200, body: { candidate: recomputedAfterLink() } })));
  await openImports();
  await openCandidate();
  let html = renderTrainingLoadCoachHtml();
  const at = html.indexOf('class="gpexe-review-row is-needs_link"');
  const row = html.slice(at, html.indexOf("</tr>", html.indexOf("</tr>", at) + 5));
  assert.match(row, /data-gpexe-link-select="104"/, "the chooser is in the row (its own full-width line under it)");
  assert.match(row, /data-action="training-load-gpexe-link"[^>]*>Link\.\.\.<\/button>/);
  assert.equal((html.match(/data-gpexe-link-select="104"/g) || []).length, 1, "one chooser, not two");
  await linkRow104();
  assert.equal(linkPosts().length, 1);
  assert.equal(previewPosts().length, 1, "exactly one recompute");
  html = renderTrainingLoadCoachHtml();
  assert.ok(!/is-needs_link/.test(html), "no row needs a link any more");
  assert.match(html, />Import 2 athletes<\/button>/);
  const dlg = html.slice(html.indexOf('role="dialog"'));
  const hit = dlg.match(/.{0,120}find new sessions.{0,30}/is);
  assert.equal(hit, null, `no 'find new sessions' in the review: ${hit?.[0]}`);
  assert.ok(!/Athlete links changed after this review was made/.test(html), "the review is current");
  await approve();
  assert.equal(approveCalls()[0].body.previewHash, "c".repeat(64), "the approval carries the recomputed hash");
});

test("J20-A2 H1: a recompute that is refused leaves the review as it was and offers Update the review; the fallback is the old warning", async () => {
  resetState();
  let calls = 0;
  installFetchMock(serverWithRecompute(() => { calls += 1; return calls === 1 ? { status: 429, body: { error: "too_many_requests", message: "Slow down." } } : { status: 200, body: { candidate: recomputedAfterLink() } }; }));
  await openImports();
  await openCandidate();
  await linkRow104();
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /The review could not be updated right now\. Try again in a moment\./);
  assert.match(html, /data-action="training-load-gpexe-review-update"[^>]*>Update the review<\/button>/);
  assert.match(html, /is-needs_link/, "the review on screen is the old one");
  assert.match(html, /Athlete links changed after this review was made/, "approving stays off");
  await act("training-load-gpexe-review-update");
  assert.equal(previewPosts().length, 2);
  html = renderTrainingLoadCoachHtml();
  assert.ok(!/review-update|is-needs_link|Athlete links changed/.test(html));
  assert.match(html, />Import 2 athletes<\/button>/);
});

test("J20-A2 M1/H2: chips with counts (Needs you by default), the three value columns, and the fine rows folded", async () => {
  resetState();
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) }));
  await openImports();
  await openCandidate();
  let html = renderTrainingLoadCoachHtml();
  // J20-C: a viewer who may approve chooses attendance on the no-data rows, so they are people to act on too.
  assert.match(html, /aria-pressed="true">Needs you <span class="gpexe-chip-count">3<\/span>/);
  assert.deepEqual(reviewRows(html.slice(0, html.indexOf('<details class="gpexe-fine"'))).map((r) => r.status), ["needs_link", "no_record", "no_record"], "the default view holds what needs a person - with the attendance chooser, the no-data rows too");
  assert.match(html, /data-filter="not_linked"[^>]*aria-pressed="false">Not linked <span class="gpexe-chip-count">1<\/span>/);
  assert.match(html, /data-filter="no_data"[^>]*>No GPS <span class="gpexe-chip-count">2<\/span>/);
  assert.match(html, /data-filter="all"[^>]*>All athletes <span class="gpexe-chip-count">4<\/span>/);
  assert.match(html, /<th scope="col" role="columnheader">Duration<\/th><th scope="col" role="columnheader">Total distance<\/th><th scope="col" role="columnheader">Max running speed<\/th>/);
  const fine = html.slice(html.indexOf('<details class="gpexe-fine"'), html.indexOf("</details>", html.indexOf('<details class="gpexe-fine"')));
  assert.match(fine, /1 athlete is fine/);
  assert.ok(!/ open>/.test(fine.slice(0, 40)), "folded by default");
  assert.match(fine, /data-label="Total distance" role="cell">3,000 m<\/td>/, "a mapped value, from the mapping");
  assert.match(fine, /data-label="Duration" role="cell">-<\/td>/, "a value that is missing is a dash");
  const problem = html.slice(html.indexOf('class="gpexe-values-wrap"'), html.indexOf('<details class="gpexe-fine"'));
  assert.match(problem, /is-needs_link[\s\S]*data-label="Duration" role="cell">74 min<\/td>[\s\S]*data-label="Total distance" role="cell">5,230 m<\/td>[\s\S]*data-label="Max running speed" role="cell">29\.5 km\/h<\/td>/, "an unlinked athlete shows the helper values");
  await act("training-load-gpexe-review-filter", { filter: "no_data" });
  html = renderTrainingLoadCoachHtml();
  assert.deepEqual(reviewRows(html).slice(0, 2).map((r) => r.status), ["no_record", "no_record"]);
  assert.ok(!/is-needs_link/.test(html.slice(html.indexOf('class="gpexe-values-wrap"'), html.indexOf('<details class="gpexe-fine"'))), "only the chosen kind is in the table");
  await act("training-load-gpexe-review-filter", { filter: "all" });
  html = renderTrainingLoadCoachHtml();
  assert.equal((html.match(/class="gpexe-values gpexe-review-rows"/g) || []).length, 1, "all athletes share one table");
  assert.equal(reviewRows(html).length, 4);
});

test("J20-A2 M2/L1: the heading is plain words and a DD.MM.YYYY date (the raw GPEXE name only for an administrator); the close button shares the heading's row", async () => {
  resetState();
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: candidateDetail() } }) }));
  await openImports();
  await openCandidate();
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /<h3>[A-Z][a-z ]+ · \d\d\.\d\d\.\d{4} \d\d:\d\d<\/h3>/, (html.match(/<h3>[^<]*<\/h3>/g) || []).join(" | "));
  assert.ok(!/GPEXE session name/.test(html));
  resetState();
  platformView(); // P2: Technical details are the platform admin's only (owner 2026-11-13, O1)
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: candidateDetail() } }) }));
  await openImports();
  await openCandidate();
  assert.match(renderTrainingLoadCoachHtml(), /<dt>GPEXE session name<\/dt>/);
});

test("J20-A2 (code review): the question before an import counts what the button counts; a recompute clears an earlier 'accept the changes' tick and re-reads the list; a lost link answer never recomputes", async () => {
  // 1. one number on the button and in the question (an athlete with nothing new is in neither).
  resetState();
  const d = candidateDetail();
  const a105 = { gpexeAthleteId: "105", athleteId: "ath-3", participation: { status: "recorded_by_gpexe" }, gps: { status: "measured", reason: null }, notImported: null, blocksSession: false, skippedValues: [],
    results: [{ externalId: "athlete_session:5:full", level: "full", drillIndex: null, outcome: "unchanged", values: [{ ...V3_DISTANCE, previous: "3000", change: "same" }] }] };
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: { ...d, athletes: { ...d.athletes, "ath-3": { name: "Cy Example" } }, preview: { ...d.preview, athletes: [...d.preview.athletes, a105] } } } }), onApprove: () => ({ status: 200, body: { result: {}, candidate: d } }) }));
  await openImports();
  await openCandidate();
  assert.match(renderTrainingLoadCoachHtml(), />Import 1 athlete<\/button>/);
  let question = "";
  globalThis.window = globalThis.window || {};
  const had = globalThis.window.confirm;
  globalThis.window.confirm = (q) => { question = q; return false; };
  await approve();
  globalThis.window.confirm = had;
  assert.match(question, /for 1 athlete under the names shown/, question);

  // 2. a recompute clears the tick and reads the list again.
  resetState();
  const change = { athleteId: "ath-1", gpexeAthleteId: "101", externalId: "athlete_session:1:full", level: "full", drillIndex: null, outcome: "corrected", message: "x", manualCorrectionKept: false, values: [] };
  installFetchMock(serverWithRecompute(() => ({ status: 200, body: { candidate: { ...recomputedAfterLink(), changesToImported: 1, preview: { ...recomputedAfterLink().preview, changesToImported: [change] } } } }), { onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) }));
  await openImports();
  await openCandidate();
  state.trainingLoad.gpexe.detail.acceptChanges = true;
  const listReads = () => fetchCalls.filter((c) => /\/candidates(\?|$)/.test(c.url) && c.method === "GET").length;
  const before = listReads();
  await linkRow104();
  assert.equal(state.trainingLoad.gpexe.detail.acceptChanges, false, "the tick was for the old list of changes");
  assert.ok(listReads() > before, "the inbox list was read again");

  // 3. a lost link answer (network error) does not recompute and the review stays stale.
  resetState();
  const base = serverWithRecompute(() => ({ status: 200, body: { candidate: recomputedAfterLink() } }));
  installFetchMock(async (call) => (call.url.endsWith("/athlete-links") && call.method === "POST" ? { throwNetworkError: true } : base(call)));
  await openImports();
  await openCandidate();
  await linkRow104();
  assert.equal(previewPosts().length, 0, "no recompute after a lost link answer");
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /Athlete links changed after this review was made/);
  assert.ok(!/data-action="training-load-gpexe-approve"/.test(html), "approving stays off");
});

test("J20-A2 / J20-C: with nobody to link, the no-data rows are what needs a person (their attendance chooser) and are visible by default", async () => {
  resetState();
  const d = candidateDetail();
  installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: { ...d, preview: { ...d.preview, athletes: [d.preview.athletes[0]] } } } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /data-filter="needs"[^>]*aria-pressed="true">Needs you <span class="gpexe-chip-count">1<\/span>/);
  assert.deepEqual(reviewRows(html.slice(0, html.indexOf('<details class="gpexe-fine"'))).map((r) => r.status), ["no_record"]);
  assert.match(html, /data-action="training-load-gpexe-state"/, "the no-data row carries the attendance chooser");
});

// ---- J20-A2 follow-up: U3's suggested pair in the row's chooser, the sticky Approve bar, the light link box.
const selectOf = (html) => html.match(/<select class="gpexe-select"[^>]*data-gpexe-link-select="104"[^>]*>([\s\S]*?)<\/select>/)?.[1] || "";
const withSuggestion = (exact) => { state.trainingLoad.gpexe.suggestions = { status: "ready", data: { state: "ok", exact, ambiguous: [], dateConflicts: [] } }; };

test("follow-up: U3's exact pair for this GPEXE athlete is the first option in the row's chooser, labelled Suggested, never selected, and choosing it still sends nothing", async () => {
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) }));
  await openImports();
  await openCandidate();
  withSuggestion([{ gpexeAthleteId: "104", gpexeName: "Dario P", birthDate: "2005-01-02", athleteId: "ath-3", athleteName: "Dario Petrov Example" }]);
  const sel = selectOf(renderTrainingLoadCoachHtml());
  const options = [...sel.matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g)];
  assert.equal(options[0][1], "", "the empty choice stays first");
  assert.equal(options[1][1], "ath-3", "the suggested athlete comes right after it");
  assert.match(options[1][3], /^Suggested: Dario Petrov Example$/);
  assert.equal((sel.match(/selected/g) || []).length, 1, "nothing but the empty choice is selected");
  assert.equal(options.filter((o) => o[1] === "ath-3").length, 1, "the suggested athlete is not listed twice");
  assert.equal(linkPosts().length, 0);
});

test("follow-up: no suggestion, a suggestion for another GPEXE athlete, or one naming an athlete the chooser does not offer changes nothing", async () => {
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) }));
  await openImports();
  await openCandidate();
  const base = selectOf(renderTrainingLoadCoachHtml());
  assert.ok(!/Suggested/.test(base));
  withSuggestion([{ gpexeAthleteId: "999", gpexeName: "X", birthDate: null, athleteId: "ath-3", athleteName: "Dario Petrov Example" }]);
  assert.equal(selectOf(renderTrainingLoadCoachHtml()), base);
  withSuggestion([{ gpexeAthleteId: "104", gpexeName: "X", birthDate: null, athleteId: "ath-not-offered", athleteName: "Nobody" }]);
  assert.equal(selectOf(renderTrainingLoadCoachHtml()), base);
  state.trainingLoad.gpexe.suggestions = { status: "error", data: null };
  assert.equal(selectOf(renderTrainingLoadCoachHtml()), base, "a failed suggestion read leaves the chooser as it was");
});

test("follow-up: a review with an athlete who needs a link reads the suggestions once (GET) and the exact pair reaches the chooser; a review without one reads none; a ready read is not repeated", async () => {
  const suggestionRoute = (reads, exact) => (base) => async (call) => {
    if (/athlete-pair-suggestions$/.test(call.url)) { reads.n += 1; return { status: 200, body: { state: "ok", exact, ambiguous: [], dateConflicts: [] } }; }
    return base(call);
  };
  // needs a link: one read, and its exact pair is the first option
  resetState();
  let reads = { n: 0 };
  let base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) });
  installFetchMock(suggestionRoute(reads, [{ gpexeAthleteId: "104", gpexeName: "Dario P", birthDate: null, athleteId: "ath-3", athleteName: "Dario Petrov Example" }])(base));
  await openImports();
  await openCandidate();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(reads.n, 1);
  assert.match(selectOf(renderTrainingLoadCoachHtml()), /<option value="ath-3">Suggested: Dario Petrov Example<\/option>/);
  // a ready read is not repeated when the review is opened again
  await act("training-load-gpexe-close");
  await openCandidate();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(reads.n, 1, "a ready read is kept");

  // nobody needs a link: no read at all
  resetState();
  reads = { n: 0 };
  const noLink = linkDetail();
  noLink.preview = { ...noLink.preview, athletes: (noLink.preview.athletes || []).map((a) => (a.notImported?.code === "athlete_not_linked" ? { ...a, notImported: null } : a)) };
  base = gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: noLink } }) });
  installFetchMock(suggestionRoute(reads, [])(base));
  await openImports();
  await openCandidate();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(reads.n, 0);
});

test("follow-up: when the server read no value for an athlete the link box says so instead of pointing at empty cells", async () => {
  resetState();
  const empty = linkDetail();
  empty.helperValues = { ...empty.helperValues, "104": { duration: null, distance: null, maxSpeed: null, drillRows: 0 } };
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: empty } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /GPEXE sent no values for this athlete that could help you find them\./);
  assert.ok(!/The values in this row help you find them/.test(html));
});

test("follow-up: the Import button sits in its own bar (sticky on phones), and the link confirmation keeps the wrong-link note behind a disclosure", async () => {
  resetState();
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: linkDetail() } }) }));
  await openImports();
  await openCandidate();
  let html = renderTrainingLoadCoachHtml();
  assert.match(html, /<div class="gpexe-approve-bar">[\s\S]*training-load-gpexe-approve[\s\S]*<\/div>/);
  queried = { "[data-gpexe-link-select='104']": { value: "ath-3" } };
  await act("training-load-gpexe-link", { gpexeAthleteId: "104" });
  html = renderTrainingLoadCoachHtml();
  assert.match(html, /<details class="gpexe-fine"><summary>What if the link is wrong\?<\/summary><p>You can unlink it/);
});

test("follow-up: when nothing can be imported the explanation is outside the bar and the bar is marked idle (not pinned)", async () => {
  resetState();
  const none = linkDetail();
  none.preview = { ...none.preview, athletes: (none.preview.athletes || []).map((a) => ({ ...a, athleteId: a.athleteId, notImported: a.notImported || { code: "athlete_not_linked" }, results: [] })) };
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: none } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /gpexe-approve-note[\s\S]*<div class="gpexe-approve-bar is-idle">/, "the note comes first, the bar is idle");
  assert.ok(!/gpexe-approve-note/.test(html.slice(html.indexOf('class="gpexe-approve-bar'))), "the note is not inside the bar");
});

// P1 (owner 2026-11-13: "simplify to the maximum for the coach and the club admin"; O1, O2, O3, O5).
test("P1 1: the coach and the club admin get the simple review; the platform admin keeps the full one", async () => {
  const views = { coach: () => {}, "club admin": adminView, "platform admin": platformView };
  for (const [who, setUp] of Object.entries(views)) {
    resetState();
    setUp();
    installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true, canApprove: false } }, onCandidate: () => ({ status: 200, body: { candidate: candidateDetail() } }) }));
    await openImports();
    await openCandidate();
    const html = renderTrainingLoadCoachHtml();
    const full = who === "platform admin";
    // O2: the GPEXE retention date only for the platform admin.
    assert.equal(/GPEXE data kept until/.test(html), full, `${who}: retention date`);
    // O3: no second list of the table's athletes; each athlete's values and left-out reasons stay, folded (D32).
    assert.equal(/Details by athlete/.test(html), full, `${who}: Details by athlete`);
    if (!full) {
      const fold = html.match(/<details class="[^"]*imports-values-fold[^"]*">\s*<summary>Values by athlete \((\d+)\) · 1 left out<\/summary>([\s\S]*)/);
      assert.ok(fold, `${who}: the values are folded`);
      assert.equal(fold[1], "1", "only the linked athlete with values; the unlinked one is in the table");
      assert.match(fold[2], /<li>Whole session · Bursts - drill details not in GPEXE yet<\/li>/, "the left-out value is still named, with its reason (D32)");
    }
    // The how-to of linking, once above the table.
    assert.equal((html.match(/Link each GPEXE athlete to the right athlete of your team\./g) || []).length, 1, `${who}: said once`);
    assert.ok(!/Link only if you are sure|They do not prove who it is/.test(html), `${who}: not repeated on the row`);
    // O5: who to ask, and who imports.
    const imports = { coach: "You can't import this session. Ask your club administrator.", "club admin": "You can't import this session. Contact OptiMove support.", "platform admin": "Approving needs a platform admin or an explicit approver grant for this team." }[who];
    assert.ok(html.includes(imports), `${who}: ${imports}`);
    if (who !== "platform admin") assert.ok(!/approver|approval rights/i.test(html.replace(/data-[a-z-]+="[^"]*"/g, "")), `${who}: never the word 'approver'`);
    // The chips speak the tab's word.
    assert.match(html, /data-filter="needs"[^>]*>Needs you </, `${who}: Needs you`);
    assert.ok(!/Needs a person/.test(html));
  }
});

test("P1 2: an approver is told who to ask about a wrong athlete after the import - a coach the club administrator, a club admin OptiMove support", async () => {
  const views = { coach: [() => {}, "ask your club administrator"], "club admin": [adminView, "contact OptiMove support"] };
  for (const [who, [setUp, ask]] of Object.entries(views)) {
    resetState();
    setUp();
    installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } }));
    await openImports();
    await openCandidate();
    const approveArea = renderTrainingLoadCoachHtml().slice(renderTrainingLoadCoachHtml().indexOf('class="gpexe-approve"'));
    assert.ok(approveArea.includes(`Check that each athlete is the right person. If one is wrong after the import, ${ask}.`), `${who}: ${ask}`);
    assert.ok(!/contact a platform administrator/.test(approveArea), `${who}: no platform administrator`);
  }
});

test("P1 3: every 'who to ask' in the review speaks to its reader, and a left-out count matches what the reader can see (D32)", async () => {
  // A blocked session whose step names who to ask (code review M2), and left-out values on a linked AND an unlinked athlete (M1).
  for (const [who, setUp, ask] of [["coach", () => {}, "Ask your club administrator"], ["club admin", adminView, "Contact OptiMove support"], ["platform admin", platformView, "Ask a platform admin"]]) {
    resetState();
    setUp();
    installFetchMock(gpexeServer({ onCandidate: () => ({ status: 200, body: { candidate: { ...candidateDetail({ summary: blockedSummary("binding_conflict") }),
      preview: { ...candidateDetail().preview, status: "blocked", blocked: { code: "binding_conflict", message: "event bound elsewhere" }, athletes: [], teamAthletesWithoutGpexeRecord: [] } } } }) }));
    await openImports();
    await openCandidate();
    const block = renderTrainingLoadCoachHtml().slice(renderTrainingLoadCoachHtml().indexOf('class="gpexe-blocked"'));
    assert.ok(block.includes(`${ask} to look at it`), `${who}: ${ask}`);
    if (who !== "platform admin") assert.ok(!/platform admin/i.test(block.replace(/<details class="gpexe-tech">[\s\S]*?<\/details>/g, "")), `${who}: no platform admin`);
    // P2 (O1): only the platform admin has Technical details; the coach and the club admin have none.
    assert.equal(block.includes('<details class="gpexe-tech">'), who === "platform admin", `${who}: Technical details`);
  }
  resetState();
  const d = candidateDetail();
  const unlinked = { ...d.preview.athletes[1], skippedValues: [{ level: "full", drillIndex: null, label: "Top speed", unit: "km/h", sourceMetricKey: "athlete_session.max_v", reason: "canonical_value_out_of_range", message: "Outside the variable's limits." }] };
  installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } }, onCandidate: () => ({ status: 200, body: { candidate: { ...d, preview: { ...d.preview, counts: { created: 4, skippedValues: 2 }, athletes: [d.preview.athletes[0], unlinked] } } } }) }));
  await openImports();
  await openCandidate();
  const html = renderTrainingLoadCoachHtml();
  assert.match(html, /2 values are left out \(see Values by athlete\)/);
  const fold = html.slice(html.indexOf("imports-values-fold"));
  assert.match(fold, /<summary>Values by athlete \(2\) · 2 left out<\/summary>/, "both athletes with a left-out value are listed");
  assert.equal((fold.match(/<li>(Whole session|Drill \d+) · /g) || []).length, 2, "the count in the sentence is what the coach can see");
});

// P2 (owner 2026-11-13, O1): Technical details in Imports are the platform admin's only.
test("P2 1: the Search tab's Technical details are the platform admin's only - the coach and the club admin get none", async () => {
  for (const [who, setUp] of [["coach", () => {}], ["club admin", adminView], ["platform admin", platformView]]) {
    resetState();
    setUp();
    installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { enabled: true } } }));
    await openImports();
    await act("training-load-gpexe-tab", { importTab: "search" });
    const html = renderTrainingLoadCoachHtml();
    assert.equal(/<details class="gpexe-tech">/.test(html), who === "platform admin", `${who}: Technical details`);
    assert.equal(/<dt>GPEXE team id<\/dt><dd>980<\/dd>/.test(html), who === "platform admin", `${who}: the GPEXE team id`);
  }
});

test("P2 4: a refused start or a failed search with a precise connection reason sends the club admin to Settings > Source connections, the coach to their club administrator", async () => {
  const { checkErrorText, renderCheckSummaryHtml } = await import("../gpexe-import-view.js");
  const refused = { code: "source_connection_unavailable", message: "server words", data: { error: "source_connection_unavailable", reason: "binding_ended" } };
  const failed = { status: "failed", startedAt: "2026-11-13T10:00:00Z", error: { code: "binding_ended", message: "server words" } };
  const cases = [
    ["coach", () => {}, /Ask your club administrator\./],
    ["club admin", adminView, /Check it in Settings > Source connections\./],
  ];
  for (const [who, setUp, expected] of cases) {
    resetState();
    setUp();
    state.trainingLoad.gpexe = { ...(state.trainingLoad.gpexe || {}), status: status() };
    assert.match(checkErrorText(refused), expected, `${who}: refused start`);
    const html = renderCheckSummaryHtml(failed);
    assert.match(html, expected, `${who}: failed search`);
    assert.ok(!/server words|binding_ended|Technical details/.test(html), `${who}: no code or server message`);
  }
  // Without a precise reason the club admin is told who to ask (OptiMove support), never a step they can't take.
  resetState();
  adminView();
  state.trainingLoad.gpexe = { ...(state.trainingLoad.gpexe || {}), status: status() };
  assert.match(checkErrorText({ code: "source_connection_unavailable", data: { error: "source_connection_unavailable" } }), /Contact OptiMove support\./);
  // The platform admin keeps the server's own sentence.
  resetState();
  platformView();
  state.trainingLoad.gpexe = { ...(state.trainingLoad.gpexe || {}), status: status() };
  assert.equal(checkErrorText(refused), "server words");
});

test("P2 5: the unlink question names who to ask by audience (O5)", async () => {
  for (const [who, setUp, ask] of [["coach", () => {}, "ask your club administrator"], ["club admin", adminView, "contact OptiMove support"], ["platform admin", platformView, "contact a platform administrator"]]) {
    resetState();
    setUp();
    installFetchMock(gpexeServer({}));
    await openImports();
    confirmAnswer = false;
    for (const linkId of ["link-1", "link-unknown"]) {
      const before = confirmQuestions.length;
      await act("training-load-gpexe-unlink", { linkId });
      assert.equal(confirmQuestions.length, before + 1, `${who} ${linkId}: one question`);
      const q = confirmQuestions.at(-1);
      assert.ok(q.endsWith(`— ${ask}.`), `${who} ${linkId}: ${q}`);
      assert.ok(!/\b10[0-9]\b/.test(q), `${who} ${linkId}: no GPEXE id`);
    }
    assert.equal(fetchCalls.filter((c) => c.url.endsWith("/unlink")).length, 0, `${who}: declined, nothing sent`);
  }
});

test("P2 2: no setup step tells a coach or a club admin to give anyone Technical details", async () => {
  const { blockedCoachText } = await import("../gpexe-import-view.js");
  for (const code of ["mapping_not_usable", "source_shape_mismatch"]) {
    for (const [who, setUp, has] of [["coach", () => {}, false], ["club admin", adminView, false], ["platform admin", platformView, true]]) {
      resetState();
      setUp();
      state.trainingLoad.gpexe = { ...(state.trainingLoad.gpexe || {}), status: status() };
      const text = blockedCoachText({ blockedCode: "data_setup_incomplete", blockedSourceCode: code });
      assert.equal(/Technical details/.test(text.step), has, `${who} ${code}: ${text.step}`);
      assert.match(text.step, /\.$/, `${who} ${code}: one sentence end`);
    }
  }
});

test("Imports (code review): the imported line names the approval basis only to a platform admin, with no stray space", async () => {
  for (const [as, re] of [[null, /Imported \d{2}\.\d{2}\.\d{4} \d{2}:\d{2}: [^<]*\.<\/p>/], [platformView, /Imported \d{2}\.\d{2}\.\d{4} \d{2}:\d{2} \(approver grant\): [^<]*\.<\/p>/]]) {
    resetState();
    if (as) as();
    installFetchMock(gpexeServer({
      teamStatus: { [TEAM_A]: { enabled: true } },
      onCandidate: () => ({ status: 200, body: { candidate: candidateDetail({ summary: { status: "imported", approvalBlockers: ["already_imported"] }, approval: { id: "appr-4", approvedAt: "2026-09-19T10:00:00Z", basis: "team_grant", import: { counts: { created: 4 } } } }) } }),
    }));
    await openImports();
    await openCandidate();
    const html = renderTrainingLoadCoachHtml();
    assert.match(html, re, as ? "platform admin" : "coach");
    if (!as) assert.ok(!/approver grant| :|\s\.<\/p>/.test(html.match(/Imported \d{2}\.[^<]*<\/p>/)[0]), "coach: no basis, no stray space");
  }
});

test("staged Check and Link affordances are independent and denied Link reads stay out of the inbox", async () => {
  for (const [canCheck, canLink] of [[true, false], [false, true], [false, false]]) {
    resetState();
    installFetchMock(gpexeServer({ teamStatus: { [TEAM_A]: { canCheck, canLink, canApprove: true } } }));
    await openImports();
    const html = renderTrainingLoadCoachHtml();
    assert.equal(state.trainingLoad.gpexe.status.viewer.canCheck, canCheck);
    assert.equal(html.includes('data-action="training-load-gpexe-check"'), canCheck, html.match(/<button[^>]*data-action="training-load-gpexe-check"[^>]*>/)?.[0]);
    assert.equal(html.includes('data-action="training-load-gpexe-map-open"'), canLink);
    assert.equal(fetchCalls.some(c => c.url.endsWith("/athlete-links")), canLink);
    assert.equal(fetchCalls.some(c => c.url.endsWith("/source-athletes")), canLink);
    assert.equal(state.trainingLoad.gpexe.status.viewer.canApprove, true);
  }
});
test("a busy Check can retry its own date range without affecting another team", async () => {
  resetState();
  const ordinary = gpexeServer({});
  const attempts = [];
  installFetchMock(call => {
    if (!call.url.endsWith("/checks") || call.method !== "POST") return ordinary(call);
    attempts.push(call);
    return call.url.includes(TEAM_A)
      ? { status: 409, body: { error: "gpexe_change_busy" } }
      : { status: 202, body: { check: { id: "check-new", status: "succeeded" } } };
  });
  await openImports();
  const range = { from: "2026-09-01", to: "2026-09-02" };
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-check", ...range }), { renderTrainingLoad: render });
  assert.match(renderTrainingLoadCoachHtml(), /This team is busy/);
  assert.match(renderTrainingLoadCoachHtml(), /data-from="2026-09-01" data-to="2026-09-02">Try again/);
  assert.doesNotMatch(renderTrainingLoadCoachHtml(), /role="progressbar" aria-label="Finding sessions"/);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-team" }, { value: TEAM_B }), { renderTrainingLoad: render });
  assert.doesNotMatch(renderTrainingLoadCoachHtml(), /This team is busy/);
  await handleTrainingLoadAction(fakeAction({ action: "training-load-gpexe-check", ...range }), { renderTrainingLoad: render });
  assert.equal(state.trainingLoad.gpexe.check.id, "check-new");
  assert.deepEqual(attempts.map(attempt => attempt.body), [range, range]);
});