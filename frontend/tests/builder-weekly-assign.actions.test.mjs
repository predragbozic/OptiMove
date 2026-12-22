// Weekly program templates, part WT-B (docs/ai/weekly-program-template-plan.md):
// the dated assign with its one question (Replace / Skip weeks that already have
// a plan / Back), the choice sent with the server's token, a lost answer resent
// with the same key, plain sentences, and the library's Assign to athletes.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM('<div id="contextLabel"></div><h2 id="screenTitle"></h2><div id="viewToolbar"></div><div id="content"></div>');
globalThis.document = dom.window.document;
globalThis.window = dom.window;
globalThis.requestAnimationFrame = (callback) => callback();
const { state, emptyBuilderState } = await import("../state.js");
const { getCacheEntry, setCacheData } = await import("../view-cache.js");
const { renderBuilder } = await import("../builder-view.js");
const { handleWeeklyAssignAction: handleWeeklyTemplateAction, updateWeeklyAssignStartDate } = await import("../builder-weekly-assign-actions.js");

const blocks = (weeks, sessions = {}) => Array.from({ length: weeks * 7 }, (_, i) => ({
  id: `d${i + 1}`, index: i + 1, name: `Week ${Math.floor(i / 7) + 1} - Day ${(i % 7) + 1}`, type: "template_week_day", date: "", note: null,
  sessions: (sessions[i + 1] || []).map((name, n) => ({ id: `s${i + 1}-${n}`, name, amPm: "", bta: "T", time: "", nodes: [] })),
}));
const template = (weeks = 2, sessions = { 2: ["Tue easy"], 9: ["W2 Tue"] }) => ({
  plan: { id: "T1", name: "Base block", planType: "program", templateKind: "weekly", weekCount: weeks, isTemplate: true, status: "draft", athleteId: "", athleteName: "" },
  blocks: blocks(weeks, sessions),
  batch: null,
});

let calls;
let answers;
beforeEach(() => {
  state.activeTab = "builder";
  state.builder = emptyBuilderState({ draft: template() });
  state.athletes = [
    { athlete_id: "11", athlete: "Example Alpha" },
    { athlete_id: "12", athlete: "Example Beta" },
  ];
  calls = [];
  answers = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    const next = answers.shift();
    if (!next) throw new Error(`unexpected request ${options.method || "GET"} ${url}`);
    if (next instanceof Error) throw next;
    return { ok: next.status < 300, status: next.status, statusText: "", json: async () => next.body };
  };
});

const button = (action, dataset = {}) => ({ dataset: { action, ...dataset }, disabled: false });
const handlers = { renderBuilder() { renderBuilder(); }, flushBuilderAutosaves: async () => {} };
const content = () => document.querySelector("#content");
const text = () => content().textContent.replace(/\s+/g, " ");
const shownDays = () => [...content().querySelectorAll(".builder-block-kicker")].map((el) => el.textContent.trim());

