import { eventEndFromDuration, moveEventWallTimes, validEventZone } from "./event-timezone.js";
import { CENTRAL_CALENDAR_EVENT_EXPECTS, centralCalendarTeamLabel } from "./central-calendar-data.js";
import {
  applyCentralCalendarTeamPlace,
  buildCentralCalendarValuesRequest,
  centralCalendarDetailsRequest,
  centralCalendarTypeChangedDetails,
  initCentralCalendarCreateDetails,
  initCentralCalendarEditDetails,
  renderCentralCalendarDetailsFieldHtml,
  renderCentralCalendarPlaceFieldHtml,
  renderCentralCalendarValuesFieldsHtml,
  setCentralCalendarPlaceText,
} from "./central-calendar-event-details.js";
import {
  CC_ONE_DAY,
  CC_QUESTION_KINDS,
  CC_QUESTION_PROMPTS,
  CC_QUESTION_WORDS,
  CC_WINDOW_KINDS,
  CC_WINDOW_LABELS,
  ccAddDays,
  ccApplyTypeQuestions,
  ccNewFormQuestions,
  ccQuestionEventOf,
  ccQuestionWindowRange,
  ccQuestionsClosingEarly,
  ccQuestionsRequest,
  ccShortDay,
  ccWindowWords,
} from "./central-calendar-questions.js";
import { CENTRAL_CALENDAR_EVENT_KIND_LABELS } from "./central-calendar-view.js";
import { escapeAttr, escapeHtml } from "./utils.js";

// Central calendar (K2a-2) - the event form: its state, its checks, the
// request body and its template (docs/ai/central-calendar-k2a-2-plan.md
// section 4). Four modes share one object in state.centralCalendar.form:
// "create", "edit" (opened from GET /api/calendar/events/:id), "cancel"
// (the confirmation that names the event) and, since K2b-1d, "values" (Enter
// details, central-calendar-event-details.js). The place and the details of
// create and edit live in that module too. Nothing here talks to the server;
// central-calendar-actions.js sends `buildCentralCalendarEventRequest`'s body
// and keeps the outcome on the same object (busy, unconfirmed, checkNote).

export const CENTRAL_CALENDAR_EVENT_LIMITS = Object.freeze({ title: 120, location: 120, notes: 2000, reason: 500, targets: 200, spanDays: 366 });
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// The roster rows a search shows at once; the rest are reached by typing.
const ATHLETE_ROWS = 60;

export const CENTRAL_CALENDAR_EXPECT_LABELS = Object.freeze({
  rpe: "Athletes' RPE",
  device_data: "GPS / device data",
  test_result: "A test result (a wellness check-in counts as a test)",
});
// The same words inside a sentence ("Collects: athletes' RPE, a test result.").
export const CENTRAL_CALENDAR_EXPECT_SHORT = Object.freeze({ rpe: "athletes' RPE", device_data: "GPS / device data", test_result: "a test result" });
// Why the type of an edited event cannot be changed here (the form's hint).
const TYPE_HINTS = Object.freeze({
  support: "The type is changed in the event's own workspace.",
  not_offered: "This type is no longer offered here, so the event keeps it.",
  types_failed: "The event types could not be read. Close and open Edit again to change the type.",
});

function blankDraft() {
  // K2b-1d: `placeChoice` is a library place's id, "other" (the one-off text
  // in `location`) or "" (none); `fieldIds` the details in order; `values`
  // the "values" mode's inputs by detail.
  return { eventTypeId: "", title: "", day: "", endDay: "", startTime: "", endTime: "", timezone: "", timezoneMode: "", duration: "", location: "", placeChoice: "", fieldIds: [], values: {}, notes: "", expects: [], targets: [], reason: "" };
}

function baseForm(mode, extra = {}) {
  return {
    mode,
    // The item the form came from (edit, cancel), so closing it returns to
    // that item's panel; "" for a new event.
    key: "", date: "", eventId: "", eventTitle: "",
    loading: false, loadError: "",
    // Whose event this is: { scope: "club" | "team" | "user", id, name }.
    owner: null,
    readOnlyType: false, readOnlyTargets: false,
    draft: blankDraft(), original: null, revision: 0,
    expectsTouched: false, titleAuto: true,
    placeTouched: false, placeFromTeam: false, timezoneTouched: false, fieldsTouched: false, addFieldId: "", eventPlace: null, eventFields: [], fields: [],
    athleteQuery: "", athletesOpen: false,
    errors: {}, error: "",
    busy: false, unconfirmed: false, checkNote: "", requestKey: "", sentBody: null, dirty: false,
    // K2b-2a-2b: Ask athletes (central-calendar-questions.js); null while the
    // section is not shown (the club's switch off, or an edit whose questions
    // could not be read) - then `questions` is never sent.
    questions: null, rpeFromSessions: false, questionsNote: "",
    ...extra,
  };
}

const targetKey = (target) => `${target.kind}:${String(target.id).toLowerCase()}`;
const sameSet = (a, b) => a.length === b.length && a.every((value) => b.includes(value));

// The type's defaults and label (D19): pre-ticked, editable per event; on a
// new event its default details too, until the coach touched the list.
export function applyCentralCalendarEventType(form, type, catalog = null) {
  if (!type || form.draft.eventTypeId === type.id) return false;
  form.draft.eventTypeId = type.id;
  if (!form.expectsTouched) form.draft.expects = CENTRAL_CALENDAR_EVENT_EXPECTS.filter((expect) => (type.defaultExpects || []).includes(expect));
  if (form.titleAuto) form.draft.title = type.label || "";
  if (catalog) centralCalendarTypeChangedDetails(form, type, catalog);
  ccApplyTypeQuestions(form.questions, type);
  return true;
}

function defaultEventType(types, catalog) {
  return types?.find(type => type.id === catalog?.defaultTypeId) || types?.[0];
}

// A new event in the active workspace, on `day`: the effective type preselected,
// a team workspace's own team (or the club's teams the Groups chips chose)
// as the first target.
export function newCentralCalendarCreateForm({ day, owner, types, targets = [], catalog = null }) {
  const form = baseForm("create", { owner, loading: !types });
  form.draft.day = day;
  form.draft.targets = targets.map((target) => ({ ...target }));
  const type = defaultEventType(types, catalog);
  if (catalog?.questionsEnabled) form.questions = ccNewFormQuestions(type);
  if (type) applyCentralCalendarEventType(form, type);
  if (types && catalog) initCentralCalendarCreateDetails(form, type, catalog);
  return form;
}

