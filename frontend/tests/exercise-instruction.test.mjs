import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { instructionField, installInstructionTools, renderInstruction } from "../exercise-instruction.js";
import { renderExerciseItemHtml, renderExerciseDetailHtml } from "../exercise-view.js";

function editor(value) {
  const { window } = new JSDOM(`<form>${instructionField(value)}</form>`);
  const doc = window.document;
  installInstructionTools(doc);
  const input = doc.querySelector("textarea");
  const click = cmd => doc.querySelector(`[data-instruction-format="${cmd}"]`).click();
  return { input, click, doc, window };
}

test("plan cards and detail preserve empty lines, emphasis and pause color", () => {
  const item = { title: "AE1", description: "**10′** lagano\r\n[amber]1′30″ pauza[/amber]\n\n5′ hlađenje", reps: "10-9-8" };
  for (const html of [
    renderExerciseItemHtml(item, "i", "horizontal"),
    renderExerciseItemHtml(item, "i", "vertical"),
    renderExerciseDetailHtml({ item, itemId: "i", ids: ["i"] }),
  ]) {
    assert.match(html, /<strong>10′<\/strong> lagano<br><span class="instruction-amber">1′30″ pauza<\/span><br><br>5′ hlađenje/);
  }
  assert.match(renderExerciseItemHtml(item, "i", "vertical"), /instruction-wide/);
});

test("only balanced, supported marks are interpreted, raw HTML remains text", () => {
  const raw = '[blue]**<img src=x onerror=bad()>**[/blue]\n[other]test[/other]\n**incomplete';
  const doc = new JSDOM(renderInstruction(raw)).window.document;
  assert.equal(doc.querySelector("img"), null);
  assert.equal(doc.querySelector(".instruction-blue strong").textContent, "<img src=x onerror=bad()>");
  assert.match(doc.body.textContent, /\[other\]test\[\/other\]\*\*incomplete/);
  assert.equal(editor("</textarea><img src=x>").doc.querySelector("img"), null);
});

test("toolbar updates form data and preview, switches colors, clears formatting", () => {
  const { input, doc, click, window } = editor("Rad\nPauza");
  let changes = 0;
  doc.addEventListener("input", () => changes++);
  input.select();
  click("bold");
  click("blue");
  click("red");
  click("number");
  assert.equal(new window.FormData(input.form).get("description"), "1. [red]**Rad**[/red]\n2. [red]**Pauza**[/red]");
  assert.equal(doc.querySelectorAll(".instruction-preview .instruction-red strong").length, 2);
  click("clear");
  assert.equal(input.value, "Rad\nPauza");
  assert.equal(changes, 5);
});

test("Return continues numbered and bulleted lines, empty item exits list", () => {
  for (const [mode, first, second] of [["number", "1. ", "2. "], ["bullet", "• ", "• "]]) {
    const { input, click, window } = editor("Rad");
    click(mode);
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    assert.equal(input.value, first + "Rad\n" + second);
    input.dispatchEvent(new window.InputEvent("beforeinput", { inputType: "insertLineBreak", bubbles: true, cancelable: true }));
    assert.equal(input.value, first + "Rad\n");
  }
});

test("new library and custom exercises display formatting directly and submit text", () => {
  for (const field of ["instruction", "instructionEn", "custom"]) {
    const { window } = new JSDOM(`<form>${instructionField("**Rad**\n\n[amber]Pauza[/amber]", field)}</form>`);
    const doc = window.document;
    installInstructionTools(doc);
    const rich = doc.querySelector(".instruction-rich");
    assert.equal(rich.textContent, "RadPauza");
    assert.equal(rich.querySelector("strong").textContent, "Rad");
    assert.equal(doc.querySelector("textarea").hidden, true);
    rich.querySelector("strong").textContent = "Trčanje";
    rich.dispatchEvent(new window.Event("input", { bubbles: true }));
    assert.equal(doc.querySelector("textarea").value, "**Trčanje**\n\n[amber]Pauza[/amber]");
  }
});

test("add dialog keeps the default when untouched, supports an override or removal, and allows cancel", async () => {
  const { confirmExerciseInstruction } = await import("../exercise-instruction.js");
  const { window } = new JSDOM("<main></main>");
  const doc = window.document;
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.dispatchEvent(new window.Event("close")); };
  installInstructionTools(doc);
  const values = [];
  for (const change of [null, "cancel", "edit", "empty"]) {
    confirmExerciseInstruction(doc.querySelector("main"), "AE1", "1. **Rad**\n2. Pauza", value => values.push(value));
    const rich = doc.querySelector(".instruction-rich");
    assert.equal(rich.querySelectorAll("li").length, 2);
    if (change === "edit") rich.querySelector("strong").textContent = "Sprint";
    if (change === "empty") rich.replaceChildren();
    if (change) rich.dispatchEvent(new window.Event("input", { bubbles: true }));
    doc.querySelector(change === "cancel" ? "footer .plain-button" : "footer .primary-button").click();
    await Promise.resolve();
    assert.equal(doc.querySelector("dialog"), null);
  }
  assert.deepEqual(values, [undefined, "1. **Sprint**\n2. Pauza", ""]);
});
