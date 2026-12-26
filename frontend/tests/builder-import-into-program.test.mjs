import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";

// Import into a program or block template from a weekly plan (the "Copy from
// another plan" dialog) and the pictures button of each section in that
// dialog. Same document stub as builder-cross-plan-block-picker-actions.test.mjs.
const fakeElements = new Map();
globalThis.document = {
  querySelector(selector) {
    if (!fakeElements.has(selector)) fakeElements.set(selector, { innerHTML: "", textContent: "", querySelector: () => null, querySelectorAll: () => [] });
    return fakeElements.get(selector);
  },
  querySelectorAll: () => [],
};
globalThis.window = { confirm: () => true };

const { handleBuilderWorkspaceAction, setBuilderDraft, queuedBuilderApi } = await import("../builder-actions.js");
const { renderBlockPickerModal, renderOverwriteDayConfirmHtml } = await import("../builder-modals.js");
const { renderBuilderBlock } = await import("../builder-structure.js");
const { state, emptyBuilderState, emptyBlockPicker } = await import("../state.js");

const originalFetch = globalThis.fetch;
const fakeAction = (dataset) => ({ dataset, disabled: false });
const handlers = () => ({ renderBuilder: () => {}, renderBuilderError: () => {}, renderTabs: () => {}, renderLibraryNav: () => {}, loadBuilderExercises: async () => {} });

function viewState(planType, pickerOverrides = {}) {
  return {
    builder: { ...emptyBuilderState(), draft: { plan: { planType, status: "active" } }, blockPicker: emptyBlockPicker({ open: true, ...pickerOverrides }) },
    athletes: [{ athlete_id: "42", athlete: "Example Athlete" }],
  };
}

beforeEach(() => {
  state.builder = emptyBuilderState();
  globalThis.fetch = originalFetch;
});

test("1. a published program or template target offers only the weekly source and no way back to the others; a weekly target keeps all three", () => {
  const weekly = renderBlockPickerModal(viewState("weekly"));
  for (const kind of ["template", "program", "weekly"]) assert.match(weekly, new RegExp(`data-source-type="${kind}"`));
  const program = renderBlockPickerModal(viewState("program"));
  assert.match(program, /data-source-type="weekly"/);
  assert.doesNotMatch(program, /data-source-type="template"|data-source-type="program"/);
  const athletes = renderBlockPickerModal(viewState("program", { sourceType: "weekly" }));
  assert.match(athletes, /builder-block-picker-choose-athlete/);
  assert.doesNotMatch(athletes, /builder-block-picker-back-to-source/);
  assert.match(renderBlockPickerModal(viewState("weekly", { sourceType: "weekly" })), /builder-block-picker-back-to-source/);
});

test("2. opening the dialog on a published program starts at the weekly source; on a weekly plan it starts empty", async () => {
  state.builder.draft = { plan: { planType: "program", status: "active" } };
  await handleBuilderWorkspaceAction(fakeAction({ action: "builder-open-block-picker" }), handlers());
  assert.equal(state.builder.blockPicker.open, true);
  assert.equal(state.builder.blockPicker.sourceType, "weekly");
  state.builder.draft = { plan: { planType: "weekly" } };
  await handleBuilderWorkspaceAction(fakeAction({ action: "builder-open-block-picker" }), handlers());
  assert.equal(state.builder.blockPicker.sourceType, "");
});

const programBlock = { id: "b1", index: 1, name: "Block A", note: "", sessions: [] };
function openTemplate(id) {
  setBuilderDraft({
    plan: { id, planType: "program", templateKind: "weekly", status: "draft" },
    blocks: [{ ...programBlock, id: id + "-day", sessions: [{ id: id + "-session", nodes: [] }] }],
  });
}
function delayedCopy() {
  openTemplate("A");
  state.builder.clipboard = { type: "cross-plan-block", blockId: "other" };
  const calls = [];
  const started = Promise.withResolvers();
  const reply = Promise.withResolvers();
  globalThis.fetch = (url, options) => {
    calls.push({ url, body: options.body });
    started.resolve();
    return reply.promise;
  };
  const run = action => handleBuilderWorkspaceAction(fakeAction({ action, dayId: "A-day", sessionId: "A-session" }), handlers());
  const finish = status => reply.resolve({ ok: status === 200, status, json: async () =>
    status === 409 ? { error: "Day occupied" } : { plan: { id: "A" }, blocks: [] } });
  return { calls, run, finish, started: started.promise };
}

