import { api } from "./api.js";
import {
  CC_FORM_QUESTION_TEXT,
  CC_QUESTION_KINDS,
  CC_QUESTION_WORDS,
  CC_WINDOW_KINDS,
  ccEditFormQuestions,
  ccPanelQuestionList,
  ccPanelRefusalKeepsStep,
  ccPanelRefusalRereads,
  ccPanelRefusalText,
  ccQuestionCheckSettles,
  ccQuestionDoneText,
  ccQuestionEventOfCard,
  ccQuestionWindowRange,
  ccWindowFieldError,
  ccWindowWire,
} from "./central-calendar-questions.js";
import { currentUserWorkspaceContextParts } from "./access.js";
import { canCreateCalendarEvents, canManageExternalSchedules } from "./permission-nav.js";
import { athleteSwitcherScrollIntoView } from "./athlete-switcher.js";
import { weeklyFlowFromCalendar, weeklyFlowFromPanel } from "./weekly-k6-actions.js";
import {
  CC_SWITCHER_ACTIONS,
  buildCentralCalendarSwitcherModel,
  centralCalendarChosenAthlete,
  centralCalendarSwitcherResults,
  centralCalendarEventAthletes,
  centralCalendarEventSlots,
  ensureCentralCalendarSwitcherOrg,
  renderCentralCalendarSearchResultsHtml,
  toggleCentralCalendarStripHidden,
} from "./central-calendar-switcher.js";
import { k3SheetAction, k3StartFromPanel } from "./central-calendar-k3-actions.js";
import { CC_PLANNED_REMINDER_LIMIT, ccAnswerEntries, ccAnswersPaths, ccAnswersReadable, ccExternalFollowUpReadable, ccMergeWeekly, ccPlannedReminderTargets, ccRpeFollowUp } from "./central-calendar-answers.js";
import { ensureGpsReview, gpsReviewMark } from "./central-calendar-gps-review.js";
import { state } from "./state.js";
import { addDaysIso, addMonthsIso, localDateIso } from "./utils.js";
import {
  CENTRAL_CALENDAR_EVENT_KINDS,
  CENTRAL_CALENDAR_SHOW_ONLY,
  CENTRAL_CALENDAR_VIEWS,
  cancelCentralCalendarEvent,
  centralCalendarCheckSettles,
  centralCalendarErrorInfo,
  centralCalendarOutcomeUnknown,
  createCentralCalendarEvent,
  centralCalendarQuestionPath,
  fetchCentralCalendarAnswers,
  fetchCentralCalendarEvent,
  fetchCentralCalendarEventQuestions,
  invalidateCentralCalendarCache,
  centralCalendarServerKinds,
  centralCalendarShownData,
  loadCentralCalendar,
  loadCentralCalendarAthlete,
  loadCentralCalendarDay,
  loadCentralCalendarKinds,
  newCentralCalendarRequestKey,
  readCentralCalendarCatalog,
  sendCentralCalendarLinkWrite,
  setCentralCalendarAppliedHook,
  setCentralCalendarEventFields,
  updateCentralCalendarEvent,
  writeCentralCalendarWeekMode,
} from "./central-calendar-data.js";
import {
  centralCalendarCatalogOf,
  changeCentralCalendarFields,
  fillCentralCalendarValuesForm,
  setCentralCalendarPlaceChoice,
  setCentralCalendarValue,
} from "./central-calendar-event-details.js";
import {
  applyCentralCalendarEventType,
  buildCentralCalendarEventRequest,
  centralCalendarEditFormFromEvent,
  centralCalendarFormTypesLoaded,
  newCentralCalendarCancelForm,
  newCentralCalendarCreateForm,
  newCentralCalendarEditForm,
  newCentralCalendarPendingForm,
  newCentralCalendarValuesForm,
  renderCentralCalendarAthleteListHtml,
  setCentralCalendarFormExpect,
  setCentralCalendarFormField,
  setCentralCalendarFormTarget,
  setCentralCalendarQuestionOn,
  setCentralCalendarQuestionWindow,
} from "./central-calendar-event-form.js";
import {
  centralCalendarAddToEventDone,
  centralCalendarAddToEventOffers,
  centralCalendarDeleteEventDone,
  centralCalendarDeleteRefusedKey,
  centralCalendarEventLinkable,
  centralCalendarLinkCheckSettles,
  centralCalendarLinkDoneText,
  centralCalendarLinkRefusalRemembered,
  centralCalendarLinkRefusalRereads,
  centralCalendarLinkRefusalText,
  centralCalendarLinkRequest,
  centralCalendarRefusedPairKey,
  centralCalendarSessionLinkGroups,
} from "./central-calendar-links.js";
import { centralCalendarDeleteOffered, centralCalendarDisplayedDays, centralCalendarDisplayItems, centralCalendarTitle } from "./central-calendar-view.js";

// Central calendar (K1b, K2a-2) - every data-action="central-calendar-*" of
// the screen (docs/ai/central-calendar-k1b-plan.md,
// docs/ai/central-calendar-k2a-2-plan.md). Navigation, the view and mode
// switches and the chips change the state slice and paint; a range change
// reads through central-calendar-data.js; the two drill-ins hand over to the
// shell (D5: an athlete's weekly plan on the day; D14: the Training Load
// activity). The only writes are the event form's (K2a-2): create, edit and
// cancel, and since K2b-1d the details' values (Enter details, the form's
// "values" mode), each with a requestKey, never sent again by itself.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDate(value) {
  return ISO_DATE.test(String(value || ""));
}

// "phone" (<= 760 px, the app's own mobile breakpoint), "medium" (761-1023
// px) or "wide" (>= 1024 px, the time grid and the side panel). Without
// matchMedia (tests) the screen is wide.
export function centralCalendarLayout() {
  const win = globalThis.window;
  if (!win || typeof win.matchMedia !== "function") return "wide";
  try {
    if (win.matchMedia("(max-width: 760px)")?.matches) return "phone";
    if (win.matchMedia("(max-width: 1023px)")?.matches) return "medium";
  } catch {
    return "wide";
  }
  return "wide";
}

function closedPanel() {
  return { open: false, key: "", date: "", athletes: null, loading: false, error: "" };
}

// A repaint replaces the whole markup (the shell sets innerHTML). These two
// keep what a repaint would otherwise drop: each chip row's sideways scroll
// on a phone (keyed by the row's label) and the focused control (by its
// action and its key, date, team or kind), the Coach Home strips' pattern.
// K2a-2 adds the event form's field (by its data-cc-focus, with the caret)
// and the panel's own scroll (a sheet or the side column scrolls inside).
export function captureCentralCalendarView(root) {
  if (!root?.querySelectorAll) return null;
  const scroll = {};
  for (const row of root.querySelectorAll(".cc-chip-row, .cc-showonly")) {
    const label = row.getAttribute?.("aria-label");
    if (label && row.scrollLeft) scroll[label] = row.scrollLeft;
  }
  const panelScroll = root.querySelector?.(".cc-panel")?.scrollTop || 0;
  const active = globalThis.document?.activeElement;
  const inside = Boolean(active && root.contains?.(active));
  let field = null;
  if (inside && active.dataset?.ccFocus) {
    field = { key: active.dataset.ccFocus, start: null, end: null };
    try {
      if (typeof active.selectionStart === "number") field = { ...field, start: active.selectionStart, end: active.selectionEnd };
    } catch {
      // A date, time or checkbox input has no caret.
    }
  }
  const focus = !field && inside && active?.dataset?.action
    ? { action: active.dataset.action, key: active.dataset.key || "", date: active.dataset.date || "", teamId: active.dataset.teamId || "", kind: active.dataset.kind || "", eventKind: active.dataset.eventKind || "", view: active.dataset.view || "", mode: active.dataset.mode || "" }
    : null;
  return { scroll, focus, field, panelScroll };
}

// K5-2 (contract 2.5, Phone): after every paint the chosen *Show only* pill is scrolled into view inside its row. Only
// the row scrolls, sideways (`inline: "nearest"`): the page never moves, even when the row is above the screen.
export function revealCentralCalendarShowOnly(root) {
  const row = root?.querySelector?.(".cc-showonly");
  const pill = row?.querySelector?.('[aria-checked="true"]');
  if (!row) return;
  if (pill && row.scrollWidth > row.clientWidth) {
    const start = pill.offsetLeft;
    const end = start + pill.offsetWidth;
    if (start < row.scrollLeft) row.scrollLeft = start;
    else if (end > row.scrollLeft + row.clientWidth) row.scrollLeft = end - row.clientWidth;
  }
  // The fade at the right edge while more pills lie past it (UX review): set now, and kept by the row's own scroll.
  // The row is a new element on every paint, so it never holds two listeners.
  markShowOnlyMore(row);
  row.addEventListener?.("scroll", () => markShowOnlyMore(row), { passive: true });
}

function markShowOnlyMore(row) {
  if (!row.dataset) return;
  const more = row.scrollLeft + row.clientWidth < row.scrollWidth - 2;
  if (more) row.dataset.more = "true";
  else delete row.dataset.more;
}

export function restoreCentralCalendarView(root, snapshot) {
  if (!root?.querySelectorAll) return;
  if (snapshot) {
    for (const row of root.querySelectorAll(".cc-chip-row, .cc-showonly")) {
      const label = row.getAttribute?.("aria-label");
      if (label && snapshot.scroll[label]) row.scrollLeft = snapshot.scroll[label];
    }
  }
  revealCentralCalendarShowOnly(root);
  if (!snapshot) return;
  const panel = root.querySelector?.(".cc-panel");
  if (panel && snapshot.panelScroll) panel.scrollTop = snapshot.panelScroll;
  if (snapshot.field) {
    const input = root.querySelector?.(`[data-cc-focus="${cssValue(snapshot.field.key)}"]`);
    if (input && !input.disabled) {
      input.focus?.({ preventScroll: true });
      if (snapshot.field.start !== null) {
        try {
          input.setSelectionRange?.(snapshot.field.start, snapshot.field.end);
        } catch {
          // The input changed its type meanwhile.
        }
      }
    }
    return;
  }
  const focus = snapshot.focus;
  if (!focus) return;
  // The sheet's backdrop shares the close action with the Close button and
  // comes first in the markup: never the element to give the focus back to.
  const selector = [`[data-action="${cssValue(focus.action)}"]:not(.cc-sheet-backdrop)`];
  for (const [name, value] of [["key", focus.key], ["date", focus.date], ["team-id", focus.teamId], ["kind", focus.kind], ["event-kind", focus.eventKind], ["view", focus.view], ["mode", focus.mode]]) {
    if (value) selector.push(`[data-${name}="${cssValue(value)}"]`);
  }
  // Show only's All pill is the one with an empty kind: named, so the focus never depends on the pills' order.
  if (focus.action === "central-calendar-show-only" && !focus.kind) selector.push('[data-kind=""]');
  root.querySelector?.(selector.join(""))?.focus?.({ preventScroll: true });
}

// A value inside a quoted attribute selector: CSS.escape where the browser
// has it, else the two characters that could end the string.
function cssValue(value) {
  const text = String(value);
  return typeof globalThis.CSS?.escape === "function" ? globalThis.CSS.escape(text) : text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

// After a close the focus goes back to the card (or the month's compact
// card) the panel was opened from: the sheet is modal below 1024 px and the
// repaint destroyed the old element.
function displayedKey(cal, key, date) {
  const items = centralCalendarShownData(cal)?.days?.find(day => day.date === date)?.items;
  const group = centralCalendarDisplayItems(items, cal.filters).find(card => card.members?.some(item => item.key === key));
  return group?.key || key;
}

function focusCard(key) {
  if (!key) return;
  const value = cssValue(key);
  // K5-2: a test, an RPE request and an activity open their panel from a day chip.
  globalThis.document?.querySelector?.(`.cc-card[data-key="${value}"], .cc-mini[data-key="${value}"], .cc-daychip[data-key="${value}"]`)?.focus?.({ preventScroll: true });
}

// Back and Escape close the event form or an open item panel first; false
// when there was nothing to close (or the calendar is not the open screen).
// With `render` the screen is drawn again and the focus returns to the card.
// A form that is saving, not confirmed or holds unsaved values asks first;
// a "No" keeps it and answers CENTRAL_CALENDAR_STAYED, so app.js's Back puts
// back the history entry it consumed (its BACK_STAYED, the same word).
export const CENTRAL_CALENDAR_STAYED = "stayed";

export function closeCentralCalendarPanel(render) {
  if (state.activeTab !== "central-calendar") return false;
  const cal = state.centralCalendar;
  if (cal.form) return closeEventForm(render) ? true : CENTRAL_CALENDAR_STAYED;
  if (!cal.panel.open) return false;
  // An open question step closes first, as its Not now / Keep it (the panel stays).
  if (cal.questionStep && !cal.linkWrite) {
    cal.questionStep = null;
    render?.();
    if (render) focusQuestionControl(".cc-question-button");
    return true;
  }
  // The event panel's open "⋯" menu or form chooser closes first, its button keeps the focus (the panel stays).
  // A menu whose row left the screen (its section folded, its training unlinked) is forgotten and Escape goes on.
  if (cal.panelView?.menu && cal.panelView.key === cal.panel.key) {
    const menu = cal.panelView.menu;
    cal.panelView = { ...cal.panelView, menu: "" };
    const doc = globalThis.document;
    const drawn = doc?.querySelector?.(`.cc-panel [data-action="central-calendar-row-menu"][data-key="${cssValue(menu)}"][aria-expanded="true"]`);
    if (drawn) {
      render?.();
      if (render) doc.querySelector(`.cc-panel [data-action="central-calendar-row-menu"][data-key="${cssValue(menu)}"]`)?.focus?.({ preventScroll: true });
      return true;
    }
  }
  // K3: an open "Plan the training" sheet closes first (the panel stays).
  if (cal.k3?.sheet && !cal.k3.busy) {
    cal.k3 = null;
    render?.();
    return true;
  }
  const key = displayedKey(cal, cal.panel.key, cal.panel.date);
  cal.panel = closedPanel();
  cal.panelQuestions = null;
  cal.k3 = null;
  render?.();
  if (render) focusCard(key);
  return true;
}

// FE-D16: a change of the types that changes what the server is asked for. The cards change answer: an open panel
// whose card the new answer does not hold closes; the chosen kinds are read (the unfiltered answer needs no read).
async function typesChanged(cal, before, render) {
  const after = centralCalendarServerKinds(cal.filters);
  if (after !== before && cal.panel.open && !cal.form && !findItemOnDay(cal, cal.panel.key, cal.panel.date)) cal.panel = closedPanel();
  render?.();
  // K6: with an athlete chosen the kinds are part of her own read (one read, contract 2.5).
  if (centralCalendarChosenAthlete(cal)) {
    if (after !== before) {
      await loadCentralCalendarAthlete({ render, closeMissing: false });
      if (cal.panel.open && !cal.form && !findItemOnDay(cal, cal.panel.key, cal.panel.date)) {
        cal.panel = closedPanel();
        render?.();
      }
    }
    return;
  }
  if (after && after !== before) {
    await loadCentralCalendarKinds({ render, closeMissing: false });
    if (cal.panel.open && !cal.form && !findItemOnDay(cal, cal.panel.key, cal.panel.date)) {
      cal.panel = closedPanel();
      render?.();
    }
  }
}

// ---------------------------------------------------------------------------
// K6-1, the switcher (docs/ai/central-calendar-k6-contract.md section 2). The choice is `cal.switcher.athleteKey`
// (a roster UUID, "" = Everyone) and `cal.filters.teamIds[0]` (one team, [] = All groups); both live in this
// workspace's slice only. An id is chosen only if the roster holds it (never one the roster does not name).
// ---------------------------------------------------------------------------
function rosterHasAthlete(key) {
  return Boolean(key) && (state.athletes || []).some((row) => String(row?.athlete_uuid || "") === String(key));
}

function athleteInTeam(cal, key, teamId) {
  const org = cal.switcher.org;
  // Without the team facts (not read, or failed) the strip is the roster by name, so nothing says she is outside.
  if (org.status !== "ready") return true;
  return org.pairs.some((pair) => pair.athleteUuid === key && pair.teamId === teamId);
}

// What the new choice asks of the server: the athlete's own read, else the chosen kinds' read, else nothing new.
async function readChosenScope(cal, render) {
  if (centralCalendarChosenAthlete(cal)) await loadCentralCalendarAthlete({ render, closeMissing: false });
  else if (centralCalendarServerKinds(cal.filters)) await loadCentralCalendarKinds({ render, closeMissing: false });
}

// A change of who is shown: the panel of another answer closes (a card of this answer may not be in the next), the
// reads follow, and the chosen pill is brought into view.
async function scopeChanged(cal, render, { keepPanel = false } = {}) {
  if (!keepPanel && !cal.form) {
    cal.panel = closedPanel();
    cal.panelQuestions = null;
  }
  render?.();
  await readChosenScope(cal, render);
  if (state.centralCalendar !== cal) return;
  if (keepPanel && cal.panel.open && !cal.form) {
    if (!findItemOnDay(cal, cal.panel.key, cal.panel.date)) {
      cal.panel = closedPanel();
      cal.panelQuestions = null;
      render?.();
    } else {
      resetPanelReads(cal);
      await loadCentralCalendarDay({ render });
      if (cal.panel.open) await syncPanelEvent(cal, render);
    }
  }
  athleteSwitcherScrollIntoView(globalThis.document);
}

async function chooseTeam(cal, teamId, render) {
  const teams = cal.data?.teams || [];
  if (!teams.some((team) => String(team.teamId) === teamId)) return;
  // The chosen team tapped again goes back to All groups (the older chips' toggle, kept for one team).
  const same = cal.filters.teamIds.length === 1 && cal.filters.teamIds[0] === teamId;
  cal.filters.teamIds = same ? [] : [teamId];
  cal.switcher.query = "";
  cal.switcher.activeIndex = 0;
  const key = cal.switcher.athleteKey;
  if (same || !key || athleteInTeam(cal, key, teamId)) {
    // (an athlete chosen under the team just left stays chosen: All groups holds her too)
    render?.();
    athleteSwitcherScrollIntoView(globalThis.document);
    return;
  }
  cal.switcher.athleteKey = "";
  cal.switcher.answer = null;
  cal.switcher.status = "idle";
  await scopeChanged(cal, render);
}

async function chooseAthlete(cal, key, render, { teamId, keepOpen = false } = {}) {
  const type = cal.data?.workspace?.type || "";
  if (key && (type === "platform" || !rosterHasAthlete(key))) return;
  if (teamId !== undefined) cal.filters.teamIds = teamId ? [teamId] : [];
  if (key === cal.switcher.athleteKey && teamId === undefined) return;
  cal.switcher.athleteKey = key;
  cal.switcher.query = "";
  cal.switcher.activeIndex = 0;
  // Choosing an athlete folds a phone's box again; the ‹ › arrows page through the athletes, so they keep it open.
  if (!keepOpen) cal.switcher.open = false;
  if (!key) {
    cal.switcher.answer = null;
    cal.switcher.status = "idle";
  }
  await scopeChanged(cal, render);
}

// Search -> an athlete of ANOTHER team sets the Groups choice to that team (the first of her teams in the club's
// order), re-fills the strip and reads her week.
async function chooseSearchResult(cal, key, render) {
  const team = (cal.filters.teamIds || [])[0] || "";
  const pairs = cal.switcher.org.status === "ready" ? cal.switcher.org.pairs.filter((pair) => pair.athleteUuid === key).map((pair) => pair.teamId) : [];
  let teamId;
  // A chosen team she is not in, or no team at all (the "No team" athletes live under All groups), goes to All groups.
  if (!pairs.length && team) teamId = "";
  else if (pairs.length && !pairs.includes(team)) {
    const order = (cal.data?.teams || []).map((entry) => String(entry.teamId));
    teamId = [...pairs].sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
  }
  await chooseAthlete(cal, key, render, teamId === undefined ? {} : { teamId });
}

async function clearAthlete(cal, render) {
  cal.switcher.athleteKey = "";
  cal.switcher.answer = null;
  cal.switcher.status = "idle";
  cal.switcher.query = "";
  await scopeChanged(cal, render);
}

// *Show everyone*: the athlete goes back to Everyone, the kinds stay; an open panel reads its item again without the
// athlete (Q5) when it is still in the answer.
async function showEveryone(cal, render) {
  if (!cal.switcher.athleteKey) return;
  cal.switcher.athleteKey = "";
  cal.switcher.answer = null;
  cal.switcher.status = "idle";
  cal.switcher.query = "";
  await scopeChanged(cal, render, { keepPanel: true });
}

// The search field (app.js: input): the query changes, only the result list is drawn again.
function searchResultsHost() {
  return globalThis.document?.querySelector?.("[data-athlete-switcher-results]") || null;
}

function drawSearchResults(cal) {
  const host = searchResultsHost();
  if (!host) return false;
  host.innerHTML = renderCentralCalendarSearchResultsHtml(cal, buildCentralCalendarSwitcherModel(cal));
  return true;
}

function handleSwitcherSearchInput(target, render) {
  const cal = state.centralCalendar;
  const value = String(target.value ?? "");
  // The browser's "change" (the field loses focus when a result is pressed) must not redraw the list under the
  // pointer: the press would then land on a node that is gone.
  if (value === cal.switcher.query) return true;
  cal.switcher.query = value;
  cal.switcher.activeIndex = 0;
  if (!drawSearchResults(cal)) render?.();
  return true;
}

// ↑ ↓ move through the results, Enter chooses, Escape clears (contract 2.6).
function handleSwitcherSearchKeydown(event, render) {
  const cal = state.centralCalendar;
  const model = buildCentralCalendarSwitcherModel(cal);
  const shown = centralCalendarSwitcherResults(cal, model)?.results || [];
  if (event.key === "Escape") {
    event.preventDefault();
    cal.switcher.query = "";
    cal.switcher.activeIndex = 0;
    event.target.value = "";
    drawSearchResults(cal);
    return true;
  }
  if (!shown.length) return event.key === "Enter" ? (event.preventDefault(), true) : false;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    cal.switcher.activeIndex = (cal.switcher.activeIndex + step + shown.length) % shown.length;
    drawSearchResults(cal);
    return true;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    const item = shown[Math.min(cal.switcher.activeIndex, shown.length - 1)];
    void chooseSearchResult(cal, item.key, render);
    return true;
  }
  return false;
}

