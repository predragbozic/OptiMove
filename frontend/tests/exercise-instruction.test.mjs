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
