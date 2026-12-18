import { bindRichInputs, formatRich, richLines } from "./instruction-rich.js";
import { escapeHtml } from "./utils.js";
import { autogrowRows } from "./textarea-autosize.js";

// Keep instructions as text through existing plan copies, translations and autosave.
// Only balanced marks on the same line can emit markup. Never accept user HTML.
const colors = ["teal", "blue", "amber", "red"];
const marker = /^(•|\d{1,5}\.) /;
function renderLine(line) {
  const pieces = line.split(/(\*\*|\[\/?(?:teal|blue|amber|red)\])/g);
  const stack = [];
  const html = pieces.map(escapeHtml);
  for (let i = 1; i < pieces.length; i += 2) {
    const token = pieces[i];
    const top = stack.at(-1);
    if (top && token === top.end) {
      stack.pop();
      if (i === top.index + 2 && !pieces[i - 1]) continue;
      html[top.index] = top.open;
      html[i] = top.close;
    } else if (token === "**") {
      stack.push({ index: i, end: token, open: "<strong>", close: "</strong>" });
    } else if (!token.startsWith("[/")) {
      const color = token.slice(1, -1);
      stack.push({ index: i, end: "[/" + color + "]", open: '<span class="instruction-' + color + '">', close: "</span>" });
    }
  }
  return html.join("");
}

export function renderInstruction(text) {
  return String(text ?? "").split(/\r\n?|\n/).map(renderLine).join("<br>");
}

function button(command, title, icon) {
  return `<button type="button" data-instruction-format="${command}" title="${title}" aria-label="${title}">${icon}</button>`;
}

export function instructionField(value = "", field = "description", compact = false) {
  const library = field === "instruction" || field === "instructionEn";
  const english = field === "instructionEn";
  const custom = field === "custom";
  const rich = library || custom || field === "addition";
  const attrs = library
    ? `class="builder-text-input" rows="3" ${english ? 'lang="en" ' : ""}data-exercise-editor-field="${field}"`
    : custom ? 'name="instruction" rows="3" data-autogrow placeholder="Coaching instruction"'
      : `name="description" rows="${autogrowRows(value)}" data-autogrow placeholder="Coaching instruction for this exercise"`;
  return `<div class="instruction-field">
    <div class="instruction-tools" role="group" aria-label="Format instruction">
      ${button("bold", "Bold (Ctrl+B)", "<strong>B</strong>")}
      ${button("number", "Numbered list", "1. ≡")}
      ${button("bullet", "Bullet list", "• ≡")}
      ${colors.map(color => button(color, "Text color - " + color, '<i class="instruction-' + color + '" aria-hidden="true"></i>')).join("")}
      ${button("clear", "Clear formatting", "T×")}
    </div>
    ${rich ? `<label class="instruction-label"><span>Instruction${english ? " (English)" : ""}</span><textarea ${attrs} hidden>${escapeHtml(value)}</textarea></label>
    <div class="instruction-rich" role="textbox" aria-label="Instruction${english ? " (English)" : ""}" aria-multiline="true" contenteditable="true" lang="${english ? "en" : "sr-Latn"}">${richLines(value, renderInstruction)}</div>` : `<label class="search-field"><span class="${compact ? "visually-hidden" : "instruction-label"}">Instruction${english ? " (English)" : ""}</span><textarea ${attrs}>${escapeHtml(value)}</textarea></label>
    <div class="instruction-preview" ${value ? "" : "hidden"}><small>Athlete preview</small><div class="instruction-text">${renderInstruction(value)}</div></div>`}
  </div>`;
}

function replace(input, start, end, text, from = 0, to = text.length) {
  input.focus({ preventScroll: true });
  input.setRangeText(text, start, end);
  input.setSelectionRange(start + from, start + to);
  input.dispatchEvent(new input.ownerDocument.defaultView.Event("input", { bubbles: true }));
}