// K6-3 (contract 4.2): the switcher holds the event's athletes (roster-intersected); the first one with a linked
// session opens on the event's day and slot, one history entry per level, as a tap does.
async function openEventAthletes(cal, slotIndex, openWeekly) {
  const item = findItemOnDay(cal, cal.panel.key, cal.panel.date);
  if (!item || item.kind !== "event" || cal.form) return;
  const event = centralCalendarEventAthletes(cal);
  if (!event || !event.listed.length) return;
  const { manager, slots } = centralCalendarEventSlots(cal, item);
  const slot = manager && slots[Number(slotIndex)] ? slots[Number(slotIndex)] : null;
  const keys = event.listed.map((entry) => entry.key);
  // An athlete with a session link of that slot on that day is "in"; every other target is not in this session (F6).
  const inKeys = slot ? keys.filter((key) => slot.athleteIds.has(key)) : keys;
  const notInKeys = slot ? keys.filter((key) => !slot.athleteIds.has(key)) : [];
  const first = inKeys[0] || keys[0];
  const rosterId = centralCalendarRosterAthleteId(first);
  if (!rosterId) return;
  const flow = {
    keys, currentKey: first, eventKey: item.key, eventTitle: centralCalendarTitle(item), slot: slot ? { amPm: slot.amPm, bta: slot.bta } : null,
    notInKeys, notInLine: "", hiddenCount: manager ? event.hidden : 0, line: "", kept: "", busy: false,
  };
  await openWeekly?.(rosterId, item.date, { flow, slot: flow.slot });
}

function toggleValue(list, value) {
  const index = list.indexOf(value);
  if (index >= 0) list.splice(index, 1);
  else list.push(value);
}

function movedAnchor(cal, direction) {
  if (cal.view === "month") return addMonthsIso(cal.anchor, direction);
  return addDaysIso(cal.anchor, direction * (cal.view === "week" ? 7 : 1));
}

// The weekly plan's own route reads plans by the roster row's business id
// (`athlete_id` / the source external id, routes/athletes.js), never by the
// UUID the calendar API names athletes with. The rail's roster
// (state.athletes) maps one to the other; an athlete not in it (left the
// team, archived, a dual member of another club) has no weekly-plan
// drill-in here (null) - the row is shown without a button.
export function centralCalendarRosterAthleteId(athleteUuid) {
  const row = (state.athletes || []).find((athlete) => String(athlete?.athlete_uuid || "") === String(athleteUuid));
  return row?.athlete_id || null;
}

// The view's lookup: every UUID of the roster that has a weekly-plan id.
export function centralCalendarRosterIndex() {
  const index = new Map();
  for (const athlete of state.athletes || []) {
    if (athlete?.athlete_uuid && athlete?.athlete_id) index.set(String(athlete.athlete_uuid), String(athlete.athlete_id));
  }
  return index;
}

// ---------------------------------------------------------------------------
// Events (K2a-2, docs/ai/central-calendar-k2a-2-plan.md section 4)
// ---------------------------------------------------------------------------
// Who may create (the K2a plan's 4.1): the owner of a club, a team or a
// private coach's workspace - the answer's own workspace decides, and the
// server decides again on the write. The platform workspace edits only
// (support); the athlete never reaches this screen.
const NOT_AVAILABLE = "This event is no longer available in this workspace.";

export function centralCalendarCanCreateEvents() {
  return canCreateCalendarEvents(state.centralCalendar.data?.workspace?.type);
}

// The workspace's athletes as the form's targets: the rail roster's UUID
// (the id the API takes) and name.
export function centralCalendarEventRoster() {
  return (state.athletes || []).filter((athlete) => athlete?.athlete_uuid).map((athlete) => ({ id: String(athlete.athlete_uuid), name: athlete.athlete || "" }));
}

function ask(question) {
  return Boolean(globalThis.window?.confirm?.(question));
}

const DISCARD_QUESTION = Object.freeze({ create: "Discard the new event you have not saved?", edit: "Discard the changes you have not saved?", cancel: "Discard the reason you have typed?", values: "Discard the details you have not saved?" });

// The writes the coach left while their result was not known - in flight or
// not confirmed (the independent review of PR #306, HIGH-1). Memory only, by
// sign-in and workspace: the pattern of PR #146's unconfirmed identity load.
// While one waits, New event (for a create) and that event's own Edit /
// Cancel open "Check the earlier result" first, which sends the SAME body and
// key - never by itself; a settled answer removes it. A workspace switch keeps
// it under its own workspace (never shown in another); a reload or sign-out
// drops all of them (the page asks first).
const uncertainWrites = new Map();

// The sign-in and the active workspace (the view cache's own parts), never
// the calendar answer - a read that failed must not lose the entry.
function workspaceKeyOf() {
  const [userId, type, scopeId] = currentUserWorkspaceContextParts();
  return userId && type ? `${userId}|${type}:${scopeId ?? ""}` : "";
}

export function centralCalendarUncertainWrites() {
  return uncertainWrites.get(workspaceKeyOf()) || [];
}

function rememberUncertainWrite(form) {
  const key = workspaceKeyOf();
  if (!key || !form?.sentBody || !form.requestKey) return;
  const title = form.mode === "create" ? oneLineTitle(form.sentBody.title) : form.eventTitle;
  const entry = {
    mode: form.mode, eventId: form.eventId || "", eventTitle: title || "", requestKey: form.requestKey, sentBody: form.sentBody,
    key: form.key || "", date: form.mode === "create" ? form.sentBody.day : form.date, span: form.span || null, revision: form.revision,
  };
  uncertainWrites.set(key, [...(uncertainWrites.get(key) || []).filter((other) => other.requestKey !== form.requestKey), entry]);
}

function forgetUncertainWrite(requestKey) {
  for (const [key, list] of uncertainWrites) {
    const rest = list.filter((entry) => entry.requestKey !== requestKey);
    if (rest.length) uncertainWrites.set(key, rest);
    else uncertainWrites.delete(key);
  }
}

// Any workspace's: a reload or a sign-out drops them all.
function anyUncertainWrite() {
  return [...uncertainWrites.values()].some((list) => list.length > 0);
}

// Tests start over from here.
export function clearCentralCalendarUncertainWrites() {
  uncertainWrites.clear();
}

// K2c-2-F (docs/ai/central-calendar-k2c-plan.md 2.6): a create sent from
// the Builder's "Make an event" joins this memory as a create from its send
// until its answer settles, so the calendar's guards count it and its line
// offers Check result (the same body and key). Returns the function that
// forgets it once settled.
export function rememberCentralCalendarCreate({ sentBody, requestKey }) {
  rememberUncertainWrite({ mode: "create", sentBody, requestKey });
  return () => forgetUncertainWrite(requestKey);
}

// K3 (docs/ai/central-calendar-k3-plan.md 2.5): an attach sent by the
// Builder's Save and link joins this memory as a link command from its send,
// so the leave guards count it and the event's panel offers Check result
// (the same path, body and key). Returns the function that forgets it once
// its answer settled.
export function rememberCentralCalendarLink(spec) {
  rememberLinkWrite(spec);
  return () => forgetUncertainWrite(spec.requestKey);
}

// K2c-2-F (2.1.8): "Open in calendar" from the Builder - the calendar on that
// day, with the event's panel open when a key is given (and no form is open).
export function openCentralCalendarAt({ date, key = "" } = {}) {
  const cal = state.centralCalendar;
  if (!cal || !date) return;
  cal.anchor = date;
  cal.selectedDate = date;
  cal.dayList = false;
  if (key && !cal.form) {
    // The same reset as an ordinary open: nothing of an earlier panel stays.
    resetPanelReads(cal);
    cal.panel = { ...closedPanel(), open: true, key, date };
  }
  invalidateCentralCalendarCache();
}

// Back (app-history.js): the calendar as it was left - its view, week, day
// and open panel. The panel opens the openCentralCalendarAt way (never over a
// form); the day's load closes it when its item is no longer in the answer.
export function restoreCentralCalendarPlace(place) {
  const cal = state.centralCalendar;
  if (!cal || !place) return;
  if (CENTRAL_CALENDAR_VIEWS.includes(place.view)) cal.view = place.view;
  // K7: Back shows the coach's stored Day layout, never a Day list "+N more" opened elsewhere.
  cal.dayList = false;
  cal.anchor = place.anchor || "";
  cal.selectedDate = place.selectedDate || "";
  if (!cal.form) {
    if (place.panelKey && place.panelDate) {
      if (!(cal.panel.open && cal.panel.key === place.panelKey)) {
        resetPanelReads(cal);
        cal.panel = { ...closedPanel(), open: true, key: place.panelKey, date: place.panelDate };
      }
      // The sections the coach had opened or closed come back as they were (never an open "⋯" menu).
      if (place.panelSections && typeof place.panelSections === "object") {
        const sections = Object.fromEntries(Object.entries(place.panelSections).filter(([, open]) => typeof open === "boolean"));
        cal.panelView = { key: place.panelKey, sections, menu: "" };
      }
    } else if (cal.panel.open) {
      resetPanelReads(cal);
      cal.panel = closedPanel();
    }
  }
  invalidateCentralCalendarCache();
}

// Every panel open starts from nothing of an earlier one: its event read, its
// link and question lines and steps, and its questions read (answers and
// Later move no revision, so an old read is never trusted).
function resetPanelReads(cal) {
  cal.panelView = null;
  cal.panelEvent = null;
  cal.deleteStep = null;
  cal.k3 = null;
  cal.linkMessage = null;
  cal.alignStep = null;
  cal.questionStep = null;
  cal.panelQuestions = null;
  cal.panelAnswers = null;
}

// Leaving the form (another item, Escape / Back, a workspace switch through
// app.js): a save in flight, a result not confirmed or unsaved values are
// asked about first. A move to another menu keeps the form (the slice stays).
// Left while its result is not known, a write is kept to check later.
// `final`: leaving the page itself, asked before its request - "sign-out"
// (true too) or "switch" (into or out of the athlete workspace, which loads
// the page again). Nothing can be checked after it, so a write kept to check
// counts too (in any workspace), form or not.
const FINAL_WORDS = Object.freeze({
  "sign-out": { verb: "Sign out", later: "It cannot be checked after signing out." },
  switch: { verb: "Switch", later: "It cannot be checked after this switch: the page is loaded again." },
});

export function centralCalendarMayBeLeft({ final = false } = {}) {
  return calendarMayBeLeft({ final, leavingSlice: true });
}

