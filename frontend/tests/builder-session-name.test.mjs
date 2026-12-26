import { test } from "node:test";
import assert from "node:assert/strict";

// Phase 3 of the Builder additions: an optional custom session name, shown
// ADDITIONALLY alongside the existing AM/PM + Before/Training/After badges
// (frontend/builder-helpers.js's sessionLabel()), never replacing them.
// renderBuilderBlock (builder-structure.js) has no document-touching import
// chain, so it's imported and called directly (same pattern as
// builder-day-copy-paste.test.mjs).
const { renderBuilderBlock } = await import("../builder-structure.js");
const { exerciseNodeLabel, sessionLabel } = await import("../builder-helpers.js");

function baseContext(overrides = {}) {
  return {
    clipboard: null,
    sessionQuickAdd: {},
    sessionLabel,
    exerciseNodeLabel,
    ...overrides,
  };
}

function blockWithSession(session) {
  return { id: "block-1", index: 1, name: "", date: "", note: "", sessions: [{ id: "session-1", amPm: "AM", bta: "T", time: "", nodes: [], ...session }] };
}

test("1. a session with a name shows it as its own line (builder-session-name), separate from the badge row", () => {
  const html = renderBuilderBlock(blockWithSession({ name: "MD-1" }), "", "", true, baseContext());
  assert.match(html, /<strong class="builder-session-name">MD-1<\/strong>/);
});

test("2. a session with no name shows no name line at all - not an empty <strong>, nothing", () => {
  const html = renderBuilderBlock(blockWithSession({ name: "" }), "", "", true, baseContext());
  assert.doesNotMatch(html, /<strong class="builder-session-name">/, "no <strong> name line at all when there's no name (the -name-input field is a separate, always-present form control, not this)");
});

test("3. the AM/PM + training-phase badge row is unchanged whether or not a name is present", () => {
  const withName = renderBuilderBlock(blockWithSession({ name: "MD-1", amPm: "AM", bta: "T" }), "", "", true, baseContext());
  const withoutName = renderBuilderBlock(blockWithSession({ name: "", amPm: "AM", bta: "T" }), "", "", true, baseContext());
  assert.match(withName, /<span class="builder-session-badge-row"><span>AM \/ Training<\/span>/);
  assert.match(withoutName, /<span class="builder-session-badge-row"><span>AM \/ Training<\/span>/);
});

test("4. the update-session form carries a name input pre-filled with the session's current name, alongside the existing time input", () => {
  const html = renderBuilderBlock(blockWithSession({ name: "Match day", time: "09:30" }), "", "", true, baseContext());
  assert.match(html, /data-builder-form="update-session"[^>]*data-session-id="session-1"/);
  assert.match(html, /<input type="text" name="name" class="builder-text-input builder-session-name-input" value="Match day"/);
  assert.match(html, /<input type="time" name="time" class="builder-text-input builder-session-time-input" value="09:30"/, "the existing time field must still be in the SAME form, untouched");
});

test("5. sessionLabel() itself (the shared badge-text helper, reused for aria-labels/modal titles elsewhere) is untouched by the name field - still badge-only", () => {
  assert.equal(sessionLabel({ amPm: "AM", bta: "T", time: "", name: "MD-1" }), "AM / Training", "sessionLabel must stay badge-only - the name is an additive DISPLAY line at the render call site, not merged into the shared label string every caller (aria-labels, modal eyebrow) would otherwise inherit");
});

// Follow-up: AM/PM and training phase used to be set-once-at-creation-only
// (renderSessionQuickAdd's chips) with no way back in - the update-session
// autosave form (name/time) had no fields for them. Extended with two
// <select>s in the SAME form, so one blur/change saves all four together,
// same pattern as every other multi-field update-* autosave form here.
test("6. the update-session form ALSO carries amPm/bta selects, in the SAME form as name/time, pre-selected to the session's current values", () => {
  const html = renderBuilderBlock(blockWithSession({ amPm: "PM", bta: "A" }), "", "", true, baseContext());
  const formStart = html.indexOf('data-builder-form="update-session"');
  const formEnd = html.indexOf("</form>", formStart);
  const formHtml = html.slice(formStart, formEnd);
  assert.match(formHtml, /<select name="amPm"/, "amPm select must be inside the SAME update-session form as name/time, not a separate one");
  assert.match(formHtml, /<select name="bta"/);
  assert.match(formHtml, /<option value="PM" selected>PM<\/option>/);
  assert.match(formHtml, /<option value="A" selected>After training<\/option>/);
  assert.doesNotMatch(formHtml, /<option value="AM" selected>/, "only the session's actual current amPm must be pre-selected, not every option");
});

test("7. a session with no amPm/bta set yet shows the selects on their own empty placeholder option, not defaulted to AM or Before training", () => {
  const html = renderBuilderBlock(blockWithSession({ amPm: "", bta: "" }), "", "", true, baseContext());
  const formStart = html.indexOf('data-builder-form="update-session"');
  const formEnd = html.indexOf("</form>", formStart);
  const formHtml = html.slice(formStart, formEnd);
  assert.match(formHtml, /<option value="">Time of day<\/option>/);
  assert.doesNotMatch(formHtml, /<option value="AM" selected>/);
  assert.doesNotMatch(formHtml, /<option value="B" selected>/);
});

