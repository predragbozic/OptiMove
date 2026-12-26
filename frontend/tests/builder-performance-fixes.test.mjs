import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Round 2 of Builder feedback, Phase C: two performance issues.
//
// 1. Typing quickly through a section's Sets/Reps/Load fields (tabbing
//    between them) could feel like it "kicks out" mid-keystroke - each
//    field's own blur independently fires an autosave (change event on
//    [data-builder-autosave]), and the resulting DOM rebuild
//    (renderBuilderSectionItems, builder-view.js) can land while the coach
//    has already moved on to typing in the NEXT field, resetting it back to
//    its last-saved value. Debouncing update-item's autosave per item
//    coalesces a whole Sets->Reps->Load pass into one save+rebuild after the
//    coach actually pauses, and since FormData is only read once the
//    debounced call fires, it always picks up whatever's currently in the
//    DOM - never a stale snapshot.
//    Round 3 (still reported live as letters vanishing while typing):
//    blur-only debouncing left one gap - blur Sets, pause over 500ms
//    deciding what to type, THEN start typing Reps - Sets' own debounced
//    save could still fire and rebuild the DOM while the coach was
//    mid-keystroke on Reps (which hadn't blurred yet, so hadn't reset
//    anything). scheduleBuilderItemAutosave is now shared by BOTH the
//    "change" (blur) path and a new "input" (every keystroke) path, so the
//    save+rebuild only ever fires 500ms after the coach's true last
//    keystroke anywhere in the item's form, never mid-typing.
//    Round 4 (still reported live against the real deploy, never
//    reproduced on localhost): the debounce only delays WHEN a save is
//    DISPATCHED, not how long its round trip takes. Against a real network
//    (not near-zero, unlike localhost) a coach can type more characters
//    DURING the gap between "the save fired" and "its response came back
//    and rebuilt the DOM" - that rebuild reads state.builder.draft, which
//    only reflects the FormData snapshot from when THAT save was
//    dispatched, silently overwriting newer, not-yet-saved keystrokes.
//    scheduleBuilderItemAutosave now tracks a per-item generation counter,
//    bumped on every keystroke - a save's response is only ever applied to
//    the screen if no newer keystroke happened while it was in flight; a
//    stale response still updates state.builder.draft in the background
//    (harmless - the next, newer save was already scheduled by that later
//    keystroke and will supersede it shortly) but never touches the DOM.
// 2. Clicking Edit/Copy on a plan took 5-10s to show anything: both handlers
//    awaited loadBuilderExercises() (two of its own serial network calls)
//    BEFORE the Builder shell was ever painted - nothing rendered until
//    loadBuilderExercises() itself fell through to a renderBuilder() call.
//    Now renderBuilder() is called immediately after the draft is set, and
//    the exercise-library panel fills in right after/in parallel.
//
// app.js/builder-actions.js touch `document`/state at module scope through
// their import chains, so - same as every other app.js/builder-actions.js-
// adjacent test in this suite - checked via source-pattern-guard tests over
// the raw file text, never imported directly.

function readSource(relativePath) {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

const appJsSource = readSource("../app.js");
const builderActionsSource = readSource("../builder-actions.js");

function sliceFunction(source, name, windowSize = 1200) {
  const marker = source.includes(`function ${name}(`) ? `function ${name}(` : `export function ${name}(`;
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `${name} must exist`);
  return source.slice(start, start + windowSize);
}

test("handleContentChange routes update-item autosave through the shared scheduleBuilderItemAutosave helper, instead of saving on every single field's blur", () => {
  const body = appJsSource.match(/^async function handleContentChange\(event\) \{[\s\S]*?^\}/m)?.[0] ?? "";
  assert.match(body, /if \(form\.dataset\.builderForm === "update-item"\) \{\s*scheduleBuilderItemAutosave\(form\);\s*return;\s*\}/);
});