// `leavingSlice`: the calendar itself is left (a workspace switch, the page,
// the app's update); false when only the event form closes (review LOW: the
// link question belongs to leaving the slice, not to closing a form).
function calendarMayBeLeft({ final = false, leavingSlice = true } = {}) {
  const cal = state.centralCalendar;
  const form = cal?.form;
  const words = final ? FINAL_WORDS[final === true ? "sign-out" : final] || FINAL_WORDS["sign-out"] : null;
  const later = words ? words.later : "You can check it later under New event or the event.";
  const verb = words ? words.verb : "Leave";
  const waiting = () => Boolean(words) && (anyUncertainWrite() || Boolean(cal?.linkWrite));
  // A link command in flight (K2c-1, review M1): asked about, and on a yes
  // kept to check under the event before the slice is replaced.
  const what = cal?.linkWrite?.family === "question" ? "A question" : "A link";
  if (leavingSlice && cal?.linkWrite && !cal.linkWrite.check && !words) {
    if (!ask(`${what} is still being saved. Leave anyway? You can check it later under the event.`)) return false;
    rememberLinkWrite(cal.linkWrite);
  }
  if (cal?.linkWrite && words && !form) {
    const leave = ask(`${what} is still being saved. ${verb} anyway? ${later}`);
    if (leave) rememberLinkWrite(cal.linkWrite);
    return leave;
  }
  if (!form) return waiting() ? ask(`The result of an event's save is not confirmed. ${later} ${verb} anyway?`) : true;
  let leave = true;
  if (form.busy) leave = ask(`An event is still being saved. ${verb} anyway? Its result will not be shown here. ${later}`);
  else if (form.unconfirmed) leave = form.pending && !words ? true : ask(`The last save of an event is not confirmed. ${verb} without checking? ${later}`);
  else if (form.dirty && DISCARD_QUESTION[form.mode]) leave = ask(DISCARD_QUESTION[form.mode]);
  else if (waiting()) leave = ask(`The result of an event's save is not confirmed. ${later} ${verb} anyway?`);
  if (leave && (form.busy || form.unconfirmed)) rememberUncertainWrite(form);
  return leave;
}

// app.js's "beforeunload": closing or reloading the page loses the only view
// of a save in flight or not confirmed (the form's or a write kept to check),
// and unsaved values. A navigation the app makes on purpose (a sign-out, a
// switch into or out of the athlete workspace) has asked already. The app's
// own probe (app-update.js `workInProgress`, an untrusted event) counts only
// what is being saved; unsaved values are asked about by its `mayLeave`.
export function handleCentralCalendarBeforeUnload(event) {
  if (state.deliberateNavigation) return false;
  const form = state.centralCalendar?.form;
  const saving = Boolean(form && (form.busy || form.unconfirmed)) || anyUncertainWrite() || Boolean(state.centralCalendar?.linkWrite);
  const unsaved = Boolean(form?.dirty) && event?.isTrusted !== false;
  if (!saving && !unsaved) return false;
  event.preventDefault();
  event.returnValue = "An event is not saved or its result is not confirmed.";
  return true;
}

// After the panel's content changed: a sheet's Close (the sheet is modal
// below 1024 px), else the open item's card, else New event.
function focusPanelStart(cal) {
  const doc = globalThis.document;
  const sheetClose = doc?.querySelector?.(".cc-sheet .cc-panel-close");
  if (sheetClose) {
    sheetClose.focus?.();
    return;
  }
  if (cal.form) {
    // The first field; a pending check has none - its Check result.
    (doc?.querySelector?.(".cc-panel [data-cc-focus]") || doc?.querySelector?.('.cc-panel [data-action="central-calendar-event-check-result"]') || doc?.querySelector?.(".cc-panel .cc-panel-close"))?.focus?.({ preventScroll: true });
    return;
  }
  if (cal.panel.open) focusCard(cal.panel.key);
  else doc?.querySelector?.(".cc-new-event")?.focus?.({ preventScroll: true });
}

// `rereadRender` paints the read below when the caller paints the rest itself
// (another item opened: `render` is null here, the handler draws the panel).
function closeEventForm(render, { asked = false, rereadRender = render } = {}) {
  const cal = state.centralCalendar;
  const form = cal.form;
  if (!form) return true;
  if (!asked && !calendarMayBeLeft({ leavingSlice: false })) return false;
  cal.form = null;
  render?.();
  focusPanelStart(cal);
  // A save in flight or not confirmed may have landed: the calendar is read
  // again at once (never the cached answer from before it), and the write is
  // kept to check (centralCalendarMayBeLeft) before it is made a second time.
  if ((form.busy || form.unconfirmed) && !form.pending) void rereadAfterUncertainWrite(cal, rereadRender, form);
  return true;
}

// The line after leaving a write whose result is not known: whether the read
// worked, and where the write waits to be checked. A read that failed says so
// - never "the calendar was read again" over the last calendar loaded.
function uncertainNotice(form, { readFailed }) {
  const title = form.mode === "create" ? oneLineTitle(form.draft.title) : oneLineTitle(form.eventTitle);
  const what = form.mode === "create" ? `“${title || "the new event"}”` : form.mode === "cancel" ? `cancelling “${title || "the event"}”` : form.mode === "values" ? `the details of “${title || "the event"}”` : `the change to “${title || "the event"}”`;
  const how = form.mode === "create"
    ? "New event offers Check result first: use it before creating the event again."
    : form.mode === "values"
      ? "The event's Enter details, Edit and Cancel offer Check result first: use it before entering the details again."
      : `The event's Edit and Cancel offer Check result first: use it before ${form.mode === "cancel" ? "cancelling" : "changing"} the event again.`;
  return readFailed
    ? `The result of ${what} is not confirmed, and the calendar could not be read again, so it may not show the result yet. ${how}`
    : `The result of ${what} is not confirmed. The calendar was read again. ${how}`;
}

// A settled answer's line, when the read after it failed: the calendar on
// screen is the one from before the write.
const READ_FAILED_TAIL = " The calendar could not be read again, so it may not show this yet.";