test("a late overwrite prompt cannot replace a day in another template or a reopened draft", async () => {
  for (const reopen of [false, true]) {
    const { run, started, calls, finish } = delayedCopy();
    const paste = run("builder-paste-day");
    await started;
    openTemplate("B");
    if (reopen) openTemplate("A");
    finish(409);
    await paste;
    assert.equal(state.builder.overwriteDayConfirm, null);
    await run("builder-overwrite-day-confirm");
    assert.equal(calls.length, 1);
  }
});
test("an open confirmation expires when the template changes or the target disappears", async () => {
  for (const change of [() => openTemplate("B"), () => { state.builder.draft.blocks = []; }]) {
    const { run, calls, finish } = delayedCopy();
    finish(409);
    await run("builder-paste-day");
    assert.match(renderOverwriteDayConfirmHtml(state), /Replace sessions/);
    change();
    assert.equal(renderOverwriteDayConfirmHtml(state), "");
    await run("builder-overwrite-day-confirm");
    assert.equal(calls.length, 1);
  }
});

test("late copy success cannot reopen the previous template", async () => {
  for (const kind of ["day", "session", "node"]) {
    const { run, started, finish } = delayedCopy();
    if (kind === "session") state.builder.clipboard = { type: "cross-plan-session", sessionId: "other" };
    if (kind === "node") state.builder.clipboard = { type: "node", nodeId: "other" };
    const paste = run("builder-paste-" + kind);
    await started;
    openTemplate("B");
    finish(200);
    await paste;
    assert.equal(state.builder.draft.plan.id, "B");
  }
});

test("changing the copied source during a day check invalidates its prompt", async () => {
  const { run, started, finish } = delayedCopy();
  const paste = run("builder-paste-day");
  await started;
  state.builder.clipboard = { type: "cross-plan-block", blockId: "new" };
  finish(409);
  await paste;
  assert.equal(state.builder.overwriteDayConfirm, null);
});

test("an overwrite already sent cannot reopen A when the response arrives in B", async () => {
  const { run, calls, started, finish } = delayedCopy();
  state.builder.overwriteDayConfirm = { sourceType: "cross-plan-block", sourceId: "other", targetPlanId: "A", targetDayId: "A-day" };
  const overwrite = run("builder-overwrite-day-confirm");
  await started;
  assert.equal(JSON.parse(calls[0].body).confirmOverwrite, true);
  openTemplate("B");
  finish(200);
  await overwrite;
  assert.equal(state.builder.draft.plan.id, "B");
  assert.equal(state.builder.overwriteDayConfirm, null);
});

test("a queued overwrite must not start after switching templates", async () => {
  const { run, calls, started, finish } = delayedCopy();
  state.builder.overwriteDayConfirm = { sourceType: "cross-plan-block", sourceId: "other", targetPlanId: "A", targetDayId: "A-day" };
  const first = queuedBuilderApi("/prior-save", { method: "POST" });
  await started;
  const overwrite = run("builder-overwrite-day-confirm");
  openTemplate("B");
  finish(200);
  await Promise.all([first, overwrite]);
  assert.equal(calls.length, 1);
  assert.equal(state.builder.draft.plan.id, "B");
});

const ctx = (clipboard) => ({ clipboard, sessionLabel: () => "", blockAddOpen: false });