test("scheduleBuilderItemAutosave itself debounces per item, and a debounced save still surfaces errors the same way an immediate one would", () => {
  const body = sliceFunction(appJsSource, "scheduleBuilderItemAutosave", 1600);
  assert.match(body, /const key = form\.dataset\.itemId \|\| form;/);
  assert.match(body, /clearTimeout\(builderAutosaveTimers\.get\(key\)\);/);
  assert.match(body, /const save = \(\) => \{/);
  assert.match(body, /submitBuilderFormAction\(form, \{/);
  assert.match(appJsSource, /request\.catch\(renderBuilderError\);/);
  assert.match(appJsSource, /builderAutosaveTimers\.set\(key, setTimeout\(save, BUILDER_ITEM_AUTOSAVE_DEBOUNCE_MS\)\)/);
});

test("every keystroke bumps a per-item generation counter, and only a still-current generation's response is allowed to touch the screen (Round 4 - a stale round trip must never clobber newer, in-flight typing)", () => {
  assert.match(appJsSource, /const builderItemAutosaveGeneration = new Map\(\);/);
  const body = sliceFunction(appJsSource, "scheduleBuilderItemAutosave", 1600);
  assert.match(body, /const generation = \(builderItemAutosaveGeneration\.get\(key\) \|\| 0\) \+ 1;/, "generation must increment on every call (every keystroke), not just when the timer fires");
  assert.match(body, /builderItemAutosaveGeneration\.set\(key, generation\);/);
  assert.match(body, /const isStale = \(\) => builderItemAutosaveGeneration\.get\(key\) !== generation;/);
  assert.match(body, /renderBuilder: \(\) => \{ if \(!isStale\(\)\) renderBuilder\(\); \}/, "a stale response must never trigger the full renderBuilder() rebuild either");
  assert.match(body, /renderBuilderSectionItems: \(\) => \(isStale\(\) \? true : renderBuilderSectionItems\(\)\)/, "returning true when stale mirrors renderBuilderSectionItems()'s own truthy 'handled' signal, so submitBuilderForm never falls through to its own renderBuilder() call for a stale response");
});

test("the update-item debounce delay is a small, named constant, not a magic number", () => {
  assert.match(appJsSource, /const BUILDER_ITEM_AUTOSAVE_DEBOUNCE_MS = 500;/);
});

test("other autosave forms (update-block, update-node, update-session, update-plan) are NOT debounced - only update-item has the sibling-field tabbing problem", () => {
  const body = appJsSource.match(/^async function handleContentChange\(event\) \{[\s\S]*?^\}/m)?.[0] ?? "";
  // The non-debounced fallback path must still exist right after the
  // update-item branch's early return, for every other data-builder-form.
  assert.match(body, /return;\s*\}\s*try \{\s*await submitBuilderFormAction\(form,/);
});

test("handleContentInput ALSO re-arms the same per-item debounce on every keystroke (not just blur) for an update-item field - this is what closes the mid-typing rebuild gap", () => {
  const body = appJsSource.match(/^function handleContentInput\(event\) \{[\s\S]*?^\}/m)?.[0] ?? "";
  assert.match(body, /const updateItemForm = event\.target\.closest\('\[data-builder-form="update-item"\]\[data-builder-autosave\]'\);/);
  assert.match(body, /if \(updateItemForm && event\.target\.matches\("input, textarea"\)\) \{\s*scheduleBuilderItemAutosave\(updateItemForm\);\s*return;\s*\}/);
});

test("builder-edit-plan renders the Builder shell before awaiting loadBuilderExercises(), not after", () => {
  const start = builderActionsSource.indexOf('if (type === "builder-edit-plan")');
  assert.ok(start >= 0);
  const body = builderActionsSource.slice(start, start + 3200);
  const renderIndex = body.indexOf("handlers.renderBuilder();");
  const loadIndex = body.indexOf("await handlers.loadBuilderExercises();");
  assert.ok(renderIndex >= 0, "handlers.renderBuilder() must be called in this handler");
  assert.ok(loadIndex >= 0, "loadBuilderExercises() must still be awaited");
  assert.ok(renderIndex < loadIndex, "the Builder shell must render BEFORE the exercise-library panel's own fetches are awaited, not after");
});

test("builder-confirm-duplicate-plan (the non-assign 'Copy' path) also renders the Builder shell before awaiting loadBuilderExercises()", () => {
  const dupStart = builderActionsSource.indexOf('if (type === "builder-confirm-duplicate-plan")');
  assert.ok(dupStart >= 0);
  // The isAssign branch (a different, earlier "return true" path in this
  // same handler) has its own renderBuilder() call too - anchor the search
  // to the non-assign branch's own setBuilderDraft(created, ...) call, not
  // just the handler's start, or this would match the wrong renderBuilder().
  const setDraftIndex = builderActionsSource.indexOf("setBuilderDraft(created, { preserveBatch: false });", dupStart);
  assert.ok(setDraftIndex >= 0, "the non-assign branch's setBuilderDraft call must exist");
  const afterSetDraft = builderActionsSource.slice(setDraftIndex, setDraftIndex + 900);
  const renderIndex = afterSetDraft.indexOf("handlers.renderBuilder();");
  const loadIndex = afterSetDraft.indexOf("await handlers.loadBuilderExercises();");
  assert.ok(renderIndex >= 0 && loadIndex >= 0, "both calls must be present shortly after setBuilderDraft");
  assert.ok(renderIndex < loadIndex, "the Builder shell must render before the exercise-library panel's own fetches are awaited");
});