function oneLineTitle(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

// Whether the read just made failed: the calendar on screen (if any) is the
// last one loaded, not a fresh one (central-calendar-data.js sets these).
function readFailed(cal) {
  return Boolean(cal.error || cal.refreshError);
}

// The calendar read again after the coach left `form`'s write while its result
// was not known; the line says what the read gave. When the write's own answer
// settled meanwhile (lateAnswer), its line wins and this one is not written.
async function rereadAfterUncertainWrite(cal, render, form) {
  invalidateCentralCalendarCache();
  if (state.centralCalendar !== cal) return;
  await loadCentralCalendar({ render, forceRefresh: true });
  if (state.centralCalendar !== cal) return;
  await syncPanelEvent(cal, render);
  if (!centralCalendarUncertainWrites().some((entry) => entry.requestKey === form.requestKey)) return;
  cal.notice = uncertainNotice(form, { readFailed: readFailed(cal) });
  render?.();
}

// The open panel's details against its card (K2b-1d; the internal and the
// independent review): run after every calendar answer applied and after a
// panel opens. A manager's card with details reads them when the panel has no
// read of this card, and again when the card's event revision is not the one
// read (a save here or elsewhere); a card without details drops the read. A
// read already running for the card is awaited, never sent twice; a failed
// read waits for Try again.
let panelRead = null;
// The manager view is read for the open panel of a manager's event with
// details (K2b-1d) or of a manager's planned event (K2c-1: its links, which
// only that view names; the manager's GO (a): the open panel only).
function panelEventWanted(item) {
  if (!item || item.kind !== "event" || item.canManage !== true) return false;
  return centralCalendarEventLinkable(item) || Boolean(item.details && item.details.selected >= 1);
}
function syncPanelEvent(cal, render) {
  const questions = syncPanelQuestions(cal, render);
  const event = syncPanelEventOnly(cal, render);
  const answers = syncPanelAnswers(cal, render);
  return questions || event || answers ? Promise.all([questions, event, answers]) : null;
}

// The event panel package (docs/ai/central-calendar-event-panel-contract.md,
// section 2, Q7): a manager's panel reads each athlete's values with ONE
// GET /api/training-load/weekly of the panel's day, on every open and on
// every move to another event or day - never cached, since an athlete may
// change her answer while the coach looks. The read belongs to the panel
// object it was made for: a new open is a new panel, so a late answer of an
// earlier one is dropped. A reader's panel reads nothing (Q6).
function syncPanelAnswers(cal, render, { force = false } = {}) {
  if (state.centralCalendar !== cal || !cal.panel.open) return null;
  const item = findItemOnDay(cal, cal.panel.key, cal.panel.date);
  const current = cal.panelAnswers;
  // Only a panel that can carry a value reads (no athletes, or nothing linked
  // or folded that asks: no read and no "answers" line).
  if (!ccAnswersReadable(item) && !(ccExternalFollowUpReadable(item) && canManageExternalSchedules())) {
    if (current) cal.panelAnswers = null;
    return null;
  }
  if (!force && current && current.panel === cal.panel && current.key === item.key) return current.loading ? current.promise : null;
  const view = { panel: cal.panel, key: item.key, loading: true, error: "", weekly: null, promise: null };
  cal.panelAnswers = view;
  render?.();
  view.promise = Promise.all(ccAnswersPaths(item).map((path) => fetchCentralCalendarAnswers(path)))
    .then((answers) => ({ weekly: ccMergeWeekly(answers) }), () => ({ failed: true }))
    .then(({ weekly, failed }) => {
      if (state.centralCalendar !== cal || cal.panelAnswers !== view || cal.panel !== view.panel) return;
      view.loading = false;
      if (failed || !weekly) view.error = "failed";
      else view.weekly = weekly;
      render?.();
    });
  return view.promise;
}
function syncPanelEventOnly(cal, render) {
  if (state.centralCalendar !== cal || !cal.panel.open || cal.form) return null;
  const item = findItemOnDay(cal, cal.panel.key, cal.panel.date);
  const view = cal.panelEvent;
  if (!panelEventWanted(item)) {
    if (view) cal.panelEvent = null;
    return null;
  }
  if (view && view.key === item.key) {
    if (view.loading) return panelRead;
    if (view.error || view.event?.revision === item.revision) return null;
  }
  panelRead = loadPanelEvent(cal, render);
  return panelRead;
}
// After every calendar answer drawn: the open panel's reads, and K5-4's one GPS read for the shown range (it never
// holds the cards up; its marks appear when it lands).
setCentralCalendarAppliedHook((cal, render) => {
  const marks = ensureGpsReview(cal, render);
  const panel = syncPanelEvent(cal, render);
  // K6: a club workspace's team memberships, read once (the strip's grouping and dots).
  const org = ensureCentralCalendarSwitcherOrg(cal, render);
  return marks || panel || org ? Promise.all([marks, panel, org]) : null;
});

// K2b-2a-2b (contract 4.1): the open panel of a manager's event reads its
// questions once, only while the club's switch is on (B1, from the catalog
// the event form reads too: one shared read per workspace, dropped by a
// workspace change and by every Settings -> Calendar write, never per card,
// for a reader or in the athlete workspace). A failed or lost catalog read is
// not kept: that panel shows no section and no word, and the next panel open
// reads it again. The questions are read again when the card's
// revision moves or a question write was confirmed (`stale`). A 404 hides the
// section without a word; a failure waits for Try again.
function panelQuestionsWanted(cal, item) {
  const ws = cal.data?.workspace?.type;
  return Boolean(item && item.kind === "event" && item.canManage === true && (ws === "club" || ws === "team"));
}
function syncPanelQuestions(cal, render, { force = false } = {}) {
  if (state.centralCalendar !== cal || !cal.panel.open || cal.form) return null;
  const item = findItemOnDay(cal, cal.panel.key, cal.panel.date);
  const current = cal.panelQuestions;
  if (!panelQuestionsWanted(cal, item)) {
    if (current) cal.panelQuestions = null;
    return null;
  }
  if (!cal.eventCatalog) {
    // The panel object is new on every open: a failure belongs to this open only.
    if (cal.questionsCatalogFailedFor === cal.panel) return null;
    if (!cal.questionsCatalogRead) {
      const panel = cal.panel;
      cal.questionsCatalogRead = ensureEventTypes(cal).then((result) => {
        cal.questionsCatalogRead = null;
        if (state.centralCalendar !== cal) return null;
        if (result?.error || !cal.eventCatalog) {
          cal.questionsCatalogFailedFor = panel;
          return null;
        }
        return syncPanelQuestions(cal, render);
      });
    }
    return cal.questionsCatalogRead;
  }
  if (!centralCalendarCatalogOf(cal).questionsEnabled) {
    if (current) cal.panelQuestions = null;
    return null;
  }
  if (current && current.key === item.key) {
    if (current.loading) return current.promise;
    // A failure waits for Try again; a 404 is read again only when the card's
    // revision moves (the switch may have changed with it).
    if (!force && current.error) return null;
    if (!force && !current.stale && current.revision === item.revision) return null;
  }
  return loadPanelQuestions(cal, item, render);
}

function loadPanelQuestions(cal, item, render) {
  const view = { key: item.key, eventId: item.eventId, revision: item.revision, loading: true, error: "", retry: true, hidden: false, stale: false, read: null, promise: null };
  cal.panelQuestions = view;
  render?.();
  view.promise = fetchCentralCalendarEventQuestions(item.eventId).then((read) => ({ read }), (failure) => ({ info: centralCalendarErrorInfo(failure) })).then(({ read, info }) => {
    if (state.centralCalendar !== cal || cal.panelQuestions !== view) return;
    view.loading = false;
    if (info) {
      // The identical 404 is never explained: the section goes.
      if (info.status === 404) view.hidden = true;
      else {
        view.error = info.status === 401 ? "Please sign in again to see the questions." : "The questions could not be read.";
        view.retry = info.status !== 401;
      }
    } else view.read = read && typeof read === "object" ? read : { questions: [] };
    render?.();
  });
  return view.promise;
}

// The waiting write to check first, if any: a create before New event, an
// edit or a cancel of the same event before its Edit / Cancel.
function pendingEntryFor({ mode, eventId = "" }) {
  const list = centralCalendarUncertainWrites();
  if (mode === "create") return list.find((entry) => entry.mode === "create") || null;
  return list.find((entry) => entry.mode !== "create" && entry.mode !== "link" && entry.mode !== "question" && entry.eventId && entry.eventId === eventId) || null;
}

function openPendingCheck(cal, entry, render) {
  if (cal.form || !entry) return;
  cal.form = newCentralCalendarPendingForm(entry);
  render?.();
  focusPanelStart(cal);
}

// "Forget it without checking…" on a pending check: after a question that
// names what may already have happened, the write is no longer waited for.
const FORGET_QUESTION = Object.freeze({
  create: "Forget this save without checking? If the event was created, creating it again makes a second one: look for it in the calendar first.",
  edit: "Forget this save without checking? If the change was saved, the event already has it: look at the event first.",
  cancel: "Forget this save without checking? If the event was cancelled, it already shows as cancelled: look at the event first.",
  values: "Forget this save without checking? If the details were saved, the event already has them: look at its details first.",
});

function forgetPendingCheck(cal, render) {
  const form = cal.form;
  if (!form?.pending || form.busy) return;
  if (!ask(FORGET_QUESTION[form.mode])) return;
  forgetUncertainWrite(form.requestKey);
  cal.form = null;
  cal.notice = "";
  render?.();
  focusPanelStart(cal);
}

// The types are read once per workspace (the slice is reset on a switch).
// A new form reads the types again when Settings -> Calendar changed them
// while the last form was open (centralCalendarCatalogChanged).
function dropStaleEventTypes(cal) {
  if (!cal.eventTypesStale || cal.form) return;
  cal.eventTypes = null;
  cal.eventCatalog = null;
  cal.eventTypesStale = false;
}

// The types and the rest of the catalog (K2b-1d: the details, the places and
// the teams' default places) - one read, kept for the workspace.
const ensureEventTypes = (cal) => readCentralCalendarCatalog(cal);

function typesErrorOf(info) {
  if (info.status === 401) return { text: "Please sign in again.", retry: false };
  if (info.status === 403 || info.status === 404) return { text: "Events cannot be created in this workspace.", retry: false };
  return { text: "The event types could not be read.", retry: true };
}

function workspaceOwner(cal) {
  const ws = cal.data?.workspace || {};
  const teams = cal.data?.teams || [];
  const label = state.currentUser?.activeWorkspace?.label || "";
  if (ws.type === "club") return { scope: "club", id: String(ws.scopeId), name: label };
  if (ws.type === "team") return { scope: "team", id: String(ws.scopeId), name: teams.find((team) => team.teamId === ws.scopeId)?.name || label };
  return { scope: "user", id: String(state.currentUser?.id || ""), name: "" };
}

// A new event's day: the Day view's day, the selected day when it is shown,
// today when it is shown, else the first displayed day.
function newEventDay(cal) {
  if (cal.view === "day") return cal.anchor;
  const days = centralCalendarDisplayedDays(cal.view, cal.anchor);
  const today = localDateIso();
  if (days.includes(cal.selectedDate)) return cal.selectedDate;
  if (days.includes(today)) return today;
  return days[0] || today;
}

async function loadCreateTypes(form, cal, render) {
  const result = await ensureEventTypes(cal);
  if (state.centralCalendar !== cal || cal.form !== form) return;
  if (result.error) {
    const failure = typesErrorOf(result.error);
    form.loading = false;
    form.loadError = failure.text;
    form.loadRetry = failure.retry;
  } else if (!result.types.length) {
    form.loading = false;
    form.loadError = "No event types are available in this workspace.";
    form.loadRetry = false;
  } else {
    centralCalendarFormTypesLoaded(form, result.types, centralCalendarCatalogOf(cal));
  }
  render?.();
  focusPanelStart(cal);
}

// K2c-3 (docs/ai/central-calendar-k3-plan.md 6.3): Create event → from the
// Builder opens THIS form (one event form in the app), prefilled: the day,
// the first training type, its title, the start time, the plan's athletes (or
// the team, Q8). `form.returnTo` draws the band over it ("Creating an event
// for the Builder") and, once the create is confirmed, takes the coach back
// to the Builder (setCentralCalendarBuilderReturn). Nothing else of the form
// changes for a coach who opens it from the calendar.
let builderReturn = null;
export function setCentralCalendarBuilderReturn(hook) {
  builderReturn = hook;
}

function ownerOfWorkspace() {
  const ws = state.currentUser?.activeWorkspace || {};
  const label = ws.label || "";
  if (ws.type === "club") return { scope: "club", id: String(ws.scopeId), name: label };
  if (ws.type === "team") return { scope: "team", id: String(ws.scopeId), name: label };
  return { scope: "user", id: String(state.currentUser?.id || ""), name: "" };
}

const trainingTypeOf = (types) => (types || []).find((type) => type?.kind === "training") || null;

function prefillFromBuilder(form, cal, prefill) {
  const training = trainingTypeOf(cal.eventTypes);
  if (training) applyCentralCalendarEventType(form, training, cal.eventTypes ? centralCalendarCatalogOf(cal) : null);
  if (prefill.title) {
    form.draft.title = prefill.title;
    form.titleAuto = false;
  }
  if (prefill.startTime) form.draft.startTime = prefill.startTime;
  if (prefill.endTime) form.draft.endTime = prefill.endTime;
}

export async function openCentralCalendarCreateForBuilder(prefill, render) {
  const cal = state.centralCalendar;
  if (!cal || cal.form || !prefill?.day || !canCreateCalendarEvents(state.currentUser?.activeWorkspace?.type)) return false;
  if (pendingEntryFor({ mode: "create" })) return false;
  dropStaleEventTypes(cal);
  cal.anchor = prefill.day;
  cal.selectedDate = prefill.day;
  resetPanelReads(cal);
  cal.panel = closedPanel();
  const form = newCentralCalendarCreateForm({ day: prefill.day, owner: ownerOfWorkspace(), types: cal.eventTypes, targets: prefill.targets || [], catalog: cal.eventTypes ? centralCalendarCatalogOf(cal) : null });
  form.returnTo = { tab: "builder", day: prefill.day, sessionName: prefill.sessionName || "" };
  form.loading = !cal.eventTypes;
  cal.form = form;
  if (!form.loading) prefillFromBuilder(form, cal, prefill);
  render?.();
  if (form.loading) {
    await loadCreateTypes(form, cal, render);
    if (cal.form === form && !form.loadError) {
      prefillFromBuilder(form, cal, prefill);
      render?.();
    }
  }
  return true;
}

// *Back to the Builder* (6.3): the form closes the way Close does (its own
// question when something was typed); nothing is made.
export function centralCalendarBackToBuilder(render) {
  const cal = state.centralCalendar;
  const form = cal?.form;
  if (!form?.returnTo) return false;
  if (!closeEventForm(render)) return false;
  builderReturn?.({ created: null });
  return true;
}

export async function openCreateForm(render, home = null) {
  const cal = state.centralCalendar;
  if (!(home ? canCreateCalendarEvents(state.currentUser?.activeWorkspace?.type) : centralCalendarCanCreateEvents()) || cal.form) return;
  // A create the coach left unconfirmed is checked first (HIGH-1): a second
  // one could be a duplicate.
  const waiting = pendingEntryFor({ mode: "create" });
  if (waiting) return openPendingCheck(cal, waiting, render);
  dropStaleEventTypes(cal);
  const owner = home ? ownerOfWorkspace() : workspaceOwner(cal);
  const teams = cal.data?.teams || [];
  // A team workspace's own team; a club's teams the Groups chips chose.
  const targets = owner.scope === "team"
    ? [{ kind: "team", id: owner.id, name: owner.name }]
    : owner.scope === "club"
      ? teams.filter((team) => cal.filters.teamIds.includes(team.teamId)).map((team) => ({ kind: "team", id: team.teamId, name: team.name || "" }))
      : [];
  const form = newCentralCalendarCreateForm({ day: home?.day || newEventDay(cal), owner, types: cal.eventTypes, targets: home?.target && owner.scope === "club" ? [home.target] : targets, catalog: cal.eventTypes ? centralCalendarCatalogOf(cal) : null });
  form.loading = !cal.eventTypes;
  cal.form = form;
  render?.();
  if (form.loading) await loadCreateTypes(form, cal, render);
  else focusPanelStart(cal);
}

async function loadEditEvent(form, cal, render) {
  const [typesResult, eventResult] = await Promise.all([
    ensureEventTypes(cal),
    fetchCentralCalendarEvent(form.eventId).then((data) => ({ event: data?.event || null }), (error) => ({ error: centralCalendarErrorInfo(error) })),
  ]);
  // K2b-2a-2b: the event's live questions, only while the club's switch is
  // on (read after the catalog said so); a 404 or a failure leaves the
  // section out, and nothing about questions is then sent.
  let questionsRead = null;
  if (!typesResult.error && centralCalendarCatalogOf(cal).questionsEnabled && eventResult.event?.canManage === true && cal.form === form) {
    questionsRead = await fetchCentralCalendarEventQuestions(form.eventId).then((data) => ({ data }), (error) => ({ error: centralCalendarErrorInfo(error) }));
  }
  if (state.centralCalendar !== cal || cal.form !== form) return;
  if (eventResult.error?.status === 404 || (eventResult.event && eventResult.event.canManage !== true)) {
    // The identical 404 (ADR-006), or a reader's view: never a hint why.
    await settleAndReload(cal, render, { notice: eventResult.error ? NOT_AVAILABLE : "This event can no longer be changed in this workspace.", panelKey: form.key, panelDate: form.date });
    return;
  }
  if (eventResult.error || !eventResult.event) {
    form.loading = false;
    form.loadError = eventResult.error?.status === 401 ? "Please sign in again." : "The event could not be read.";
    form.loadRetry = eventResult.error?.status !== 401;
    render?.();
    return;
  }
  const ws = cal.data?.workspace || {};
  const teams = cal.data?.teams || [];
  const label = state.currentUser?.activeWorkspace?.label || "";
  form.rpeFromSessions = (eventResult.event.sessionLinks || []).length > 0;
  if (questionsRead?.data && ws.type !== "platform") form.questions = ccEditFormQuestions(questionsRead.data);
  else if (questionsRead?.error && questionsRead.error.status !== 404) form.questionsNote = "The questions for athletes could not be read, so they stay as they are.";
  centralCalendarEditFormFromEvent(form, eventResult.event, {
    types: typesResult.types || [],
    typesFailed: Boolean(typesResult.error),
    // The platform workspace edits as support: its lists are not the
    // event's own workspace's, so the type and the targets stay as they are.
    readOnly: ws.type === "platform",
    names: {
      club: (id) => (ws.type === "club" && String(ws.scopeId) === id ? label : ""),
      team: (id) => teams.find((team) => String(team.teamId) === id)?.name || "",
    },
  });
  render?.();
  focusPanelStart(cal);
}

async function openEditForm(item, render) {
  const cal = state.centralCalendar;
  if (cal.form || item?.kind !== "event" || item.canManage !== true || item.cancelled) return;
  const form = newCentralCalendarEditForm(item);
  if (!form.eventId) return;
  const waiting = pendingEntryFor({ mode: "edit", eventId: form.eventId });
  if (waiting) return openPendingCheck(cal, waiting, render);
  dropStaleEventTypes(cal);
  cal.form = form;
  render?.();
  await loadEditEvent(form, cal, render);
}

// Enter details (K2b-1d, 21.3): the panel's small form for a manager's event.
// A write of this event left unconfirmed is checked first; the event is read
// again (GET /:id) so the values and the revision are the latest.
async function openValuesForm(item, render) {
  const cal = state.centralCalendar;
  if (cal.form || item?.kind !== "event" || item.canManage !== true || item.cancelled) return;
  const form = newCentralCalendarValuesForm(item);
  if (!form.eventId) return;
  const waiting = pendingEntryFor({ mode: "values", eventId: form.eventId });
  if (waiting) return openPendingCheck(cal, waiting, render);
  cal.form = form;
  render?.();
  await loadValuesEvent(form, cal, render);
}

async function loadValuesEvent(form, cal, render) {
  let result;
  try {
    result = { event: (await fetchCentralCalendarEvent(form.eventId))?.event || null };
  } catch (error) {
    result = { error: centralCalendarErrorInfo(error) };
  }
  if (state.centralCalendar !== cal || cal.form !== form) return;
  if (result.error?.status === 404 || (result.event && result.event.canManage !== true)) {
    await settleAndReload(cal, render, { notice: result.error ? NOT_AVAILABLE : "This event can no longer be changed in this workspace.", panelKey: form.key, panelDate: form.date });
    return;
  }
  if (result.error || !result.event) {
    form.loading = false;
    form.loadError = result.error?.status === 401 ? "Please sign in again." : "The event could not be read.";
    form.loadRetry = result.error?.status !== 401;
    render?.();
    return;
  }
  if (result.event.status === "cancelled") {
    await settleAndReload(cal, render, { notice: "This event was cancelled; its details can no longer be entered.", panelKey: form.key, panelDate: form.date });
    return;
  }
  fillCentralCalendarValuesForm(form, result.event);
  render?.();
  focusPanelStart(cal);
}

function openCancelForm(item, render) {
  const cal = state.centralCalendar;
  if (cal.form || item?.kind !== "event" || item.canManage !== true || item.cancelled) return;
  const form = newCentralCalendarCancelForm(item);
  if (!form.eventId) return;
  const waiting = pendingEntryFor({ mode: "cancel", eventId: form.eventId });
  if (waiting) return openPendingCheck(cal, waiting, render);
  cal.form = form;
  render?.();
  focusPanelStart(cal);
}

// The form is closed and the calendar read again (a settled answer, a refusal
// that changes what is shown, or a stranger's 404); the item's panel stays
// open on its key when it is still there, the one line says why. When that
// read fails the line says so (`readFailedNotice`, else READ_FAILED_TAIL):
// the calendar on screen is the one from before.
async function settleAndReload(cal, render, { notice, readFailedNotice = "", panelKey = "", panelDate = "" } = {}) {
  cal.form = null;
  cal.panelEvent = null;
  if (panelKey && panelDate) cal.panel = { open: true, key: panelKey, date: panelDate, athletes: null, loading: false, error: "" };
  else cal.panel = closedPanel();
  invalidateCentralCalendarCache();
  render?.();
  await loadCentralCalendar({ render, forceRefresh: true });
  if (state.centralCalendar !== cal) return;
  cal.notice = readFailed(cal) ? readFailedNotice || `${notice}${READ_FAILED_TAIL}` : notice;
  render?.();
  focusPanelStart(cal);
  if (cal.panel.open) await loadCentralCalendarDay({ render, forceRefresh: true });
  await syncPanelEvent(cal, render);
}

// K2b-1d (T, 21.9): the open panel of a manager's event with chosen details
// reads the event once (GET /:id, the manager's view) for the details and
// their values. A panel that closed or moved to another item drops it.
async function loadPanelEvent(cal, render) {
  const { key, date } = cal.panel;
  const item = findItemOnDay(cal, key, date);
  if (!panelEventWanted(item)) {
    cal.panelEvent = null;
    return;
  }
  const view = { key, loading: true, error: "", event: null };
  cal.panelEvent = view;
  render?.();
  let event = null;
  let error = "";
  let retry = true;
  try {
    event = (await fetchCentralCalendarEvent(item.eventId))?.event || null;
    if (!event || event.canManage !== true) error = "The details could not be read.";
  } catch (failure) {
    const info = centralCalendarErrorInfo(failure);
    error = info.status === 401 ? "Please sign in again to see the details." : info.status === 404 ? NOT_AVAILABLE : "The details could not be read.";
    retry = info.status !== 401 && info.status !== 404;
  }
  if (state.centralCalendar !== cal || cal.panelEvent !== view) return;
  view.loading = false;
  view.error = error;
  view.retry = retry;
  view.event = error ? null : event;
  render?.();
}

const WRITES = Object.freeze({
  create: (form) => createCentralCalendarEvent(form.sentBody),
  edit: (form) => updateCentralCalendarEvent(form.eventId, form.sentBody),
  cancel: (form) => cancelCentralCalendarEvent(form.eventId, form.sentBody),
  values: (form) => setCentralCalendarEventFields(form.eventId, form.sentBody),
});

// The form's Save / Create event / Cancel event (app.js routes the form's
// submit here). A fresh requestKey for every new send; only Check result
// sends the same one again.
export async function submitCentralCalendarEventForm({ render } = {}) {
  const cal = state.centralCalendar;
  const form = cal.form;
  if (!form || form.busy || form.unconfirmed || form.loading || form.loadError) return;
  const { body, errors, unchanged, confirmClose } = buildCentralCalendarEventRequest(form);
  form.errors = errors;
  form.error = "";
  if (body && confirmClose) {
    // An answered question unticked: the inline step first (GO decision 5).
    form.questions.askClose = true;
    render?.();
    globalThis.document?.querySelector?.('[data-action="central-calendar-event-questions-close-confirm"]')?.focus?.();
    return;
  }
  if (unchanged) {
    form.error = form.mode === "values" ? "Nothing changed: change a detail, or Close." : "Nothing changed: change a field, or Close.";
    render?.();
    return;
  }
  if (!body) {
    form.error = "Check the marked fields.";
    render?.();
    globalThis.document?.querySelector?.('.cc-event-form [aria-invalid="true"], .cc-event-form .cc-field-error')?.closest?.(".cc-field, .cc-fieldset")?.querySelector?.("input, select, textarea")?.focus?.();
    return;
  }
  form.requestKey = newCentralCalendarRequestKey();
  form.sentBody = { requestKey: form.requestKey, ...body };
  await sendEventForm(render);
}

async function sendEventForm(render) {
  const cal = state.centralCalendar;
  const form = cal.form;
  if (!form || form.busy || !form.sentBody) return;
  // A Check result: the same request again, after an answer that was lost.
  const check = form.unconfirmed;
  const current = () => state.centralCalendar === cal && cal.form === form;
  form.busy = true;
  form.error = "";
  render?.();
  let data;
  try {
    data = await WRITES[form.mode](form);
  } catch (error) {
    const info = centralCalendarErrorInfo(error);
    if (!current()) return lateAnswer(cal, render, form, { info, check });
    form.busy = false;
    await refused(form, info, render, { check });
    return;
  }
  if (!current()) return lateAnswer(cal, render, form, { data, check });
  form.busy = false;
  await saved(form, data, render, { check });
}

// Whether an answer settles what happened to the write: a success, or a stated
// refusal (on a Check result, only one given after the request record).
function answerSettles({ info = null, check = false }) {
  if (!info) return true;
  return !(centralCalendarOutcomeUnknown(info) || (check && !centralCalendarCheckSettles(info)));
}

// The coach left the form while its write was in flight. An answer that does
// not settle it changes nothing (the write still waits to be checked). One
// that does is no longer waited for - in any workspace - and, in the one on
// screen, the calendar is read again and the line says what happened. A form
// the coach has open meanwhile is left alone, unless it is the pending check
// of this very write.
async function lateAnswer(cal, render, form, outcome) {
  if (!answerSettles(outcome)) return;
  forgetUncertainWrite(form.requestKey);
  if (state.centralCalendar !== cal) return;
  if (cal.form?.pending && cal.form.requestKey === form.requestKey && !cal.form.busy) cal.form = null;
  const notice = outcome.info ? notDoneText(form, outcome.info) : savedText(form, outcome.data);
  invalidateCentralCalendarCache();
  await loadCentralCalendar({ render, forceRefresh: true });
  if (state.centralCalendar !== cal) return;
  cal.notice = readFailed(cal) ? `${notice}${READ_FAILED_TAIL}` : notice;
  render?.();
  await syncPanelEvent(cal, render);
}

function formTitle(form, event = null) {
  return oneLineTitle(event?.title || (form.mode === "create" ? form.sentBody?.title || form.draft.title : form.eventTitle)) || "The event";
}

function savedText(form, data, { check = false } = {}) {
  const title = formTitle(form, data?.event || null);
  const words = { create: `“${title}” was created.`, edit: `Changes to “${title}” were saved.`, cancel: `“${title}” was cancelled.`, values: `The details of “${title}” were saved.` };
  return `${check ? "Checked: " : ""}${words[form.mode]}${questionsSavedTail(data)}`;
}

// K2b-2a-2b (contract 3.4): what the save did not ask, and the WELLNESS a Day
// off cancelled.
function questionsSavedTail(data) {
  const parts = [];
  const skipped = Array.isArray(data?.questionsSkipped) ? data.questionsSkipped.filter((k) => CC_QUESTION_WORDS[k]) : [];
  if (skipped.length === 2) parts.push("RPE and WELLNESS weren't asked: they can't be asked for this event.");
  else if (skipped[0] === "rpe") parts.push("RPE wasn't asked: it can't be asked for this event.");
  else if (skipped[0] === "wellness") parts.push("WELLNESS wasn't asked: this day's WELLNESS already covers it.");
  const n = Number(data?.dayOffCancelled) || 0;
  if (n > 0) parts.push(`${n} open WELLNESS ${n === 1 ? "check-in" : "check-ins"} on these days ${n === 1 ? "was" : "were"} cancelled.`);
  return parts.length ? ` ${parts.join(" ")}` : "";
}

// A settled refusal of a write the coach no longer has open as a form (a late
// answer, a pending check): what was not done, and why when the code says.
function notDoneText(form, info, { check = false } = {}) {
  const title = formTitle(form);
  const head = { create: `“${title}” was not created.`, edit: `The change to “${title}” was not saved.`, cancel: `“${title}” was not cancelled.`, values: `The details of “${title}” were not saved.` }[form.mode];
  const why = info.status === 404
    ? form.mode === "create" ? " Events cannot be created in this workspace now." : ` ${NOT_AVAILABLE}`
    : info.code === "event_changed" ? ` The event was changed meanwhile; ${form.mode === "values" ? "enter the details again" : "make your change again"}.`
      : info.code === "event_cancelled" ? " The event was cancelled meanwhile."
        : " Nothing was saved; you can make it again.";
  return `${check ? "Checked: " : ""}${head}${why}`;
}

// The sentence of a stated refusal: nothing was saved.
const FIELD_OF_CODE = Object.freeze({
  invalid_type: "eventTypeId", type_not_available: "eventTypeId", invalid_title: "title", invalid_day: "day", invalid_time: "endTime",
  invalid_location: "location", invalid_notes: "notes", invalid_targets: "targets", target_not_available: "targets", invalid_expects: "expects",
  invalid_reason: "reason",
  // K2b-1d: the place and the details of the event form.
  location_not_available: "placeChoice", invalid_fields: "fieldIds", field_not_available: "fieldIds",
});
const FIELD_TEXT = Object.freeze({
  invalid_type: "Choose a type.",
  type_not_available: "This type is not available here any more. Choose another one.",
  invalid_title: "Use 1 to 120 visible characters.",
  invalid_day: "Check the days.",
  invalid_time: "Check the times: an end needs a start and comes after it.",
  invalid_location: "Use at most 120 visible characters.",
  invalid_notes: "Use at most 2000 characters.",
  invalid_targets: "Choose at least one group or athlete.",
  target_not_available: "One of the chosen groups or athletes is not available in this workspace on that day.",
  invalid_expects: "Choose from the list.",
  invalid_reason: "Use at most 500 characters.",
  location_not_available: "This place is not available any more (it may have been archived). Choose another one.",
  invalid_fields: "Check the list of details: at most 30, each once.",
  field_not_available: "One of these details is not available any more (it may have been archived). Remove it, or choose another.",
});

export function centralCalendarEventErrorText(info) {
  if (info.status === 401) return "Please sign in again. Nothing was saved.";
  if (info.code === "workspace_required") return "Open the club's workspace to create or change its events. Nothing was saved.";
  if (info.status === 403) return "Events cannot be created or changed in this workspace. Nothing was saved.";
  if (info.code === "try_again") return "The calendar is busy. Nothing was saved; try again in a moment.";
  if (info.code === "nothing_to_change") return "Nothing changed: change a field, or Close.";
  if (info.code === "invalid_timezone") return "Check the training location time zone. Nothing was saved.";
  if (FIELD_OF_CODE[info.code] || info.code === "invalid_value") return "Check the marked fields. Nothing was saved.";
  if (info.code === "invalid_values") return "The details could not be read as sent. Nothing was saved.";
  return "Nothing was saved. Try again.";
}

function checkNoteText(info) {
  if (centralCalendarOutcomeUnknown(info)) return "No answer again. The result is still not confirmed.";
  if (info.status === 401) return "The check could not be done: you are signed out. Sign in again in a new tab, then Check result here.";
  if (info.status === 404) return "The check could not be done: this event is not available in this workspace now. The result is still not confirmed.";
  if (info.status === 403) return "The check could not be done: this workspace cannot change events now. The result is still not confirmed.";
  if (info.code === "request_key_reused") return "The check could not be done. Close without checking, then look for the event in the calendar before saving it again.";
  if (info.code === "try_again") return "The check could not be done: the server was busy. The result is still not confirmed; Check result again in a moment.";
  return "The check could not be done. The result is still not confirmed; Check result again in a moment.";
}

async function refused(form, info, render, { check = false } = {}) {
  const cal = state.centralCalendar;
  // A lost answer, or a Check result answered before the server read its
  // request record: what happened to the first write is still not known,
  // so nothing here may say "Nothing was saved" or unlock the form.
  if (centralCalendarOutcomeUnknown(info) || (check && !centralCalendarCheckSettles(info))) {
    form.unconfirmed = true;
    form.checkNote = check ? checkNoteText(info) : "";
    render?.();
    globalThis.document?.querySelector?.('[data-action="central-calendar-event-check-result"]')?.focus?.();
    return;
  }
  // Settled: nothing was saved under this key.
  forgetUncertainWrite(form.requestKey);
  form.unconfirmed = false;
  form.checkNote = "";
  if (form.pending) {
    // A pending check has no fields to mark: it closes with what was not done.
    await settleAndReload(cal, render, { notice: notDoneText(form, info, { check: true }), panelKey: form.key, panelDate: form.date });
    return;
  }
  if (info.status === 404) {
    await settleAndReload(cal, render, { notice: form.mode === "create" ? "Events cannot be created in this workspace now. Nothing was saved." : NOT_AVAILABLE });
    return;
  }
  if (form.mode === "values" && info.code === "invalid_value") {
    // The detail it names is marked; a refusal that names none of this form's
    // details (a race on a detail's limits) says so in words.
    const marked = Boolean(info.fieldId) && (form.fields || []).some((field) => field.fieldId === info.fieldId);
    if (marked) form.errors = { ...form.errors, [`value:${info.fieldId}`]: "This value is not accepted for this detail. Check it." };
    form.error = marked ? centralCalendarEventErrorText(info) : "A value was not accepted. Check the details and save again. Nothing was saved.";
    render?.();
    return;
  }
  if (form.mode === "values" && info.code === "field_not_available") {
    await settleAndReload(cal, render, {
      notice: "Nothing was saved: one of these details is no longer on the event. It is shown as it is now; enter the details again.",
      panelKey: form.key, panelDate: form.date,
    });
    return;
  }
  if (info.code === "event_changed" || info.code === "event_cancelled") {
    // The form was made from an event that changed or was cancelled: it
    // closes, the calendar is read again, and the panel shows it as it is -
    // or, when that read fails, the line says it could not be read.
    await settleAndReload(cal, render, {
      notice: info.code === "event_changed"
        ? `Nothing was saved: this event was changed meanwhile. It is shown as it is now; ${form.mode === "values" ? "enter the details again" : "make your change again"}.`
        : form.mode === "values" ? "Nothing was saved: this event was cancelled meanwhile; its details can no longer be entered." : "Nothing was saved: this event was cancelled meanwhile and can no longer be changed.",
      readFailedNotice: info.code === "event_changed" ? "Nothing was saved: this event was changed meanwhile, and the calendar could not be read again. Read it again to see the event as it is now before changing it." : "",
      panelKey: form.key, panelDate: form.date,
    });
    return;
  }
  if (info.code === "question_already_asked") {
    await settleAndReload(cal, render, { notice: `Nothing was saved. ${CC_FORM_QUESTION_TEXT.question_already_asked}`, panelKey: form.key, panelDate: form.date });
    return;
  }
  if (info.code === "questions_off") {
    // Turned off meanwhile: the section goes, the catalog is read again later.
    form.questions = null;
    cal.eventTypesStale = true;
    form.error = `${CC_FORM_QUESTION_TEXT.questions_off} Nothing was saved. Save again without the questions.`;
    render?.();
    return;
  }
  if (CC_FORM_QUESTION_TEXT[info.code]) {
    if (form.questions) form.questions.confirmClose = false;
    form.error = `${CC_FORM_QUESTION_TEXT[info.code]} Nothing was saved.`;
    render?.();
    return;
  }
  const field = FIELD_OF_CODE[info.code];
  if (field && fieldShown(form, field)) {
    form.errors = { ...form.errors, [field]: FIELD_TEXT[info.code] };
    form.error = centralCalendarEventErrorText(info);
  } else {
    // The refused field is not on this form (a cancel's, or a read-only
    // type or targets): its sentence is the form's own line.
    form.error = field ? `${FIELD_TEXT[info.code]} Nothing was saved.` : centralCalendarEventErrorText(info);
  }
  render?.();
}

function fieldShown(form, field) {
  if (form.mode === "cancel") return field === "reason";
  if (form.mode === "values") return false;
  if (field === "targets") return !form.readOnlyTargets;
  if (field === "eventTypeId") return !form.readOnlyType;
  return field !== "reason";
}

async function saved(form, data, render, { check = false } = {}) {
  const cal = state.centralCalendar;
  const event = data?.event || null;
  forgetUncertainWrite(form.requestKey);
  const notice = savedText(form, data, { check });
  cal.form = null;
  // K2c-3: made from the Builder - back to it, the new event in its day's row.
  if (form.returnTo && form.mode === "create" && event && builderReturn) {
    invalidateCentralCalendarCache();
    builderReturn({ created: event, day: form.returnTo.day });
    return;
  }
  // The event's panel on the day the coach was on when it is still one of
  // the event's days, else its first day; the range follows that day.
  const eventId = event?.id || form.eventId;
  const from = event?.day || form.draft.day || form.date;
  const to = event?.endDay || from;
  const day = form.date && form.date >= from && form.date <= to ? form.date : from;
  if (eventId && day) {
    if (!centralCalendarDisplayedDays(cal.view, cal.anchor).includes(day)) cal.anchor = day;
    cal.selectedDate = day;
  }
  await settleAndReload(cal, render, { notice, panelKey: eventId && day ? `event:${eventId}:${day}` : "", panelDate: day });
}

function findItemOnDay(cal, key, date) {
  if (!key || !isIsoDate(date)) return null;
  return (centralCalendarShownData(cal)?.days || []).find((day) => day.date === date)?.items?.find((item) => item.key === key) || null;
}

// The form's fields (app.js routes "input" and "change" here): the value goes
// into the draft; a choice that changes other fields or counts (the type,
// a target, an expectation, the athlete search) draws the form again, a typed
// value does not (the input already shows it). A sent form is locked: its
// body is fixed until its result is known. Returns whether the target was
// the form's.
// ---------------------------------------------------------------------------
// K2c-1 (docs/ai/central-calendar-k2c-plan.md 1.1): the link commands of an
// event. One at a time (cal.linkWrite in flight; a command whose result is
// not confirmed waits in the uncertain-writes memory, mode "link", and keeps
// the panel's buttons off until its Check result settles it). A refused
// command is never sent again by itself; pressing again makes a new key.
// ---------------------------------------------------------------------------
function linkEntries() {
  return centralCalendarUncertainWrites().filter((entry) => entry.mode === "link" || entry.mode === "question");
}

function linkLockedFor(cal, item) {
  if (cal.linkWrite) return true;
  if (!item) return false;
  return linkEntries().some((entry) => entry.panelKey === item.key || (item.kind === "event" && entry.eventId === item.eventId));
}

function rememberLinkWrite(spec) {
  const key = workspaceKeyOf();
  if (!key) return;
  const entry = {
    mode: spec.family === "question" ? "question" : "link", act: spec.act, kind: spec.kind || "", questionId: spec.questionId || "", eventId: spec.eventId, eventTitle: spec.eventTitle, requestKey: spec.requestKey,
    path: spec.path, sentBody: spec.body, name: spec.name, panelKey: spec.panelKey, date: spec.date, eventKey: spec.eventKey,
    pairKey: spec.pairKey || "", method: spec.method || "POST",
  };
  uncertainWrites.set(key, [...(uncertainWrites.get(key) || []).filter((other) => other.requestKey !== spec.requestKey), entry]);
}

// The newer of the card's revision and the manager view's.
function eventRevisionOf(cal, event) {
  const view = cal.panelEvent && cal.panelEvent.key === event.key ? cal.panelEvent.event : null;
  return Math.max(Number(event.revision) || 0, Number(view?.revision) || 0);
}

// The command a pressed button names, from the open panel and the calendar
// answer (never from the button's own text).
function linkSpecOf(cal, dataset) {
  const panelItem = findItemOnDay(cal, cal.panel.key, cal.panel.date);
  if (!panelItem) return null;
  const act = dataset.act || "";
  let event = panelItem;
  let name = "";
  let pairKey = "";
  const fields = {};
  if (act === "delete-event") {
    // v93: only from its open step, on the event as it is now.
    if (!centralCalendarDeleteOffered(panelItem, cal) || !cal.deleteStep || cal.deleteStep.eventKey !== panelItem.key
      || cal.deleteStep.revision !== panelItem.revision) return null;
    name = centralCalendarTitle(panelItem);
    pairKey = centralCalendarDeleteRefusedKey(panelItem.eventId);
  } else if (act === "add-activity" || act === "add-rpe") {
    // K5-3: only an offer the panel shows now (the rule over the loaded answer, a refused pair excluded).
    const offer = centralCalendarAddToEventOffers(cal.data, panelItem, cal.linkRefused).find((entry) => entry.item.key === dataset.eventKey && !entry.refused);
    if (!offer || (act === "add-activity") !== (panelItem.kind === "activity")) return null;
    event = offer.item;
    if (act === "add-activity") fields.activityId = String(panelItem.links.activityIds[0]);
    else fields.externalScheduleId = String(panelItem.links.externalScheduleId);
    name = centralCalendarTitle(panelItem);
    pairKey = centralCalendarRefusedPairKey(event.eventId, panelItem);
  } else if (act === "link-to-event") {
    if (panelItem.kind !== "planned") return null;
    event = findItemOnDay(cal, dataset.eventKey, panelItem.date);
    if (!centralCalendarEventLinkable(event)) return null;
    fields.logicalSessionIds = panelItem.links?.logicalSessionIds || [];
    if (!fields.logicalSessionIds.length) return null;
    name = centralCalendarTitle(panelItem);
    pairKey = centralCalendarRefusedPairKey(event.eventId, panelItem);
  } else {
    if (!centralCalendarEventLinkable(panelItem)) return null;
    if (act === "link-session") {
      const planned = findItemOnDay(cal, dataset.plannedKey, panelItem.date);
      if (planned?.kind !== "planned") return null;
      fields.logicalSessionIds = planned.links?.logicalSessionIds || [];
      if (!fields.logicalSessionIds.length) return null;
      name = centralCalendarTitle(planned);
      pairKey = centralCalendarRefusedPairKey(event.eventId, planned);
    } else if (act === "link-activity") {
      const activity = findItemOnDay(cal, dataset.activityKey, panelItem.date);
      if (activity?.kind !== "activity" || !activity.links?.activityIds?.[0]) return null;
      fields.activityId = String(activity.links.activityIds[0]);
      name = centralCalendarTitle(activity);
      pairKey = centralCalendarRefusedPairKey(event.eventId, activity);
    } else if (act === "unlink-sessions") {
      const view = cal.panelEvent?.key === event.key ? cal.panelEvent.event : null;
      if (!view) return null;
      const { groups, orphaned } = centralCalendarSessionLinkGroups(view, event.date);
      if (dataset.group === "orphaned") fields.linkIds = orphaned;
      else {
        const group = groups.find((entry) => entry.key === dataset.group);
        fields.linkIds = group?.linkIds || [];
        name = group?.name || "Training";
      }
      if (!fields.linkIds.length) return null;
    } else if (act === "unlink-activity") {
      const view = cal.panelEvent?.key === event.key ? cal.panelEvent.event : null;
      const link = (view?.activityLinks || []).find((entry) => String(entry.activityId) === String(dataset.activityId));
      if (!link) return null;
      fields.activityId = String(link.activityId);
    } else if (act !== "align-confirm" && act !== "align-results") return null;
  }
  const wire = wireOf(act);
  const requestKey = newCentralCalendarRequestKey();
  const request = centralCalendarLinkRequest(wire, {
    eventId: event.eventId, requestKey, expectedRevision: eventRevisionOf(cal, event), ...fields, confirmDisableWithResults: act === "align-results",
  });
  return {
    act, wire, requestKey, path: request.path, method: request.method || "POST", body: request.body, name, pairKey,
    eventId: event.eventId, eventKey: event.key, eventTitle: centralCalendarTitle(event), date: event.date,
    panelKey: panelItem.key, plannedKey: dataset.plannedKey || "", activityKey: dataset.activityKey || "",
    group: dataset.group || "", activityId: fields.activityId || "",
  };
}

// The Align row's second step, tied to the event as it is now (review LOW).
function alignStepOf(item, stage, resultCount = null) {
  return { eventKey: item.key, stage, resultCount, revision: item.revision, expects: (item.expects || []).join(",") };
}

function focusLinkControl(selector) {
  globalThis.document?.querySelector?.(`.cc-panel-links ${selector}`)?.focus?.({ preventScroll: false });
}

// After a settled command the confirmation is brought into view (review LOW:
// on a phone the sheet's Close is far above it): the section's status line,
// else its heading.
function focusLinkStatus() {
  const doc = globalThis.document;
  const target = doc?.querySelector?.(".cc-panel-links .cc-link-message") || doc?.querySelector?.("#ccLinksTitle");
  target?.focus?.({ preventScroll: true });
  target?.scrollIntoView?.({ block: "nearest" });
}

// The route a pressed act sends to ("align-confirm" / "align-results" are the
// Align row's second step, review M6).
function wireOf(act) {
  if (String(act).startsWith("question-")) return "question";
  if (act === "link-to-event") return "link-session";
  if (act === "add-activity") return "link-activity";
  if (act === "align-confirm" || act === "align-results") return "align";
  return act;
}

// The words a link command's result is shown in (review M4): in the open
// panel's own line when its links section is there, else the screen's notice
// line (the panel closed, the event was cancelled, a 404 closed it).
// `at`: a question command's spec - its line is drawn in the row that sent it
// (contract 4.3), by the question's id, else its kind.
function showLinkText(cal, text, { alert = false, family = "link", at = null } = {}) {
  const item = cal.panel.open ? findItemOnDay(cal, cal.panel.key, cal.panel.date) : null;
  const sectionShown = item && (family === "question"
    ? Boolean(cal.panelQuestions && cal.panelQuestions.key === item.key && !cal.panelQuestions.hidden)
    : centralCalendarEventLinkable(item) || item.kind === "planned" || item.kind === "activity" || item.kind === "external");
  if (sectionShown) {
    cal.linkMessage = { panelKey: item.key, text, alert, family, at: at ? { kind: at.kind || "", questionId: at.questionId || "" } : null };
    cal.notice = "";
  } else {
    cal.linkMessage = null;
    cal.notice = text;
  }
}

async function startLinkWrite(cal, dataset, render) {
  if (cal.form || cal.questionStep || linkLockedFor(cal, findItemOnDay(cal, cal.panel.key, cal.panel.date))) return;
  // The Align row's first press only shows its step (review M6).
  if (dataset.act === "align") {
    const item = findItemOnDay(cal, cal.panel.key, cal.panel.date);
    if (!centralCalendarEventLinkable(item)) return;
    cal.alignStep = alignStepOf(item, "confirm");
    cal.linkMessage = null;
    render?.();
    focusLinkControl('[data-act="align-confirm"]');
    return;
  }
  const spec = linkSpecOf(cal, dataset);
  if (!spec) return;
  await sendLinkWrite(cal, spec, render);
}

async function sendLinkWrite(cal, spec, render, { check = false } = {}) {
  cal.linkWrite = { ...spec, check };
  cal.linkMessage = check ? cal.linkMessage : null;
  render?.();
  let data = null;
  let info = null;
  try {
    data = await sendCentralCalendarLinkWrite(spec.path, spec.body, spec.method);
  } catch (failure) {
    info = centralCalendarErrorInfo(failure);
  }
  if (state.centralCalendar !== cal) {
    // The workspace changed while it was in flight (review M1): the leave
    // question kept it to check; a settled answer ends that wait.
    if (!info || (!centralCalendarOutcomeUnknown(info) && (!check || checkSettlesFor(spec, info)))) forgetUncertainWrite(spec.requestKey);
    return;
  }
  cal.linkWrite = null;
  const family = spec.family === "question" ? "question" : "link";
  if (!info) {
    forgetUncertainWrite(spec.requestKey);
    if (family === "question") await questionSettled(cal, spec, data, render);
    else await linkSettled(cal, spec, data, render);
    return;
  }
  if (centralCalendarOutcomeUnknown(info)) {
    rememberLinkWrite(spec);
    if (family === "question") cal.questionStep = null;
    if (check) showLinkText(cal, "No answer again. The result is still not confirmed.", { family, at: spec });
    else cal.linkMessage = null;
    render?.();
    return;
  }
  if (check && !checkSettlesFor(spec, info)) {
    showLinkText(cal, linkCheckNoteText(info), { family, at: spec });
    render?.();
    return;
  }
  forgetUncertainWrite(spec.requestKey);
  if (family === "question") await questionRefused(cal, spec, info, render);
  else await linkRefused(cal, spec, info, render);
}

function linkCheckNoteText(info) {
  if (info.status === 401) return "The check could not be done: you are signed out. Sign in again in a new tab, then Check result here.";
  if (info.status === 404) return "The check could not be done: this event is not available in this workspace now. The result is still not confirmed.";
  if (info.status === 403) return "The check could not be done: this workspace cannot change events now. The result is still not confirmed.";
  if (info.code === "try_again") return "The check could not be done: the server was busy. The result is still not confirmed; Check result again in a moment.";
  return "The check could not be done. The result is still not confirmed; Check result again in a moment.";
}

// `openPanel`: the check starts from the calendar's line (review M5), so the
// panel of that write opens first - its own panel, else the event's - and its
// result is shown there.
async function checkLinkWrite(cal, entry, render, { openPanel = false } = {}) {
  if (cal.linkWrite || cal.form) return;
  if (openPanel) {
    const target = findItemOnDay(cal, entry.panelKey, entry.date) ? entry.panelKey : findItemOnDay(cal, entry.eventKey, entry.date) ? entry.eventKey : "";
    if (target && !(cal.panel.open && cal.panel.key === target)) {
      cal.panel = { open: true, key: target, date: entry.date, athletes: null, loading: false, error: "" };
      cal.panelEvent = null;
      cal.linkMessage = null;
      cal.alignStep = null;
      cal.questionStep = null;
      cal.panelQuestions = null;
      render?.();
      void syncPanelEvent(cal, render);
    }
  }
  const spec = {
    family: entry.mode === "question" ? "question" : "link", kind: entry.kind || "", questionId: entry.questionId || "",
    act: entry.act, wire: wireOf(entry.act), requestKey: entry.requestKey,
    path: entry.path, method: entry.method || "POST", body: entry.sentBody, name: entry.name, pairKey: entry.pairKey, eventId: entry.eventId,
    eventKey: entry.eventKey, eventTitle: entry.eventTitle, date: entry.date, panelKey: entry.panelKey,
  };
  await sendLinkWrite(cal, spec, render, { check: true });
}

// The calendar read again after a link command (the panel stays where it is,
// or moves to the event after a planned card's link: the card folded under it).
async function rereadForLinks(cal, render, { panelKey, panelDate }) {
  invalidateCentralCalendarCache();
  if (panelKey && panelDate) {
    if (cal.panel.key !== panelKey) cal.panelEvent = null;
    cal.panel = { open: true, key: panelKey, date: panelDate, athletes: null, loading: false, error: "" };
  }
  await loadCentralCalendar({ render, forceRefresh: true });
  if (state.centralCalendar !== cal) return false;
  if (cal.panel.open && !findItemOnDay(cal, cal.panel.key, cal.panel.date)) cal.panel = closedPanel();
  if (cal.panel.open) await loadCentralCalendarDay({ render, forceRefresh: true });
  await syncPanelEvent(cal, render);
  return true;
}

async function linkSettled(cal, spec, data, render) {
  if (spec.act === "delete-event") {
    // A confirmed delete is authoritative even if the next calendar read fails.
    // Remove every occurrence, including the filtered answers retained during refresh.
    const answers = [cal, cal.kindsAnswer, cal.switcher?.answer];
    for (const answer of answers) {
      if (!answer?.data?.days) continue;
      answer.data = {
        ...answer.data,
        days: answer.data.days.map((day) => ({
          ...day,
          items: (day.items || []).filter((item) => item.kind !== "event" || item.eventId !== spec.eventId),
        })),
      };
    }
    cal.deleteStep = null;
    if (cal.panel.open && cal.panel.key === spec.panelKey) cal.panel = closedPanel();
    if (!(await rereadForLinks(cal, render, {}))) return;
    cal.linkMessage = null;
    cal.notice = centralCalendarDeleteEventDone(spec.eventTitle);
    render?.();
    return;
  }
  const fromPlanned = spec.act === "link-to-event";
  // K5-3: an added activity or RPE request folds into the event, so the panel moves there too.
  const added = spec.act === "add-activity" || spec.act === "add-rpe";
  const stayed = cal.panel.open && cal.panel.key === spec.panelKey;
  const target = stayed ? (fromPlanned || added ? { panelKey: spec.eventKey, panelDate: spec.date } : { panelKey: spec.panelKey, panelDate: cal.panel.date }) : {};
  if (!(await rereadForLinks(cal, render, target))) return;
  const event = findItemOnDay(cal, spec.eventKey, spec.date);
  const text = added ? "" : centralCalendarLinkDoneText(spec.wire, { name: spec.name, data, event });
  const done = added ? centralCalendarAddToEventDone(event || { title: spec.eventTitle })
    : fromPlanned ? `Linked to “${spec.eventTitle}”.${text.replace(/^Linked “[^”]*”\./, "")}` : text;
  if (spec.wire === "align") {
    cal.alignStep = null;
    const alignment = data?.alignment || {};
    // Nothing could change from here: not offered again until the event moves.
    // Some trainings could not change here (review N2): not offered again
    // until the event's revision moves, whatever else changed.
    cal.alignBlocked = (Number(alignment.notAllowed) || 0) > 0 && event ? { eventId: spec.eventId, revision: event.revision } : null;
  }
  showLinkText(cal, readFailed(cal) ? `${done}${READ_FAILED_TAIL}` : done);
  render?.();
  if (stayed) focusLinkStatus();
}

async function linkRefused(cal, spec, info, render) {
  if (info.code === "has_existing_results" && spec.wire === "align") {
    // The server's own gate asks in the Align row: [Stop asking] sends a new
    // key with confirmDisableWithResults, [Not now] nothing (review M6).
    const item = findItemOnDay(cal, spec.eventKey, spec.date);
    cal.alignStep = item ? alignStepOf(item, "results", info.resultCount) : null;
    cal.linkMessage = null;
    render?.();
    focusLinkControl('[data-act="align-results"]');
    return;
  }
  cal.alignStep = null;
  if (spec.act === "delete-event") cal.deleteStep = null;
  if (centralCalendarLinkRefusalRemembered(info) && spec.pairKey) cal.linkRefused.set(spec.pairKey, { code: info.code, revision: spec.body.expectedRevision });
  const text = centralCalendarLinkRefusalText(info);
  if (centralCalendarLinkRefusalRereads(info)) {
    const stayed = cal.panel.open && cal.panel.key === spec.panelKey;
    if (!(await rereadForLinks(cal, render, stayed ? { panelKey: spec.panelKey, panelDate: cal.panel.date } : {}))) return;
  }
  showLinkText(cal, text, { alert: true });
  render?.();
}

// ---------------------------------------------------------------------------
// K2b-2a-2b (contract 4.3, 5): the question commands of the open panel - Ask,
// Move time, Remove - through the link commands' one-at-a-time path (family
// "question", memory mode "question"). Each opens an inline step first; only
// its send button sends, with a fresh key; Check result sends the same again.
// ---------------------------------------------------------------------------
function checkSettlesFor(spec, info) {
  return spec.family === "question" ? ccQuestionCheckSettles(info, centralCalendarCheckSettles) : centralCalendarLinkCheckSettles(info);
}

function questionPanelItem(cal) {
  const item = cal.panel.open ? findItemOnDay(cal, cal.panel.key, cal.panel.date) : null;
  const pq = cal.panelQuestions;
  if (!item || !pq || pq.key !== item.key || pq.loading || pq.error || pq.hidden || !pq.read) return null;
  return item;
}

function panelQuestionById(cal, id) {
  return ccPanelQuestionList(cal.panelQuestions?.read).find((q) => q.id === id) || null;
}

function focusQuestionControl(selector) {
  globalThis.document?.querySelector?.(`.cc-panel-questions ${selector}`)?.focus?.({ preventScroll: false });
}

function openQuestionStep(cal, dataset, render) {
  const item = questionPanelItem(cal);
  if (!item || cal.form || cal.questionStep || cal.alignStep || linkLockedFor(cal, item)) return;
  const act = dataset.act;
  let step = null;
  if (act === "ask-open") {
    const kind = dataset.kind || "";
    const live = ccPanelQuestionList(cal.panelQuestions.read).some((q) => q.kind === kind && q.status === "live");
    if (!CC_QUESTION_KINDS.includes(kind) || live || item.cancelled) return;
    step = { act: "ask", kind, questionId: "", window: { kind: "after_event", date: "", from: "", to: "" } };
  } else {
    const q = panelQuestionById(cal, dataset.questionId || "");
    if (!q || q.status !== "live") return;
    if (act === "move-open") {
      if ((Number(q.counts?.answered) || 0) > 0) return;
      const w = q.window || {};
      step = { act: "move", kind: q.kind, questionId: q.id, window: { kind: CC_WINDOW_KINDS.includes(w.kind) ? w.kind : "after_event", date: w.kind === "custom" ? w.date || "" : "", from: w.kind === "custom" ? w.from || "" : "", to: w.kind === "custom" ? w.to || "" : "" } };
    } else if (act === "remove-open") step = { act: "remove", kind: q.kind, questionId: q.id, window: null };
    else return;
  }
  cal.questionStep = { ...step, eventKey: item.key, revision: item.revision, error: "" };
  cal.linkMessage = null;
  render?.();
  focusQuestionControl(step.act === "remove" ? '[data-act="send"]' : 'input[type="radio"]:checked');
}

function questionSpecOf(cal) {
  const item = questionPanelItem(cal);
  const step = cal.questionStep;
  if (!item || !step || step.eventKey !== item.key) return null;
  const body = { expectedRevision: eventRevisionOf(cal, item) };
  let path = "";
  if (step.act === "ask") {
    body.kind = step.kind;
    body.window = ccWindowWire(step.window);
    path = centralCalendarQuestionPath(item.eventId);
  } else if (step.act === "move") {
    body.window = ccWindowWire(step.window);
    path = centralCalendarQuestionPath(item.eventId, step.questionId, "move");
  } else if (step.act === "remove") {
    path = centralCalendarQuestionPath(item.eventId, step.questionId, "remove");
  } else return null;
  const requestKey = newCentralCalendarRequestKey();
  return {
    family: "question", act: `question-${step.act}`, wire: "question", kind: step.kind, questionId: step.questionId || "",
    requestKey, path, body: { requestKey, ...body }, name: CC_QUESTION_WORDS[step.kind] || "",
    eventId: item.eventId, eventKey: item.key, eventTitle: centralCalendarTitle(item), date: item.date, panelKey: item.key,
  };
}

async function sendQuestionStep(cal, render) {
  const step = cal.questionStep;
  const item = questionPanelItem(cal);
  if (!step || !item || cal.form || cal.linkWrite || linkLockedFor(cal, item)) return;
  if (step.window) {
    const error = ccWindowFieldError(ccQuestionEventOfCard(item), step.window);
    if (error) {
      step.error = error;
      render?.();
      return;
    }
  }
  const spec = questionSpecOf(cal);
  if (!spec) return;
  step.error = "";
  await sendLinkWrite(cal, spec, render);
}

// The event and its questions read again (the card's counts, the lists).
async function rereadForQuestions(cal, render, spec) {
  if (cal.panelQuestions && cal.panelQuestions.key === spec.panelKey) cal.panelQuestions.stale = true;
  const stayed = cal.panel.open && cal.panel.key === spec.panelKey;
  return rereadForLinks(cal, render, stayed ? { panelKey: spec.panelKey, panelDate: cal.panel.date } : {});
}

async function questionSettled(cal, spec, data, render) {
  cal.questionStep = null;
  if (!(await rereadForQuestions(cal, render, spec))) return;
  const after = spec.questionId ? panelQuestionById(cal, spec.questionId) : null;
  const done = ccQuestionDoneText(spec.act, { kind: spec.kind, closed: after?.status === "closed_early" });
  showLinkText(cal, readFailed(cal) ? `${done}${READ_FAILED_TAIL}` : done, { family: "question", at: spec });
  render?.();
  const doc = globalThis.document;
  const target = doc?.querySelector?.(".cc-panel-questions .cc-link-message") || doc?.querySelector?.("#ccQuestionsTitle");
  target?.focus?.({ preventScroll: true });
  // The line sits in its row, below the names: brought into view.
  target?.scrollIntoView?.({ block: "nearest" });
}

async function questionRefused(cal, spec, info, render) {
  const text = ccPanelRefusalText(info, spec.act);
  const step = cal.questionStep;
  // Only while that step's panel is still open; else the sentence goes to the screen's line.
  if (ccPanelRefusalKeepsStep(info) && step && step.eventKey === spec.panelKey && cal.panel.open && cal.panel.key === spec.panelKey) {
    // Another time can be chosen in the same step; a new press is a new key.
    step.error = `${text}${/Nothing was saved/.test(text) ? "" : " Nothing was saved."}`;
    render?.();
    return;
  }
  cal.questionStep = null;
  if (info.code === "questions_off") cal.eventTypesStale = true;
  if (ccPanelRefusalRereads(info)) {
    if (info.code === "questions_off") dropStaleEventTypes(cal);
    if (!(await rereadForQuestions(cal, render, spec))) return;
  }
  showLinkText(cal, text, { alert: true, family: "question", at: spec });
  render?.();
  globalThis.document?.querySelector?.(".cc-panel-questions .cc-link-message")?.scrollIntoView?.({ block: "nearest" });
}

function handleQuestionStepInput(target, render) {
  const cal = state.centralCalendar;
  const step = cal?.questionStep;
  if (!step || !step.window || cal.linkWrite) return true;
  const dataset = target.dataset || {};
  if (dataset.ccQstepWindow) {
    const value = String(target.value ?? "");
    if (!CC_WINDOW_KINDS.includes(value) || step.window.kind === value) return true;
    step.window.kind = value;
    if (value === "custom" && !step.window.date) {
      const item = findItemOnDay(cal, step.eventKey, cal.panel.date);
      const ev = ccQuestionEventOfCard(item);
      step.window.date = ccQuestionWindowRange(ev, { kind: "after_event" }).date || ev.day;
      step.window.from = step.window.from || "09:00";
      step.window.to = step.window.to || "11:00";
    }
    step.error = "";
    render?.();
    return true;
  }
  if (["date", "from", "to"].includes(dataset.ccQstepPart)) {
    step.window[dataset.ccQstepPart] = String(target.value ?? "");
    step.error = "";
  }
  return true;
}

export function handleCentralCalendarInput(target, { render } = {}) {
  if (target?.dataset?.athleteSwitcherSearch !== undefined) return handleSwitcherSearchInput(target, render);
  if (target?.closest?.("[data-cc-question-step]")) return handleQuestionStepInput(target, render);
  if (!target?.closest?.("[data-cc-event-form]")) return false;
  const cal = state.centralCalendar;
  const form = cal?.form;
  if (!form || form.busy || form.unconfirmed) return true;
  const dataset = target.dataset || {};
  if (dataset.ccEventField) {
    if (setCentralCalendarFormField(form, dataset.ccEventField, String(target.value ?? ""), { types: cal.eventTypes, catalog: centralCalendarCatalogOf(cal) })) {
      // The phone picker clears both fields in one click. Let the second change arrive before repainting.
      if (dataset.ccEventField === "startTime" && !target.value && form.draft.endTime) {
        queueMicrotask(() => { if (cal.form === form && form.draft.endTime) render?.(); });
      } else render?.();
    }
    return true;
  }
  // K2b-1d: the place's select (Another place… shows the text), the detail
  // to add, and a value of Enter details (a radio counts only when chosen).
  if ("ccEventPlace" in dataset) {
    if (setCentralCalendarPlaceChoice(form, String(target.value ?? ""), centralCalendarCatalogOf(cal))) render?.();
    return true;
  }
  if ("ccEventAddField" in dataset) {
    form.addFieldId = String(target.value ?? "");
    return true;
  }
  if (dataset.ccEventValue) {
    if (target.type === "radio" && !target.checked) return true;
    setCentralCalendarValue(form, dataset.ccEventValue, String(target.value ?? ""));
    return true;
  }
  if (dataset.ccEventExpect) {
    if (setCentralCalendarFormExpect(form, dataset.ccEventExpect, Boolean(target.checked))) render?.();
    return true;
  }
  // K2b-2a-2b: Ask athletes.
  if (dataset.ccQuestionOn) {
    if (setCentralCalendarQuestionOn(form, dataset.ccQuestionOn, Boolean(target.checked))) render?.();
    return true;
  }
  if (dataset.ccQuestionWindow) {
    if (target.type === "radio" && !target.checked) return true;
    if (setCentralCalendarQuestionWindow(form, dataset.ccQuestionWindow, "kind", String(target.value ?? ""))) render?.();
    return true;
  }
  if (dataset.ccQuestionPart) {
    setCentralCalendarQuestionWindow(form, dataset.ccQuestionKind || "", dataset.ccQuestionPart, String(target.value ?? ""));
    return true;
  }
  if (dataset.ccEventTarget) {
    if (setCentralCalendarFormTarget(form, { kind: dataset.ccEventTarget, id: dataset.targetId || "", name: dataset.targetName || "" }, Boolean(target.checked), { catalog: centralCalendarCatalogOf(cal) })) render?.();
    return true;
  }
  if ("ccEventAthleteSearch" in dataset) {
    const query = String(target.value ?? "");
    if (form.athleteQuery !== query) {
      form.athleteQuery = query;
      // Only the list is drawn again: the search input, its caret and a
      // phone's keyboard (and an input method's composition) stay as they are.
      const list = globalThis.document?.querySelector?.("#ccEventAthleteList");
      if (list) list.innerHTML = renderCentralCalendarAthleteListHtml(form, centralCalendarEventRoster());
      else render?.();
    }
    return true;
  }
  return true;
}

// K5-2 *Show only* is a radio group with one tab stop: the arrow keys (and Home / End) move to another pill and choose
// it, through the same click as a tap. The repaint keeps the focus on the chosen pill (captureCentralCalendarView).
const SHOW_ONLY_KEYS = Object.freeze(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);
function handleShowOnlyArrows(event) {
  if (!SHOW_ONLY_KEYS.includes(event?.key) || !event.target?.matches?.(".cc-showonly-pill")) return false;
  const pills = [...(event.target.closest(".cc-showonly")?.querySelectorAll(".cc-showonly-pill") || [])];
  const index = pills.indexOf(event.target);
  if (index < 0 || !pills.length) return false;
  event.preventDefault();
  const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
  const next = event.key === "Home" ? 0 : event.key === "End" ? pills.length - 1 : (index + step + pills.length) % pills.length;
  pills[next].focus?.();
  pills[next].click?.();
  return true;
}

// app.js's keydown on the content: Enter in the athlete search finds, it
// never submits the event form (HTML's implicit submission would create or
// save the event before the athletes are chosen).
export function handleCentralCalendarKeydown(event, { render } = {}) {
  if (handleShowOnlyArrows(event)) return true;
  if (event?.target?.dataset?.athleteSwitcherSearch !== undefined) return handleSwitcherSearchKeydown(event, render);
  if (event?.key !== "Enter" || !event.target?.matches?.("[data-cc-event-athlete-search]")) return false;
  event.preventDefault();
  // A phone's Search key: the keyboard goes away so the filtered list shows.
  try {
    if (globalThis.window?.matchMedia?.("(pointer: coarse)")?.matches) event.target.blur?.();
  } catch {
    // No matchMedia: a computer, the keyboard stays.
  }
  return true;
}

export async function handleCentralCalendarAction(action, { render, openWeeklyPlanForAthleteOnDate, openTrainingLoad, openTrainingLoadSchedule, openTests, openBuilder, openImports } = {}) {
  const type = action?.dataset?.action || "";
  if (!type.startsWith("central-calendar-")) return false;
  const cal = state.centralCalendar;
  const today = localDateIso();
  if (!cal.anchor) cal.anchor = today;
  // K3 (docs/ai/central-calendar-k3-plan.md 2.1, 2.2): Plan the training, and
  // its sheet. Off while a link, question or event write of the panel is in
  // flight or not confirmed (one control at a time).
  if (type === "central-calendar-plan-training") {
    const item = findItemOnDay(cal, action.dataset.key, action.dataset.date);
    if (!item || cal.form || cal.questionStep || linkLockedFor(cal, item)) return true;
    await k3StartFromPanel(cal, item, { openBuilder }, render, { edit: action.dataset.intent === "edit" });
    return true;
  }
  if (type === "central-calendar-back-to-builder") {
    centralCalendarBackToBuilder(render);
    return true;
  }
  if (type === "central-calendar-k3") {
    const dataset = { ...action.dataset };
    if (dataset.k3 === "edit-selected") {
      dataset.selectedPlans = [...action.closest(".k3-sheet").querySelectorAll("[data-k3-edit-plan]:checked")]
        .map(input => input.value).join(",");
    }
    await k3SheetAction(cal, dataset.k3 || "", dataset, { openBuilder }, render);
    return true;
  }

  // K7: the Day list "+N more" opened lasts until the next view, day or mode change.
  if (["central-calendar-prev", "central-calendar-next", "central-calendar-today", "central-calendar-view", "central-calendar-mode", "central-calendar-open-day"].includes(type)) {
    cal.dayList = type === "central-calendar-open-day" && action.dataset.dayList === "1" && isIsoDate(action.dataset.date);
  }
  if (type === "central-calendar-prev" || type === "central-calendar-next") {
    cal.anchor = movedAnchor(cal, type === "central-calendar-prev" ? -1 : 1);
    cal.selectedDate = cal.anchor;
    cal.panel = closedPanel();
    render?.();
    await loadCentralCalendar({ render });
    return true;
  }
  if (type === "central-calendar-today") {
    cal.anchor = today;
    cal.selectedDate = today;
    cal.panel = closedPanel();
    render?.();
    await loadCentralCalendar({ render });
    return true;
  }
  if (type === "central-calendar-view") {
    const view = action.dataset.view;
    if (!CENTRAL_CALENDAR_VIEWS.includes(view)) return true;
    // The same view again: only the Day list "+N more" opened ends (K7), drawn at once.
    if (view === cal.view) {
      render?.();
      return true;
    }
    // Day shows the day a phone's strip or the month grid pointed at.
    if (view === "day" && isIsoDate(cal.selectedDate)) cal.anchor = cal.selectedDate;
    cal.view = view;
    if (!isIsoDate(cal.selectedDate)) cal.selectedDate = cal.anchor;
    cal.panel = closedPanel();
    render?.();
    await loadCentralCalendar({ render });
    return true;
  }
  if (type === "central-calendar-mode") {
    const mode = action.dataset.mode === "grid" ? "grid" : "list";
    cal.weekMode = mode;
    writeCentralCalendarWeekMode(mode);
    render?.();
    return true;
  }
  if (type === "central-calendar-select-day") {
    const date = action.dataset.date;
    if (!isIsoDate(date)) return true;
    cal.selectedDate = date;
    cal.panel = closedPanel();
    render?.();
    // A phone's month: the chosen day's list sits under the grid, near or
    // below the fold - bring its title to the top so the tap visibly did
    // something and the day's cards follow it.
    if (cal.view === "month") globalThis.document?.querySelector?.(".cc-day-title")?.scrollIntoView?.({ block: "start" });
    return true;
  }
  if (type === "central-calendar-open-day") {
    const date = action.dataset.date;
    if (!isIsoDate(date)) return true;
    cal.view = "day";
    cal.anchor = date;
    cal.selectedDate = date;
    cal.panel = closedPanel();
    render?.();
    await loadCentralCalendar({ render });
    return true;
  }
  if (type === "central-calendar-open-item") {
    const key = action.dataset.key || "";
    const date = action.dataset.date;
    if (!key || !isIsoDate(date)) return true;
    // The event form gives way only after its own question (K2a-2).
    if (cal.form && !closeEventForm(null, { rereadRender: render })) return true;
    // The open item again folds the panel.
    if (cal.panel.open && cal.panel.key === key) {
      cal.panel = closedPanel();
      cal.panelQuestions = null;
      render?.();
      return true;
    }
    const group = key.startsWith("builder-group:");
    if (group) {
      const items = centralCalendarShownData(cal)?.days?.find(day => day.date === date)?.items;
      if (!centralCalendarDisplayItems(items, cal.filters).some(card => card.key === key)) return true;
    }
    cal.panel = { open: true, key, date, athletes: null, loading: !group, error: "" };
    resetPanelReads(cal);
    render?.();
    // The sheet is modal below 1024 px: the focus moves to its Close.
    globalThis.document?.querySelector?.(".cc-sheet .cc-panel-close")?.focus?.();
    if (group) return true;
    await loadCentralCalendarDay({ render });
    if (cal.panel.open && cal.panel.key === key) await syncPanelEvent(cal, render);
    return true;
  }
  if (type === "central-calendar-details-retry") {
    if (cal.panel.open) await loadPanelEvent(cal, render);
    return true;
  }
  if (type === "central-calendar-close-panel") {
    // The sheet's backdrop closes the event form the same way as its Close.
    if (cal.form) {
      closeEventForm(render);
      return true;
    }
    const key = displayedKey(cal, cal.panel.key, cal.panel.date);
    if (!cal.linkWrite) cal.questionStep = null;
    cal.panel = closedPanel();
    cal.panelQuestions = null;
    render?.();
    focusCard(key);
    return true;
  }
  // K6 (contract 2.2, Q1): a Groups chip is the choice of ONE team (All groups for all). The chosen athlete goes back
  // to Everyone when she is not in the new team. (central-calendar-toggle-team is the older name of the same act.)
  if (type === CC_SWITCHER_ACTIONS.group) {
    const teamId = action.dataset.teamId || "";
    if (teamId) await chooseTeam(cal, teamId, render);
    return true;
  }
  if (type === CC_SWITCHER_ACTIONS.pick) {
    await chooseAthlete(cal, action.dataset.athleteKey || "", render, { keepOpen: Boolean(action.classList?.contains?.("icon-button")) });
    return true;
  }
  if (type === CC_SWITCHER_ACTIONS.hide) {
    toggleCentralCalendarStripHidden(cal);
    render?.();
    return true;
  }
  if (type === CC_SWITCHER_ACTIONS.result) {
    await chooseSearchResult(cal, action.dataset.athleteKey || "", render);
    return true;
  }
  if (type === CC_SWITCHER_ACTIONS.everyone) {
    await showEveryone(cal, render);
    return true;
  }
  if (type === CC_SWITCHER_ACTIONS.toggle) {
    cal.switcher.open = !cal.switcher.open;
    render?.();
    return true;
  }
  if (type === CC_SWITCHER_ACTIONS.orgRetry) {
    if (cal.switcher.org.status === "error") cal.switcher.org.status = "idle";
    render?.();
    await ensureCentralCalendarSwitcherOrg(cal, render);
    return true;
  }
  // K5-2 *Show only* (contract 2.5): one kind at a time - a tap on another pill switches straight over, All (or the
  // green line's Show all, central-calendar-all-types) brings everything back. Any kind but Events clears the event
  // types: they narrow events only.
  if (type === "central-calendar-show-only") {
    const kind = action.dataset.kind || "";
    const before = centralCalendarServerKinds(cal.filters);
    if (kind === "" || CENTRAL_CALENDAR_SHOW_ONLY.includes(kind)) {
      cal.filters.kinds = kind ? [kind] : [];
      if (kind !== "event") cal.filters.eventKinds = [];
    }
    await typesChanged(cal, before, render);
    return true;
  }
  if (type === "central-calendar-toggle-event-kind") {
    const eventKind = action.dataset.eventKind || "";
    const before = centralCalendarServerKinds(cal.filters);
    if (CENTRAL_CALENDAR_EVENT_KINDS.includes(eventKind)) {
      toggleValue(cal.filters.eventKinds, eventKind);
      // K5-2 (Q3): an event type is a sub-filter of Events, so choosing one sets *Show only* to Events.
      if (cal.filters.eventKinds.length) cal.filters.kinds = ["event"];
    }
    await typesChanged(cal, before, render);
    return true;
  }
  if (type === "central-calendar-all-groups") {
    cal.filters.teamIds = [];
    cal.switcher.query = "";
    render?.();
    return true;
  }
  if (type === "central-calendar-all-types") {
    const before = centralCalendarServerKinds(cal.filters);
    cal.filters.kinds = [];
    cal.filters.eventKinds = [];
    await typesChanged(cal, before, render);
    return true;
  }
  if (type === "central-calendar-toggle-filters") {
    cal.filtersOpen = !cal.filtersOpen;
    render?.();
    return true;
  }
  if (type === "central-calendar-toggle-cancelled") {
    cal.filters.showCancelled = !cal.filters.showCancelled;
    render?.();
    globalThis.document?.querySelector?.('[data-action="central-calendar-toggle-cancelled"]')?.focus();
    return true;
  }
  if (type === "central-calendar-clear-filters") {
    const hadAthlete = Boolean(cal.switcher.athleteKey);
    cal.filters = { teamIds: [], kinds: [], eventKinds: [], showCancelled: false };
    // K6: Clear filters clears the athlete too.
    if (hadAthlete) await clearAthlete(cal, render);
    else render?.();
    return true;
  }
  // --- Events (K2a-2) ---
  // --- Links (K2c-1) ---
  if (type === "central-calendar-link") {
    // The event panel's section the coach acts in stays open after the answer (its last offer gone, its Align done).
    const section = { "link-session": "trainings", "unlink-sessions": "trainings", align: "trainings", "align-confirm": "trainings", "align-results": "trainings", "link-activity": "activities", "unlink-activity": "activities" }[action.dataset?.act || ""];
    if (section && cal.panel.open) {
      const view = cal.panelView && cal.panelView.key === cal.panel.key ? cal.panelView : { key: cal.panel.key, sections: {}, menu: "" };
      cal.panelView = { ...view, sections: { ...view.sections, [section]: true } };
    }
    await startLinkWrite(cal, action.dataset || {}, render);
    return true;
  }
  // v93: Delete's first press opens its step (nothing sent); Keep closes it.
  if (type === "central-calendar-delete-open") {
    const item = findItemOnDay(cal, action.dataset.key, action.dataset.date);
    if (!item || cal.form || cal.questionStep || cal.alignStep || linkLockedFor(cal, item) || !centralCalendarDeleteOffered(item, cal)) return true;
    cal.deleteStep = { eventKey: item.key, revision: item.revision };
    cal.linkMessage = null;
    render?.();
    globalThis.document?.querySelector?.('.cc-panel-delete [data-act="delete-event"]')?.focus?.({ preventScroll: false });
    return true;
  }
  if (type === "central-calendar-delete-keep") {
    if (!cal.linkWrite) cal.deleteStep = null;
    render?.();
    return true;
  }
  // K5-3: [Leave] - this card is not offered again until the page is loaded again (in memory only, nothing sent).
  if (type === "central-calendar-add-leave") {
    const item = cal.panel.open ? findItemOnDay(cal, cal.panel.key, cal.panel.date) : null;
    if (!item || cal.linkWrite) return true;
    cal.addToEventLeft.add(item.key);
    if (cal.linkMessage?.panelKey === item.key) cal.linkMessage = null;
    render?.();
    return true;
  }
  if (type === "central-calendar-question") {
    const act = action.dataset?.act || "";
    if (act === "step-cancel") {
      if (!cal.linkWrite) cal.questionStep = null;
      render?.();
      focusQuestionControl(".cc-question-button");
    } else if (act === "send") await sendQuestionStep(cal, render);
    else openQuestionStep(cal, action.dataset || {}, render);
    return true;
  }
  if (type === "central-calendar-questions-retry") {
    if (cal.panel.open && !cal.form) await syncPanelQuestions(cal, render, { force: true });
    return true;
  }
  if (type === "central-calendar-align-cancel") {
    if (!cal.linkWrite) cal.alignStep = null;
    render?.();
    focusLinkControl('[data-act="align"]');
    return true;
  }
  if (type === "central-calendar-link-check") {
    const entry = centralCalendarUncertainWrites().find((other) => (other.mode === "link" || other.mode === "question") && other.requestKey === action.dataset.requestKey);
    if (entry) await checkLinkWrite(cal, entry, render);
    return true;
  }
  if (type === "central-calendar-new-event") {
    // One control at a time: not while a link is being saved (review LOW).
    if (cal.linkWrite) return true;
    await openCreateForm(render);
    return true;
  }
  if (type === "central-calendar-edit-event" || type === "central-calendar-cancel-event") {
    const item = findItemOnDay(cal, action.dataset.key, action.dataset.date);
    if (linkLockedFor(cal, item) || cal.questionStep) return true;
    if (type === "central-calendar-edit-event") await openEditForm(item, render);
    else openCancelForm(item, render);
    return true;
  }
  if (type === "central-calendar-event-field-add" || type === "central-calendar-event-field-remove" || type === "central-calendar-event-field-move" || type === "central-calendar-event-fields-replace") {
    const form = cal.form;
    if (!form || form.busy || form.unconfirmed || !["create", "edit"].includes(form.mode)) return true;
    const change = { "central-calendar-event-field-add": "add", "central-calendar-event-field-remove": "remove", "central-calendar-event-field-move": "move", "central-calendar-event-fields-replace": "replace" }[type];
    const fieldId = action.dataset.fieldId || "";
    const typeOf = (cal.eventTypes || []).find((entry) => entry.id === form.draft.eventTypeId) || null;
    if (!changeCentralCalendarFields(form, change, { id: fieldId, direction: action.dataset.direction || "", type: typeOf, catalog: centralCalendarCatalogOf(cal) })) {
      if (change === "add") globalThis.document?.querySelector?.('[data-cc-focus="field:addField"]')?.focus?.();
      return true;
    }
    render?.();
    const doc = globalThis.document;
    if (change === "move") doc?.querySelector?.(`[data-action="central-calendar-event-field-move"][data-field-id="${fieldId}"][data-direction="${action.dataset.direction}"]:not([disabled])`)?.focus?.();
    else doc?.querySelector?.('[data-cc-focus="field:addField"]')?.focus?.();
    return true;
  }
  if (type === "central-calendar-enter-details") {
    const item = findItemOnDay(cal, action.dataset.key, action.dataset.date);
    await openValuesForm(item, render);
    return true;
  }
  if (type === "central-calendar-event-form-close") {
    closeEventForm(render);
    return true;
  }
  if (type === "central-calendar-event-check-result") {
    if (cal.form?.unconfirmed && !cal.form.busy) await sendEventForm(render);
    return true;
  }
  // K2b-2a-2b: the inline step of a save that closes an answered question.
  if (type === "central-calendar-event-questions-close-confirm" || type === "central-calendar-event-questions-close-cancel") {
    const q = cal.form?.questions;
    if (!q?.askClose || cal.form.busy || cal.form.unconfirmed) return true;
    q.askClose = false;
    if (type === "central-calendar-event-questions-close-cancel") {
      render?.();
      globalThis.document?.querySelector?.('.cc-event-form [type="submit"]')?.focus?.();
      return true;
    }
    q.confirmClose = true;
    await submitCentralCalendarEventForm({ render });
    return true;
  }
  // The screen's line of writes left unconfirmed: one opens its pending check.
  if (type === "central-calendar-event-pending") {
    const entry = centralCalendarUncertainWrites().find((other) => other.requestKey === action.dataset.requestKey);
    if (cal.linkWrite) return true;
    if (entry?.mode === "link" || entry?.mode === "question") await checkLinkWrite(cal, entry, render, { openPanel: true });
    else if (entry && !cal.form) openPendingCheck(cal, entry, render);
    return true;
  }
  if (type === "central-calendar-event-forget") {
    forgetPendingCheck(cal, render);
    return true;
  }
  if (type === "central-calendar-event-form-retry") {
    const form = cal.form;
    if (!form?.loadError || !form.loadRetry) return true;
    form.loadError = "";
    form.loading = true;
    render?.();
    if (form.mode === "edit") await loadEditEvent(form, cal, render);
    else if (form.mode === "values") await loadValuesEvent(form, cal, render);
    else await loadCreateTypes(form, cal, render);
    return true;
  }
  if (type === "central-calendar-event-athletes") {
    const form = cal.form;
    if (!form || form.busy || form.unconfirmed) return true;
    form.athletesOpen = !form.athletesOpen;
    render?.();
    // On a touch screen the keyboard would cover the list just opened: the
    // search is focused only where a pointer and a real keyboard are.
    let coarse = false;
    try {
      coarse = Boolean(globalThis.window?.matchMedia?.("(pointer: coarse)")?.matches);
    } catch {
      coarse = false;
    }
    if (form.athletesOpen && !coarse) globalThis.document?.querySelector?.('[data-cc-focus="athlete-search"]')?.focus?.({ preventScroll: true });
    return true;
  }
  if (type === "central-calendar-event-all-athletes" || type === "central-calendar-event-no-athletes") {
    const form = cal.form;
    if (!form || form.busy || form.unconfirmed || form.readOnlyTargets) return true;
    const all = type === "central-calendar-event-all-athletes";
    const athletes = all ? centralCalendarEventRoster() : form.draft.targets.filter((target) => target.kind === "athlete");
    for (const athlete of athletes) setCentralCalendarFormTarget(form, { kind: "athlete", id: athlete.id, name: athlete.name }, all);
    render?.();
    return true;
  }
  if (type === "central-calendar-retry") {
    await loadCentralCalendar({ render, forceRefresh: true });
    return true;
  }
  if (type === "central-calendar-retry-athletes") {
    await loadCentralCalendarDay({ render, forceRefresh: true });
    return true;
  }
  if (type === "central-calendar-rpe-copy" || type === "central-calendar-rpe-remind" || type === "central-calendar-rpe-remind-planned") {
    const panel = cal.panel;
    const item = panel.open && !panel.loading && !panel.error ? findItemOnDay(cal, panel.key, panel.date) : null;
    if (!item) return true;
    const answerView = cal.panelAnswers;
    const entries = answerView?.panel === panel && answerView.key === item.key && answerView.weekly
      ? ccAnswerEntries(item, answerView.weekly) : null;
    const { people, assignmentIds } = ccRpeFollowUp(item, panel.athletes, entries);
    if (!people.length || panel.rpeFollowUp?.sending) return true;
    const showFeedback = (feedback) => {
      if (state.centralCalendar !== cal || cal.panel !== panel) return;
      panel.rpeFollowUp = { feedback };
      render?.();
    };
    if (type === "central-calendar-rpe-copy") {
      try {
        await navigator.clipboard.writeText(people.map((athlete) => athlete.name || "Athlete").join("\n"));
        showFeedback("Names copied.");
      } catch {
        showFeedback("Could not copy. You can select the names in the list.");
      }
      return true;
    }
    const planned = type === "central-calendar-rpe-remind-planned";
    const scheduleId = item.links?.externalScheduleId;
    const selected = new Set(Array.from(action.closest?.(".cc-rpe-follow-up")?.querySelectorAll("[data-planned-rpe-session]:checked") || [],
      (input) => input.dataset.plannedRpeSession));
    const targets = planned && canManageExternalSchedules() && item.date <= today ? ccPlannedReminderTargets(item, people, entries).filter(({ sessionId }) => selected.has(sessionId)) : [];
    if (planned) panel.rpeReminderSelection = selected;
    if (planned && targets.length > CC_PLANNED_REMINDER_LIMIT) {
      showFeedback(`Select at most ${CC_PLANNED_REMINDER_LIMIT} athletes per send. No reminders were sent.`);
      return true;
    }
    if (planned && !targets.length) {
      showFeedback("Select at least one athlete.");
      return true;
    }
    if (!planned && (!scheduleId || !assignmentIds.length || !canManageExternalSchedules())) return true;
    const names = targets.map(({ person }) => person.name || "Athlete");
    const countSelected = planned ? names.length : assignmentIds.length;
    const question = planned ? `Send an in-app RPE reminder to ${names.join(", ")}?`
      : `Send an in-app RPE reminder to ${countSelected} ${countSelected === 1 ? "athlete" : "athletes"}?`;
    if (!window.confirm(question)) return true;
    panel.rpeFollowUp = { sending: true, feedback: "Sending reminders…" };
    render?.();
    try {
      const path = planned ? "/api/training-load/sessions/remind" : `/api/training-load/external-schedules/${encodeURIComponent(scheduleId)}/remind`;
      const body = planned ? { sessionIds: targets.map(({ sessionId }) => sessionId) } : { assignmentIds };
      const result = await api(path, { method: "POST", body: JSON.stringify(body) });
      const count = result.notifiedCount ?? 0;
      const skipped = countSelected - count;
      showFeedback(`Reminders sent: ${count}.${skipped ? ` Skipped by the reminder service: ${skipped}.` : ""}`);
    } catch {
      showFeedback("Reminders could not be confirmed. Check the list before trying again.");
    }
    return true;
  }
  if (type === "central-calendar-answers-retry") {
    if (cal.panel.open) await syncPanelAnswers(cal, render, { force: true });
    return true;
  }
  if (type === "central-calendar-open-training-load") {
    const date = action.dataset.date;
    if (!isIsoDate(date)) return true;
    // K5-1: the Roster button asks for the activity's Roster tab.
    const tab = action.dataset.tab === "roster" && action.dataset.activityId ? "roster" : "";
    await openTrainingLoad?.({ activityId: action.dataset.activityId || null, date, ...(tab ? { tab } : {}) });
    return true;
  }
  // K5-1: an RPE request's schedule in Training Load › Schedule, and a test schedule's day in Tests.
  if (type === "central-calendar-open-rpe-schedule" || type === "central-calendar-open-tests") {
    const date = action.dataset.date;
    const scheduleId = action.dataset.scheduleId || "";
    if (!scheduleId || !isIsoDate(date)) return true;
    const open = type === "central-calendar-open-tests" ? openTests : openTrainingLoadSchedule;
    await open?.({ scheduleId, date });
    return true;
  }
  // K5-4: a GPS mark opens Imports on its day, for the workspace's team (contract 3.1). Only a day that carries a mark
  // now: a forged click on another day does nothing.
  if (type === "central-calendar-gps-review") {
    const date = action.dataset.date;
    const cal = state.centralCalendar;
    const workspace = cal?.data?.workspace;
    if (!isIsoDate(date) || workspace?.type !== "team" || !gpsReviewMark(cal, date)) return true;
    await openImports?.({ teamId: String(workspace.scopeId), day: date });
    return true;
  }
  if (type === "central-calendar-open-athlete") {
    const athleteUuid = action.dataset.athleteId || "";
    const date = action.dataset.date;
    if (!athleteUuid || !isIsoDate(date)) return true;
    const rosterAthleteId = centralCalendarRosterAthleteId(athleteUuid);
    if (!rosterAthleteId) return true;
    // K6-2: the plan carries the athlete switcher (the calendar's list for the chosen team).
    // PR2: an athlete's row in the open panel opens the plan with the athletes of THAT item on that day in the switcher.
    const panelItem = action.dataset.athleteList === "panel" && cal.panel.open ? findItemOnDay(cal, cal.panel.key, cal.panel.date) : null;
    await openWeeklyPlanForAthleteOnDate?.(rosterAthleteId, date, { flow: panelItem ? weeklyFlowFromPanel(athleteUuid, panelItem) : weeklyFlowFromCalendar(athleteUuid) });
    return true;
  }
  // The event panel's layout (2026-11-23): a section's header opens or closes it; a chip of the "In this event" row
  // opens its section and brings it into view; "⋯" (and See each athlete's form chooser) opens one small menu at a
  // time. Nothing is sent: only what this panel shows changes.
  if (type === "central-calendar-panel-section" || type === "central-calendar-panel-reveal" || type === "central-calendar-row-menu") {
    if (!cal.panel.open || cal.form) return true;
    const id = String(action.dataset.key || "");
    if (!id) return true;
    const view = cal.panelView && cal.panelView.key === cal.panel.key ? cal.panelView : { key: cal.panel.key, sections: {}, menu: "" };
    if (type === "central-calendar-row-menu") {
      cal.panelView = { ...view, menu: view.menu === id ? "" : id };
      render?.();
      return true;
    }
    const open = type === "central-calendar-panel-reveal" ? true : action.getAttribute?.("aria-expanded") !== "true";
    // A section that folds takes its open "⋯" menu with it.
    const menuGone = !open && String(view.menu || "").startsWith(`${id === "trainings" ? "session" : id === "activities" ? "activity" : id}:`);
    cal.panelView = { ...view, sections: { ...view.sections, [id]: open }, menu: menuGone ? "" : view.menu };
    render?.();
    if (type === "central-calendar-panel-reveal") {
      const toggle = globalThis.document?.querySelector?.(`.cc-panel [data-action="central-calendar-panel-section"][data-key="${cssValue(id)}"]`);
      toggle?.focus?.({ preventScroll: true });
      toggle?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    }
    return true;
  }
  // K6-3: See each athlete / Open the week from an event's panel.
  if (type === "central-calendar-see-each-athlete") {
    await openEventAthletes(cal, action.dataset.slotIndex, openWeeklyPlanForAthleteOnDate);
    return true;
  }
  return false;
}
