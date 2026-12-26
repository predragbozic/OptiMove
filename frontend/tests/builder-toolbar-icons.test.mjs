import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Round 2 of Builder feedback, Phase B: the open-draft toolbar's Exit/Save/
// Finish/Delete cluster is unified into icon-only buttons (tooltip-only,
// no text labels) - autosave stays fully automatic and invisible, so the
// old passive "Saved" indicator is removed entirely rather than becoming a
// fourth button. Exit uses a new door+arrow icon instead of a bare X.
// The toolbar is checked at source level. For Paste, compare the actual
// rendered buttons across day, session, block and node controls.

function readSource(relativePath) {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

const builderViewSource = readSource("../builder-view.js");
const builderStructureSource = readSource("../builder-structure.js");

function sliceToolbar(windowSize = 1900) {
  const start = builderViewSource.indexOf('class="builder-program-actions"');
  assert.ok(start >= 0, "the builder-program-actions toolbar must exist");
  return builderViewSource.slice(start, start + windowSize);
}

test("builder-structure.js exports ICON_DOOR_EXIT - a door+arrow icon, not a bare X", () => {
  assert.match(builderStructureSource, /export const ICON_DOOR_EXIT = `<svg/);
});

test("Exit keeps the draft for later in both editing modes", () => {
  const toolbar = sliceToolbar();
  assert.match(toolbar, /class="plain-button icon-button builder-exit-button"/);
  assert.match(toolbar, /\$\{ICON_DOOR_EXIT\}<\/button>/);
  assert.match(toolbar, /aria-label="Exit"/);
  assert.match(toolbar, /Exit and keep this draft for later\./);
});

test("there is no separate Cancel button or passive Saved indicator anymore - Exit is the single unified button for both modes", () => {
  const toolbar = sliceToolbar();
  assert.doesNotMatch(toolbar, /builder-cancel-button/);
  assert.doesNotMatch(toolbar, /builder-saved-indicator/);
  assert.doesNotMatch(toolbar, />Cancel<\/span>/);
});

test("the Finish button is icon-only (no text label) but keeps its tooltip wording and the isEditDraft-aware saveLabel", () => {
  const toolbar = sliceToolbar();
  assert.match(toolbar, /class="plain-button icon-button builder-finish-button"/);
  assert.match(toolbar, /aria-label="\$\{saveLabel\}"/);
  assert.match(toolbar, /\$\{ICON_CHECK\}<\/button>/);
  assert.doesNotMatch(toolbar, /<span>\$\{saveLabel\}<\/span>/);
});

test("a separate X discards the draft in both editing modes", () => {
  const toolbar = sliceToolbar();
  assert.match(toolbar, /data-action="builder-discard-current-draft"/);
  assert.match(toolbar, /aria-label="Discard changes"/);
  assert.match(toolbar, /\$\{ICON_X\}/);
});

test("Assign to athlete keeps its own text label - it's not one of the three unified icon-only buttons", () => {
  const toolbar = sliceToolbar();
  assert.match(toolbar, /<span>Assign to athlete<\/span>/);
});

test("Paste controls share the accessible clipboard-and-arrow icon and differ from Copy", async () => {
  const { JSDOM } = await import("jsdom");
  const { renderBuilderBlock, renderBuilderAddBlockCard } = await import("../builder-structure.js");
  const block = { id: "to", index: 1, name: "Target", date: "2026-09-07", sessions: [] };
  const context = type => ({
    clipboard: { type, name: "Source", dayId: "from" }, sessionQuickAdd: {},
    sessionLabel: () => "Training", exerciseNodeLabel: type => type, canPasteNodeType: () => true,
  });
  const session = { id: "s", name: "Training", nodes: [] };
  const day = renderBuilderBlock(block, "", "", true, context("day"));
  const copy = JSDOM.fragment(day).querySelector('[data-action="builder-copy-day"] svg');
  const buttons = [
    ["day", day],
    ["session", renderBuilderBlock(block, "", "", true, context("cross-plan-session"))],
    ["day", renderBuilderBlock(block, "", "", false, { ...context("cross-plan-block"), programDraft: true })],
    ["session", renderBuilderBlock(block, "", "", false, { ...context("cross-plan-session"), programDraft: true }), /^Add session/i],
    ["block", renderBuilderAddBlockCard(context("block"))],
    ["node", renderBuilderBlock({ ...block, sessions: [session] }, "", "", false, context("section"))],
  ];
  let paste;
  for (const [type, html, label = /^Paste/i] of buttons) {
    const button = JSDOM.fragment(html).querySelector('[data-action="builder-paste-' + type + '"]');
    assert.match(button?.getAttribute("aria-label") || "", label, type);
    const icon = button.querySelector('svg.builder-icon-svg[aria-hidden="true"]');
    assert.ok(icon?.querySelector("rect") && icon.querySelector("path"), type);
    assert.notEqual(icon.outerHTML, copy.outerHTML);
    paste ??= icon.outerHTML;
    assert.equal(icon.outerHTML, paste, type);
  }
  assert.equal((builderStructureSource.match(/const ICON_PASTE =/g) || []).length, 1);
});

test("styles.css no longer defines .builder-saved-indicator or .builder-cancel-button - both are dead now", () => {
  const cssSource = readSource("../styles.css");
  assert.doesNotMatch(cssSource, /\.builder-saved-indicator/);
  assert.doesNotMatch(cssSource, /\.builder-cancel-button/);
});

test("the Exit and Finish buttons share the same compact icon-button sizing rule", () => {
  const cssSource = readSource("../styles.css");
  assert.match(cssSource, /\.builder-finish-button, \.builder-exit-button \{ width: 32px; min-width: 32px; height: 32px; min-height: 32px; padding: 0; \}/);
});
