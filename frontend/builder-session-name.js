// Keep edits separate from the saved draft so that an older response cannot
// overwrite a correction or submit it to another athlete.
const edits = new Map();
const limit = 120;
const retryMessage = "Could not save this session name. Press Enter in the name field to retry.";

export function sessionNameIssue(value) {
  const length = [...String(value || "").trim()].length;
  return length > limit ? `Shorten the session name (${length}/${limit}).` : "";
}

function activeSessionForm(id) {
  return [...document.querySelectorAll('[data-builder-form="update-session"]')]
    .find(node => node.dataset.sessionId === id);
}

function showIssue(form, message) {
  const input = form.querySelector?.('[name="name"]');
  const error = form.querySelector?.("[data-session-name-error]");
  if (!input || !error) return;
  input.setAttribute("aria-invalid", String(Boolean(message)));
  error.textContent = message;
  if (message) error.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

export function checkSessionName(form, values = Object.fromEntries(new FormData(form))) {
  const id = form.dataset.sessionId;
  const message = sessionNameIssue(values.name);
  const previous = edits.get(id);
  const original = previous ? previous.original : form.querySelector?.('[name="name"]')?.defaultValue;
  // Typing and reverting before blur produces no change event.
  if (!message && values.name === original && !previous?.request && !previous?.failed) edits.delete(id);
  else edits.set(id, { values, message, original });
  showIssue(form, message);
  return !message;
}

export async function saveSessionFields(form, values, write) {
  const id = form.dataset.sessionId;
  const pending = edits.get(id);
  // Enter can submit the same form just before its blur/change event.
  if (pending?.request && Object.keys(values).length === Object.keys(pending.values).length
      && Object.keys(values).every(key => values[key] === pending.values[key])) return;
  if (!checkSessionName(form, values)) return;
  const edit = { values, message: "" };
  edits.set(id, edit);
  try {
    edit.request = write();
    const result = await edit.request;
    if (edits.get(id) === edit) edits.delete(id);
    return result;
  } catch (error) {
    if (edits.get(id) === edit) {
      edit.request = null;
      edit.failed = true;
      edit.message = retryMessage;
      const currentForm = form.isConnected === false ? activeSessionForm(id) : form;
      if (currentForm) showIssue(currentForm, edit.message);
    }
    throw error;
  }
}

export function sessionFormValues(session) {
  const edit = edits.get(session.id);
  return edit ? { ...session, ...edit.values, nameIssue: edit.message } : session;
}

export function pruneSessionNames(draft) {
  if (!edits.size) return;
  const present = new Set(draft?.blocks?.flatMap(block => block.sessions?.map(session => session.id) || []));
  for (const id of edits.keys()) if (!present.has(id)) edits.delete(id);
}

export function requireValidSessionNames() {
  for (const [id, edit] of edits) {
    if (edit.request) continue;
    const form = activeSessionForm(id);
    form?.querySelector('[name="name"]')?.focus();
    throw Object.assign(new Error(edit.message || "Press Enter in the session name to save the change."), { status: 400 });
  }
}

export function hasSessionNameEdits() { return edits.size > 0; }

export async function flushSessionNames() {
  // A second change can replace a pending request while we wait to leave.
  while (edits.size) {
    requireValidSessionNames();
    await Promise.allSettled([...edits.values()].map(edit => edit.request));
  }
}
