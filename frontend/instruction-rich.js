// The visible editor uses native editing and undo. Only text, line breaks,
// emphasis, our palette and list prefixes are sent through the form field.
const palette = { teal: "#09665a", blue: "#1e51ac", amber: "#905000", red: "#ae2636" };
const byColor = new Map();
for (const [name, hex] of Object.entries(palette)) {
  byColor.set(hex, name);
  byColor.set("rgb(" + hex.slice(1).match(/../g).map(n => parseInt(n, 16)).join(", ") + ")", name);
}

export function instructionValue(editor) {
  const lines = [""];
  const newline = () => lines.push("");
  const add = value => { lines[lines.length - 1] += value; };
  function walk(node, bold = false, color = "") {
    if (node.nodeType === 3) {
      const text = node.data.replaceAll("\u00a0", " ");
      if (!text) return;
      const emphasized = bold ? "**" + text + "**" : text;
      add(color ? "[" + color + "]" + emphasized + "[/" + color + "]" : emphasized);
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === "BR") {
      if (node.nextSibling) newline();
      return;
    }
    const block = /^(DIV|P|UL|OL|LI)$/.test(node.tagName);
    if (block && node.previousSibling) newline();
    if (node.tagName === "LI") {
      const list = node.parentElement;
      add(list.tagName === "OL" ? (list.start + Array.prototype.indexOf.call(list.children, node)) + ". " : "• ");
    }
    const ink = byColor.get(node.style.color || node.getAttribute("color")?.toLowerCase())
      || Object.keys(palette).find(c => node.classList.contains("instruction-" + c)) || color;
    const strong = node.style.fontWeight ? /^(bold|[6-9]00)$/.test(node.style.fontWeight) : bold || /^(B|STRONG)$/.test(node.tagName);
    for (const child of node.childNodes) walk(child, strong, ink);
  }
  for (const child of editor.childNodes) walk(child);
  return lines.join("\n");
}

export function richLines(value, render) {
  let list = "";
  let result = "";
  for (const line of String(value || "").split(/\r\n?|\n/)) {
    const prefix = line.match(/^(•|\d{1,5}\.) /)?.[0];
    const next = !prefix ? "" : prefix === "• " ? "ul" : "ol";
    if (list !== next) {
      if (list) result += "</" + list + ">";
      if (next) result += next === "ol" ? '<ol start="' + parseInt(prefix, 10) + '">' : "<ul>";
      list = next;
    }
    const tag = list ? "li" : "div";
    // Native removeFormat and foreColor operate on font colors, not CSS classes.
    const body = render(line.slice(prefix?.length || 0))
      .replace(/<span class="instruction-(teal|blue|amber|red)">/g, (_, name) => '<font color="' + palette[name] + '">')
      .replaceAll("</span>", "</font>");
    result += "<" + tag + ">" + (body || "<br>") + "</" + tag + ">";
  }
  return result + (list ? "</" + list + ">" : "");
}

export function formatRich(editor, command) {
  const doc = editor.ownerDocument;
  editor.focus({ preventScroll: true });
  // Native commands preserve the selection, composition and browser undo stack.
  if (Object.hasOwn(palette, command)) doc.execCommand("foreColor", false, palette[command]);
  else if (command === "number") doc.execCommand("insertOrderedList");
  else if (command === "bullet") doc.execCommand("insertUnorderedList");
  else if (command === "bold") doc.execCommand("bold");
  else if (command === "clear") {
    if (doc.queryCommandState("insertOrderedList")) doc.execCommand("insertOrderedList");
    if (doc.queryCommandState("insertUnorderedList")) doc.execCommand("insertUnorderedList");
    doc.execCommand("removeFormat");
  }
}

export function bindRichInputs(root) {
  const rich = target => target.closest?.(".instruction-rich");
  root.addEventListener("paste", event => {
    if (!rich(event.target)) return;
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain");
    if (text) event.target.ownerDocument.execCommand("insertText", false, text);
  });
  root.addEventListener("drop", event => {
    if (rich(event.target)) event.preventDefault();
  }, true);
  root.addEventListener("input", event => {
    const editor = rich(event.target);
    if (!editor) return;
    const input = editor.closest(".instruction-field").querySelector("textarea");
    input.value = instructionValue(editor);
    input.dispatchEvent(new input.ownerDocument.defaultView.Event("input", { bubbles: true }));
  });
}