// The types arrived after the form opened: the first is preselected unless
// the coach chose one meanwhile (the select is not drawn before they arrive),
// and its default details and the team's default place with it.
export function centralCalendarFormTypesLoaded(form, types, catalog = null) {
  form.loading = false;
  if (form.mode === "create" && catalog?.questionsEnabled && !form.questions) {
    form.questions = ccNewFormQuestions(types?.find(type => type.id === form.draft.eventTypeId) || defaultEventType(types, catalog));
  }
  if (form.mode === "create" && !form.draft.eventTypeId) applyCentralCalendarEventType(form, defaultEventType(types, catalog));
  if (form.mode === "create" && catalog) initCentralCalendarCreateDetails(form, (types || []).find((type) => type.id === form.draft.eventTypeId), catalog);
}

// Edit, while GET /api/calendar/events/:id is read: the card it came from.
export function newCentralCalendarEditForm(item) {
  return baseForm("edit", {
    key: item.key, date: item.date, eventId: item.eventId || item.links?.eventId || "", eventTitle: item.title || "", loading: true,
  });
}

// Edit: the event as GET /api/calendar/events/:id gives it to a manager.
// `names` resolves the owner's name from what the screen holds (the
// workspace's label, the answer's teams[]); a target's own name is the
// fallback.
// `typesFailed`: the types could not be read - the type stays as it is, and
// the hint says so (never that it belongs to another workspace).
export function centralCalendarEditFormFromEvent(form, event, { types, readOnly = false, typesFailed = false, names = {} } = {}) {
  const draft = {
    eventTypeId: event.eventTypeId || "",
    title: event.title || "",
    day: event.day || "",
    endDay: event.endDay || "",
    startTime: event.startTime || "",
    endTime: event.endTime || "",
    timezone: event.timezone || "",
    location: event.location || "",
    notes: event.notes || "",
    expects: CENTRAL_CALENDAR_EVENT_EXPECTS.filter((expect) => (event.expects || []).includes(expect)),
    targets: (event.targets || []).map((target) => ({ kind: target.kind, id: String(target.id), name: target.name || "" })),
    reason: "",
  };
  form.loading = false;
  form.loadError = "";
  form.eventId = event.id;
  form.eventTitle = event.title || "";
  form.revision = event.revision;
  form.draft = { ...blankDraft(), ...draft };
  initCentralCalendarEditDetails(form, event);
  form.timezoneTouched = false;
  // UTC is also the API placeholder for a date-only event. Ask for a zone when it gets a start.
  if (!draft.startTime && draft.timezone === "UTC" && !event.place?.timezone) form.draft.timezone = "";
  form.original = { ...form.draft, targets: form.draft.targets.map((target) => ({ ...target })), expects: [...form.draft.expects], fieldIds: [...form.draft.fieldIds] };
  form.expectsTouched = true;
  form.titleAuto = false;
  form.owner = ownerOfEvent(event, names);
  form.readOnlyTargets = readOnly;
  // A type the workspace still offers can be changed here; an event without a
  // type (a moved team's, D41) starts at "Choose a type" and keeps the
  // stored one unless a type is chosen (section 17).
  const untyped = !draft.eventTypeId;
  const offered = untyped || (types || []).some((type) => type.id === draft.eventTypeId);
  form.readOnlyType = readOnly || typesFailed || !offered;
  form.typeHint = readOnly ? "support" : typesFailed ? "types_failed" : offered ? "" : "not_offered";
  form.eventTypeLabel = event.eventTypeLabel || CENTRAL_CALENDAR_EVENT_KIND_LABELS[event.eventKind] || "Event";
  return form;
}

function ownerOfEvent(event, names) {
  const named = (kind, id) => (event.targets || []).find((target) => target.kind === kind && String(target.id) === String(id))?.name || "";
  if (event.ownerScope === "club") return { scope: "club", id: String(event.ownerClubId), name: names.club?.(String(event.ownerClubId)) || named("club", event.ownerClubId) };
  if (event.ownerScope === "team") return { scope: "team", id: String(event.ownerTeamId), name: names.team?.(String(event.ownerTeamId)) || named("team", event.ownerTeamId) };
  return { scope: "user", id: String(event.ownerUserId || ""), name: "" };
}

// The cancel confirmation, from the event's card (its id, title, day and
// revision are on the card; nothing is read first).
export function newCentralCalendarCancelForm(item) {
  const form = baseForm("cancel", {
    key: item.key, date: item.date, eventId: item.eventId || item.links?.eventId || "",
    eventTitle: item.title || "", revision: item.revision,
  });
  form.span = item.span || null;
  return form;
}

// "Check the earlier result" (the independent review of PR #306, HIGH-1): a
// write the coach left while its result was not known, opened again from New
// event, the event's Edit / Cancel or the screen's line. It holds the request
// exactly as it was sent - the same body and key - and nothing to edit; Check
// result sends it again, never by itself.
export function newCentralCalendarPendingForm(entry) {
  const form = baseForm(entry.mode, {
    pending: true, unconfirmed: true,
    key: entry.key || "", date: entry.date || "", eventId: entry.eventId || "", eventTitle: entry.eventTitle || "",
    revision: entry.revision, requestKey: entry.requestKey, sentBody: entry.sentBody,
  });
  form.span = entry.span || null;
  form.draft.title = entry.mode === "create" ? String(entry.sentBody?.title ?? "") : "";
  form.draft.day = entry.mode === "create" ? String(entry.sentBody?.day ?? "") : "";
  return form;
}

// ---------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------
function oneLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}
function multiLine(value) {
  return String(value ?? "").replace(/\r\n?/g, "\n").trim();
}
function lengthError(value, max, { required = false, requiredText = "Required." } = {}) {
  if (!value) return required ? requiredText : "";
  return value.length > max ? `At most ${max} characters.` : "";
}
function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