test("1. assign: date and athletes, a conflict question, the choice resent with the server's token; the result says what happened", async () => {
  await handleWeeklyTemplateAction(button("builder-tw-assign-open"), handlers);
  const date = content().querySelector("[data-tw-start-date]");
  date.value = "2026-12-09";
  updateWeeklyAssignStartDate(date);
  assert.match(content().querySelector("[data-tw-start-preview]").textContent, /Day 1 · Wed 09\.12.*Day 8 · Wed 16\.12.*Day 14 · Tue 22\.12\. Empty days count/);
  assert.ok(content().querySelector('[data-action="builder-tw-assign-submit"]').disabled);
  await handleWeeklyTemplateAction(button("builder-tw-assign-toggle-all"), handlers);
  assert.deepEqual(state.builder.weeklyAssign.athleteIds.sort(), ["11", "12"]);
  answers.push({ status: 409, body: {
    error: "Some athletes already have plans in these weeks.", code: "weekly_assign_conflicts", choiceToken: "tok-1", newWeeks: 3,
    athletes: [{ athleteId: "11", name: "Example Alpha", weeks: [
      { weekStart: "2026-12-07", days: ["2026-12-09"], contentDays: ["2026-12-09"], draft: false, madeByOther: true, kept: [{ name: "Main", day: "2026-12-09", amPm: "AM", bta: "T", reasons: ["has_results"] }] },
      { weekStart: "2026-12-14", days: ["2026-12-14"], cannot: "being_edited" },
    ] }],
  } });
  await handleWeeklyTemplateAction(button("builder-tw-assign-submit"), handlers);
  const first = calls.at(-1);
  assert.equal(first.url, "/api/builder/plans/T1/assign-weekly");
  assert.deepEqual({ ...first.body, assignmentRequestId: "x" }, { athleteIds: ["11", "12"], startDate: "2026-12-09", assignmentRequestId: "x" });
  assert.match(text(), /1 athlete already has plans in these weeks\./);
  assert.match(text(), /3 new weekly plans are created either way, where there is no plan yet\./);
  // While asking, the dialog scrolls as a whole (the answers stay reachable on a short phone).
  assert.ok(content().querySelector(".builder-tw-assign-modal.is-question"));
  assert.equal(content().querySelector(".builder-tw-assign-modal").classList.contains("builder-copy-plan-modal"), false);
  assert.match(text(), /Main · Wed 09\.12 · AM has results, so it stays\./);
  assert.match(text(), /Someone is editing this week right now\. It stays as it is\./);
  assert.match(text(), /planned on Wed 09\.12 · made by another coach/);
  assert.deepEqual([...content().querySelectorAll(".builder-tw-conflict-actions button")].map((b) => b.textContent), ["Replace", "Skip weeks that already have a plan", "Back"]);
  assert.ok(content().querySelector('[data-choice="replace"]').classList.contains("danger-action"));
  answers.push({ status: 201, body: { created: [{}, {}, {}], replaced: [{}], skipped: [{}], kept: 1 } });
  await handleWeeklyTemplateAction(button("builder-tw-assign-choice", { choice: "replace" }), handlers);
  const second = calls.at(-1);
  assert.equal(second.body.choice, "replace");
  assert.equal(second.body.choiceToken, "tok-1");
  assert.notEqual(second.body.assignmentRequestId, first.body.assignmentRequestId);
  assert.match(text(), /Assigned\. 3 new weekly plans, 1 week replaced, 1 week left as it was\. 1 session with results or an event link stayed\./);
});