test("weekly template offers three sources, hides itself and its original, and names the actual destination", async () => {
  const day = { ...programBlock, index: 9, name: "Week 2 - Day 9" };
  state.builder.draft = { plan: { id: "draft", planType: "program", templateKind: "weekly", editSourcePlanId: "original" }, blocks: [day] };
  const run = (action, data = {}) => handleBuilderWorkspaceAction(fakeAction({ action, ...data }), handlers());
  await run("builder-open-block-picker");
  const html = renderBlockPickerModal(state);
  for (const kind of ["template", "program", "weekly"]) assert.match(html, new RegExp(`data-source-type="${kind}"`));
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({
    templates: ["draft", "original", "other"].map(plan_id => ({ plan_id, plan_name: plan_id, template_kind: "weekly", week_count: 2 }))
  }) });
  await run("builder-block-picker-choose-source-type", { sourceType: "template" });
  assert.deepEqual(state.builder.blockPicker.templates.map(t => t.plan_id), ["other"]);
  assert.match(renderBlockPickerModal(state), /2 weeks/);
  Object.assign(state.builder.blockPicker, { planId: "other", blockId: "b2", sessions: [] });
  assert.doesNotMatch(renderBlockPickerModal(state), /builder-block-picker-copy-whole-block/);
  state.builder.blockPicker.sessions = [{ id: "s1", name: "Main", itemCount: 1 }];
  assert.match(renderBlockPickerModal(state), /Copy this whole day/);
  Object.assign(state.builder.blockPicker, { error: "Could not load session", sessionId: "s1" });
  const failed = renderBlockPickerModal(state);
  assert.match(failed, /Could not load session/);
  assert.match(failed, /builder-block-picker-back-to-sessions/);
  assert.doesNotMatch(failed, /Copy this whole session|no domains/);
  for (const [type, label] of [["cross-plan-block", "Paste"], ["cross-plan-session", "Add session"]]) {
    const row = renderBuilderBlock(day, "", "", false, { ...ctx({ type, sourcePlanType: "program" }), templateDayOf: () => 9 });
    assert.match(row, new RegExp(`aria-label="${label} · Week 2 - Day 9"`));
    assert.doesNotMatch(row, /builder-delete-block|builder-copy-day|builder-copy-block/);
  }
  state.builder.overwriteDayConfirm = { targetDayId: day.id, targetPlanId: "draft" };
  assert.match(renderOverwriteDayConfirmHtml(state), /Replace sessions in Week 2, Day 9/);
});

test("a late template response cannot populate a different source after Back", async () => {
  state.builder.draft = { plan: { id: "new", planType: "program", templateKind: "weekly" } };
  let finish;
  globalThis.fetch = () => new Promise(resolve => { finish = resolve; });
  const run = (action, sourceType) => handleBuilderWorkspaceAction(fakeAction({ action, sourceType }), handlers());
  await run("builder-open-block-picker");
  const pending = run("builder-block-picker-choose-source-type", "template");
  assert.match(renderBlockPickerModal(state), /builder-block-picker-back-to-source/);
  await run("builder-block-picker-back-to-source");
  await run("builder-block-picker-choose-source-type", "program");
  finish({ ok: true, status: 200, json: async () => ({ templates: [{ plan_id: "stale" }] }) });
  await pending;
  assert.equal(state.builder.blockPicker.sourceType, "program");
  assert.deepEqual(state.builder.blockPicker.templates, []);
});

test("3. a program block shows paste buttons for imported content only (a day or a session from another plan), never for a same-plan day", () => {
  assert.match(renderBuilderBlock(programBlock, "", "", false, ctx({ type: "cross-plan-block", sourcePlanType: "weekly", name: "Mon" })), /data-action="builder-paste-day" data-day-id="b1"/);
  assert.match(renderBuilderBlock(programBlock, "", "", false, ctx({ type: "cross-plan-session", sourcePlanType: "weekly", name: "Main" })), /data-action="builder-paste-session" data-day-id="b1"/);
  // a clipboard copied from a template or a program is only offered for drafts
  for (const sourcePlanType of ["template", "program"]) {
    assert.doesNotMatch(renderBuilderBlock(programBlock, "", "", false, ctx({ type: "cross-plan-block", sourcePlanType, name: "x" })), /builder-paste-day/, sourcePlanType);
    assert.doesNotMatch(renderBuilderBlock(programBlock, "", "", false, ctx({ type: "cross-plan-session", sourcePlanType, name: "x" })), /builder-paste-session/, sourcePlanType);
  }
  for (const clipboard of [null, { type: "day", dayId: "other", name: "x" }]) {
    const html = renderBuilderBlock(programBlock, "", "", false, ctx(clipboard));
    assert.doesNotMatch(html, /builder-paste-day|builder-paste-session/);
  }
});