// The body of the form (without its requestKey, added when it is sent) and
// its field errors; `body` is null while a field is wrong, `unchanged` when
// an edit changes nothing.
export function buildCentralCalendarEventRequest(form) {
  const errors = {};
  if (form.mode === "cancel") {
    const reason = multiLine(form.draft.reason);
    const message = lengthError(reason, CENTRAL_CALENDAR_EVENT_LIMITS.reason);
    if (message) errors.reason = message;
    const body = { expectedRevision: form.revision, ...(reason ? { reason } : {}) };
    return { errors, body: Object.keys(errors).length ? null : body, unchanged: false };
  }
  if (form.mode === "values") return buildCentralCalendarValuesRequest(form);
  const d = form.draft;
  const title = oneLine(d.title);
  const notes = multiLine(d.notes);
  let { day, endDay, startTime, endTime } = d;
  // The API requires a non-null zone even for a calendar date with no clock.
  const zone = d.timezone.trim() || (startTime ? "" : "UTC");
  const originalZone = form.original?.timezone;
  const zoneChanged = form.mode === "edit" && originalZone && zone !== originalZone;
  if (!validEventZone(zone)) errors.timezone = "Enter a valid time zone, e.g. Asia/Jakarta.";
  else if (zoneChanged && startTime && form.original.startTime) {
    if (!["instant", "wall"].includes(d.timezoneMode)) errors.timezoneMode = "Choose how to handle the time-zone change.";
    if (d.timezoneMode === "instant") {
      const shifted = moveEventWallTimes(d, originalZone, zone);
      if (shifted) ({ day, endDay, startTime, endTime } = shifted);
      else errors.timezone = "The original time could not be converted.";
    }
  }
  if (d.duration && !errors.timezone) {
    const finish = eventEndFromDuration(day, startTime, zone, Number(d.duration));
    if (!finish) errors.duration = "Enter a start and a duration from 1 to 1440 minutes.";
    else { endTime = finish.time; endDay = finish.day === day ? "" : finish.day; }
  }
  if (!d.eventTypeId && form.mode === "create") errors.eventTypeId = "Choose a type.";
  const titleError = lengthError(title, CENTRAL_CALENDAR_EVENT_LIMITS.title, { required: true, requiredText: "Give the event a title." });
  if (titleError) errors.title = titleError;
  if (!ISO_DATE.test(day)) errors.day = "Choose the day.";
  if (endDay && !ISO_DATE.test(endDay)) errors.endDay = "Choose a valid day, or leave it empty.";
  else if (endDay && ISO_DATE.test(day) && endDay < day) errors.endDay = "The last day cannot be before the first.";
  else if (endDay && ISO_DATE.test(day) && daysBetween(day, endDay) > CENTRAL_CALENDAR_EVENT_LIMITS.spanDays) errors.endDay = `An event spans at most ${CENTRAL_CALENDAR_EVENT_LIMITS.spanDays} days.`;
  if (startTime && !TIME.test(startTime)) errors.startTime = "Use a time like 17:30.";
  if (endTime && !TIME.test(endTime)) errors.endTime = "Use a time like 19:00.";
  else if (endTime && !startTime) errors.endTime = "An end time needs a start time.";
  else if (endTime && startTime && (!endDay || endDay === day) && endTime <= startTime) errors.endTime = "The end must be after the start.";
  const details = centralCalendarDetailsRequest(form, { max: CENTRAL_CALENDAR_EVENT_LIMITS.location });
  Object.assign(errors, details.errors);
  const notesError = lengthError(notes, CENTRAL_CALENDAR_EVENT_LIMITS.notes);
  if (notesError) errors.notes = notesError;
  if (!form.readOnlyTargets) {
    if (!d.targets.length) errors.targets = "Choose at least one group or athlete.";
    else if (d.targets.length > CENTRAL_CALENDAR_EVENT_LIMITS.targets) errors.targets = `At most ${CENTRAL_CALENDAR_EVENT_LIMITS.targets} targets.`;
  }
  const expects = CENTRAL_CALENDAR_EVENT_EXPECTS.filter((expect) => d.expects.includes(expect));
  const targets = d.targets.map((target) => ({ kind: target.kind, id: target.id }));
  const asked = ccQuestionsRequest(form.questions, ccQuestionEventOf(d), { create: form.mode === "create" });
  Object.assign(errors, asked.errors);
  if (Object.keys(errors).length) return { errors, body: null, unchanged: false };

  if (form.mode === "create") {
    const body = { eventTypeId: d.eventTypeId, title, day, timezone: zone, expects, targets };
    if (endDay && endDay !== day) body.endDay = endDay;
    if (startTime) body.startTime = startTime;
    if (endTime) body.endTime = endTime;
    Object.assign(body, details.create);
    if (notes) body.notes = notes;
    Object.assign(body, asked.part);
    return { errors, body, unchanged: false };
  }

  // Edit: only what changed; an emptied optional field is sent as null.
  const o = form.original;
  const body = { expectedRevision: form.revision };
  const orNull = (value) => value || null;
  if (!form.readOnlyType && d.eventTypeId && d.eventTypeId !== o.eventTypeId) body.eventTypeId = d.eventTypeId;
  if (title !== oneLine(o.title)) body.title = title;
  if (day !== o.day) body.day = day;
  if (zone !== (o.timezone || "UTC") || (!o.timezone && d.timezone.trim())) body.timezone = zone;
  const nextEnd = endDay && endDay !== day ? endDay : "";
  const prevEnd = o.endDay && o.endDay !== o.day ? o.endDay : "";
  if (nextEnd !== prevEnd || (o.endDay && !prevEnd && day !== o.day)) body.endDay = orNull(nextEnd);
  if (startTime !== o.startTime) body.startTime = orNull(startTime);
  if (endTime !== o.endTime) body.endTime = orNull(endTime);
  Object.assign(body, details.edit);
  if (notes !== multiLine(o.notes)) body.notes = orNull(notes);
  if (!sameSet(expects, o.expects)) body.expects = expects;
  if (!form.readOnlyTargets && !sameSet(d.targets.map(targetKey), o.targets.map(targetKey))) body.targets = targets;
  Object.assign(body, asked.part);
  const unchanged = Object.keys(body).length === 1;
  // An answered question unticked closes early: asked once, inline, before
  // the save is sent (GO decision 5).
  const closing = ccQuestionsClosingEarly(form.questions);
  const confirmClose = !unchanged && closing.length > 0 && !form.questions.confirmClose ? closing : null;
  return { errors, body: unchanged ? null : body, unchanged, confirmClose };
}

// ---------------------------------------------------------------------------
// K2b-2a-2b: Ask athletes - the section's input
// ---------------------------------------------------------------------------
export function setCentralCalendarQuestionOn(form, kind, on) {
  const q = form.questions;
  if (!q || !CC_QUESTION_KINDS.includes(kind)) return false;
  if (kind === "rpe" && form.rpeFromSessions && on) return false;
  // An answered question stays as it is unless it is unticked.
  const p = q.picks[kind];
  if (p.on === on) return false;
  p.on = on;
  q.touched = true;
  q.confirmClose = false;
  q.askClose = false;
  form.dirty = true;
  return true;
}