test("overlong names stay editable after redraw and block Save until corrected or discarded", async () => {
  const { checkSessionName, pruneSessionNames, requireValidSessionNames, saveSessionFields, flushSessionNames } = await import("../builder-session-name.js");
  const sessionId = "session-1";
  const form = { dataset: { sessionId } };
  const block = blockWithSession({ name: "Before" });
  const draw = () => renderBuilderBlock(block, "", "", true, baseContext());
  const name120 = "🏃".repeat(119) + "Č";
  const over = name120 + "!";
  const original = globalThis.document;
  let focused = 0;
  globalThis.document = { querySelectorAll: () => [{ dataset: { sessionId }, querySelector: () => ({ focus() { focused++; } }) }] };
  try {
    assert.ok(checkSessionName(form, { name: "a".repeat(119) }));
    assert.ok(checkSessionName(form, { name: " " + name120 + " " }));
    assert.equal(checkSessionName(form, { name: over, amPm: "PM", time: "14:00" }), false);
    pruneSessionNames({ blocks: [block] });
    assert.ok(draw().includes('value="' + over + '"'));
    assert.match(draw(), /aria-invalid="true".*aria-describedby="session-name-error-session-1"/);
    assert.match(draw(), /121\/120/);
    assert.match(draw(), /value="14:00"/);
    assert.equal(block.sessions[0].name, "Before");
    assert.throws(requireValidSessionNames, /121\/120/);
    assert.equal(focused, 1);
    assert.equal(checkSessionName(form, { name: name120 }), true);
    assert.throws(requireValidSessionNames, /Press Enter/);
    const pending = Promise.withResolvers();
    const saving = saveSessionFields(form, { name: name120 }, () => pending.promise);
    checkSessionName(form, { name: "Correction" });
    pending.resolve({});
    await saving;
    assert.ok(draw().includes('value="Correction"'));
    await assert.rejects(saveSessionFields(form, { name: "Correction" }, async () => { throw new Error("offline"); }), /offline/);
    assert.ok(draw().includes("Could not save this session name"));
    await assert.rejects(flushSessionNames(), /retry/);
    await saveSessionFields(form, { name: "Correction" }, async () => ({}));
    requireValidSessionNames();
    assert.doesNotMatch(draw(), /121\/120/);
    checkSessionName(form, { name: over });
    pruneSessionNames({ blocks: [] });
    requireValidSessionNames();
    assert.ok(draw().includes('value="Before"'));
  } finally {
    pruneSessionNames(null);
    globalThis.document = original;
  }
});

test("Enter followed by blur cannot queue an identical pending PATCH", async () => {
  const { saveSessionFields, flushSessionNames } = await import("../builder-session-name.js");
  const form = { dataset: { sessionId: "same" } };
  const pending = Promise.withResolvers();
  let count = 0;
  const send = () => { count++; return pending.promise; };
  const first = saveSessionFields(form, { name: "Monday", time: "12:00" }, send);
  const repeated = saveSessionFields(form, { name: "Monday", time: "12:00" }, send);
  pending.resolve({});
  await Promise.all([first, repeated, flushSessionNames()]);
  assert.equal(count, 1);
});

test("a week change waits for edits made while the previous session request was pending", async () => {
  const { flushSessionNames, saveSessionFields, pruneSessionNames } = await import("../builder-session-name.js");
  const original = globalThis.document;
  globalThis.document = { querySelectorAll: () => [] };
  try {
    const form = { dataset: { sessionId: "A" } };
    const first = Promise.withResolvers();
    const next = Promise.withResolvers();
    const saving = saveSessionFields(form, { name: "First" }, () => first.promise);
    let changed = false;
    const switching = flushSessionNames().then(() => { changed = true; });
    const correction = saveSessionFields(form, { name: "Updated" }, () => next.promise);
    first.resolve({});
    await saving;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(changed, false);
    const refused = assert.rejects(correction, /503/);
    const blocked = assert.rejects(switching, /retry/);
    next.reject(new Error("503"));
    await Promise.all([refused, blocked]);
    assert.equal(changed, false);
    await saveSessionFields(form, { name: "Updated" }, async () => ({}));
    await flushSessionNames();
  } finally {
    pruneSessionNames(null);
    globalThis.document = original;
  }
});

test("week structure updates pause changes to session fields until the selected week settles", () => {
  const block = blockWithSession({ name: "Original" });
  const form = busy => renderBuilderBlock(block, "", "", true, baseContext({ templateWeekBusy: busy }))
    .match(/<form[^>]+data-builder-form="update-session"[^>]*>/)[0];
  assert.match(form(true), /\binert\b/);
  assert.doesNotMatch(form(false), /\binert\b/);
});

test("a failed save marks the current copy of the same form after redraw", async () => {
  const { saveSessionFields, pruneSessionNames } = await import("../builder-session-name.js");
  const original = globalThis.document;
  const old = { dataset: { sessionId: "A" }, isConnected: false };
  const notice = {};
  const form = { dataset: { sessionId: "A" }, querySelector: selector => selector.includes("error") ? notice : { setAttribute() {} } };
  globalThis.document = { querySelectorAll: () => [form] };
  try {
    await assert.rejects(saveSessionFields(old, { name: "Session" }, async () => { throw Error("503"); }), /503/);
    assert.match(notice.textContent || "", /Press Enter/);
  } finally {
    pruneSessionNames(null);
    globalThis.document = original;
  }
});