const nodes = [
  { id: "d1", parentId: "", type: "domain", name: "Strength", itemCount: 0, iconUrl: "" },
  { id: "s1", parentId: "d1", type: "section", name: "Lower body", itemCount: 14, iconUrl: "", items: [{ id: "i1", title: "Squat" }, { id: "i2", title: "Lunge" }] },
  { id: "s2", parentId: "d1", type: "section", name: "Core", itemCount: 0, iconUrl: "", items: [] },
];

test("4. each section has its own pictures button (a sibling of the copy button, named, with its state); only the open section shows thumbnails", () => {
  const closed = renderBlockPickerModal(viewState("weekly", { sessionId: "x", sessionName: "Main", nodes }));
  assert.equal((closed.match(/builder-block-picker-toggle-thumbs/g) || []).length, 2, "sections only, not the domain");
  assert.match(closed, /aria-label="Show pictures of the exercises in Lower body" aria-expanded="false"/);
  assert.doesNotMatch(closed, /builder-block-picker-thumbs"/);
  // never nested inside the copy button
  assert.doesNotMatch(closed, /<button[^>]*choose-node[^>]*>(?:(?!<\/button>)[\s\S])*toggle-thumbs/);

  const open = renderBlockPickerModal(viewState("weekly", { sessionId: "x", sessionName: "Main", nodes, thumbSectionId: "s1" }));
  assert.match(open, /aria-label="Hide pictures of the exercises in Lower body" aria-expanded="true"/);
  assert.match(open, /Squat/);
  assert.match(open, /Lunge/);
  assert.match(open, /\+12 more/);
  assert.doesNotMatch(open, /No exercises in this section yet/);

  const emptyOpen = renderBlockPickerModal(viewState("weekly", { sessionId: "x", sessionName: "Main", nodes, thumbSectionId: "s2" }));
  assert.match(emptyOpen, /No exercises in this section yet/);
});

test("5. the pictures button toggles one section at a time; choosing a session asks the nodes read for its items and starts closed", async () => {
  state.builder.blockPicker = emptyBlockPicker({ open: true, sessionId: "x", nodes });
  await handleBuilderWorkspaceAction(fakeAction({ action: "builder-block-picker-toggle-thumbs", nodeId: "s1" }), handlers());
  assert.equal(state.builder.blockPicker.thumbSectionId, "s1");
  await handleBuilderWorkspaceAction(fakeAction({ action: "builder-block-picker-toggle-thumbs", nodeId: "s2" }), handlers());
  assert.equal(state.builder.blockPicker.thumbSectionId, "s2");
  await handleBuilderWorkspaceAction(fakeAction({ action: "builder-block-picker-toggle-thumbs", nodeId: "s2" }), handlers());
  assert.equal(state.builder.blockPicker.thumbSectionId, "");

  state.builder.blockPicker.thumbSectionId = "s1";
  const calls = [];
  globalThis.fetch = async (url) => { calls.push(url); return { ok: true, status: 200, statusText: "", json: async () => ({ nodes }) }; };
  await handleBuilderWorkspaceAction(fakeAction({ action: "builder-block-picker-drill-session", sessionId: "sess1", sessionName: "Main" }), handlers());
  assert.deepEqual(calls, ["/api/builder/sessions/sess1/nodes?items=1"]);
  assert.equal(state.builder.blockPicker.thumbSectionId, "");
  assert.deepEqual(state.builder.blockPicker.nodes, nodes);
});