test("Read-only weeks never offer Replace and leave the remaining new weeks available", async () => {
  await handleWeeklyTemplateAction(button("builder-tw-assign-open"), handlers);
  await handleWeeklyTemplateAction(button("builder-tw-assign-toggle-all"), handlers);
  answers.push({ status:409, body:{ code:"weekly_assign_conflicts", choiceToken:"ro", newWeeks:1,
    athletes:[{name:"Example Alpha", weeks:[{ weekStart:"2026-12-07", cannot:"not_editable" }]}] } });
  await handleWeeklyTemplateAction(button("builder-tw-assign-submit"), handlers);
  assert.equal(content().querySelector('[data-choice="replace"]'), null);
  assert.ok(content().querySelector('[data-choice="skip"]'));
  assert.match(text(), /You can't change this week/);
});

test("2. a lost answer: Assign again resends the same key; Cancel on the question sends nothing", async () => {
  await handleWeeklyTemplateAction(button("builder-tw-assign-open"), handlers);
  await handleWeeklyTemplateAction(button("builder-tw-assign-toggle", { athleteId: "12" }), handlers);
  answers.push(new TypeError("Failed to fetch"));
  await handleWeeklyTemplateAction(button("builder-tw-assign-submit"), handlers);
  assert.match(text(), /No answer from the server\. Press Assign again: nothing is written twice\./);
  const key = calls.at(-1).body.assignmentRequestId;
  answers.push({ status: 409, body: { code: "weekly_assign_conflicts", choiceToken: "t", newWeeks: 0, athletes: [{ athleteId: "12", name: "Example Beta", weeks: [{ weekStart: "2026-12-07", days: ["2026-12-07"], contentDays: [], kept: [] }] }] } });
  await handleWeeklyTemplateAction(button("builder-tw-assign-submit"), handlers);
  assert.equal(calls.at(-1).body.assignmentRequestId, key);
  const before = calls.length;
  await handleWeeklyTemplateAction(button("builder-tw-assign-back"), handlers);
  assert.equal(calls.length, before);
  assert.ok(content().querySelector("[data-tw-start-date]"));
});

test("3. an edit draft of the template is saved first, so the athletes get the saved template", async () => {
  state.builder.draft = { ...template(), plan: { ...template().plan, id: "T1-edit", isEditDraft: true, status: "draft" } };
  await handleWeeklyTemplateAction(button("builder-tw-assign-open"), handlers);
  await handleWeeklyTemplateAction(button("builder-tw-assign-toggle", { athleteId: "11" }), handlers);
  answers.push({ status: 200, body: template() });
  answers.push({ status: 201, body: { created: [{}], replaced: [], skipped: [], kept: 0 } });
  await handleWeeklyTemplateAction(button("builder-tw-assign-submit"), handlers);
  assert.deepEqual(calls.map((c) => [c.method, c.url]), [["POST", "/api/builder/plans/T1-edit/submit"], ["POST", "/api/builder/plans/T1/assign-weekly"]]);
});

test("4. review fixes: nothing assigned says so; a refusal is a plain sentence; a lost choice is resent with its key, another choice gets a new key; asked again after a choice says the plans changed", async () => {
  await handleWeeklyTemplateAction(button("builder-tw-assign-open"), handlers);
  await handleWeeklyTemplateAction(button("builder-tw-assign-toggle", { athleteId: "11" }), handlers);
  setCacheData("weekly", "week", { unchanged: true });
  answers.push({ status: 403, body: { error: "Athlete 11 is outside your current workspace." } });
  await handleWeeklyTemplateAction(button("builder-tw-assign-submit"), handlers);
  assert.match(text(), /Check your assignment and publishing permissions/);
  assert.ok(getCacheEntry("weekly", "week"));
  assert.doesNotMatch(text(), /Athlete 11/);
  const conflict = { code: "weekly_assign_conflicts", choiceToken: "t1", newWeeks: 0, athletes: [{ athleteId: "11", name: "Example Alpha", weeks: [{ weekStart: "2026-12-07", days: ["2026-12-07"], contentDays: ["2026-12-07"], kept: [] }] }] };
  answers.push({ status: 409, body: conflict });
  await handleWeeklyTemplateAction(button("builder-tw-assign-submit"), handlers);
  answers.push(new TypeError("Failed to fetch"));
  await handleWeeklyTemplateAction(button("builder-tw-assign-choice", { choice: "skip" }), handlers);
  assert.match(text(), /Press Skip weeks that already have a plan again/);
  const lostKey = calls.at(-1).body.assignmentRequestId;
  answers.push({ status: 409, body: { ...conflict, choiceToken: "t2" } });
  await handleWeeklyTemplateAction(button("builder-tw-assign-choice", { choice: "skip" }), handlers);
  assert.equal(calls.at(-1).body.assignmentRequestId, lostKey);
  assert.match(text(), /The plans changed since you looked\. Check again\./);
  answers.push({ status: 201, body: { created: [], replaced: [], skipped: [{}], kept: 0 } });
  await handleWeeklyTemplateAction(button("builder-tw-assign-choice", { choice: "replace" }), handlers);
  assert.notEqual(calls.at(-1).body.assignmentRequestId, lostKey);
  assert.equal(calls.at(-1).body.choiceToken, "t2");
  assert.match(text(), /Nothing was assigned: every week already had a plan and was left as it was\./);
  assert.doesNotMatch(text(), /Assigned\./);
});

test("5. Library assigns the saved week without opening, submitting or deleting a private edit draft", async () => {
  const { renderTemplatePreviewModalHtml } = await import("../program-preview.js");
  state.activeTab = "templates";
  state.currentUser = { id: "C", activeWorkspace: { type: "club", scopeId: "Borac" } };
  const source = { plan_id: "T1", plan_name: "Preseason Borac", template_kind: "weekly", week_count: 3, can_copy: false, can_assign_to_athlete: true };
  state.templatePreview = { open: true, planId: source.plan_id };
  state.selectedTemplateId = source.plan_id;
  state.lastTemplates = [source];
  const draft = state.builder.draft = { ...template(), plan: { ...template().plan, id: "T1-edit", isEditDraft: true, editSourcePlanId: "T1" } };
  const library = {
    renderLibrary() {
      content().innerHTML = renderTemplatePreviewModalHtml({ selected: source, preview: state.templatePreview, athletes: state.athletes, renderPlanMoreMenu: () => "" });
    },
    renderBuilder() { assert.fail("Unexpected Builder render"); },
    flushBuilderAutosaves() { assert.fail("Do not flush the draft"); },
  };
  library.renderLibrary();
  const click = (type) => handleWeeklyTemplateAction(content().querySelector(`[data-action="builder-tw-assign-${type}"]`), library);
  source.status = "draft";
  library.renderLibrary();
  assert.equal(content().querySelector('[data-action="builder-tw-assign-library"]'), null);
  source.status = "active";
  library.renderLibrary();
  await click("library");
  assert.match(text(), /Preseason Borac/);
  const date = content().querySelector("[data-tw-start-date]");
  date.value = "";
  updateWeeklyAssignStartDate(date);
  library.renderLibrary();
  assert.equal(content().querySelector("[data-tw-start-date]").value, "");
  const calendars = ["weekly", "central-calendar", "central-calendar-day", "coach-home", "athlete-home"];
  for (const namespace of calendars) setCacheData(namespace, "last-view", { old: true });
  const start = content().querySelector("[data-tw-start-date]");
  start.value = "2026-12-07";
  updateWeeklyAssignStartDate(start);
  assert.match(text(), /Sun 27\.12/);
  await click("toggle");
  assert.deepEqual(calls, []);
  answers.push({ status: 201, body: { created: [{}], replaced: [], skipped: [], kept: 0 } });
  await click("submit");
  for (const namespace of calendars) assert.ok(!getCacheEntry(namespace, "last-view"));
  assert.deepEqual(calls.map((c) => [c.method, c.url]), [["POST", "/api/builder/plans/T1/assign-weekly"]]);
  assert.deepEqual(calls[0].body.libraryContext, { actorId: "C", type: "club", scopeId: "Borac" });
  await click("close");
  assert.equal(state.builder.draft, draft);
  assert.equal(calls.length, 1);
  assert.equal(state.templatePreview.weeklyAssign, null);
  assert.equal(document.activeElement.dataset.action, "builder-tw-assign-library");
  source.can_assign_to_athlete = false;
  library.renderLibrary();
  assert.equal(content().querySelector('[data-action="builder-tw-assign-library"]'), null);
});

test("Copy preserves the chosen Sunday, links both weeks even when the first draft is empty and flushes before switching", async () => {
  const { handleBuilderPlanAction } = await import("../builder-actions.js");
  const { renderCopyPlanModal } = await import("../builder-modals.js");
  const { weeklyCopyPreviewText } = await import("../builder-weekly-assign-view.js");
  const rows = [
    { planId: "W1", athleteId: "11", weekStart: "2026-12-28" },
    { planId: "W2", athleteId: "11", weekStart: "2027-01-04" },
    { planId: "Other", athleteId: "12", weekStart: "2027-01-04" },
  ];
  const week = row => ({
    plan: { id: row.planId, planType: "weekly", athleteName:"Example Alpha", athleteId:"11", weekStart:row.weekStart, name:"New week", status:"draft" },
    blocks: [], batch: null,
  });
  state.builder = emptyBuilderState({ copyPlanType:"weekly", copyPlanId:"source", copyAthleteIds:["11"], copyWeekStart:"2027-01-03" });
  content().innerHTML = renderCopyPlanModal(state);
  assert.match(text(), /Start date \(Day 1\).*Sun 03\.01.*Sat 09\.01.*Two drafts/);
  assert.doesNotMatch(weeklyCopyPreviewText("2027-01-04"), /Two drafts/);
  const confirm = content().querySelector('[data-action="builder-confirm-duplicate-plan"]');
  let flushed = false;
  const actions = { ...handlers, renderTabs() {}, renderLibraryNav() {}, loadBuilderExercises() {}, flushBuilderAutosaves() { flushed = true; } };
  answers.push({status:409, body:{error:"Week already exists",code:"weekly_copy_conflict"}});
  await handleBuilderPlanAction(confirm, actions);
  assert.match(content().querySelector("[data-weekly-copy-error]").textContent, /Week already exists/);
  answers.push({status:201, body:{...week(rows[0]), assignments:rows}});
  await handleBuilderPlanAction(confirm, actions);
  assert.equal(calls[1].body.weekStart, "2027-01-03");
  const buttons = () => [...content().querySelectorAll(".builder-assign-result-links button")];
  assert.deepEqual(buttons().map(node => node.dataset.planId), ["W1","W2"]);
  assert.deepEqual(buttons().map(node => node.textContent), ["Day 1 · 03.01", "Days 2–7 · 04.01–09.01"]);
  assert.equal(buttons()[0].disabled, true);
  answers.push({status:200, body:week(rows[1])});
  const { queuedBuilderApi } = await import("../builder-actions.js");
  const { renderBuilderDraftOpenProgress } = await import("../builder-view.js");
  const savedWeek = week(rows[0]);
  savedWeek.plan.name = "Renamed week";
  let finish;
  const delay = new Promise(resolve => { finish = resolve; });
  answers.unshift({ status:200, body:delay });
  const saving = queuedBuilderApi("/api/builder/plans/W1", { method:"PATCH" }).then(draft => { state.builder.draft = draft; });
  const switching = handleBuilderPlanAction(buttons()[1], { ...actions, renderBuilderDraftOpenProgress });
  assert.ok(content().querySelector(".builder-workspace")?.hasAttribute("inert"));
  finish(savedWeek);
  await Promise.all([saving, switching]);
  assert.equal(content().querySelector(".builder-workspace")?.hasAttribute("inert"), false);
  assert.deepEqual(calls.filter(c => /\/plans\/W[12]$/.test(c.url)).map(c => c.method), ["PATCH","GET"]);
  assert.ok(flushed);
  assert.equal(state.builder.draft.plan.id, "W2");
  assert.equal(buttons()[0].disabled, false);
  assert.equal(buttons()[1].disabled, true);
});

function delayWeeklyResponse() {
  const respond = globalThis.fetch;
  let release, started;
  const waiting = new Promise(resolve => { release = resolve; });
  const sent = new Promise(resolve => { started = resolve; });
  globalThis.fetch = async (...args) => {
    const response = await respond(...args);
    started();
    await waiting;
    return response;
  };
  return { sent, release };
}

test("Weekly Copy keeps the same day and athletes through a repaint until /duplicate answers", async () => {
  const { handleBuilderPlanAction } = await import("../builder-actions.js");
  const { renderCopyPlanModal } = await import("../builder-modals.js");
  state.activeTab = "weekly";
  state.builder = emptyBuilderState({ copyPlanType: "weekly", copyPlanId: "source", copyAthleteIds: ["11"], copyWeekStart: "2027-01-03" });
  const renderCopyPlanSource = () => { content().innerHTML = renderCopyPlanModal(state); };
  const actions = { renderCopyPlanSource };
  const confirm = () => content().querySelector('[data-action="builder-confirm-duplicate-plan"]');
  renderCopyPlanSource();
  answers.push({ status: 409, body: { error: "Week already exists", code: "weekly_copy_conflict" } });
  const { sent, release } = delayWeeklyResponse();
  const pending = handleBuilderPlanAction(confirm(), actions);
  await sent;
  try {
    assert.ok(content().querySelector("[data-builder-copy-week-start]").disabled);
    renderCopyPlanSource();
    assert.ok(content().querySelector("[data-builder-copy-week-start]").disabled);
    assert.ok(confirm().disabled);
    await handleBuilderPlanAction(button("builder-select-copy-athlete", { athleteId: "12" }), actions);
    await handleBuilderPlanAction(button("builder-close-copy-plan"), actions);
    assert.deepEqual(state.builder.copyAthleteIds, ["11"]);
    assert.equal(state.builder.copyPlanId, "source");
    assert.equal(calls[0].body.weekStart, "2027-01-03");
    assert.equal(calls.length, 1);
  } finally { release(); await pending; }
  assert.equal(confirm().disabled, false);
  assert.equal(content().querySelector("[data-builder-copy-week-start]").disabled, false);
  assert.match(text(), /Week already exists/);
});

for (const library of [false, true]) test(`Weekly Assign locks the date and athletes while sending from ${library ? "Library" : "Builder"}`, async () => {
  const { renderWeeklyAssignModalHtml } = await import("../builder-weekly-assign-view.js");
  const assign = { planId: "T1", open: true, startDate: "2027-01-03", athleteIds: ["11"] };
  if (library) {
    state.activeTab = "templates";
    state.currentUser = { id: "C", activeWorkspace: { type: "club", scopeId: "Borac" } };
    assign.libraryContext = { actorId: "C", type: "club", scopeId: "Borac" };
    state.templatePreview = { open: true, planId: "T1", weeklyAssign: assign };
  } else state.builder.weeklyAssign = assign;
  const actions = { ...handlers, renderLibrary() { content().innerHTML = renderWeeklyAssignModalHtml(state, assign); } };
  const click = (action, fields) => handleWeeklyTemplateAction(button("builder-tw-assign-" + action, fields), actions);
  if (library) actions.renderLibrary();
  else actions.renderBuilder();
  const date = content().querySelector("[data-tw-start-date]");
  answers.push({ status: 403, body: { error: "Access denied" } });
  const { sent, release } = delayWeeklyResponse();
  const pending = click("submit");
  await sent;
  try {
    const status = content().querySelector(".builder-tw-assign-modal [role=status]");
    assert.match(status?.textContent ?? "", /Assigning weekly program…/);
    assert.match(status.textContent, /1 athlete selected.*03\.01\.2027/s);
    assert.ok(document.activeElement === status);
    assert.equal(status.closest('[aria-busy="true"]'), null);
    assert.equal(content().querySelector("[data-tw-start-date]"), null);
    assert.equal(content().querySelector(".builder-tw-assign-modal button"), null);
    // A late input from the detached form also cannot change the date.
    date.value = "2027-01-04";
    updateWeeklyAssignStartDate(date);
    await click("toggle", { athleteId: "12" });
    await click("close");
    await click("submit");
    assert.equal(assign.open, true);
    assert.equal(assign.startDate, "2027-01-03");
    assert.deepEqual(assign.athleteIds, ["11"]);
    assert.equal(calls.length, 1);
  } finally { release(); await pending; }
  assert.equal(content().querySelector("[data-tw-start-date]").disabled, false);
  assert.equal(content().querySelector("[data-tw-start-date]").value, "2027-01-03");
  assert.equal(content().querySelector(".builder-tw-progress"), null);
  assert.ok(document.activeElement === content().querySelector(".builder-tw-assign-modal .builder-error"));
});

for (const [choice, message] of [["replace", "Replacing editable days…"], ["skip", "Skipping weeks with existing plans…"]]) {
  test(`Weekly ${choice}: show the pending choice once, then restore the question on failure`, async () => {
    const assign = state.builder.weeklyAssign = {
      planId: "T1", open: true, startDate: "2027-01-20", athleteIds: ["11", "12"],
      conflict: { choiceToken: "confirmed", newWeeks: 1, athletes: [{ name: "Example Alpha", weeks: [{ weekStart: "2027-01-18" }] }] },
    };
    const choose = () => handleWeeklyTemplateAction(button("builder-tw-assign-choice", {choice}), handlers);
    answers.push({status: 503, body: {}});
    const { sent, release } = delayWeeklyResponse();
    const pending = choose();
    await sent;
    try {
      const status = content().querySelector(".builder-tw-assign-modal [role=status]");
      assert.ok(status?.textContent.includes(message));
      assert.match(status.textContent, /Base block.*2 athletes selected.*20\.01\.2027/s);
      assert.ok(document.activeElement === status);
      assert.equal(content().querySelector("[data-tw-conflict]"), null);
      await choose();
      await handleWeeklyTemplateAction(button("builder-tw-assign-back"), handlers);
      assert.equal(calls.length, 1);
    } finally { release(); await pending; }
    assert.equal(content().querySelector(".builder-tw-progress"), null);
    assert.ok(document.activeElement === content().querySelector(".builder-tw-assign-modal .builder-error"));
    assert.ok(content().querySelector(`[data-choice="${choice}"]`));
    assert.equal(assign.conflict.choiceToken, "confirmed");
    answers.push({ status: 201, body: { created: [{}], replaced: [], skipped: [] } });
    await choose();
    assert.ok(assign.result);
    assert.deepEqual(calls[1].body, calls[0].body);
    assert.match(content().querySelector(".builder-tw-assign-modal [role=status]").textContent, /Assigned\./);
  });
}