function format(input, command) {
  let { selectionStart: start, selectionEnd: end, value } = input;
  const list = command === "number" || command === "bullet";
  if (list || (command === "clear" && start === end)) {
    start = value.slice(0, start).lastIndexOf("\n") + 1;
    const next = value.indexOf("\n", end > start ? end - 1 : end);
    end = next < 0 ? value.length : next;
  }
  const selected = value.slice(start, end);
  const lines = selected.split("\n");
  if (list) {
    const bullet = command === "bullet";
    const remove = lines.every(line => !line || (bullet ? /^• / : /^\d{1,5}\. /).test(line)) && Boolean(selected);
    let n = 0;
    const text = lines.map(line => {
      if (!line && lines.length > 1) return "";
      return (remove ? "" : bullet ? "• " : ++n + ". ") + line.replace(marker, "");
    }).join("\n");
    return replace(input, start, end, text, selected ? 0 : text.length);
  }
  if (command === "clear") {
    const plain = lines.map(line => line.replace(marker, "").replace(/\*\*|\[\/?(?:teal|blue|amber|red)\]/g, "")).join("\n");
    return replace(input, start, end, plain);
  }
  if (command !== "bold" && !colors.includes(command)) return;
  const open = command === "bold" ? "**" : "[" + command + "]";
  const close = command === "bold" ? "**" : "[/" + command + "]";
  if (value.slice(0, start).endsWith(open) && value.slice(end).startsWith(close)) {
    return replace(input, start - open.length, end + close.length, selected);
  }
  const text = lines.map(line => {
    if (!line && lines.length > 1) return "";
    const prefix = line.match(marker)?.[0] || "";
    const body = line.slice(prefix.length);
    if (body.length >= open.length + close.length && body.startsWith(open) && body.endsWith(close)) {
      return prefix + body.slice(open.length, -close.length);
    }
    const inner = command === "bold" ? body : body.replace(/\[\/?(?:teal|blue|amber|red)\]/g, "");
    return prefix + open + inner + close;
  }).join("\n");
  if (!selected) return replace(input, start, end, text, open.length, open.length);
  replace(input, start, end, text);
}

export function installInstructionTools(root) {
  bindRichInputs(root);
  root.addEventListener("mousedown", event => {
    if (event.target.closest?.("[data-instruction-format]")) event.preventDefault();
  });
  root.addEventListener("click", event => {
    const tool = event.target.closest?.("[data-instruction-format]");
    if (!tool) return;
    const field = tool.closest(".instruction-field");
    const editor = field.querySelector(".instruction-rich");
    if (editor) formatRich(editor, tool.dataset.instructionFormat);
    else format(field.querySelector("textarea"), tool.dataset.instructionFormat);
  });
  root.addEventListener("input", ({ target }) => {
    if (!target.matches?.(".instruction-field textarea")) return;
    const preview = target.closest(".instruction-field").querySelector(".instruction-preview");
    if (!preview) return;
    preview.hidden = !target.value;
    preview.querySelector(".instruction-text").innerHTML = renderInstruction(target.value);
  });
  // Mobile keyboards may only emit beforeinput for the Return key.
  root.addEventListener("beforeinput", event => {
    if (event.cancelable && event.inputType === "insertLineBreak" && !event.isComposing &&
        event.target.matches?.(".instruction-field textarea")) continueList(event);
  });
  root.addEventListener("keydown", event => {
    const input = event.target;
    if (!input.matches?.(".instruction-field textarea") || event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
      event.preventDefault();
      return format(input, "bold");
    }
    if (event.key === "Enter" && !event.shiftKey) continueList(event);
  });
}

function continueList(event) {
  const input = event.target;
  if (input.selectionStart !== input.selectionEnd) return;
  const pos = input.selectionStart;
  const line = input.value.slice(0, pos).split("\n").at(-1);
  const prefix = line.match(marker)?.[0];
  if (!prefix) return;
  event.preventDefault();
  if (line === prefix) return replace(input, pos - prefix.length, pos, "");
  const next = prefix === "• " ? prefix : (parseInt(prefix, 10) + 1) + ". ";
  replace(input, pos, pos, "\n" + next, 1 + next.length);
}

// Add with a plan-specific instruction. No request until the coach confirms.
export function confirmExerciseInstruction(panel, title, original, save) {
  const dialog = panel.ownerDocument.createElement("dialog");
  dialog.className = "instruction-dialog";
  dialog.setAttribute("aria-label", "Add exercise with instruction");
  dialog.innerHTML = `<h3>${escapeHtml(title)}</h3>
    <p class="muted">Changes apply to this exercise in this plan only.</p>
    ${instructionField(original, "addition")}
    <p role="alert" hidden></p>
    <footer><button type="button" class="plain-button">Cancel</button>
    <button type="button" class="primary-button">Add to section</button></footer>`;
  panel.append(dialog);
  const [cancel, add] = dialog.querySelectorAll("footer button");
  const error = dialog.querySelector("[role=alert]");
  const input = dialog.querySelector("textarea");
  const editor = dialog.querySelector(".instruction-rich");
  dialog.addEventListener("keydown", event => event.stopPropagation());
  dialog.addEventListener("cancel", event => { if (add.disabled) event.preventDefault(); });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  cancel.onclick = () => dialog.close();
  add.onclick = async () => {
    if (add.disabled) return;
    cancel.disabled = add.disabled = true;
    dialog.querySelector(".instruction-field").inert = true;
    error.hidden = true;
    try {
      await save(input.value === original.replace(/\r\n?/g, "\n") ? undefined : input.value);
      dialog.close();
    } catch (e) {
      cancel.disabled = add.disabled = false;
      dialog.querySelector(".instruction-field").inert = false;
      error.textContent = e.message || "Could not add exercise. Try again.";
      error.hidden = false;
    }
  };
  dialog.showModal();
  editor.focus();
}