export function setCentralCalendarQuestionWindow(form, kind, part, value) {
  const q = form.questions;
  if (!q || !CC_QUESTION_KINDS.includes(kind)) return false;
  if ((q.answered[kind] || 0) > 0 && q.base?.[kind]?.on) return false;
  const w = q.picks[kind].window;
  if (part === "kind") {
    if (!CC_WINDOW_KINDS.includes(value) || w.kind === value) return false;
    w.kind = value;
    if (value === "custom" && !w.date) {
      const range = ccQuestionWindowRange(ccQuestionEventOf(form.draft), { kind: "after_event" });
      w.date = range.date || form.draft.day;
      w.from = w.from || "09:00";
      w.to = w.to || "11:00";
    }
  } else if (["date", "from", "to"].includes(part)) {
    if (w[part] === value) return false;
    w[part] = value;
  } else return false;
  q.touched = true;
  form.dirty = true;
  if (form.errors?.[`question:${kind}`]) {
    form.errors = { ...form.errors };
    delete form.errors[`question:${kind}`];
  }
  return part === "kind";
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
// A field's new value; true when the form must be drawn again (a choice that
// changes other fields or counts), false when the input already shows it.
export function setCentralCalendarFormField(form, field, value, { types, catalog = null } = {}) {
  if (!(field in form.draft) || ["targets", "expects", "fieldIds", "values", "placeChoice"].includes(field)) return false;
  if (form.draft[field] === value) return false;
  form.dirty = true;
  if (field === "eventTypeId") {
    const type = (types || []).find((entry) => entry.id === value);
    if (type) return applyCentralCalendarEventType(form, type, catalog);
    form.draft.eventTypeId = value;
    return true;
  }
  if (field === "title") form.titleAuto = false;
  if (field === "location") {
    const previousZone = form.draft.timezone;
    setCentralCalendarPlaceText(form, value);
    return previousZone !== form.draft.timezone;
  }
  form.draft[field] = value;
  if (field === "timezone") {
    form.timezoneTouched = Boolean(value.trim());
    form.draft.timezoneMode = "";
    delete form.errors.timezone;
    delete form.errors.timezoneMode;
    return true;
  }
  if (field === "timezoneMode") { delete form.errors.timezoneMode; return true; }
  if (["day", "startTime", "endDay", "endTime", "duration"].includes(field)) {
    form.draft.timezoneMode = "";
    delete form.errors.timezoneMode;
    return Boolean(form.original?.startTime && form.original.timezone !== form.draft.timezone.trim());
  }
  return false;
}

export function setCentralCalendarFormExpect(form, expect, checked) {
  if (!CENTRAL_CALENDAR_EVENT_EXPECTS.includes(expect)) return false;
  const has = form.draft.expects.includes(expect);
  if (has === checked) return false;
  form.draft.expects = checked ? CENTRAL_CALENDAR_EVENT_EXPECTS.filter((e) => e === expect || form.draft.expects.includes(e)) : form.draft.expects.filter((e) => e !== expect);
  form.expectsTouched = true;
  form.dirty = true;
  return true;
}

export function setCentralCalendarFormTarget(form, target, checked, { catalog = null } = {}) {
  if (form.readOnlyTargets || !target?.id || !["athlete", "team", "club"].includes(target.kind)) return false;
  const key = targetKey(target);
  const index = form.draft.targets.findIndex((entry) => targetKey(entry) === key);
  if ((index >= 0) === checked) return false;
  if (checked) form.draft.targets.push({ kind: target.kind, id: String(target.id), name: target.name || "" });
  else form.draft.targets.splice(index, 1);
  form.dirty = true;
  // A club event for exactly one team starts at that team's default place.
  if (catalog) applyCentralCalendarTeamPlace(form, catalog);
  return true;
}

// ---------------------------------------------------------------------------
// The template
// ---------------------------------------------------------------------------
function fieldId(name) {
  return `ccEvent-${name}`;
}

function errorHtml(form, name) {
  const message = form.errors?.[name];
  return message ? `<span class="cc-field-error" id="${fieldId(name)}-error">${escapeHtml(message)}</span>` : "";
}

function invalidAttrs(form, name) {
  return form.errors?.[name] ? ` aria-invalid="true" aria-describedby="${fieldId(name)}-error"` : "";
}

function textFieldHtml(form, name, label, { type = "text", max = 0, hint = "", required = false, autocomplete = "off" } = {}) {
  const value = form.draft[name] ?? "";
  return `<label class="cc-field" for="${fieldId(name)}">
      <span class="cc-field-label">${escapeHtml(label)}${required ? "" : ` <span class="cc-field-optional">(optional)</span>`}</span>
      <input id="${fieldId(name)}" type="${type}" name="${name}" value="${escapeAttr(value)}" data-cc-event-field="${name}" data-cc-focus="field:${name}"${max ? ` maxlength="${max}"` : ""} autocomplete="${autocomplete}"${invalidAttrs(form, name)}>
      ${hint ? `<span class="cc-field-hint">${escapeHtml(hint)}</span>` : ""}
      ${errorHtml(form, name)}
    </label>`;
}

function eventZoneConfirmationHtml(form) {
  const { draft, original } = form;
  const zone = draft.timezone.trim();
  if (!original?.timezone || !original.startTime || !draft.startTime || zone === original.timezone || !validEventZone(zone)) return "";
  const converted = moveEventWallTimes(draft, original.timezone, zone);
  const current = [original.day, original.startTime, original.timezone].join(" · ");
  const sameInstant = converted ? [converted.day, converted.startTime, zone].join(" · ") : "";
  const sameClock = [draft.day, draft.startTime, zone].join(" · ");
  return `<label class="cc-field" for="${fieldId("timezoneMode")}"><span class="cc-field-label">Confirm time zone change</span>
    <span class="cc-field-hint">Before: ${escapeHtml(current)}</span>
    <select id="${fieldId("timezoneMode")}" data-cc-event-field="timezoneMode" data-cc-focus="field:timezoneMode"${invalidAttrs(form, "timezoneMode")}>
      <option value="">Choose how to keep the time</option>
      <option value="instant"${draft.timezoneMode === "instant" ? " selected" : ""}>Same instant · ${escapeHtml(sameInstant)}</option>
      <option value="wall"${draft.timezoneMode === "wall" ? " selected" : ""}>Same local clock · ${escapeHtml(sameClock)}</option>
    </select>${errorHtml(form, "timezoneMode")}</label>`;
}

function checkHtml({ checked, attrs, label, focus, note = "" }) {
  return `<label class="cc-check"><input type="checkbox"${checked ? " checked" : ""} ${attrs} data-cc-focus="${escapeAttr(focus)}"><span class="cc-check-label">${escapeHtml(label)}${note ? ` <span class="cc-check-note">${escapeHtml(note)}</span>` : ""}</span></label>`;
}

function typeFieldHtml(form, types) {
  if (form.readOnlyType) {
    const hint = TYPE_HINTS[form.typeHint] || "";
    return `<div class="cc-field"><span class="cc-field-label">Type</span><p class="cc-field-static">${escapeHtml(form.eventTypeLabel || "Event")}</p>${hint ? `<span class="cc-field-hint">${escapeHtml(hint)}</span>` : ""}</div>`;
  }
  return `<label class="cc-field" for="${fieldId("eventTypeId")}">
      <span class="cc-field-label">Type</span>
      <select id="${fieldId("eventTypeId")}" name="eventTypeId" data-cc-event-field="eventTypeId" data-cc-focus="field:eventTypeId"${invalidAttrs(form, "eventTypeId")}>
        ${form.draft.eventTypeId ? "" : `<option value="" selected>Choose a type</option>`}
        ${(types || []).map((type) => `<option value="${escapeAttr(type.id)}"${type.id === form.draft.eventTypeId ? " selected" : ""}>${escapeHtml(type.label)}</option>`).join("")}
      </select>
      ${errorHtml(form, "eventTypeId")}
    </label>`;
}

// What the event collects (D19): the type's defaults pre-ticked. Ticking a
// box asks nobody - it marks what is still missing after the event (the K2a
// plan's 3.2: the channels come from what is attached, K2a-1b).
function expectsHtml(form, types) {
  const type = (types || []).find((entry) => entry.id === form.draft.eventTypeId);
  const defaults = type ? CENTRAL_CALENDAR_EVENT_EXPECTS.filter((expect) => (type.defaultExpects || []).includes(expect)) : [];
  const fromType = type && sameSet(defaults, form.draft.expects)
    ? `As for every ${type.label} event; change it for this event only.`
    : type ? `Changed for this event (a ${type.label} event usually collects ${defaults.length ? defaults.map((e) => CENTRAL_CALENDAR_EXPECT_SHORT[e]).join(", ") : "nothing"}).` : "";
  return `<fieldset class="cc-fieldset"${form.errors?.expects ? ` aria-describedby="${fieldId("expects")}-error"` : ""}>
      <legend>Collected after it</legend>
      <span class="cc-field-hint">Ticking a box does not ask anyone: it marks what is still missing after the event. Ask for RPE or a test the usual way.</span>
      ${CENTRAL_CALENDAR_EVENT_EXPECTS.map((expect) => checkHtml({
        checked: form.draft.expects.includes(expect), attrs: `data-cc-event-expect="${expect}"`, label: CENTRAL_CALENDAR_EXPECT_LABELS[expect], focus: `expect:${expect}`,
        note: expect === "device_data" ? "(linking an imported activity to an event comes later; until then a past event shows Awaiting device data)" : "",
      })).join("")}
      <span class="cc-field-hint">${escapeHtml(fromType || "Nothing ticked: nothing is waited for after this event.")}</span>
      ${errorHtml(form, "expects")}
    </fieldset>`;
}

// K2b-2a-2b (contract section 3): Ask athletes - a box per question, and for
// a ticked one When to ask (After the event, Next morning, Custom inside one
// day). An answered question shows locked; unticking it closes it early.
function questionsHtml(form, today) {
  const q = form.questions;
  if (!q) return form.questionsNote ? `<p class="cc-field-hint cc-questions-note">${escapeHtml(form.questionsNote)}</p>` : "";
  const ev = ccQuestionEventOf(form.draft);
  const rows = CC_QUESTION_KINDS.map((kind) => {
    const p = q.picks[kind];
    const answered = (q.answered[kind] || 0) > 0 && q.base?.[kind]?.on;
    const blocked = kind === "rpe" && form.rpeFromSessions && !p.on;
    const box = `<label class="cc-check cc-question-check"><input type="checkbox"${p.on ? " checked" : ""}${blocked ? " disabled" : ""} data-cc-question-on="${kind}" data-cc-focus="question:${kind}"><span class="cc-check-label"><strong>${CC_QUESTION_WORDS[kind]}</strong> — ${escapeHtml(CC_QUESTION_PROMPTS[kind])}</span></label>`;
    if (blocked) return `<div class="cc-question">${box}<span class="cc-field-hint">RPE comes from the linked trainings.</span></div>`;
    if (!p.on) {
      const closing = answered ? `<span class="cc-field-hint">Removing it stops new answers; the answers given stay.</span>` : "";
      return `<div class="cc-question">${box}${closing}</div>`;
    }
    if (answered) {
      return `<div class="cc-question">${box}<span class="cc-field-hint">${escapeHtml(windowLine(p.window, ev, today))} · Athletes have already answered, so this question can't change here.</span></div>`;
    }
    const error = form.errors?.[`question:${kind}`];
    const name = `ccQuestionWindow-${kind}`;
    const choices = CC_WINDOW_KINDS.map((wk) => {
      const range = wk === "custom" ? null : ccQuestionWindowRange(ev, { kind: wk });
      const quiet = wk === "custom" ? "" : range?.error ? "Doesn't fit this event" : ccWindowWords(range, { today });
      return `<label class="cc-question-choice"><input type="radio" name="${name}" value="${wk}"${p.window.kind === wk ? " checked" : ""} data-cc-question-window="${kind}" data-cc-focus="question-window:${kind}:${wk}"><span>${escapeHtml(CC_WINDOW_LABELS[wk])}${quiet ? ` <span class="cc-check-note">${escapeHtml(quiet)}</span>` : ""}</span></label>`;
    }).join("");
    const last = ev.endDay && ev.endDay >= ev.day ? ev.endDay : ev.day;
    const custom = p.window.kind === "custom"
      ? `<div class="cc-question-custom">
          <label class="cc-field" for="ccQuestion-${kind}-date"><span class="cc-field-label">Day</span><input id="ccQuestion-${kind}-date" type="date" value="${escapeAttr(p.window.date)}"${ev.day ? ` min="${escapeAttr(ev.day)}" max="${escapeAttr(ccAddDays(last, 1))}"` : ""} data-cc-question-part="date" data-cc-question-kind="${kind}" data-cc-focus="question-date:${kind}"></label>
          <label class="cc-field" for="ccQuestion-${kind}-from"><span class="cc-field-label">From</span><input id="ccQuestion-${kind}-from" type="time" value="${escapeAttr(p.window.from)}" data-cc-question-part="from" data-cc-question-kind="${kind}" data-cc-focus="question-from:${kind}"></label>
          <label class="cc-field" for="ccQuestion-${kind}-to"><span class="cc-field-label">To</span><input id="ccQuestion-${kind}-to" type="time" value="${escapeAttr(p.window.to)}" data-cc-question-part="to" data-cc-question-kind="${kind}" data-cc-focus="question-to:${kind}"></label>
          <span class="cc-field-hint">${escapeHtml(CC_ONE_DAY)}</span>
        </div>`
      : "";
    return `<div class="cc-question">${box}
        <fieldset class="cc-question-when"${error ? ` aria-describedby="ccQuestion-${kind}-error"` : ""}>
          <legend>When to ask</legend>
          ${choices}
          ${custom}
          ${error ? `<span class="cc-field-error" id="ccQuestion-${kind}-error">${escapeHtml(error)}</span>` : ""}
        </fieldset>
      </div>`;
  });
  const closing = ccQuestionsClosingEarly(q);
  const confirm = q.askClose
    ? `<div class="cc-inline-confirm" role="group" aria-labelledby="ccQuestionsCloseText">
        <p id="ccQuestionsCloseText">${escapeHtml(closeQuestionText(closing, q))}</p>
        <div class="cc-form-actions">
          <button type="button" class="plain-button cc-primary" data-action="central-calendar-event-questions-close-confirm">${closing.length > 1 ? "Stop questions and save" : "Stop question and save"}</button>
          <button type="button" class="plain-button" data-action="central-calendar-event-questions-close-cancel">Keep it</button>
        </div>
      </div>`
    : "";
  return `<fieldset class="cc-fieldset cc-questions">
      <legend>Ask athletes</legend>
      ${rows.join("")}
      ${confirm}
    </fieldset>`;
}

function windowLine(window, ev, today) {
  const range = window.kind === "custom" ? { date: window.date, from: window.from, to: window.to } : ccQuestionWindowRange(ev, window);
  if (window.kind === "custom") return `${ccShortDay(window.date)}, ${window.from}–${window.to}`;
  return `${CC_WINDOW_LABELS[window.kind]}, ${ccWindowWords(range, { today })}`;
}

function closeQuestionText(kinds, q) {
  if (kinds.length === 1) {
    const n = q.answered[kinds[0]] || 0;
    return `Stop the ${CC_QUESTION_WORDS[kinds[0]]} question? ${n} ${n === 1 ? "answer is" : "answers are"} kept; nobody else can answer.`;
  }
  return "Stop the RPE and WELLNESS questions? The answers given are kept; nobody else can answer.";
}

// Who the event is for, by its owner (plan section 1.2): a club event - the
// club, its teams, athletes; a team event - the team, athletes; a private
// coach's - athletes. `roster` is the workspace's athletes ({ id, name }).
function targetsHtml(form, { teams, roster }) {
  const chosen = new Set(form.draft.targets.map(targetKey));
  const owner = form.owner || { scope: "user" };
  if (form.readOnlyTargets) {
    const names = form.draft.targets.map((target) => target.name || (target.kind === "athlete" ? "Athlete" : target.kind === "team" ? "Team" : "Club"));
    return `<div class="cc-fieldset cc-fieldset-static"><span class="cc-field-label">For</span><p class="cc-field-static">${escapeHtml(names.join(", ") || "-")}</p><span class="cc-field-hint">Who the event is for is changed in the event's own workspace.</span></div>`;
  }
  const rows = [];
  if (owner.scope === "club") {
    rows.push(checkHtml({ checked: chosen.has(targetKey({ kind: "club", id: owner.id })), attrs: `data-cc-event-target="club" data-target-id="${escapeAttr(owner.id)}" data-target-name="${escapeAttr(owner.name || "")}"`, label: `The whole club${owner.name ? ` (${owner.name})` : ""}`, focus: `target:club:${owner.id}` }));
    for (const team of teams || []) {
      rows.push(checkHtml({ checked: chosen.has(targetKey({ kind: "team", id: team.teamId })), attrs: `data-cc-event-target="team" data-target-id="${escapeAttr(team.teamId)}" data-target-name="${escapeAttr(team.name || "")}"`, label: centralCalendarTeamLabel(team), focus: `target:team:${team.teamId}` }));
    }
  } else if (owner.scope === "team") {
    rows.push(checkHtml({ checked: chosen.has(targetKey({ kind: "team", id: owner.id })), attrs: `data-cc-event-target="team" data-target-id="${escapeAttr(owner.id)}" data-target-name="${escapeAttr(owner.name || "")}"`, label: `The whole team${owner.name ? ` (${owner.name})` : ""}`, focus: `target:team:${owner.id}` }));
  }
  // A chosen club or team target the lists above do not hold (an edit of an
  // event whose team left the list): kept, shown, and can be unticked.
  const listed = new Set(rows.length ? [targetKey({ kind: owner.scope === "club" ? "club" : "team", id: owner.id }), ...(owner.scope === "club" ? (teams || []).map((team) => targetKey({ kind: "team", id: team.teamId })) : [])] : []);
  const rosterIds = new Set((roster || []).map((athlete) => targetKey({ kind: "athlete", id: athlete.id })));
  const extras = form.draft.targets.filter((target) => (target.kind === "athlete" ? !rosterIds.has(targetKey(target)) : !listed.has(targetKey(target))));
  const chosenAthletes = form.draft.targets.filter((target) => target.kind === "athlete").length;
  // The search never submits the form (Enter is stopped by the actions
  // module; "search" is the phone keyboard's word for it).
  const athletesList = form.athletesOpen
    ? `<div class="cc-athlete-picker" id="ccEventAthletes">
        <label class="cc-field cc-athlete-search" for="${fieldId("athleteSearch")}">
          <span class="cc-field-label">Find an athlete</span>
          <input id="${fieldId("athleteSearch")}" type="search" enterkeyhint="search" value="${escapeAttr(form.athleteQuery)}" data-cc-event-athlete-search data-cc-focus="athlete-search" autocomplete="off">
        </label>
        ${owner.scope === "user" ? `<div class="cc-form-row"><button type="button" class="plain-button cc-form-small" data-action="central-calendar-event-all-athletes">Choose all my athletes</button>${chosenAthletes ? `<button type="button" class="plain-button cc-form-small" data-action="central-calendar-event-no-athletes">Clear athletes</button>` : ""}</div>` : ""}
        <div class="cc-athlete-picker-list" id="ccEventAthleteList">${renderCentralCalendarAthleteListHtml(form, roster)}</div>
      </div>`
    : "";
  return `<fieldset class="cc-fieldset"${form.errors?.targets ? ` aria-describedby="${fieldId("targets")}-error"` : ""}>
      <legend>Who is it for?</legend>
      ${rows.join("")}
      <button type="button" class="plain-button cc-form-small cc-athletes-toggle" data-action="central-calendar-event-athletes" aria-expanded="${form.athletesOpen ? "true" : "false"}" aria-controls="ccEventAthletes">${form.athletesOpen ? "Hide athletes" : "Choose athletes"}${chosenAthletes ? ` (${chosenAthletes} chosen)` : ""}</button>
      ${athletesList}
      ${extras.length ? `<div class="cc-check-list" role="group" aria-label="Also chosen">${extras.map((target) => checkHtml({
        checked: true, attrs: `data-cc-event-target="${escapeAttr(target.kind)}" data-target-id="${escapeAttr(target.id)}" data-target-name="${escapeAttr(target.name || "")}"`,
        label: target.name || "Athlete", focus: `target:${target.kind}:${target.id}`, note: target.kind === "athlete" ? "not in this workspace's list" : "",
      })).join("")}</div>` : ""}
      ${errorHtml(form, "targets")}
    </fieldset>`;
}

// The roster's rows the search matches (the first ATHLETE_ROWS); the actions
// module redraws only this part while the coach types, so the search input
// (and a phone's keyboard) stays where it is.
export function renderCentralCalendarAthleteListHtml(form, roster) {
  const chosen = new Set(form.draft.targets.map(targetKey));
  const query = form.athleteQuery.trim().toLowerCase();
  const matches = (roster || []).filter((athlete) => !query || String(athlete.name || "").toLowerCase().includes(query));
  const shown = matches.slice(0, ATHLETE_ROWS);
  return `${shown.length ? `<div class="cc-check-list" role="group" aria-label="Athletes">${shown.map((athlete) => checkHtml({
      checked: chosen.has(targetKey({ kind: "athlete", id: athlete.id })), attrs: `data-cc-event-target="athlete" data-target-id="${escapeAttr(athlete.id)}" data-target-name="${escapeAttr(athlete.name || "")}"`,
      label: athlete.name || "Athlete", focus: `target:athlete:${athlete.id}`,
    })).join("")}</div>` : `<p class="cc-field-hint">${(roster || []).length ? "No athlete matches." : "No athletes in this workspace's list."}</p>`}
    ${matches.length > shown.length ? `<p class="cc-field-hint">${matches.length - shown.length} more - type a name to find them.</p>` : ""}`;
}

function unconfirmedHtml(form) {
  if (!form.unconfirmed) return "";
  return `<div class="cc-unconfirmed" role="alert">
      <p class="cc-unconfirmed-title">Result not confirmed</p>
      <p class="cc-panel-note">The answer was lost, so it is not known whether this was saved. Check result sends the same request again; it is never saved twice.</p>
      ${form.checkNote ? `<p class="cc-panel-note">${escapeHtml(form.checkNote)}</p>` : ""}
      <div class="cc-form-actions">
        <button type="button" class="plain-button cc-primary" data-action="central-calendar-event-check-result"${form.busy ? " disabled" : ""}>${form.busy ? "Checking…" : "Check result"}</button>
        <button type="button" class="plain-button" data-action="central-calendar-event-form-close"${form.busy ? " disabled" : ""}>Close without checking</button>
      </div>
    </div>`;
}

function headHtml(title) {
  return `<header class="cc-panel-head">
      <h3 class="cc-panel-title" id="ccPanelTitle">${escapeHtml(title)}</h3>
      <button type="button" class="plain-button icon-button cc-panel-close" data-action="central-calendar-event-form-close" aria-label="Close">&times;</button>
    </header>`;
}

function spanDays(form) {
  const span = form.span;
  if (!span?.from || !span?.to || span.to <= span.from) return 1;
  return daysBetween(span.from, span.to) + 1;
}

function spanText(form, longDate) {
  const span = form.span;
  if (span && span.to && span.to !== span.from) return `${longDate(span.from)} - ${longDate(span.to)}`;
  return longDate(form.date);
}

// What a pending check is about, in one sentence.
function pendingWhatText(form, longDate) {
  const title = String(form.mode === "create" ? form.draft.title : form.eventTitle).replace(/\s+/g, " ").trim();
  if (form.mode === "values") return `The details of “${title || "the event"}” were sent, but the answer was lost: it is not known whether they were saved.`;
  if (form.mode === "create") return `A new event “${title || "Event"}”${form.draft.day ? ` on ${longDate(form.draft.day)}` : ""} was sent, but its answer was lost: it is not known whether it was created.`;
  if (form.mode === "cancel") return `Cancelling “${title || "the event"}” was sent, but its answer was lost: it is not known whether it was cancelled.`;
  return `A change to “${title || "the event"}” was sent, but its answer was lost: it is not known whether it was saved.`;
}

const PENDING_BEFORE = Object.freeze({ create: "Check it before creating the event again.", edit: "Check it before changing the event again.", cancel: "Check it before cancelling the event again.", values: "Check it before entering the details again." });

function pendingFormHtml(form, ctx) {
  return `${headHtml("Check the earlier result")}
    <div class="cc-unconfirmed" role="alert">
      <p class="cc-unconfirmed-title">Result not confirmed</p>
      <p class="cc-panel-note">${escapeHtml(pendingWhatText(form, ctx.longDate || ((iso) => iso)))}</p>
      <p class="cc-panel-note">${escapeHtml(PENDING_BEFORE[form.mode] || "")} Check result sends the same request again; it is never saved twice.</p>
      ${form.checkNote ? `<p class="cc-panel-note">${escapeHtml(form.checkNote)}</p>` : ""}
      <div class="cc-form-actions">
        <button type="button" class="plain-button cc-primary" data-action="central-calendar-event-check-result"${form.busy ? " disabled" : ""}>${form.busy ? "Checking…" : "Check result"}</button>
        <button type="button" class="plain-button" data-action="central-calendar-event-form-close"${form.busy ? " disabled" : ""}>Close</button>
      </div>
      <button type="button" class="plain-button cc-form-small cc-pending-forget" data-action="central-calendar-event-forget"${form.busy ? " disabled" : ""}>Forget it without checking…</button>
    </div>`;
}

// The form in the panel's place. `ctx`: { types, typesError, teams, roster,
// longDate } - the workspace's types, its teams (the calendar answer's
// teams[]) and athletes, and the date formatter of the view.
export function renderCentralCalendarEventFormHtml(form, ctx = {}) {
  const locked = form.busy || form.unconfirmed;
  if (form.pending) return pendingFormHtml(form, ctx);
  if (form.mode === "cancel") {
    return `${headHtml("Cancel this event?")}
      <form class="cc-event-form" data-cc-event-form novalidate>
        <p class="cc-cancel-name"><strong>${escapeHtml(form.eventTitle || "Event")}</strong><br><span class="cc-panel-note">${escapeHtml(spanText(form, ctx.longDate || ((iso) => iso)))}</span></p>
        ${spanDays(form) > 1 ? `<p class="cc-panel-note"><strong>${escapeHtml(`This cancels all ${spanDays(form)} days.`)}</strong> To drop only some days, use Edit and change its dates instead.</p>` : ""}
        <p class="cc-panel-note">The event stays in the calendar, struck through. OptiMove does not tell the athletes: let them know yourself. A cancelled event cannot be changed again.</p>
        <fieldset class="cc-form-fields"${locked ? " disabled" : ""}>
          <label class="cc-field" for="${fieldId("reason")}">
            <span class="cc-field-label">Reason <span class="cc-field-optional">(optional, coaches only)</span></span>
            <textarea id="${fieldId("reason")}" name="reason" rows="3" maxlength="${CENTRAL_CALENDAR_EVENT_LIMITS.reason}" data-cc-event-field="reason" data-cc-focus="field:reason"${invalidAttrs(form, "reason")}>${escapeHtml(form.draft.reason)}</textarea>
            ${errorHtml(form, "reason")}
          </label>
        </fieldset>
        ${form.error ? `<p class="cc-form-error" role="alert">${escapeHtml(form.error)}</p>` : ""}
        ${unconfirmedHtml(form)}
        ${form.unconfirmed ? "" : `<div class="cc-form-actions">
          <button type="submit" class="plain-button cc-danger"${form.busy ? " disabled" : ""}>${form.busy ? "Cancelling…" : "Cancel event"}</button>
          <button type="button" class="plain-button" data-action="central-calendar-event-form-close"${form.busy ? " disabled" : ""}>Keep event</button>
        </div>`}
      </form>`;
  }
  if (form.mode === "values") return valuesFormHtml(form, locked, ctx.longDate || ((iso) => iso));
  const title = form.mode === "edit" ? "Edit event" : "New event";
  if (form.loading) return `${headHtml(title)}<p class="cc-panel-note" role="status">${form.mode === "edit" ? "Loading the event…" : "Loading the event types…"}</p>`;
  if (form.loadError) {
    return `${headHtml(title)}<p class="cc-form-error" role="alert">${escapeHtml(form.loadError)}</p>
      ${form.loadRetry ? `<button type="button" class="plain-button cc-panel-button" data-action="central-calendar-event-form-retry">Try again</button>` : ""}`;
  }
  const types = ctx.types || [];
  const catalog = ctx.catalog || { fields: [], locations: [], teamDefaults: {} };
  // The catalog is the event's own unless the platform edits as support or
  // the types could not be read (code review, LOW).
  const trusted = !(form.readOnlyTargets || form.typeHint === "types_failed");
  const helpers = { fieldId, errorHtml, invalidAttrs, max: CENTRAL_CALENDAR_EVENT_LIMITS.location, types, trusted };
  return `${headHtml(title)}
    <form class="cc-event-form" data-cc-event-form novalidate>
      <fieldset class="cc-form-fields"${locked ? " disabled" : ""}>
        ${typeFieldHtml(form, types)}
        ${textFieldHtml(form, "title", "Title", { max: CENTRAL_CALENDAR_EVENT_LIMITS.title, required: true })}
        <div class="cc-form-grid">
          ${textFieldHtml(form, "day", "Day", { type: "date", required: true })}
          ${textFieldHtml(form, "endDay", "Last day", { type: "date", hint: "For a camp, a trip or days off." })}
          ${textFieldHtml(form, "startTime", "Starts", { type: "time" })}
          ${textFieldHtml(form, "endTime", "Ends", { type: "time" })}
          ${textFieldHtml(form, "duration", "Duration (minutes)", { type: "number", hint: "When entered, duration sets the end time." })}
          ${textFieldHtml(form, "timezone", "Training location time zone", { max: 64, required: true, hint: "Use the local time zone of the event, e.g. Europe/Belgrade or Asia/Jakarta. Required with a start time." })}
          ${eventZoneConfirmationHtml(form)}
        </div>
        ${targetsHtml(form, ctx)}
        ${renderCentralCalendarPlaceFieldHtml(form, catalog, helpers)}
        ${expectsHtml(form, types)}
        ${questionsHtml(form, ctx.today || "")}
        ${renderCentralCalendarDetailsFieldHtml(form, catalog, helpers)}
        <label class="cc-field" for="${fieldId("notes")}">
          <span class="cc-field-label">Notes <span class="cc-field-optional">(optional, coaches only)</span></span>
          <textarea id="${fieldId("notes")}" name="notes" rows="3" maxlength="${CENTRAL_CALENDAR_EVENT_LIMITS.notes}" data-cc-event-field="notes" data-cc-focus="field:notes"${invalidAttrs(form, "notes")}>${escapeHtml(form.draft.notes)}</textarea>
          ${errorHtml(form, "notes")}
        </label>
      </fieldset>
      ${form.error ? `<p class="cc-form-error" role="alert">${escapeHtml(form.error)}</p>` : ""}
      ${unconfirmedHtml(form)}
      ${form.unconfirmed ? "" : `<div class="cc-form-actions">
        <button type="submit" class="plain-button cc-primary"${form.busy ? " disabled" : ""}>${form.busy ? "Saving…" : form.mode === "edit" ? "Save changes" : "Create event"}</button>
        <button type="button" class="plain-button" data-action="central-calendar-event-form-close"${form.busy ? " disabled" : ""}>Close</button>
      </div>`}
    </form>`;
}

// "Enter details" (K2b-1d, mode "values"): one input per chosen detail, by its
// kind (central-calendar-event-details.js); only the changed values are sent.
function valuesFormHtml(form, locked, longDate) {
  const title = "Enter details";
  if (form.loading) return `${headHtml(title)}<p class="cc-panel-note" role="status">Loading the details…</p>`;
  if (form.loadError) {
    return `${headHtml(title)}<p class="cc-form-error" role="alert">${escapeHtml(form.loadError)}</p>
      ${form.loadRetry ? `<button type="button" class="plain-button cc-panel-button" data-action="central-calendar-event-form-retry">Try again</button>` : ""}`;
  }
  return `${headHtml(title)}
    <form class="cc-event-form" data-cc-event-form novalidate>
      <p class="cc-cancel-name"><strong>${escapeHtml(form.eventTitle || "Event")}</strong><br><span class="cc-panel-note">${escapeHtml(spanText(form, longDate))}</span></p>
      <p class="cc-panel-note">Leave a detail empty to clear it. Only the details you change are saved.</p>
      <fieldset class="cc-form-fields"${locked ? " disabled" : ""}>
        ${form.fields.length ? renderCentralCalendarValuesFieldsHtml(form) : `<p class="cc-panel-note">This event has no details to fill in.</p>`}
      </fieldset>
      ${form.error ? `<p class="cc-form-error" role="alert">${escapeHtml(form.error)}</p>` : ""}
      ${unconfirmedHtml(form)}
      ${form.unconfirmed ? "" : `<div class="cc-form-actions">
        <button type="submit" class="plain-button cc-primary"${form.busy ? " disabled" : ""}>${form.busy ? "Saving…" : "Save details"}</button>
        <button type="button" class="plain-button" data-action="central-calendar-event-form-close"${form.busy ? " disabled" : ""}>Close</button>
      </div>`}
    </form>`;
}

// Enter details, opened from the panel: the event read again (GET /:id, the
// manager's view) before its inputs are drawn.
export function newCentralCalendarValuesForm(item) {
  const form = baseForm("values", { key: item.key, date: item.date, eventId: item.eventId || item.links?.eventId || "", eventTitle: item.title || "", loading: true });
  form.span = item.span || null;
  return form;
}
