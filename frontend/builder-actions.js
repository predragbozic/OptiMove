import { flushSessionNames, hasSessionNameEdits, pruneSessionNames, saveSessionFields } from "./builder-session-name.js";
import { api } from "./api.js";
import { currentUserWorkspaceContextParts } from "./access.js";
import { conflict, sameWorkspace, workspaceRevision } from "./workspace-sync.js";
import { canConfirmDayPaste, isWeeklyTemplateDraft, pickerSourceLocked } from "./builder-weekly-template-view.js";
import { builderRpeReviewContext, closeBuilderRpeReview, currentBuilderRpeReview, matchesBuilderRpeReview, offerBuilderRpeReview } from "./builder-rpe-review.js";
import { matchingAthletes } from "./athlete-list-tools.js";
import { acknowledgeBuilderItemEdit, clearBuilderItemEdits, noteBuilderItemTextSent, pendingBuilderItemEdit, preserveBuilderItemEdits, withoutUntouchedText } from "./builder-item-edits.js";
import { invalidateBuilderDraftsCache, loadBuilderNodePresets } from "./builder-data.js";
import { findBuilderNode, findBuilderSession } from "./builder-helpers.js";
import { invalidateCoachHomeCache } from "./coach-home-data.js";
import { invalidateAthleteHomeCache } from "./athlete-home-data.js";
import { invalidateCentralCalendarCache } from "./central-calendar-data.js";
import { normalizeExerciseView, saveExerciseViewPreference } from "./exercise-view-modes.js";
import { confirmExerciseInstruction } from "./exercise-instruction.js";
import { exerciseText, planItemText } from "./exercise-text.js";
import { isK3CalendarWorkingDraft, k3AdoptDraft, k3DefaultAmPm, k3SetTimeMessage, k3TimeRefusal } from "./central-calendar-k3-actions.js";
import { emptyBlockPicker, emptyBuilderState, state } from "./state.js";
import { focusBuilderSessionsLocked, planSessionsLockedText } from "./builder-sessions-locked.js";
import { addDaysIso, formatDayMonth, localDateIso, weekMondayIso } from "./utils.js";

// feature/mobile-builder-section-workflow: replaces the old post-add
// helper, which used to blur the search input and scroll to the (CSS-
// hidden-until-blur) Added panel after every add - that's exactly what
// interrupted adding several exercises in a row, and the same focus-driven
// CSS it depended on is what caused the "first tap only reflows" bug (see
// the audit note on styles.css's now-removed focus-within-based rules).
// The coach now stays in Add-exercises mode, keyboard open, search/
// filters/scroll untouched - this just records what to show in the
// transient confirmation banner and the sticky bar, both of which live in
// their own DOM subtree.
function markExerciseJustAdded(nodeId, itemId) {
  const node = findBuilderNode(state.builder.draft, nodeId);
  const item = node?.items?.find((candidate) => candidate.id === itemId) || node?.items?.at(-1);
  if (!item) return;
  state.builder.lastAddedItemId = item.id;
  state.builder.addConfirmation = { itemId: item.id, title: planItemText(item, "title") || "Exercise" };
  clearTimeout(addConfirmationTimer);
  addConfirmationTimer = setTimeout(() => {
    if (state.builder.addConfirmation?.itemId !== item.id) return;
    state.builder.addConfirmation = null;
    handlersForConfirmationTimeout?.renderBuilderAddFeedback?.();
  }, 4000);
}
let addConfirmationTimer = null;
let handlersForConfirmationTimeout = null;

function renderBuilderPreservingAthleteListScroll(handlers) {
  const list = document.querySelector("[data-builder-athlete-list]");
  const scrollTop = list?.scrollTop || 0;
  handlers.renderBuilder();
  const nextList = document.querySelector("[data-builder-athlete-list]");
  if (nextList) nextList.scrollTop = scrollTop;
}

// Show the actual copied dates, including empty days. The calendar weeks
// containing those dates still use Monday as their storage key.
function copiedWeekLinks(assignments, start) {
  const weeks = (assignments || []).filter(row => row.weekStart);
  if (!weeks.length) return [];
  const dates = Array.from({ length: 7 }, (_, i) => addDaysIso(start, i));
  return weeks.map(row => {
    const first = Math.max(0, dates.indexOf(row.weekStart));
    const end = dates.indexOf(addDaysIso(row.weekStart, 6));
    const last = end < 0 ? 6 : end;
    const days = first === last ? `Day ${first + 1}` : `Days ${first + 1}–${last + 1}`;
    const range = first === last ? formatDayMonth(dates[first]) : `${formatDayMonth(dates[first])}–${formatDayMonth(dates[last])}`;
    return { ...row, firstDate: dates[first], label: `${days} · ${range}` };
  });
}

function resetBuilderCopyState() {
  state.builder.copyPlanId = "";
  state.builder.copyPlanName = "";
  state.builder.copyAthleteId = "";
  state.builder.copyAthleteIds = [];
  state.builder.copyPlanType = "program";
  state.builder.copyWeekStart = "";
  state.builder.copyIntent = "copy";
  state.builder.copyIsEditDraft = false;
  state.builder.copyAssignmentRequestId = "";
}

function getBuilderBatchId(draft = state.builder.draft) {
  return (
    draft?.batch?.id ||
    draft?.plan?.batchId ||
    draft?.plan?.builderBatchId ||
    draft?.plan?.builder_batch_id ||
    ""
  );
}

function shouldSyncBuilderBatch({ onSave = false } = {}) {
  // A reopened, published plan (an edit draft) is applied to this athlete only:
  // the server never syncs an edit draft's batch (wantsBatchSync and
  // syncBatchFromPlan in backend/src/routes/builder.js), so the request must
  // not claim to. A new batch draft keeps the coach's "Apply changes to all
  // athletes" choice.
  if (state.builder.draft?.plan?.isEditDraft) return false;
  if (state.builder.draft?.weeklyWorkingDraftUnavailable && !state.builder.k3) return false;
  if (!onSave && (state.builder.k3 ? isK3CalendarWorkingDraft(state.builder.k3, state.builder.draft) : state.builder.draft?.weeklyWorkingDraft)) return false;
  const batchPlans = state.builder.draft?.batch?.plans || [];
  return Boolean(state.builder.batchSync && (batchPlans.length > 1 || getBuilderBatchId()));
}

// Track switches even when the same plan is reopened (A -> B -> A).
let pasteGeneration = 0;
let lastDayPaste = 0;
// A day copied within this draft is still valid when the coach switches
// workspaces. Sources from another plan must be chosen in the new workspace.
export function resetTemplateCopyForWorkspaceChange() {
  const builder = state.builder;
  if (!isWeeklyTemplateDraft(builder?.draft)) return false;
  pasteGeneration++;
  builder.blockPicker = emptyBlockPicker();
  builder.overwriteDayConfirm = null;
  if (builder.clipboard?.type !== "day") builder.clipboard = null;
  return true;
}

function pasteTarget(hasDestination = () => true) {
  const builder = state.builder;
  const planId = builder.draft?.plan?.id;
  const generation = pasteGeneration;
  return () => builder === state.builder && generation === pasteGeneration &&
    planId === builder.draft?.plan?.id && (!planId || hasDestination(builder.draft));
}

export function setBuilderDraft(nextDraft, options = {}) {
  if (!state.builder.copiedWeeks?.some(row => row.planId === nextDraft?.plan?.id)) state.builder.copiedWeeks = [];
  pruneSessionNames(nextDraft);
  if (!nextDraft || state.builder.draft?.plan?.id !== nextDraft.plan?.id) {
    state.builder.submitOutcome = null;
    pasteGeneration++;
    state.builder.overwriteDayConfirm = null;
    state.builder.blockPicker = emptyBlockPicker();
  }
  if (!nextDraft) {
    state.builder.draft = nextDraft;
    return nextDraft;
  }
  const previousDraft = state.builder.draft;
  const previousBatch = previousDraft?.batch;
  const previousBatchId = getBuilderBatchId(previousDraft);
  // A batch-edit question belongs to the draft it was asked for.
  if (String(previousDraft?.plan?.id || "") !== String(nextDraft?.plan?.id || "")) {
    state.builder.batchEditChoice = null;
    state.builder.sessionsLocked = null;
    // A weekly program template's week strip starts at week 1 for another plan.
    state.builder.templateWeek = 1;
    state.builder.templateWeekDeleteConfirm = 0;
    state.builder.templateWeekError = "";
    state.builder.templateNotice = "";
  }
  state.builder.draft = preserveBuilderItemEdits(nextDraft);
  const copied = state.builder.clipboard;
  if (copied?.type === "day" && (isWeeklyTemplateDraft(nextDraft) || isWeeklyTemplateDraft(previousDraft))) {
    const source = nextDraft.blocks?.find(block => block.id === copied.dayId);
    if (!source?.sessions?.length) state.builder.clipboard = null;
    else copied.name = source.name;
  }
  if (
    options.preserveBatch !== false &&
    previousBatch?.plans?.length > 1 &&
    !(state.builder.draft.batch?.plans?.length > 1)
  ) {
    state.builder.draft.batch = previousBatch;
  }
  if (previousBatchId && state.builder.draft?.plan && !getBuilderBatchId(state.builder.draft)) {
    state.builder.draft.plan.batchId = previousBatchId;
  }
  // K3: the event's band stays with its own plans, another plan ends it, and
  // a plan of a remembered context gets it back (central-calendar-k3-actions.js).
  k3AdoptDraft(state.builder.draft);
  if (state.builder.draft.batchSyncPending && options.resumeExerciseSync !== false) scheduleBuilderExerciseSync(state.builder.draft.plan.id);
  return state.builder.draft;
}

// K3 (docs/ai/central-calendar-k3-plan.md 2.5): Save and link's first step,
// the Builder's own Save and finish (the queued saves flushed first). Resolves
// the server's answer ({ plan } or { deleted, empty }) and throws its error;
// it does not leave the Builder.
export async function submitBuilderPlanForK3(handlers = {}) {
  if (localExerciseResolutions.has(state.builder.draft?.plan?.id)) throw new Error("Wait for the group update to be resolved.");
  await handlers.flushBuilderAutosaves?.();
  await builderMutationQueue;
  const draft = state.builder.draft;
  if (!draft?.plan?.id) throw Object.assign(new Error("No plan is open."), { status: 400 });
  if (localExerciseResolutions.has(draft.plan.id)) throw new Error("Wait for the group update to be resolved.");
  const calendarWorkingDraft = isK3CalendarWorkingDraft(state.builder.k3, draft) && shouldSyncBuilderBatch({ onSave: true }) && !handlers.calendarSelection;
  const result = await api(`/api/builder/plans/${encodeURIComponent(draft.plan.id)}/submit`, {
    method: "POST",
    body: JSON.stringify(handlers.calendarSelection
      ? { responseMode: "summary", batchScope: "all", calendarSelection: handlers.calendarSelection }
      : calendarWorkingDraft ? { responseMode: "summary", calendarLink: true, syncBatch: true, weeklyWorkingDraft: true,
        calendarGroupSessionIds: handlers.calendarGroupSessionIds || [],
      } : withBatchSyncPayload({ responseMode: "summary", calendarLink: true,
        ...(handlers.calendarGroupSessionIds ? { calendarGroupSessionIds: handlers.calendarGroupSessionIds } : {}),
      })),
  });
  // An edit draft's ids are gone with its Save (applyEditDraft): nothing
  // copied from it may be pasted.
  if (draft.plan.isEditDraft) state.builder.clipboard = null;
  invalidateBuilderDraftsCache();
  return result;
}

// K3 / O14: *Use the event's time* clears the session's own time (one queued
// Builder PATCH), so it follows the event from then on.
export async function clearBuilderSessionTime(sessionId) {
  const draft = state.builder.draft;
  if (!draft || !findBuilderSession(draft, sessionId)) return;
  setBuilderDraft(await queuedBuilderApi(`/api/builder/sessions/${encodeURIComponent(sessionId)}`, { method: "PATCH", body: JSON.stringify(withBatchSyncPayload({ time: "" })) }));
}

function withBatchSyncPayload(payload = {}) {
  return shouldSyncBuilderBatch() ? { ...payload, syncBatch: true } : payload;
}

let exerciseSyncTimer;
const exerciseSyncs = new Map();
const localExerciseResolutions = new Set();

function workingAdditionPayload(payload) {
  return state.builder.draft?.weeklyWorkingDraftItemPatches && !state.builder.k3 && shouldSyncBuilderBatch({ onSave: true })
    ? { ...payload, deferWeeklyWorkingAddition: true }
    : null;
}

function exerciseAddPayload(payload) {
  const working = workingAdditionPayload(payload);
  if (working) return working;
  const batch = withBatchSyncPayload(payload);
  return batch.syncBatch && state.builder.draft?.batchExercisePreview
    ? { ...batch, deferBatchExercise: true }
    : batch;
}

const builderAddRetries = new Map();

async function addBuilderItemWithRetry(url, kind, requestField, targetId, payload) {
  const { deferBatchExercise, deferBatchSession, deferWeeklyWorkingAddition, syncBatch, ...fields } = payload;
  const canonical = JSON.stringify([targetId, Object.keys(fields).sort().map(key => [key, fields[key]])]);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  const digest = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
  const storageKey = `optimove.builder.${kind}.${digest}`;
  let requestId = builderAddRetries.get(storageKey);
  try { requestId ||= window.sessionStorage.getItem(storageKey); } catch {}
  if (!requestId && !deferBatchExercise && !deferBatchSession && !deferWeeklyWorkingAddition) {
    return queuedBuilderApi(url, { method: "POST", body: JSON.stringify(payload) });
  }
  requestId ||= crypto.randomUUID();
  builderAddRetries.set(storageKey, requestId);
  try { window.sessionStorage.setItem(storageKey, requestId); } catch {}
  const result = await queuedBuilderApi(url, {
    method: "POST", body: JSON.stringify({ ...payload, [requestField]: requestId }),
  });
  builderAddRetries.delete(storageKey);
  try { window.sessionStorage.removeItem(storageKey); } catch {}
  return result;
}

function addCustomBuilderExercise(nodeId, payload) {
  return addBuilderItemWithRetry(`/api/builder/nodes/${encodeURIComponent(nodeId)}/custom-exercise`,
    "custom-exercise", "customExerciseRequestId", nodeId, payload);
}

function addBuilderWorkingStructure(url, kind, targetId, payload) {
  const prefix = `optimove.builder.${kind}.`;
  let pending = [...builderAddRetries.keys()].some(key => key.startsWith(prefix));
  try {
    const storage = window.sessionStorage;
    for (let index = 0; !pending && index < storage.length; index++) pending = storage.key(index)?.startsWith(prefix);
  } catch {}
  if (payload.deferWeeklyWorkingAddition || pending) return addBuilderItemWithRetry(url, kind, "weeklyWorkingAdditionRequestId", targetId, payload);
  return queuedBuilderApi(url, { method: "POST", body: JSON.stringify(payload) });
}

function scheduleBuilderExerciseSync(planId) {
  if (localExerciseResolutions.has(planId)) return;
  const status = document.querySelector("[data-builder-exercise-sync]");
  if (status) status.textContent = "Updating group…";
  clearTimeout(exerciseSyncTimer);
  exerciseSyncTimer = setTimeout(() => {
    flushBuilderExerciseSync(planId).catch(() => {
      if (state.builder.draft?.plan?.id !== planId) return;
      const pendingStatus = document.querySelector("[data-builder-exercise-sync]");
      if (pendingStatus) pendingStatus.textContent = "Group update pending. Switching athletes will retry.";
    });
  }, 450);
}

async function flushBuilderExerciseSync(planId = state.builder.draft?.plan?.id) {
  if (!planId || localExerciseResolutions.has(planId)) return;
  const previous = exerciseSyncs.get(planId);
  if (previous) await previous;
  if (localExerciseResolutions.has(planId) || state.builder.draft?.plan?.id !== planId || !state.builder.draft.batchSyncPending) return;
  clearTimeout(exerciseSyncTimer);
  const draft = state.builder.draft;
  const sync = api(`/api/builder/plans/${encodeURIComponent(planId)}/sync-batch`, { method: "POST", body: JSON.stringify({ exercisePreviewOnly: true, ...(draft.plan.planType === "weekly" ? { syncBatch: true } : {}) }) });
  exerciseSyncs.set(planId, sync);
  try {
    await sync;
    if (state.builder.draft !== draft) return;
    draft.batchSyncPending = false;
    const status = document.querySelector("[data-builder-exercise-sync]");
    if (status) status.textContent = "Group updated.";
  } finally {
    if (exerciseSyncs.get(planId) === sync) exerciseSyncs.delete(planId);
  }
}

// Builder mutations (rename, move, dose/instruction edits, ...) all replace the
// whole draft with whatever the server returns. If two of these are in flight at
// once, their responses can land out of order and the older one silently reverts
// the newer edit. Running them through a single queue keeps requests -- and their
// responses -- in submission order, so nothing gets clobbered.
let builderMutationQueue = Promise.resolve();
let builderMutationsPending = 0;
export function queuedBuilderApi(url, options, stillCurrent) {
  builderMutationsPending += 1;
  const result = builderMutationQueue.then(async () => {
    if (stillCurrent && !stillCurrent()) return;
    if (options?.method && localExerciseResolutions.has(state.builder.draft?.plan?.id)) {
      throw new Error("Wait for the group update to be resolved.");
    }
    if (state.builder.draft?.batchSyncPending && options?.method) {
      const body = typeof options.body === "string" && options.body.startsWith("{") ? JSON.parse(options.body) : {};
      if (!body.deferBatchExercise && !body.deferBatchSession && (body.syncBatch || body.deferWeeklyWorkingAddition || /[?&]syncBatch=1(?:&|$)/.test(url))) {
        await flushBuilderExerciseSync();
      }
    }
    if (options?.method && localExerciseResolutions.has(state.builder.draft?.plan?.id)) {
      throw new Error("Wait for the group update to be resolved.");
    }
    if (stillCurrent && !stillCurrent()) return;
    return api(url, options);
  });
  builderMutationQueue = result.then(() => undefined, () => undefined).finally(() => { builderMutationsPending -= 1; });
  return result;
}

// K2c-2 (Make an event): whether a Builder save is still on its way, and a
// promise that settles once every save queued so far has settled.
export function builderSavesPending() {
  return builderMutationsPending > 0;
}
export function builderSavesSettled() {
  return builderMutationQueue;
}

// Shared by the initial "Paste day" click and the overwrite-confirm dialog's
// own confirm button - the only difference between them is whether
// confirmOverwrite is set, so this is the one place that builds the request
// for either caller. source is {type, id}: type "day" (Phase 1 - another
// day of the SAME weekly plan) hits /days/:id/copy-into, type
// "cross-plan-block" (Phase 2 - a block from a Template/Specific Program)
// hits /blocks/:id/copy-into - both resolve to the exact same backend
// behavior past ownership resolution (see respondCopyIntoDay in
// backend/src/routes/builder.js), only the URL differs.
function requestDayPaste(source, targetDayId, confirmOverwrite, stillCurrent) {
  const segment = source.type === "cross-plan-block" ? "blocks" : "days";
  return queuedBuilderApi(`/api/builder/${segment}/${encodeURIComponent(source.id)}/copy-into/${encodeURIComponent(targetDayId)}`, {
    method: "POST",
    body: JSON.stringify(withBatchSyncPayload(confirmOverwrite ? { confirmOverwrite: true } : {})),
  }, stillCurrent);
}

// Back, Close and a change of source replace the picker. A slow response
// from the previous step must not populate the next one.
async function loadPickerStep(handlers, key, url, fallback, read = result => result[key] || []) {
  const picker = state.builder.blockPicker;
  picker[`${key}Loading`] = true;
  handlers.renderBuilder();
  try {
    const result = await api(url);
    if (state.builder.blockPicker !== picker) return;
    picker[key] = read(result);
  } catch (error) {
    if (state.builder.blockPicker !== picker) return;
    picker.error = error.message || fallback;
  }
  picker[`${key}Loading`] = false;
  handlers.renderBuilder();
}

function withBatchSyncUrl(url) {
  return shouldSyncBuilderBatch() ? `${url}${url.includes("?") ? "&" : "?"}syncBatch=1` : url;
}

function isNotFoundError(error) {
  return error?.status === 404 || /not found/i.test(error?.message || "");
}

function forgetBatchPlan(planId) {
  const batch = state.builder.draft?.batch;
  if (!batch?.plans) return;
  batch.plans = batch.plans.filter((plan) => String(plan.id) !== String(planId));
}

async function exitBuilderToPlanContext(plan, handlers, { finishedId } = {}) {
  const current = finishedId && state.builder.copiedWeeks?.find(row => row.planId === finishedId);
  const other = current && state.builder.copiedWeeks.find(row => row.athleteId === current.athleteId && row.weekStart !== current.weekStart);
  clearBuilderItemEdits();
  state.builder = emptyBuilderState({ remainingWeek: other ? { ...other, fromWeek: current.weekStart } : null });
  state.navStack = [];
  if (plan?.athleteId) state.selectedAthleteId = String(plan.athleteId);
  if (plan?.planType === "weekly") {
    if (plan.weekStart) {
      state.viewedWeekStart = String(plan.weekStart).slice(0, 10);
      state.selectedWeekDay = state.viewedWeekStart;
    }
    state.activeTab = "weekly";
    state.weekSelectorOpen = false;
    handlers.renderTabs();
    handlers.renderLibraryNav();
    // Same reasoning as the templates branch below - this exit always
    // follows a delete/submit/save that can change what Calendar shows for
    // this exact athlete; never trust a cached pre-exit payload here.
    await handlers.loadWeekly({ forceRefresh: true });
    // Home's "today" overview (GET /api/athletes/today) is a same-day
    // rollup of exactly this data across every athlete, not just this one -
    // invalidate rather than force-load, since Home is very likely not even
    // the active tab right now; the next time it IS entered, it must not
    // still show pre-mutation counts.
    invalidateCoachHomeCache();
    // The athlete shell's own Home aggregates this exact same today/week
    // data for the plan's athlete - same reasoning as invalidateCoachHomeCache
    // above, just for the athlete-facing rollup instead of the coach-facing
    // one.
    invalidateAthleteHomeCache();
    // The central calendar's planned cards are these plans' sessions
    // (K1b) - same reasoning again, for the club's or team's calendar.
    invalidateCentralCalendarCache();
    return;
  }
  if (plan?.isTemplate || !plan?.athleteId) {
    state.activeTab = "templates";
    handlers.renderTabs();
    handlers.renderLibraryNav();
    // Every path into exitBuilderToPlanContext follows a delete/submit/save
    // that can change this plan's row in the template list - never trust a
    // cached pre-exit list here.
    await handlers.loadTemplates({ forceRefresh: true });
    return;
  }
  state.activeTab = "programs";
  handlers.renderTabs();
  handlers.renderLibraryNav();
  // Same reasoning as the weekly branch above - this exit always follows a
  // delete/submit/save that can change this exact athlete's specific-program
  // list; never trust a cached pre-exit payload here.
  await handlers.loadPrograms({ forceRefresh: true });
  // Athlete Home's "active specific programs" section rolls up exactly this
  // same per-athlete program list - invalidate it too, same reasoning as the
  // weekly branch above.
  invalidateAthleteHomeCache();
}

export async function handleBuilderPlanAction(action, handlers) {
  const type = action.dataset.action;
  if (type === "builder-edit-plan") {
    // Same double-click guard/pending-label pattern as
    // builder-confirm-duplicate-plan below. This button has no CSS
    // :disabled styling of its own (.plan-more-menu-popover button never
    // defined one - unlike .plain-button:disabled elsewhere), so the old
    // bare action.disabled = true was invisible: the button looked
    // completely unchanged for however long POST /edit + loadBuilderExercises()
    // took, so a coach with no on-screen sign their click had registered
    // would click Edit again (and again) - reported live ("nemamo vizuelni
    // osecaj da smo kliknuli pa pokusavamo vise puta"). Swapping the label
    // text is the same fix already used for "Assigning..." on the copy/
    // assign confirm button, and is impossible to miss the way a subtle
    // opacity change would be.
    if (action.disabled) return true;
    const planId = action.dataset.planId || "";
    const batchPlans = state.builder.draft?.batch?.plans || [];
    const isBatchPlanSwitch = batchPlans.some((plan) => String(plan.id) === String(planId));
    action.disabled = true;
    const label = action.querySelector("span");
    const originalLabel = label?.textContent;
    if (label) label.textContent = "Opening…";
    try {
      setBuilderDraft(await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(planId)}/edit`, { method: "POST" }), {
        preserveBatch: isBatchPlanSwitch,
      });
      state.builder.selectedSessionId = "";
      state.builder.selectedNodeId = "";
      state.builder.exerciseQuery = "";
      // A stale "Assigned to ..." banner from whatever was open before must
      // not follow the coach into a different plan (including - the common
      // case right after an assign - the newly assigned Specific Program
      // itself, opened via the banner's own "Open new Specific Program").
      state.builder.assignResult = null;
      state.activeTab = "builder";
      state.navStack = [];
      handlers.renderTabs();
      handlers.renderLibraryNav();
      // Show the draft before loading the exercise picker in the background.
      handlers.renderBuilder();
      void loadBuilderNodePresets().catch(() => {});
      await handlers.loadBuilderExercises();
    } catch (error) {
      action.disabled = false;
      if (label) label.textContent = originalLabel;
      if (isNotFoundError(error)) {
        forgetBatchPlan(planId);
        state.builder.error = "That athlete copy is no longer available in this group.";
        handlers.renderBuilder();
        return true;
      }
      throw error;
    }
    return true;
  }
  // Athlete selection replaces the dialog, including its submit button.
  // Keep the lock on the copy itself until the request settles.
  if (state.builder.weeklyCopySending && ["builder-duplicate-plan", "builder-close-copy-plan", "builder-select-copy-athlete", "builder-confirm-duplicate-plan"].includes(type)) return true;
  if (type === "builder-duplicate-plan") {
    const intent = action.dataset.intent === "assign" ? "assign" : "copy";
    if (intent === "assign" && hasSessionNameEdits()) await flushSessionNames();
    state.builder.copyPlanId = action.dataset.planId || "";
    // "Assign to athlete" is only ever triggered from the open Builder, for
    // the plan currently being edited - use its own name directly rather
    // than the more-menu's DOM-scraping fallback below, which has no
    // ".section-heading h3" ancestor to find from inside the Builder.
    state.builder.copyPlanName = intent === "assign"
      ? (state.builder.draft?.plan.name || "Template")
      : (action.closest(".section-heading")?.querySelector("h3")?.textContent || (action.dataset.planType === "weekly" ? "Weekly plan" : "Program"));
    state.builder.copyAthleteId = "";
    state.builder.copyAthleteIds = [];
    state.builder.copyPlanType = action.dataset.planType === "weekly" ? "weekly" : "program";
    state.builder.copyWeekStart = state.builder.copyPlanType === "weekly" ? weekMondayIso(localDateIso()) : "";
    state.builder.copyIntent = intent;
    state.builder.copyIsEditDraft = action.dataset.isEditDraft === "true";
    await handlers.renderCopyPlanSource();
    return true;
  }
  if (type === "builder-close-copy-plan") {
    resetBuilderCopyState();
    await handlers.renderCopyPlanSource();
    return true;
  }
  if (type === "builder-dismiss-assign-result") {
    state.builder.assignResult = null;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-select-copy-athlete") {
    const athleteId = action.dataset.athleteId || "";
    if (!athleteId) {
      state.builder.copyAthleteIds = [];
      state.builder.copyAthleteId = "";
    } else {
      const current = new Set((state.builder.copyAthleteIds || []).map(String));
      if (current.has(String(athleteId))) current.delete(String(athleteId));
      else current.add(String(athleteId));
      state.builder.copyAthleteIds = [...current];
      state.builder.copyAthleteId = state.builder.copyAthleteIds[0] || "";
    }
    await handlers.renderCopyPlanSource();
    return true;
  }
  if (type === "builder-confirm-duplicate-plan") {
    // Same double-click guard as builder-submit-plan: action.disabled is set
    // synchronously below, before any await, so a real <button> refuses a
    // second click on its own - this early return only covers a
    // programmatic re-dispatch (e.g. a held Enter key) that could reach the
    // handler again before the DOM has reflowed the disabled attribute.
    if (action.disabled) return true;
    action.disabled = true;
    const isAssign = state.builder.copyIntent === "assign";
    const weeklyCopy = state.builder.copyPlanType === "weekly" ? state.builder : null;
    const originalLabel = action.textContent;
    if (isAssign) action.textContent = "Assigning…";
    try {
      if (weeklyCopy) {
        weeklyCopy.weeklyCopySending = true;
        handlers.renderCopyPlanSource?.();
      }
      const athleteIds = state.builder.copyAthleteIds?.length
        ? state.builder.copyAthleteIds
        : (state.builder.copyAthleteId ? [state.builder.copyAthleteId] : []);
      if (isAssign && hasSessionNameEdits()) await flushSessionNames();
      let duplicateSourceId = state.builder.copyPlanId;
      if (isAssign && state.builder.copyIsEditDraft) {
        // This template is currently open as an edit-draft (draft.plan.isEditDraft) -
        // its edits only reach the real template when applied (the same
        // /submit endpoint "Apply changes" already uses). Applying first
        // guarantees the assigned copy can never silently contain a stale
        // pre-edit version. setBuilderDraft() here matters: applying deletes
        // the edit-draft row server-side and returns the now-updated
        // original, so the coach's open Builder must switch to reflect that
        // exact same swap "Apply changes" itself performs, or every
        // subsequent action here would 404 against the deleted edit-draft id.
        const applied = await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(state.builder.copyPlanId)}/submit`, {
          method: "POST",
          body: JSON.stringify(withBatchSyncPayload({})),
        });
        setBuilderDraft(applied, { preserveBatch: false });
        duplicateSourceId = applied.plan.id;
      }
      // intent tells the backend which of the two business meanings this is
      // (plain Copy always stays 'draft', unchanged; Assign activates the
      // copy and notifies the athlete, in the same transaction - see
      // backend/src/routes/builder.js). assignmentRequestId is minted once
      // per Assign attempt and reused across retries of this SAME attempt -
      // it's what lets the backend treat a retried/double-clicked/raced
      // Assign as one assignment instead of creating a second set of plans.
      if (isAssign && !state.builder.copyAssignmentRequestId) {
        state.builder.copyAssignmentRequestId = crypto.randomUUID();
      }
      const copyStart = state.builder.copyWeekStart;
      const created = await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(duplicateSourceId)}/duplicate`, {
        method: "POST",
        body: JSON.stringify({
          athleteId: athleteIds[0] || "",
          athleteIds,
          weekStart: copyStart,
          intent: isAssign ? "assign" : "copy",
          ...(isAssign ? { assignmentRequestId: state.builder.copyAssignmentRequestId } : {}),
        }),
      });
      // A plain Copy always creates a new 'draft' row - the cached drafts
      // list must never be missing it.
      invalidateBuilderDraftsCache();
      if (weeklyCopy && state.builder !== weeklyCopy) return true;
      if (isAssign) {
        // Unlike a plain "Copy", assigning a template doesn't navigate the
        // coach away into the new copy - the template they were just
        // editing stays open exactly as it was (see the setBuilderDraft(applied)
        // swap above for the one case where its identity legitimately
        // changed), with a dismissible confirmation offering to open the
        // new Specific Program instead. /duplicate creates one plan PER
        // selected athlete (created.assignments, one entry per athlete/planId
        // pair) - the confirmation must offer a separate "Open" link for
        // EACH one, not just the first-created plan (created.plan.id), or a
        // 2+-athlete assign would silently strand every copy but the first
        // with no way to reach it from here.
        state.builder.assignResult = {
          entries: (created.assignments || []).map((entry) => {
            const athlete = state.athletes.find((candidate) => String(candidate.athlete_id) === String(entry.athleteId));
            return { planId: entry.planId, athleteName: athlete?.athlete || "Athlete" };
          }),
        };
        resetBuilderCopyState();
        handlers.renderBuilder();
        return true;
      }
      state.builder.assignResult = null;
      state.builder.copiedWeeks = copiedWeekLinks(created.assignments, copyStart);
      setBuilderDraft(created, { preserveBatch: false });
      state.builder.selectedSessionId = "";
      state.builder.selectedNodeId = "";
      state.builder.exerciseQuery = "";
      resetBuilderCopyState();
      state.activeTab = "builder";
      state.navStack = [];
      handlers.renderTabs();
      handlers.renderLibraryNav();
      // Same reasoning as builder-edit-plan above - paint the new copy's
      // Builder shell before awaiting the exercise-library panel's own
      // fetches, instead of leaving the screen unchanged until they resolve.
      handlers.renderBuilder();
      void loadBuilderNodePresets().catch(() => {});
      await handlers.loadBuilderExercises();
    } catch (error) {
      action.disabled = false;
      action.textContent = originalLabel;
      if (weeklyCopy && state.builder !== weeklyCopy) return true;
      if (weeklyCopy?.copyPlanId) {
        weeklyCopy.weeklyCopySending = false;
        handlers.renderCopyPlanSource?.();
      }
      const message = weeklyCopy && globalThis.document?.querySelector?.(".builder-copy-plan-modal [data-weekly-copy-error]");
      if (message && [400, 409].includes(error.status)) {
        message.textContent = error.message;
        message.hidden = false;
        message.scrollIntoView?.({ block: "nearest" });
        return true;
      }
      if (isNotFoundError(error)) {
        forgetBatchPlan(state.builder.copyPlanId);
        state.builder.error = "That athlete copy is no longer available in this group.";
        handlers.renderBuilder();
        return true;
      }
      throw error;
    } finally {
      if (weeklyCopy) weeklyCopy.weeklyCopySending = false;
    }
    return true;
  }
  if (type === "builder-open-draft") {
    const planId = action.dataset.planId || "";
    if (!planId || state.builder.openingDraftId || action.disabled) return true;
    const builder = state.builder;
    const copiedWeek = builder.copiedWeeks?.some(row => row.planId === planId);
    const originalDraft = builder.draft;
    const previousId = originalDraft?.plan?.id;
    const stillCurrent = () => state.builder === builder && state.activeTab === "builder" &&
      (copiedWeek && previousId ? builder.draft?.plan?.id === previousId : builder.draft === originalDraft);
    builder.openingDraftId = planId;
    action.disabled = true;
    try {
      handlers.renderBuilderDraftOpenProgress?.();
      if (copiedWeek && previousId) {
        // A blur can replace the draft object with a saved version of the same week.
        await handlers.flushBuilderAutosaves?.();
        await builderMutationQueue;
        if (!stillCurrent()) return true;
        if (builder.unsavedWeekName?.planId === previousId) {
          document.querySelector("[data-week-name-retry]")?.scrollIntoView?.({ block: "center" });
          return true;
        }
        await flushBuilderExerciseSync(previousId);
        if (!stillCurrent()) return true;
      }
      const draft = await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(planId)}`);
      if (!stillCurrent()) return true;
      setBuilderDraft(draft, { preserveBatch: false });
      state.builder.selectedSessionId = "";
      state.builder.selectedNodeId = "";
      state.builder.exerciseQuery = "";
      state.builder.error = "";
      builder.openingDraftId = "";
      handlers.renderBuilder();
    } catch (error) {
      if (state.builder !== builder || state.activeTab !== "builder") return true;
      throw error;
    } finally {
      builder.openingDraftId = "";
      action.disabled = false;
      if (state.builder === builder) handlers.renderBuilderDraftOpenProgress?.();
    }
    return true;
  }
  if (type === "builder-discard-draft") {
    const planIds = (action.dataset.planIds || "").split(",").filter(Boolean);
    if (!planIds.length) return true;
    const confirmLabel = planIds.length > 1 ? "this draft for all selected athletes" : "this draft";
    if (!window.confirm(`Discard ${confirmLabel}? This cannot be undone.`)) return true;
    action.disabled = true;
    for (const id of planIds) {
      await api(`/api/builder/plans/${encodeURIComponent(id)}`, { method: "DELETE" });
    }
    state.builder.selectedDraftKeys = [];
    // Just deleted one or more drafts - the cached drafts list must never
    // keep showing them.
    await handlers.loadBuilderDrafts({ forceRefresh: true });
    return true;
  }
  if (type === "builder-toggle-drafts-panel") {
    state.builder.draftsOpen = !state.builder.draftsOpen;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-select-draft") {
    const groupKey = action.dataset.groupKey || "";
    if (!groupKey) return true;
    const current = new Set(state.builder.selectedDraftKeys || []);
    if (current.has(groupKey)) current.delete(groupKey);
    else current.add(groupKey);
    state.builder.selectedDraftKeys = [...current];
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-select-all-drafts") {
    const groupKeys = (state.builder.drafts || []).map((item) => item.groupKey).filter(Boolean);
    const selected = new Set(state.builder.selectedDraftKeys || []);
    const allSelected = groupKeys.length > 0 && groupKeys.every((key) => selected.has(key));
    state.builder.selectedDraftKeys = allSelected ? [] : groupKeys;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-discard-selected-drafts") {
    const selected = new Set(state.builder.selectedDraftKeys || []);
    const selectedDrafts = (state.builder.drafts || []).filter((item) => selected.has(item.groupKey));
    if (!selectedDrafts.length) return true;
    if (!window.confirm(`Discard ${selectedDrafts.length} selected draft${selectedDrafts.length === 1 ? "" : "s"}? This cannot be undone.`)) return true;
    action.disabled = true;
    for (const item of selectedDrafts) {
      for (const id of item.planIds || []) {
        await api(`/api/builder/plans/${encodeURIComponent(id)}`, { method: "DELETE" });
      }
    }
    state.builder.selectedDraftKeys = [];
    // Just deleted one or more drafts - the cached drafts list must never
    // keep showing them.
    await handlers.loadBuilderDrafts({ forceRefresh: true });
    return true;
  }
  if (type === "builder-open-batch-plan") {
    const planId = action.dataset.planId || "";
    if (state.builder.batchSwitchPending || !planId || String(state.builder.draft?.plan?.id) === String(planId)) return true;
    const builder = state.builder;
    const sourcePlanId = builder.draft?.plan?.id;
    const target = builder.draft?.batch?.plans?.find((plan) => String(plan.id) === String(planId));
    if (!target) return true;
    const stillCurrent = () => state.builder === builder && state.activeTab === "builder" && String(builder.draft?.plan?.id) === String(sourcePlanId);
    builder.batchSwitchPending = { planId, name: target.athleteName || target.name || "Athlete", stage: "saving" };
    action.disabled = true;
    let applied = false;
    try {
      handlers.renderBuilderBatchSwitchProgress?.();
      // Flush while the original forms still exist; repaint only after the new plan arrives.
      await handlers.flushBuilderAutosaves();
      await builderMutationQueue;
      await flushBuilderExerciseSync(sourcePlanId);
      if (!stillCurrent()) return true;
      builder.batchSwitchPending.stage = "opening";
      handlers.renderBuilderBatchSwitchProgress?.();
      const draft = await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(planId)}`);
      if (!stillCurrent()) return true;
      setBuilderDraft(draft);
      applied = true;
      state.builder.error = "";
      state.builder.selectedSessionId = "";
      state.builder.selectedNodeId = "";
      state.builder.exerciseQuery = "";
      builder.batchSwitchPending = null;
      handlers.renderBuilder();
    } catch (error) {
      if (applied) throw error;
      if (!stillCurrent()) return true;
      if (isNotFoundError(error)) {
        forgetBatchPlan(planId);
        state.builder.error = "That athlete copy is no longer available in this group.";
      } else {
        state.builder.error = error.message || "Could not open this athlete's plan.";
      }
      builder.batchSwitchPending = null;
      handlers.renderBuilder();
    } finally {
      builder.batchSwitchPending = null;
      action.disabled = false;
      if (state.builder === builder) handlers.renderBuilderBatchSwitchProgress?.();
    }
    return true;
  }
  return false;
}

// Show the new order immediately, then save the whole move in one request.
// The server resolves the destination exercise under the plan lock.
export async function moveBuilderItemTo(itemId, targetIndex, handlers) {
  if (state.builder.itemMovePending) return false;
  const node = findBuilderNode(state.builder.draft, state.builder.selectedNodeId);
  const fromIndex = node?.items.findIndex((item) => item.id === itemId) ?? -1;
  if (!node || fromIndex < 0 || !Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= node.items.length || targetIndex === fromIndex) return false;
  const anchorItemId = node.items[targetIndex].id;
  const [moved] = node.items.splice(fromIndex, 1);
  node.items.splice(targetIndex, 0, moved);
  state.builder.itemMovePending = { planId: state.builder.draft.plan.id, nodeId: node.id, itemIds: node.items.map((item) => item.id) };
  if (!handlers.renderBuilderSectionItems?.()) handlers.renderBuilder();
  try {
    const answer = await queuedBuilderApi(`/api/builder/items/${encodeURIComponent(itemId)}/move`, {
      method: "POST",
      body: JSON.stringify(withBatchSyncPayload({
        anchorItemId,
        placement: targetIndex < fromIndex ? "before" : "after",
      })),
    });
    state.builder.itemMovePending = null;
    setBuilderDraft(answer);
    if (!handlers.renderBuilderSectionItems?.()) handlers.renderBuilder();
  } catch (error) {
    state.builder.itemMovePending = null;
    await handlers.refreshBuilderDraft();
    throw error;
  }
  return true;
}

// Adds one library exercise to the end of the open section with the dose
// typed above the library (Sets / Reps / Load), and shows it.
async function addExerciseToSection(section, exerciseId, panel, handlers, instruction) {
  const doseInput = (name) => panel?.querySelector(`[data-builder-new-dose][name="${name}"]`);
  setBuilderDraft(await addBuilderWorkingStructure(`/api/builder/nodes/${encodeURIComponent(section.id)}/exercises`, "weekly-library-exercise", section.id,
    exerciseAddPayload({
      exerciseId,
      ...(instruction === undefined ? {} : { instruction }),
      sets: doseInput("sets")?.value || "",
      reps: doseInput("reps")?.value || "",
      load: doseInput("load")?.value || "",
    })));
  handlersForConfirmationTimeout = handlers;
  markExerciseJustAdded(section.id);
  // Deliberately NOT renderBuilder() (full re-render) here - that would
  // recreate the search input's DOM node and silently drop keyboard
  // focus. renderBuilderAddFeedback only ever touches the results list,
  // sticky bar, and confirmation banner - all outside the library's
  // search/filters/quick-dose subtree - so the coach can add several
  // exercises in a row without the keyboard closing or losing their
  // place. Falls back to a full render only if the section editor
  // somehow isn't open (shouldn't normally happen).
  if (!handlers.renderBuilderAddFeedback?.()) handlers.renderBuilder();
}

let libraryDropPending = false;

// While an exercise dropped from the library is being added and placed, or
// an added one is being moved, no new drag starts (builder-library-drag.js).
export function builderLibraryDropBlocked() {
  return libraryDropPending || Boolean(state.builder.itemMovePending);
}

// An exercise dragged from the library and dropped on the Added list at a
// zero-based position (computers; builder-library-drag.js): added like Add -
// with the typed dose, at the end - and then moved to where it was dropped
// through one reorder request when it belongs before another exercise.
export async function dropBuilderLibraryExercise(exerciseId, targetIndex, handlers) {
  const section = findBuilderNode(state.builder.draft, state.builder.selectedNodeId);
  if (!exerciseId || !section || section.type !== "section" || builderLibraryDropBlocked()) return false;
  libraryDropPending = true;
  try {
    const before = new Set(section.items.map((item) => item.id));
    await addExerciseToSection(section, exerciseId, document.querySelector(".builder-section-panel"), handlers);
    const updated = findBuilderNode(state.builder.draft, section.id);
    const added = updated?.items.filter((item) => !before.has(item.id)) || [];
    if (added.length !== 1 || state.builder.selectedNodeId !== section.id) return true;
    const index = Math.min(Math.max(0, Number(targetIndex) || 0), updated.items.length - 1);
    await moveBuilderItemTo(added[0].id, index, handlers);
    return true;
  } finally {
    libraryDropPending = false;
  }
}

export async function handleBuilderWorkspaceAction(action, handlers) {
  const type = action.dataset.action;
  if (type === "builder-load-more-exercises") {
    await handlers.loadBuilderExercises({ append: true });
    return true;
  }
  if (type === "builder-retry-exercises") {
    await handlers.loadBuilderExercises();
    return true;
  }
  if (type === "builder-exercise-view") {
    state.builder.exerciseView = normalizeExerciseView("builder", action.dataset.view);
    saveExerciseViewPreference("builder", state.builder.exerciseView);
    if (!handlers.renderBuilderExerciseViewChange?.()) handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-exercise-filters") {
    state.builder.exerciseFiltersOpen = !state.builder.exerciseFiltersOpen;
    if (!handlers.renderBuilderFiltersChange?.()) handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-batch-sync") {
    if (!action.checked) {
      try {
        await builderMutationQueue;
        await flushBuilderExerciseSync();
      } catch (error) {
        action.checked = true;
        handlers.renderBuilderError?.(error);
        return true;
      }
    }
    state.builder.batchSync = Boolean(action.checked);
    handlers.renderBuilder();
    return true;
  }
  // Pure DOM toggles, same "no state, no re-render" shape as the pastel
  // color picker right next to these forms (taxonomy-actions.js's
  // taxonomy-toggle-palette/taxonomy-pick-color).
  if (type === "builder-toggle-preset-picker") {
    action.closest(".builder-preset-picker")?.classList.toggle("is-open");
    return true;
  }
  if (type === "builder-pick-preset") {
    const form = action.closest("form");
    const nameInput = form?.querySelector('[name="name"]');
    const colorInput = form?.querySelector('[name="color"]');
    const iconInput = form?.querySelector('[name="iconUrl"]');
    if (nameInput) {
      nameInput.value = action.dataset.name || "";
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (iconInput) iconInput.value = action.dataset.iconUrl || "";
    if (colorInput) {
      colorInput.value = action.dataset.color || "";
      const currentSwatch = colorInput.closest(".pastel-palette")?.querySelector(".pastel-current-swatch");
      if (currentSwatch) {
        currentSwatch.style.background = action.dataset.color || "";
        currentSwatch.classList.toggle("is-empty", !action.dataset.color);
      }
      // The edit-node form is autosave (data-builder-autosave) - this
      // "change" is what actually saves the picked preset's name/color/icon
      // together in one PATCH, the same as any other field's own blur would.
      // The add-node form isn't autosave, so this is a harmless no-op there;
      // it still requires the explicit "Add" submit, same as typing a name.
      colorInput.dispatchEvent(new Event("change", { bubbles: true }));
    }
    action.closest(".builder-preset-picker")?.classList.remove("is-open");
    return true;
  }
  if (type === "builder-choose-entry-type") {
    const entryType = action.dataset.entryType;
    state.builder.entryType = entryType;
    state.builder.planType = entryType === "weekly" ? "weekly" : "program";
    state.builder.weekStart ||= weekMondayIso(localDateIso());
    // Program tile nudges straight into picking an athlete (a Specific Program
    // is meant to be assigned); Template tile leaves the picker closed so it
    // defaults to a reusable, unassigned template - same default as today.
    state.builder.athletePickerOpen = entryType === "program";
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-entry-back") {
    state.builder.createCoverFile = null;
    state.builder.entryType = "";
    state.builder.athletePickerOpen = false;
    state.builder.createName = "";
    state.builder.createCoverImageUrl = "";
    state.builder.createNote = "";
    state.builder.createColor = "#C2F0E6";
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-open-info") {
    state.builder.infoOpen = action.dataset.info || "session";
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-close-info") {
    state.builder.infoOpen = "";
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-session-quick-add") {
    const blockId = action.dataset.blockId || "";
    // K3 (2.4): a new session on the event's day starts in the event's half.
    const block = state.builder.draft?.blocks?.find((entry) => entry.id === blockId);
    state.builder.sessionQuickAdd = state.builder.sessionQuickAdd.blockId === blockId
      ? { blockId: "", amPm: "", bta: "", time: "" }
      : { blockId, amPm: k3DefaultAmPm(block), bta: "", time: "" };
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-pick-session-am-pm") {
    const value = action.dataset.value || "";
    state.builder.sessionQuickAdd.amPm = state.builder.sessionQuickAdd.amPm === value ? "" : value;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-pick-session-bta") {
    const value = action.dataset.value || "";
    state.builder.sessionQuickAdd.bta = state.builder.sessionQuickAdd.bta === value ? "" : value;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-quick-add-session") {
    const blockId = action.dataset.blockId || "";
    const { amPm, bta, time } = state.builder.sessionQuickAdd;
    const payload = withBatchSyncPayload({ amPm, bta, time });
    const path = `/api/builder/blocks/${encodeURIComponent(blockId)}/sessions`;
    const current = state.builder.draft;
    const deferBatchSession = Boolean(payload.syncBatch && current?.batchWeeklySessionPreview && !state.builder.k3);
    const result = current?.plan?.planType === "weekly" && Boolean(getBuilderBatchId(current))
      ? await addBuilderItemWithRetry(path, "weekly-session", "weeklySessionRequestId", blockId, { ...payload, deferBatchSession })
      : await queuedBuilderApi(path, { method: "POST", body: JSON.stringify(payload) });
    const draft = setBuilderDraft(result);
    const updatedBlock = draft?.blocks.find((block) => block.id === blockId);
    state.builder.selectedSessionId = updatedBlock?.sessions.at(-1)?.id || state.builder.selectedSessionId;
    state.builder.selectedNodeId = "";
    state.builder.sessionQuickAdd = { blockId: "", amPm: "", bta: "", time: "" };
    handlers.renderBuilder();
    return true;
  }
  // Per-session RPE opt-out (Builder side). A plain <input type="checkbox">
  // inside the session's own autosave form would NOT work with the
  // existing "only touched when the request body includes the key"
  // partial-update pattern PATCH /sessions/:sessionId relies on -
  // FormData simply OMITS an unchecked checkbox's field entirely, so
  // unchecking it could never actually turn RPE off. A discrete toggle
  // action (mirroring builder-pick-session-am-pm/-bta above) always sends
  // an explicit true/false instead.
  if (type === "builder-toggle-session-rpe") {
    const sessionId = action.dataset.sessionId || "";
    const session = findBuilderSession(state.builder.draft, sessionId);
    // Mirrors the button's own `disabled` attribute (renderSessionTrainingLoadControls,
    // builder-structure.js) - RPE can never be requested while tracking is
    // off, so a stray dispatch here (disabled buttons still fire clicks in
    // some browsers/via keyboard) is a silent no-op rather than a request
    // the server would reject anyway.
    if (!session || !session.trackingEnabled) return true;
    const payload = withBatchSyncPayload({ rpeEnabled: !(session.rpeRequested ?? session.rpeEnabled) });
    setBuilderDraft(await queuedBuilderApi(`/api/builder/sessions/${encodeURIComponent(sessionId)}`, { method: "PATCH", body: JSON.stringify(payload) }));
    handlers.renderBuilder();
    return true;
  }
  // Training Activity Integration 2A: "Track this session in Training
  // Load" - the other half of the split decision. Turning tracking OFF
  // sends rpeEnabled:false in the SAME request (the server already
  // enforces this cascade too - see PATCH /api/builder/sessions/:id - but
  // sending it explicitly here keeps the very next re-render correct
  // without waiting on a round trip's own response shape to carry it).
  if (type === "builder-toggle-session-tracking") {
    const sessionId = action.dataset.sessionId || "";
    const session = findBuilderSession(state.builder.draft, sessionId);
    if (!session) return true;
    const trackingEnabled = !session.trackingEnabled;
    const payload = withBatchSyncPayload(trackingEnabled ? { trackingEnabled } : { trackingEnabled, rpeEnabled: false });
    setBuilderDraft(await queuedBuilderApi(`/api/builder/sessions/${encodeURIComponent(sessionId)}`, { method: "PATCH", body: JSON.stringify(payload) }));
    handlers.renderBuilder();
    return true;
  }
  // Training Activity Integration 2A: the Weekly plan's own "Training
  // load" defaults - applied only to a session created AFTER these are
  // saved (see routes/builder.js's own POST /blocks/:blockId/sessions),
  // never retroactively. The three bulk actions just below are the only
  // way this feature ever changes an EXISTING session's state in bulk.
  if (type === "builder-toggle-plan-track-default") {
    const planId = state.builder.draft?.plan?.id;
    if (!planId) return true;
    const trackTrainingLoadDefault = !state.builder.draft.plan.trackTrainingLoadDefault;
    const body = trackTrainingLoadDefault ? { trackTrainingLoadDefault } : { trackTrainingLoadDefault, requestRpeDefault: false };
    setBuilderDraft(await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(planId)}/training-load-settings`, { method: "PATCH", body: JSON.stringify(body) }));
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-plan-rpe-default") {
    const planId = state.builder.draft?.plan?.id;
    if (!planId || !state.builder.draft.plan.trackTrainingLoadDefault) return true;
    const requestRpeDefault = !state.builder.draft.plan.requestRpeDefault;
    setBuilderDraft(await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(planId)}/training-load-settings`, { method: "PATCH", body: JSON.stringify({ requestRpeDefault }) }));
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-bulk-apply-training-sessions" || type === "builder-bulk-turn-off-before-after" || type === "builder-bulk-turn-off-all-rpe") {
    const planId = state.builder.draft?.plan?.id;
    if (!planId) return true;
    // UX correction round: the two bulk TURN-OFF actions get an explicit
    // confirm step, same convention as every other bulk/disable action in
    // this app (window.confirm - see e.g. the Training Load quick-toggle's
    // own confirmDisableWithResults dialog in training-load-actions.js).
    // Neither backend bulk route gates on existing results itself (both
    // only ever run against a draft/edit-draft's own sessions, unlike the
    // live quick-toggle routes) - a session in an OPEN EDIT-DRAFT can
    // still carry real, already-submitted RPE results from before the
    // coach reopened it, so this is the only place that warning is ever
    // shown for these two routes. Apply (which can turn things ON just as
    // easily as off, depending on the plan's own current defaults) is
    // unchanged - no confirm, matching its existing behavior.
    if (type === "builder-bulk-turn-off-before-after"
      && !window.confirm("Exclude every Before/After session from Training Load and RPE? Sessions stay in the plan - any results already collected stay saved and visible, only future requests stop.")) {
      return true;
    }
    if (type === "builder-bulk-turn-off-all-rpe"
      && !window.confirm("Turn off RPE for every session in this plan? Any results already collected stay saved and visible, only future requests stop.")) {
      return true;
    }
    const routeSuffix = type === "builder-bulk-apply-training-sessions" ? "apply-to-training-sessions"
      : type === "builder-bulk-turn-off-before-after" ? "turn-off-before-after"
      : "turn-off-all-rpe";
    setBuilderDraft(await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(planId)}/training-load-settings/${routeSuffix}`, { method: "POST" }));
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-close-structure-modal") {
    state.builder.structureModalOpen = false;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-open-custom-exercise") {
    const doseInputs = document.querySelectorAll("[data-builder-new-dose]");
    const dose = { sets: "", reps: "", load: "" };
    doseInputs.forEach((input) => {
      if (input.name in dose) dose[input.name] = input.value;
    });
    state.builder.customExerciseDose = dose;
    state.builder.customExerciseOpen = true;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-close-custom-exercise") {
    state.builder.customExerciseOpen = false;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-copy-node") {
    const node = findBuilderNode(state.builder.draft, action.dataset.nodeId || state.builder.selectedNodeId);
    if (!node) return true;
    state.builder.clipboard = { type: node.type, nodeId: node.id, name: node.name, itemCount: node.items.length };
    state.builder.selectedNodeId = "";
    state.builder.customExerciseOpen = false;
    state.builder.sectionPickerOpen = false;
    state.builder.structureModalOpen = false;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-clear-clipboard") {
    state.builder.clipboard = null;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-paste-node") {
    const clipboard = state.builder.clipboard;
    if (!clipboard) return true;
    const current = pasteTarget(draft => draft.blocks?.some(block =>
      block.sessions?.some(session => session.id === action.dataset.sessionId)));
    const tab = state.activeTab;
    action.disabled = true;
    try {
      const draft = await queuedBuilderApi(`/api/builder/nodes/${encodeURIComponent(clipboard.nodeId)}/copy`, {
        method: "POST",
        body: JSON.stringify(withBatchSyncPayload({ targetSessionId: action.dataset.sessionId, targetParentId: action.dataset.parentId || "" })),
      }, current);
      if (!draft || !current()) return true;
      setBuilderDraft(draft);
      state.builder.selectedSessionId = action.dataset.sessionId || "";
      state.builder.selectedNodeId = "";
      if (state.activeTab === tab) handlers.renderBuilder();
    } catch (error) {
      action.disabled = false;
      if (!current() || state.activeTab !== tab) return true;
      throw error;
    }
    return true;
  }
  if (type === "builder-move-node") {
    action.disabled = true;
    try {
      setBuilderDraft(await queuedBuilderApi(`/api/builder/nodes/${encodeURIComponent(action.dataset.nodeId || "")}/move`, {
        method: "POST",
        body: JSON.stringify(withBatchSyncPayload({ direction: action.dataset.direction || "" })),
      }));
      handlers.renderBuilder();
    } catch (error) {
      action.disabled = false;
      throw error;
    }
    return true;
  }
  if (type === "builder-finish-section") {
    // Everything in the section editor already autosaves through its own
    // PATCH/POST calls the moment it changes - there is nothing to roll
    // back here, so this is the single real "I'm done" action regardless
    // of which mobile control (header close icon, sticky-bar Done,
    // backdrop, Escape) triggered it. See the header comment in
    // builder-section.js for why the mobile header no longer shows a
    // separate "Cancel" that implied otherwise.
    state.builder.selectedNodeId = "";
    state.builder.customExerciseOpen = false;
    state.builder.mobileMode = "add";
    state.builder.editItemId = "";
    state.builder.editItemInstructionOpen = false;
    state.builder.addConfirmation = null;
    state.builder.lastAddedItemId = "";
    clearTimeout(addConfirmationTimer);
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-note") {
    state.builder.showNote = !state.builder.showNote;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-open-athlete-picker") {
    state.builder.athletePickerOpen = true;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-close-athlete-picker") {
    state.builder.athletePickerOpen = false;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-select-athlete") {
    const athleteId = action.dataset.athleteId || "";
    if (!athleteId) {
      state.builder.createAthleteIds = [];
      state.builder.createAthleteId = "";
    } else {
      const current = new Set((state.builder.createAthleteIds || []).map(String));
      if (current.has(String(athleteId))) current.delete(String(athleteId));
      else current.add(String(athleteId));
      state.builder.createAthleteIds = [...current];
      state.builder.createAthleteId = state.builder.createAthleteIds[0] || "";
    }
    renderBuilderPreservingAthleteListScroll(handlers);
    return true;
  }
  if (type === "builder-toggle-select-all-athletes") {
    const athleteIds = matchingAthletes(state.athletes || [], "builder-assign").map((athlete) => String(athlete.athlete_id)).filter(Boolean);
    const selectedIds = new Set((state.builder.createAthleteIds || []).map(String));
    const allSelected = athleteIds.length > 0 && athleteIds.every((id) => selectedIds.has(id));
    for (const id of athleteIds) {
      if (allSelected) selectedIds.delete(id);
      else selectedIds.add(id);
    }
    state.builder.createAthleteIds = [...selectedIds];
    state.builder.createAthleteId = state.builder.createAthleteIds[0] || "";
    renderBuilderPreservingAthleteListScroll(handlers);
    return true;
  }
  if (type === "builder-confirm-athlete-picker") {
    state.builder.athletePickerOpen = false;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-open-section-panel") {
    state.builder.sectionPickerOpen = true;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-close-section-panel") {
    state.builder.sectionPickerOpen = false;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-start-inline-add") {
    state.builder.inlineAddSessionId = action.dataset.sessionId || "";
    state.builder.inlineAddParentId = action.dataset.parentId || "";
    state.builder.inlineAddType = action.dataset.nodeType || "domain";
    state.builder.inlineAddOpen = true;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-cancel-inline-add") {
    state.builder.inlineAddOpen = false;
    state.builder.inlineAddType = "";
    state.builder.inlineAddSessionId = "";
    state.builder.inlineAddParentId = "";
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-add-block") {
    state.builder.blockAddOpen = !state.builder.blockAddOpen;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-copy-block") {
    const blockId = action.dataset.blockId || "";
    const block = (state.builder.draft?.blocks || []).find((candidate) => candidate.id === blockId);
    if (!block) return true;
    state.builder.clipboard = { type: "block", blockId: block.id, name: block.name || `Block ${block.index}` };
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-paste-block") {
    const clipboard = state.builder.clipboard;
    if (!clipboard || clipboard.type !== "block") return true;
    action.disabled = true;
    try {
      setBuilderDraft(await queuedBuilderApi(`/api/builder/blocks/${encodeURIComponent(clipboard.blockId)}/copy`, { method: "POST" }));
      state.builder.blockAddOpen = false;
      handlers.renderBuilder();
    } catch (error) {
      action.disabled = false;
      handlers.renderBuilderError(error);
    }
    return true;
  }
  if (type === "builder-copy-day") {
    const dayId = action.dataset.dayId || "";
    const block = (state.builder.draft?.blocks || []).find((candidate) => candidate.id === dayId);
    if (!block) return true;
    state.builder.clipboard = { type: "day", dayId: block.id, name: block.name || block.date || "Day" };
    handlers.renderBuilder();
    // Bring the single switch into reach even when the week heading is off screen.
    if (isWeeklyTemplateDraft(state.builder.draft)) {
      globalThis.document?.querySelector?.('.builder-template-copy-row [data-action="workspace-select"]')?.focus();
    }
    return true;
  }
  if (type === "builder-paste-day") {
    const clipboard = state.builder.clipboard;
    if (!clipboard || (clipboard.type !== "day" && clipboard.type !== "cross-plan-block")) return true;
    const source = clipboard.type === "day" ? { type: "day", id: clipboard.dayId } : { type: "cross-plan-block", id: clipboard.blockId };
    const targetDayId = action.dataset.dayId || "";
    if (!targetDayId || (source.type === "day" && targetDayId === source.id)) return true;
    const current = pasteTarget(draft => draft.blocks?.some(block => block.id === targetDayId));
    const tab = state.activeTab;
    const attempt = ++lastDayPaste;
    action.disabled = true;
    try {
      const draft = await requestDayPaste(source, targetDayId, false, current);
      if (!draft || !current()) return true;
      setBuilderDraft(draft);
      if (state.activeTab === tab) {
        handlers.renderBuilder();
        handlers.showPasteResult?.(targetDayId);
      }
    } catch (error) {
      action.disabled = false;
      if (!current() || state.activeTab !== tab) return true;
      // 409 means the target day already has content - hand off to the
      // styled overwrite-confirm dialog (same pattern as messages.js's
      // hideConfirmOpen) instead of surfacing this as a plain error.
      if (error?.status === 409 && !error.data?.code) {
        if (attempt !== lastDayPaste || clipboard !== state.builder.clipboard || state.builder.blockPicker?.open) return true;
        const targetPlanId = state.builder.draft?.plan?.id;
        state.builder.overwriteDayConfirm = {
          sourceType: source.type, sourceId: source.id, targetDayId,
          ...(targetPlanId ? { targetPlanId } : {}),
        };
        handlers.renderBuilder();
        return true;
      }
      if (!handlers.showPasteResult?.(targetDayId, error)) handlers.renderBuilderError(error);
    }
    return true;
  }
  // Session paste is append-only (a day can already hold multiple
  // sessions, e.g. AM+PM) - the backend endpoint has no confirmOverwrite
  // path, so unlike Paste day this never needs the overwrite-confirm dialog.
  if (type === "builder-paste-session") {
    const clipboard = state.builder.clipboard;
    if (!clipboard || clipboard.type !== "cross-plan-session") return true;
    const targetDayId = action.dataset.dayId || "";
    if (!targetDayId) return true;
    const current = pasteTarget(draft => draft.blocks?.some(block => block.id === targetDayId));
    const tab = state.activeTab;
    action.disabled = true;
    try {
      const draft = await queuedBuilderApi(`/api/builder/sessions/${encodeURIComponent(clipboard.sessionId)}/copy-into/${encodeURIComponent(targetDayId)}`, {
        method: "POST",
        body: JSON.stringify(withBatchSyncPayload({})),
      }, current);
      if (!draft || !current()) return true;
      setBuilderDraft(draft);
      if (state.activeTab === tab) {
        handlers.renderBuilder();
        handlers.showPasteResult?.(targetDayId);
      }
    } catch (error) {
      action.disabled = false;
      if (!current() || state.activeTab !== tab) return true;
      if (!handlers.showPasteResult?.(targetDayId, error)) handlers.renderBuilderError(error);
    }
    return true;
  }
  if (type === "builder-overwrite-day-cancel") {
    const targetId = state.builder.overwriteDayConfirm?.targetDayId;
    state.builder.overwriteDayConfirm = null;
    handlers.renderBuilder();
    if (targetId && isWeeklyTemplateDraft(state.builder.draft)) {
      document.querySelector(`[data-action="builder-paste-day"][data-day-id="${CSS.escape(targetId)}"]`)?.focus({ preventScroll: true });
    }
    return true;
  }
  if (type === "builder-overwrite-day-confirm") {
    const pending = state.builder.overwriteDayConfirm;
    state.builder.overwriteDayConfirm = null;
    if (!canConfirmDayPaste(state.builder.draft, pending)) {
      handlers.renderBuilder();
      return true;
    }
    const current = pasteTarget(draft => canConfirmDayPaste(draft, pending));
    const tab = state.activeTab;
    action.disabled = true;
    // Once Replace is sent, dismissing the dialog cannot cancel the write.
    const modal = action.closest?.(".builder-overwrite-day-confirm-modal");
    if (modal) {
      modal.querySelector(".exit-confirm-backdrop")?.removeAttribute("data-action");
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      status.tabIndex = -1;
      status.textContent = "Replacing sessions…";
      modal.querySelector(".exit-confirm-actions").replaceChildren(status);
      status.focus({ preventScroll: true });
    }
    try {
      const draft = await requestDayPaste({ type: pending.sourceType, id: pending.sourceId }, pending.targetDayId, true, current);
      if (!draft || !current()) return true;
      setBuilderDraft(draft);
      if (state.activeTab === tab) {
        handlers.renderBuilder();
        handlers.showPasteResult?.(pending.targetDayId);
      }
    } catch (error) {
      action.disabled = false;
      if (!current() || state.activeTab !== tab) return true;
      if (modal) handlers.renderBuilder();
      if (!handlers.showPasteResult?.(pending.targetDayId, error)) handlers.renderBuilderError(error);
    }
    return true;
  }
  if (type === "builder-open-block-picker") {
    state.builder.blockPicker = emptyBlockPicker({ open: true, ...(pickerSourceLocked(state) ? { sourceType: "weekly" } : {}) });
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-close-block-picker") {
    state.builder.blockPicker = emptyBlockPicker();
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-block-picker-back-to-source") {
    state.builder.blockPicker = emptyBlockPicker({ open: true });
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-block-picker-back-to-athletes") {
    state.builder.blockPicker = { ...state.builder.blockPicker, athleteId: "", athletePlans: [], planId: "", planName: "", blocks: [], error: "" };
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-block-picker-back-to-plans") {
    state.builder.blockPicker = { ...state.builder.blockPicker, planId: "", planName: "", blocks: [], error: "" };
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-block-picker-back-to-blocks") {
    state.builder.blockPicker = { ...state.builder.blockPicker, blockId: "", blockName: "", sessions: [], error: "" };
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-block-picker-back-to-sessions") {
    state.builder.blockPicker = { ...state.builder.blockPicker, sessionId: "", sessionName: "", nodes: [], thumbSectionId: "", error: "" };
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-block-picker-toggle-thumbs") {
    const nodeId = action.dataset.nodeId || "";
    if (!nodeId) return true;
    const picker = state.builder.blockPicker;
    state.builder.blockPicker = { ...picker, thumbSectionId: picker.thumbSectionId === nodeId ? "" : nodeId };
    handlers.renderBuilder();
    // The dialog is drawn again: keep the keyboard on the same button.
    if (typeof document !== "undefined") {
      const again = [...document.querySelectorAll('[data-action="builder-block-picker-toggle-thumbs"]')].find((button) => button.dataset.nodeId === nodeId);
      again?.focus?.();
    }
    return true;
  }
  if (type === "builder-block-picker-choose-source-type") {
    const sourceType = action.dataset.sourceType || "";
    state.builder.blockPicker = { ...state.builder.blockPicker, sourceType, error: "" };
    if (sourceType === "template") {
      const draft = state.builder.draft;
      const plan = draft?.plan;
      await loadPickerStep(handlers, "templates", "/api/templates?scope=my_programs", "Could not load templates.", result =>
        (result.templates || []).filter(t => plan?.planType !== "program" || (t.plan_id !== plan.id && t.plan_id !== plan.editSourcePlanId)));
      return true;
    }
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-block-picker-choose-athlete") {
    const athleteId = action.dataset.athleteId || "";
    if (!athleteId) return true;
    state.builder.blockPicker = { ...state.builder.blockPicker, athleteId, error: "" };
    const weekly = state.builder.blockPicker.sourceType === "weekly";
    const target = state.builder.draft?.plan;
    await loadPickerStep(handlers, "athletePlans", `/api/athletes/${encodeURIComponent(athleteId)}/plans`, "Could not load this athlete's plans.", result =>
      (result.plans || []).filter(plan => weekly ? plan.plan_type === "weekly" : plan.plan_type === "program" && !plan.is_template &&
        plan.plan_id !== target?.id && plan.plan_id !== target?.editSourcePlanId));
    return true;
  }
  if (type === "builder-block-picker-choose-plan") {
    const planId = action.dataset.planId || "";
    const planName = action.dataset.planName || "";
    if (!planId) return true;
    state.builder.blockPicker = { ...state.builder.blockPicker, planId, planName, error: "" };
    await loadPickerStep(handlers, "blocks", `/api/builder/plans/${encodeURIComponent(planId)}/blocks`, "Could not load this plan's blocks.");
    return true;
  }
  // Drilling into a block/day no longer sets the clipboard directly -
  // "Copy this whole day" (below) still does exactly what this used to do;
  // this instead loads the day's sessions so a coach can also drill
  // further into one session, or one domain/category/section within it.
  if (type === "builder-block-picker-drill-block") {
    const blockId = action.dataset.blockId || "";
    const blockName = action.dataset.blockName || "Block";
    if (!blockId) return true;
    state.builder.blockPicker = { ...state.builder.blockPicker, blockId, blockName, error: "" };
    await loadPickerStep(handlers, "sessions", `/api/builder/blocks/${encodeURIComponent(blockId)}/sessions`, "Could not load this day's sessions.");
    return true;
  }
  if (type === "builder-block-picker-copy-whole-block") {
    const { blockId, blockName, planId, sourceType } = state.builder.blockPicker;
    if (!blockId) return true;
    state.builder.clipboard = { type: "cross-plan-block", sourcePlanId: planId, sourcePlanType: sourceType || "", blockId, name: blockName || "Block" };
    state.builder.blockPicker = emptyBlockPicker();
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-block-picker-drill-session") {
    const sessionId = action.dataset.sessionId || "";
    const sessionName = action.dataset.sessionName || "Session";
    if (!sessionId) return true;
    state.builder.blockPicker = { ...state.builder.blockPicker, sessionId, sessionName, thumbSectionId: "", error: "" };
    // items=1 includes the first exercises for each section's picture button.
    await loadPickerStep(handlers, "nodes", `/api/builder/sessions/${encodeURIComponent(sessionId)}/nodes?items=1`, "Could not load this session's structure.");
    return true;
  }
  // Whole-session copy has no existing same-plan equivalent to piggyback
  // on (a session has only ever been created one at a time via "Add
  // session", never "copied whole") - a new clipboard type + a new Paste
  // session affordance (renderPasteSessionIconButton, builder-structure.js)
  // next to the existing Copy/Paste day icons.
  if (type === "builder-block-picker-copy-whole-session") {
    const { sessionId, sessionName, sourceType } = state.builder.blockPicker;
    if (!sessionId) return true;
    state.builder.clipboard = { type: "cross-plan-session", sourcePlanType: sourceType || "", sessionId, name: sessionName || "Session" };
    state.builder.blockPicker = emptyBlockPicker();
    handlers.renderBuilder();
    return true;
  }
  // A node picked here sets the exact same clipboard shape same-plan node
  // copy already uses (builder-copy-node above) - the existing paste
  // mechanism (renderNodePasteButton, POST /nodes/:nodeId/copy, now
  // widened to accept a read/copy-access source) already works for it,
  // with zero new clipboard type and zero new paste UI.
  if (type === "builder-block-picker-choose-node") {
    const nodeId = action.dataset.nodeId || "";
    const nodeType = action.dataset.nodeType || "";
    const nodeName = action.dataset.nodeName || "";
    const itemCount = Number(action.dataset.itemCount) || 0;
    if (!nodeId || !nodeType) return true;
    state.builder.clipboard = { type: nodeType, nodeId, name: nodeName, itemCount };
    state.builder.blockPicker = emptyBlockPicker();
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-section-preview") {
    const nodeId = action.dataset.nodeId || "";
    state.builder.previewSectionId = state.builder.previewSectionId === nodeId ? "" : nodeId;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-node-edit") {
    const nodeId = action.dataset.nodeId || "";
    state.builder.editNodeOpen = state.builder.editNodeOpen === nodeId ? "" : nodeId;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-select-session") {
    state.builder.selectedSessionId = action.dataset.sessionId || "";
    state.builder.selectedNodeId = "";
    state.builder.sectionPickerOpen = false;
    state.builder.addNodeOpen = false;
    state.builder.structureModalOpen = false;
    state.builder.inlineAddOpen = false;
    state.builder.inlineAddType = "";
    state.builder.inlineAddSessionId = "";
    state.builder.inlineAddParentId = "";
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-select-node") {
    state.builder.selectedSessionId = action.dataset.sessionId || "";
    state.builder.selectedNodeId = action.dataset.nodeId || "";
    state.builder.sectionPickerOpen = findBuilderNode(state.builder.draft, state.builder.selectedNodeId)?.type === "section";
    state.builder.addNodeOpen = true;
    state.builder.structureModalOpen = !state.builder.sectionPickerOpen;
    state.builder.inlineAddOpen = false;
    state.builder.inlineAddType = "";
    state.builder.inlineAddSessionId = "";
    state.builder.inlineAddParentId = "";
    // Every fresh entry into a (possibly different) section starts in
    // Add-exercises mode with no stale edit-item/confirmation carried over
    // from whatever was open before.
    state.builder.mobileMode = "add";
    state.builder.editItemId = "";
    state.builder.editItemInstructionOpen = false;
    state.builder.addConfirmation = null;
    state.builder.lastAddedItemId = "";
    clearTimeout(addConfirmationTimer);
    handlers.renderBuilder();
    // The section editor's library, when it is not loaded yet for this
    // search (a draft opened with Continue does not load it).
    handlers.ensureBuilderExercises?.();
    return true;
  }
  if (type === "builder-set-mobile-mode") {
    const mode = action.dataset.mode === "added" ? "added" : "add";
    state.builder.mobileMode = mode;
    if (mode === "add") {
      state.builder.editItemId = "";
      state.builder.editItemInstructionOpen = false;
    }
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-edit-now") {
    state.builder.mobileMode = "added";
    state.builder.editItemId = state.builder.lastAddedItemId;
    state.builder.editItemInstructionOpen = false;
    state.builder.addConfirmation = null;
    clearTimeout(addConfirmationTimer);
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-open-edit-item") {
    state.builder.mobileMode = "added";
    state.builder.editItemId = action.dataset.itemId || "";
    state.builder.editItemInstructionOpen = false;
    if (!handlers.renderBuilderSectionItems?.()) handlers.renderBuilder();
    return true;
  }
  if (type === "builder-close-edit-item") {
    state.builder.editItemId = "";
    state.builder.editItemInstructionOpen = false;
    if (!handlers.renderBuilderSectionItems?.()) handlers.renderBuilder();
    return true;
  }
  if (type === "builder-edit-item-nav") {
    const node = findBuilderNode(state.builder.draft, state.builder.selectedNodeId);
    const currentIndex = node?.items.findIndex((item) => item.id === state.builder.editItemId) ?? -1;
    const targetIndex = currentIndex + (action.dataset.direction === "next" ? 1 : -1);
    if (!node || currentIndex < 0 || targetIndex < 0 || targetIndex >= node.items.length) return true;
    state.builder.editItemId = node.items[targetIndex].id;
    state.builder.editItemInstructionOpen = false;
    if (!handlers.renderBuilderSectionItems?.()) handlers.renderBuilder();
    return true;
  }
  if (type === "builder-toggle-item-instruction") {
    state.builder.editItemInstructionOpen = !state.builder.editItemInstructionOpen;
    if (!handlers.renderBuilderSectionItems?.()) handlers.renderBuilder();
    return true;
  }
  return false;
}

// docs/ai/builder-batch-edit-plan.md: a reopened WEEKLY member of a group
// asks at Save who gets the changes (a program batch keeps "this athlete only").
export function isBatchEditDraft(draft = state.builder.draft) {
  const plan = draft?.plan;
  const plans = Array.isArray(draft?.batch?.plans) ? draft.batch.plans : [];
  return Boolean(plan?.isEditDraft && plan.planType === "weekly" && plans.length > 1
    && plans.some((member) => String(member.id) === String(plan.editSourcePlanId || "")));
}

const BATCH_EDIT_ACTIONS = {
  "builder-batch-edit-all": () => ({ batchScope: "all" }),
  "builder-batch-edit-only": () => ({ batchScope: "this" }),
  "builder-batch-edit-others": () => ({
    batchScope: "all",
    applyTo: state.builder.batchEditChoice?.data?.applyTo || [],
    choiceToken: state.builder.batchEditChoice?.data?.choiceToken || "",
  }),
};

// A lost answer, a 5xx or an abort: the outcome is unknown, never "not saved".
function batchEditOutcomeUnknown(error) {
  return !error?.status || error.status >= 500;
}

// Autosaves can replace the draft object. Bind Save to the original plan,
// actor and workspace, without rejecting fresh data for that same plan.
function submitIdentity() {
  return JSON.stringify([state.activeTab, state.builder.draft?.plan?.id,
    ...currentUserWorkspaceContextParts(), workspaceRevision()]);
}

function stillEditing(builder, identity) {
  return state.builder === builder && !state.workspaceConflict && !state.workspaceSwitcher?.pending
    && identity === submitIdentity();
}

async function checkSubmit(action, handlers, outcome) {
  const builder = state.builder;
  const current = () => builder.submitOutcome === outcome && stillEditing(builder, outcome.identity);
  if (action.disabled || !current()) return;
  action.disabled = true;
  const options = { cache: "no-store", signal: globalThis.AbortSignal?.timeout?.(15000) };
  try {
    const { user } = await api("/api/auth/me", options);
    if (!current()) return;
    if (!user?.id || user.id !== state.currentUser?.id || !sameWorkspace(user.activeWorkspace, state.currentUser.activeWorkspace)) {
      conflict("unverified");
      return;
    }
    // The edit draft or an empty plan may disappear. A 404 cannot tell
    // us whether it was saved, discarded, or is no longer accessible.
    const path = `/api/builder/plans/${encodeURIComponent(outcome.planId)}`;
    const checked = await api(path, options);
    if (!current()) return;
    const plan = checked?.plan;
    if (plan?.id !== outcome.planId) outcome.stage = "retry";
    else if (plan.status === "active") outcome.stage = "active";
    else if (plan.status === "draft" && Array.isArray(checked.blocks)) {
      outcome.checkedDraft = checked;
      outcome.stage = "draft";
    } else outcome.stage = "retry";
  } catch (error) {
    if (!current()) return;
    if ([401, 403].includes(error?.status)) {
      conflict("unverified");
      return;
    }
    outcome.stage = error?.status === 404 && error.path !== "/api/auth/me" ? "unavailable" : "retry";
  }
  if (current()) handlers.renderBuilder();
}

export async function handleBuilderDraftAction(action, handlers) {
  // A batch-edit choice ("All athletes", "Only {name}", "Apply to the
  // others") is the Save itself, with who gets the changes.
  const requested = action.dataset.action;
  const outcome = state.builder.submitOutcome;
  if (outcome && outcome.planId === state.builder.draft?.plan?.id) {
    if (!stillEditing(state.builder, outcome.identity)) {
      if (["builder-check-submit", "builder-review-submit", "builder-open-plans"].includes(requested)
          && !state.workspaceSwitcher?.pending) conflict("unverified");
      return true;
    }
    if (state.inboxPaused && ["builder-review-submit", "builder-open-plans"].includes(requested)) {
      handlers.renderBuilderError(new Error("Reconnect to verify your account before opening the plan."));
      return true;
    }
    if (requested === "builder-check-submit") await checkSubmit(action, handlers, outcome);
    if (requested === "builder-review-submit" && outcome.stage === "draft") {
      // Another tab may have changed the draft since the original click.
      // Review the checked snapshot without scheduling any group update.
      setBuilderDraft(outcome.checkedDraft, { preserveBatch: false, resumeExerciseSync: false });
      state.builder.submitOutcome = null;
      handlers.renderBuilder();
    }
    if (requested === "builder-open-plans" && ["active", "unavailable"].includes(outcome.stage)) {
      await exitBuilderToPlanContext(state.builder.draft.plan, handlers);
    }
    return true;
  }
  if (requested === "builder-keep-exercise-changes-local") {
    const draft = state.builder.draft;
    const planId = draft?.plan?.id;
    if ((!draft?.batchSyncPendingToken && !draft?.batchItemPatchToken) || localExerciseResolutions.has(planId)
        || !window.confirm("Stop the pending group update and keep the changes in this athlete’s draft?")) return true;
    localExerciseResolutions.add(planId);
    clearTimeout(exerciseSyncTimer);
    action.disabled = true;
    try {
      const inFlight = exerciseSyncs.get(planId);
      if (inFlight) await inFlight.catch(() => {});
      await builderMutationQueue;
      const result = await api(`/api/builder/plans/${encodeURIComponent(draft.plan.id)}/sync-batch`, {
        method: "POST",
        body: JSON.stringify({ keepExerciseChangesLocal: true, pendingToken: draft.batchSyncPendingToken, itemPatchToken: draft.batchItemPatchToken }),
      });
      if (state.builder.draft?.plan?.id !== draft.plan.id) return true;
      state.builder.batchSync = false;
      setBuilderDraft(result);
      handlers.renderBuilder();
    } catch (error) {
      handlers.renderBuilderError(error);
    } finally {
      localExerciseResolutions.delete(planId);
      action.disabled = false;
    }
    return true;
  }
  const review = currentBuilderRpeReview();
  if (requested === "builder-rpe-review-cancel") {
    if (review && !review.confirming) {
      closeBuilderRpeReview(review);
      handlers.renderBuilder();
      globalThis.document?.querySelector('[data-action="builder-submit-plan"]')?.focus();
    }
    return true;
  }
  const confirming = requested === "builder-rpe-review-confirm";
  if (confirming && (!review || review.confirming)) return true;
  if (!confirming && review && (requested === "builder-submit-plan" || BATCH_EDIT_ACTIONS[requested])) return true;
  const batchExtra = confirming ? (review.payload.batchScope ? review.payload : null)
    : BATCH_EDIT_ACTIONS[requested] && isBatchEditDraft() ? BATCH_EDIT_ACTIONS[requested]() : null;
  if (BATCH_EDIT_ACTIONS[action.dataset.action] && !batchExtra) return true;
  const type = confirming || batchExtra ? "builder-submit-plan" : requested;
  if (state.builder.discardingDraftId) return true;
  if (type === "builder-batch-edit-again") {
    state.builder.batchEditChoice = { stage: "scope" };
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-batch-edit-cancel") {
    state.builder.batchEditChoice = null;
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-sessions-locked-close") {
    state.builder.sessionsLocked = null;
    handlers.renderBuilder();
    document.querySelector('[data-action="builder-submit-plan"]')?.focus?.();
    return true;
  }
  if (type === "builder-batch-edit-done") {
    const plan = state.builder.draft?.plan;
    state.builder.clipboard = null;
    await exitBuilderToPlanContext(plan, handlers);
    return true;
  }
  if (type === "builder-batch-edit-check") {
    // Reads only; never sends the Save again. The edit draft is deleted in the
    // Save's COMMIT, so a draft that is gone was saved (or discarded elsewhere).
    const draft = state.builder.draft;
    if (!draft || action.disabled) return true;
    const builder = state.builder;
    const identity = submitIdentity();
    const choice = builder.batchEditChoice;
    const current = () => stillEditing(builder, identity) && builder.batchEditChoice === choice;
    action.disabled = true;
    try {
      await api(`/api/builder/plans/${encodeURIComponent(draft.plan.id)}`, { cache: "no-store" });
      if (!current()) return true;
      // The draft is still open: nothing was saved.
      state.builder.batchEditChoice = { stage: "notSaved" };
      handlers.renderBuilder();
    } catch (error) {
      if (!current()) return true;
      if (error?.status === 404) {
        invalidateBuilderDraftsCache();
        state.builder.batchEditChoice = { stage: "closed" };
        handlers.renderBuilder();
      } else {
        action.disabled = false;
        handlers.renderBuilderError(error);
      }
    }
    return true;
  }
  if (type === "builder-submit-plan" && !confirming && !batchExtra && isBatchEditDraft()) {
    // Save opens the question; it never sends by itself (and sends nothing
    // while a question is open or a result is not confirmed).
    if (!state.builder.batchEditChoice) {
      state.builder.batchEditChoice = { stage: "scope" };
      handlers.renderBuilder();
    }
    return true;
  }
  if (type === "builder-submit-plan") {
    const draft = state.builder.draft;
    if (!draft || localExerciseResolutions.has(draft.plan?.id)) return true;
    // action.disabled = true happens synchronously, before any await - a
    // real <button> refuses further clicks once disabled, so a rapid
    // double-click can never fire a second, parallel submit for the same
    // draft (matches the same guard already used for Add above). The
    // "Saving…" label change is the visible confirmation of that state -
    // Builder itself never closes/navigates away until the request settles,
    // whether the button label changed or not, but a coach staring at an
    // unchanged "Save and finish" button after clicking it has no way to
    // tell a slow save from a swallowed click.
    if (action.disabled) return true;
    action.disabled = true;
    // Captured as innerHTML, not textContent: this button is icon-only (no
    // text label), so a plain textContent restore would replace the icon
    // SVG with an empty text node and leave the button permanently blank
    // after a failed save - innerHTML round-trips the actual icon markup.
    const originalHTML = action.innerHTML;
    action.textContent = "Saving…";
    const builder = state.builder;
    const identity = submitIdentity();
    const current = () => stillEditing(builder, identity);
    const actor = state.currentUser?.id;
    const requireVerifiedSession = () => {
      if (state.inboxPaused) throw new Error("We need to verify your account before saving. Reconnect, then save again.");
    };
    let awaitingSubmit = false;
    let acknowledged = false;
    let payload, context;
    if (confirming) {
      review.confirming = true;
      handlers.renderBuilder();
    }
    try {
      requireVerifiedSession();
      await handlers.flushBuilderAutosaves?.();
      if (current()) await builderMutationQueue;
      if (!current()) {
        if (confirming) {
          closeBuilderRpeReview(review);
          if (!state.workspaceConflict && !state.workspaceSwitcher?.pending && actor === state.currentUser?.id
              && state.builder === builder && state.builder.draft === draft && state.activeTab === "builder") {
            handlers.renderBuilderError(new Error("Save again to review the current Training Load settings."));
          }
        }
        return true;
      }
      // A backgrounded tab can return with a different session cookie
      // before the account check has updated the local workspace.
      requireVerifiedSession();
      const currentDraft = state.builder.draft;
      if (localExerciseResolutions.has(currentDraft.plan.id)) throw new Error("Wait for the group update to be resolved.");
      if (currentDraft.weeklyWorkingDraftUnavailable && !state.builder.k3 && state.builder.batchSync) {
        throw new Error("Another athlete's plan already has its own changes. Uncheck Apply changes to all athletes to save only this draft.");
      }
      if (confirming && (!matchesBuilderRpeReview(review.context) || review.expires <= Date.now())) {
        closeBuilderRpeReview(review);
        handlers.renderBuilder();
        handlers.renderBuilderError(new Error("Save again to review the current Training Load settings."));
        return true;
      }
      context = builderRpeReviewContext();
      const isWorkingGroupSave = !confirming && !batchExtra && (currentDraft.weeklyWorkingDraft || currentDraft.weeklyWorkingDraftItemPatches)
        && !state.builder.k3 && shouldSyncBuilderBatch({ onSave: true });
      payload = confirming ? review.payload : isWorkingGroupSave
        ? { responseMode: "summary", syncBatch: true, weeklyWorkingDraft: true }
        : withBatchSyncPayload({ responseMode: "summary", ...(batchExtra || {}) });
      awaitingSubmit = true;
      const result = await api(`/api/builder/plans/${encodeURIComponent(currentDraft.plan.id)}/submit`, {
        method: "POST",
        body: JSON.stringify(confirming ? { ...payload, rpeReviewToken: review.token } : payload),
      });
      awaitingSubmit = false;
      acknowledged = true;
      // A successful Submit removed this draft, even if the user navigated meanwhile.
      invalidateBuilderDraftsCache();
      if (confirming) {
        closeBuilderRpeReview(review);
        if (!matchesBuilderRpeReview(context)) return true;
      }
      if (!current()) return true;
      state.builder.sessionsLocked = null;
      if (result?.deleted && result?.empty) {
        await exitBuilderToPlanContext(draft.plan, handlers, { finishedId: currentDraft.plan.id });
        return true;
      }
      // Finishing an edit draft (re-opening an already-published plan)
      // deletes that draft's entire day/session/node tree server-side and
      // recreates it under the original plan with brand-new ids
      // (applyEditDraft, backend/src/routes/builder.js) - any node/section
      // still sitting in the clipboard from before this Finish now points
      // at rows that no longer exist, so pasting it would 404 ("Source node
      // or target session not found"). A brand-new plan's first-ever
      // submit never touches its ids (just flips status). Exiting below
      // clears the clipboard for both kinds of plan.
      if (currentDraft.plan.isEditDraft) state.builder.clipboard = null;
      if (batchExtra?.batchScope === "all" && result?.batchEdit) {
        // Saved for the group: say for how many, and who was not changed.
        state.builder.batchEditChoice = { stage: "done", summary: result.batchEdit };
        handlers.renderBuilder();
        return true;
      }
      state.builder.batchEditChoice = null;
      await exitBuilderToPlanContext(result?.plan || draft.plan, handlers, { finishedId: currentDraft.plan.id });
    } catch (error) {
      // A failure while opening the next screen is not a failed Save.
      if (acknowledged) throw error;
      if (confirming) closeBuilderRpeReview(review);
      if (!current() || (confirming && context && !matchesBuilderRpeReview(context))) return true;
      if (awaitingSubmit && !batchExtra && !error?.status) {
        invalidateBuilderDraftsCache();
        builder.submitOutcome = { planId: draft.plan.id, identity, stage: "unknown" };
        handlers.renderBuilder();
        return true;
      }
      if (error?.status === 409 && error.data?.code === "rpe_recovery_required") {
        action.disabled = false;
        action.innerHTML = originalHTML;
        if (context && offerBuilderRpeReview(error, context, payload)) handlers.renderBuilder();
        else if (!context || matchesBuilderRpeReview(context)) {
          const group = payload?.batchScope === "all" || payload?.syncBatch === true;
          if (group && isBatchEditDraft()) {
            state.builder.batchEditChoice = { stage: "scope" };
            handlers.renderBuilder();
          } else if (confirming) handlers.renderBuilder();
          const nextStep = confirming
            ? "Save again to review the current Training Load settings."
            : group
            ? isBatchEditDraft() ? "Choose this athlete only to review the Training Load settings."
              : "Turn off Apply changes to all athletes to review this plan."
            : "Ask someone with access to confirm its Training Load settings.";
          handlers.renderBuilderError(new Error("The draft is still saved. " + nextStep));
        }
        return true;
      }
      if (confirming) {
        handlers.renderBuilder();
        if ([401, 403, 404].includes(error?.status)) {
          handlers.renderBuilderError(new Error("The settings could not be confirmed. Reopen the draft to check it."));
          return true;
        }
      }
      // Task 5: nothing was saved; say which sessions block and the way out.
      // The draft stays as it is (both Saves: this athlete and the group).
      if (error?.status === 409 && error.data?.code === "edit_sessions_locked") {
        state.builder.batchEditChoice = null;
        state.builder.sessionsLocked = { sessions: Array.isArray(error.data.sessions) ? error.data.sessions : [] };
        action.disabled = false;
        action.innerHTML = originalHTML;
        handlers.renderBuilder();
        focusBuilderSessionsLocked();
        return true;
      }
      if (batchExtra) {
        if (error?.status === 409 && error.data?.code === "batch_members_need_choice") {
          state.builder.batchEditChoice = { stage: "ask", data: error.data };
          handlers.renderBuilder();
          return true;
        }
        if (error?.status === 409 && (error.data?.code === "try_again" || error.data?.code === "source_changed")) {
          state.builder.batchEditChoice = { stage: error.data.code === "try_again" ? "busy" : "sourceChanged" };
          handlers.renderBuilder();
          return true;
        }
        // The draft is gone (saved, maybe from another tab, or discarded).
        if ((error?.status === 409 && error.data?.code === "edit_draft_already_applied") || error?.status === 404) {
          invalidateBuilderDraftsCache();
          state.builder.batchEditChoice = { stage: "closed" };
          handlers.renderBuilder();
          return true;
        }
        if (awaitingSubmit && batchEditOutcomeUnknown(error)) {
          state.builder.batchEditChoice = { stage: "unconfirmed" };
          handlers.renderBuilder();
          return true;
        }
      }
      // A failed save must not look like a success (no navigation, no
      // "Saved" state) and must not lose the coach's local edits -
      // no local draft is cleared before a successful response, so the
      // coach can retry with the same edits; restoring the button
      // (same pattern as the Add-exercise error path above) makes a retry
      // available immediately instead of leaving it stuck on "Saving…".
      action.disabled = false;
      action.innerHTML = originalHTML;
      handlers.renderBuilderError(error);
    }
    return true;
  }
  if (type === "builder-cancel") {
    const plan = state.builder.draft?.plan;
    await handlers.flushBuilderAutosaves?.();
    await builderMutationQueue;
    try {
      await flushBuilderExerciseSync(plan?.id);
    } catch (error) {
      handlers.renderBuilderError(error);
      return true;
    }
    invalidateBuilderDraftsCache();
    await exitBuilderToPlanContext(plan, handlers);
    return true;
  }
  if (type === "builder-discard-current-draft") {
    const plan = state.builder.draft?.plan;
    if (action.disabled || !plan || plan.status !== "draft" || !window.confirm("Discard all changes in this draft? The original plan will stay unchanged.")) return true;
    state.builder.discardingDraftId = plan.id;
    action.disabled = true;
    handlers.renderBuilderDiscardProgress?.();
    try {
      await handlers.cancelBuilderAutosaves?.();
      await builderMutationQueue;
      await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(plan.id)}`, { method: "DELETE" });
      invalidateBuilderDraftsCache();
    } catch (error) {
      state.builder.discardingDraftId = "";
      action.disabled = false;
      handlers.renderBuilderDiscardProgress?.();
      handlers.renderBuilderError(error);
      return true;
    }
    pruneSessionNames(null);
    // Deletion succeeded: a subsequent navigation failure must never make
    // the deleted draft available for another discard attempt.
    await exitBuilderToPlanContext(plan, handlers);
    return true;
  }
  if (type === "builder-delete-source-plan") {
    const planId = action.dataset.planId || "";
    const objectLabel = action.dataset.objectLabel || "program";
    if (!planId || !window.confirm(`Delete this ${objectLabel} and all of its contents? This cannot be undone.`)) return true;
    action.disabled = true;
    try {
      await api(`/api/builder/plans/${encodeURIComponent(planId)}`, { method: "DELETE" });
    } catch (error) {
      // Task 5: a published plan with a session that has results or a link
      // to an event is not deleted - say which sessions, not a generic error.
      if (error?.status === 409 && error.data?.code === "plan_sessions_locked") {
        action.disabled = false;
        window.alert(planSessionsLockedText(error.data.sessions));
        return true;
      }
      throw error;
    }
    if (state.activeTab === "weekly") {
      state.weekSelectorOpen = false;
      // Just deleted this plan - the cached Calendar payload for this
      // athlete must never keep showing it.
      await handlers.loadWeekly({ forceRefresh: true });
      // Home's "today" overview rolls up exactly this data across every
      // athlete - invalidate so the next visit reflects the deletion,
      // whether or not Home happens to be the active tab right now.
      invalidateCoachHomeCache();
      // Same reasoning, for the athlete-facing Home rollup.
      invalidateAthleteHomeCache();
      // And for the central calendar's planned cards (K1b).
      invalidateCentralCalendarCache();
    } else if (state.activeTab === "programs") {
      state.selectedProgramId = null;
      // Just deleted this plan - the cached specific-programs payload for
      // this athlete must never keep showing it.
      await handlers.loadPrograms({ forceRefresh: true });
      // Athlete Home's "active specific programs" section rolls up exactly
      // this same per-athlete program list.
      invalidateAthleteHomeCache();
    } else {
      state.selectedTemplateId = null;
      // Just deleted this plan - the cached list must never keep showing it.
      await handlers.loadTemplates({ forceRefresh: true });
    }
    return true;
  }
  const deleteTargets = {
    "builder-delete-plan": ["draft program", `/api/builder/plans/${encodeURIComponent(state.builder.draft?.plan.id || "")}`],
    "builder-delete-block": ["block and its contents", `/api/builder/blocks/${encodeURIComponent(action.dataset.blockId || "")}`],
    "builder-delete-session": ["session and its contents", `/api/builder/sessions/${encodeURIComponent(action.dataset.sessionId || "")}`],
    "builder-delete-node": ["selected node and its contents", `/api/builder/nodes/${encodeURIComponent(action.dataset.nodeId || "")}`],
  };
  if (deleteTargets[type]) {
    const [label, url] = deleteTargets[type];
    if (!window.confirm(`Delete this ${label}? This cannot be undone.`)) return true;
    const result = await api(type === "builder-delete-plan" ? url : withBatchSyncUrl(url), { method: "DELETE" });
    if (type === "builder-delete-plan") {
      // The just-deleted plan may well have been the one showing in the
      // cached drafts list (unless it was an is_edit_draft row, already
      // excluded from that list server-side) - invalidate unconditionally
      // rather than re-deriving which case this was, so the next re-entry
      // into the empty-state picker can never show a plan that's gone.
      invalidateBuilderDraftsCache();
      state.builder = emptyBuilderState();
      handlers.renderBuilder();
      return true;
    }
    state.builder.selectedNodeId = "";
    state.builder.selectedSessionId = "";
    // DELETE /blocks|sessions|nodes/:id already responds with the fresh
    // draft (respondWithDraft on the backend) - using it directly instead
    // of discarding it and firing a separate refreshBuilderDraft() GET for
    // the exact same plan removes a redundant round-trip on every delete.
    setBuilderDraft(result);
    handlers.renderBuilder();
    return true;
  }
  return false;
}

export async function handleBuilderItemAction(action, handlers) {
  const type = action.dataset.action;
  if (type === "builder-pick-exercise") {
    // A single tap must always send exactly one POST, right now - no CSS
    // reflow, focus change, or re-render happens before this fires (see the
    // removed :has(.builder-section-library:focus-within) rules in
    // styles.css). `action.disabled = true` below happens synchronously,
    // before any await - a real <button> refuses further clicks once
    // disabled, so a rapid duplicate tap on the SAME button during this
    // request can never send a second POST; a separate, deliberate tap
    // after this one finishes (button re-enabled again via the results-
    // list re-render) is a normal, allowed second add.
    if (action.disabled) return true;
    const section = findBuilderNode(state.builder.draft, state.builder.selectedNodeId);
    const panel = action.closest(".builder-section-panel");
    if (!section || section.type !== "section") return true;
    if (panel?.querySelector("[data-before-add-instruction]")?.checked) {
      const exercise = state.builder.exercises.find(row => row.id === action.dataset.exerciseId);
      if (!exercise) return true;
      const original = exerciseText(exercise, "instruction") || exercise.execution_notes || exercise.aim || "";
      confirmExerciseInstruction(panel, exerciseText(exercise, "name"), original, instruction =>
        addExerciseToSection(section, exercise.id, panel, handlers, instruction));
      return true;
    }
    action.disabled = true;
    // Only the button's word changes: its "+" (shown in the landscape Tile)
    // and the word's own element stay, so a failed add restores them as
    // they were.
    const labelEl = action.querySelector?.(".builder-exercise-add-label") || action;
    const originalLabel = labelEl.textContent;
    labelEl.textContent = "Adding…";
    action.setAttribute?.("aria-busy", "true");
    try {
      await addExerciseToSection(section, action.dataset.exerciseId || "", panel, handlers);
    } catch (error) {
      action.disabled = false;
      labelEl.textContent = originalLabel;
      action.removeAttribute?.("aria-busy");
      handlers.renderBuilderError(error);
    }
    return true;
  }
  if (type === "builder-move-item") {
    if (state.builder.itemMovePending) return true;
    const node = findBuilderNode(state.builder.draft, state.builder.selectedNodeId);
    const currentIndex = node?.items.findIndex((item) => item.id === action.dataset.itemId) ?? -1;
    await moveBuilderItemTo(action.dataset.itemId, currentIndex + (action.dataset.direction === "up" ? -1 : 1), handlers);
    return true;
  }
  if (type === "builder-remove-cover") {
    const planId = state.builder.draft?.plan.id;
    if (!planId) return true;
    setBuilderDraft(await queuedBuilderApi("/api/builder/plans/" + encodeURIComponent(planId), {
      method: "PATCH", body: JSON.stringify({ coverImageUrl: null }),
    }));
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-delete-item") {
    // Never between the swaps of a move (moveBuilderItemTo).
    if (state.builder.itemMovePending) return true;
    if (!window.confirm("Remove this exercise from the program?")) return true;
    await handlers.cancelBuilderItemAutosave?.(action.dataset.itemId);
    const result = await queuedBuilderApi(withBatchSyncUrl(`/api/builder/items/${encodeURIComponent(action.dataset.itemId)}`), { method: "DELETE" });
    // Removing exactly one duplicate/item must never disturb any other item
    // (independent sets/reps/load/instruction, independent order) - if the
    // just-removed item was open in the single-item edit view, fall back to
    // the list rather than rendering a stale edit form for an id that no
    // longer exists.
    if (state.builder.editItemId === action.dataset.itemId) {
      state.builder.editItemId = "";
      state.builder.editItemInstructionOpen = false;
    }
    if (state.builder.lastAddedItemId === action.dataset.itemId) state.builder.lastAddedItemId = "";
    if (state.builder.addConfirmation?.itemId === action.dataset.itemId) state.builder.addConfirmation = null;
    // DELETE /items/:id already responds with the fresh draft - see the
    // matching comment on the block/session/node delete branch above.
    setBuilderDraft(result);
    if (!handlers.renderBuilderSectionItems?.()) handlers.renderBuilder();
    return true;
  }
  return false;
}


async function uploadBuilderCover(planId, file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024 || !file.size) {
    throw new Error("Choose a JPG, PNG or WebP image up to 5 MB.");
  }
  return queuedBuilderApi("/api/builder/plans/" + encodeURIComponent(planId) + "/cover", {
    method: "POST", body: file, headers: { "Content-Type": file.type },
  });
}

export async function changeBuilderCover(input, renderBuilder) {
  const file = input.files?.[0];
  if (!file) return;
  const status = input.closest(".builder-cover-field").querySelector("[data-builder-cover-status]");
  if (input.form.dataset.builderForm === "create") {
    state.builder.createCoverFile = file;
    status.textContent = file.name;
    return;
  }
  const plan = state.builder.draft?.plan;
  if (!plan) return;
  input.disabled = true;
  status.textContent = "Uploading…";
  try {
    const { coverImageUrl } = await uploadBuilderCover(plan.id, file);
    if (state.builder.draft?.plan.id === plan.id) {
      state.builder.draft.plan.coverImageUrl = coverImageUrl;
      state.builder.draft.plan.coverImageRevision = Date.now();
      renderBuilder();
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    input.disabled = false;
    input.value = "";
  }
}

export async function submitBuilderForm(form, handlers) {
  const mode = form.dataset.builderForm;
  const data = Object.fromEntries(new FormData(form));
  if (mode === "update-plan" && !data.coverImageUrl && state.builder.draft?.plan.coverImageUrl?.startsWith("/api/program-covers/")) delete data.coverImageUrl;
  const draft = state.builder.draft;
  if (mode === "create") {
    const athleteIds = state.builder.createAthleteIds?.length
      ? state.builder.createAthleteIds
      : (data.athleteId ? [data.athleteId] : []);
    data.athleteIds = athleteIds;
    data.athleteId = athleteIds[0] || "";
    const created = await api("/api/builder/plans", { method: "POST", body: JSON.stringify(data) });
    // A brand new draft now exists - the cached drafts list (shown again
    // whenever this account next has no draft open) must never be missing
    // it just because it happened to be cached before this create.
    invalidateBuilderDraftsCache();
    const coverFile = state.builder.createCoverFile;
    state.builder.createCoverFile = null;
    setBuilderDraft(created, { preserveBatch: false });
    let coverError = false;
    if (coverFile && data.planType === "program") {
      try {
        const result = await uploadBuilderCover(created.plan.id, coverFile);
        if (state.builder.draft?.plan.id === created.plan.id) state.builder.draft.plan.coverImageUrl = result.coverImageUrl;
      } catch { coverError = true; }
    }
    state.builder.selectedSessionId = "";
    state.builder.selectedNodeId = "";
    state.builder.athletePickerOpen = false;
    state.builder.sectionPickerOpen = false;
    state.builder.createAthleteId = "";
    state.builder.createAthleteIds = [];
    state.builder.planType = "weekly";
    state.builder.weekStart = "";
    state.builder.createName = "";
    state.builder.createColor = "#C2F0E6";
    state.builder.createCoverImageUrl = "";
    state.builder.createNote = "";
    state.builder.createTemplateKind = "";
    state.builder.addNodeOpen = false;
    handlers.renderBuilder();
    await handlers.loadBuilderExercises();
    if (coverError) {
      const status = document.querySelector(".builder-plan-name-inline [data-builder-cover-status]");
      if (status) status.textContent = "Draft created. Cover upload failed. Choose the file again.";
    }
    return;
  }
  if (!draft) return;
  if (mode === "add-block") {
    setBuilderDraft(await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(draft.plan.id)}/blocks`, { method: "POST", body: JSON.stringify(withBatchSyncPayload(data)) }));
    state.builder.blockAddOpen = false;
  }
  if (mode === "update-block") {
    setBuilderDraft(await queuedBuilderApi(`/api/builder/blocks/${encodeURIComponent(form.dataset.blockId)}`, { method: "PATCH", body: JSON.stringify(withBatchSyncPayload(data)) }));
  }
  if (mode === "update-plan") {
    const builder = state.builder;
    if (builder.copiedWeeks?.some(row => row.planId === draft.plan.id)) {
      // A title change fires on blur, sometimes between pointerdown and click.
      // Do not replace the destination button while it is being pressed.
      const current = () => state.builder === builder && builder.draft?.plan?.id === draft.plan.id;
      try {
        const saved = await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(draft.plan.id)}`, {
          method: "PATCH", body: JSON.stringify(withBatchSyncPayload(data)),
        });
        if (!current()) return;
        setBuilderDraft(saved);
        builder.unsavedWeekName = null;
        document.querySelector("[data-week-name-retry]")?.remove();
      } catch {
        if (!current()) return;
        builder.unsavedWeekName = { planId: draft.plan.id, value: data.name };
        handlers.renderBuilder();
      }
      return;
    }
    setBuilderDraft(await queuedBuilderApi(`/api/builder/plans/${encodeURIComponent(draft.plan.id)}`, { method: "PATCH", body: JSON.stringify(withBatchSyncPayload(data)) }));
  }
  if (mode === "update-node") {
    setBuilderDraft(await queuedBuilderApi(`/api/builder/nodes/${encodeURIComponent(form.dataset.nodeId)}`, { method: "PATCH", body: JSON.stringify(withBatchSyncPayload(data)) }));
  }
  if (mode === "update-session") {
    // K3 / O14: a session in the event takes only a time inside the event;
    // the field keeps its old value (the form's other fields still save).
    const refusal = k3TimeRefusal(form.dataset.sessionId, data.time);
    k3SetTimeMessage(form.dataset.sessionId, refusal);
    if (refusal) {
      const session = findBuilderSession(draft, form.dataset.sessionId);
      data.time = session?.time || "";
      const input = form.querySelector?.('input[name="time"]');
      if (input) input.value = data.time;
    }
    const saved = await saveSessionFields(form, data, () => queuedBuilderApi(`/api/builder/sessions/${encodeURIComponent(form.dataset.sessionId)}`, { method: "PATCH", body: JSON.stringify(withBatchSyncPayload(data)) }));
    if (!saved) return;
    setBuilderDraft(saved);
  }
  if (mode === "add-node") {
    setBuilderDraft(await addBuilderWorkingStructure(`/api/builder/sessions/${encodeURIComponent(form.dataset.sessionId)}/nodes`, "weekly-node", form.dataset.sessionId, workingAdditionPayload(data) || withBatchSyncPayload(data)));
    const session = findBuilderSession(state.builder.draft, form.dataset.sessionId);
    const added = session?.nodes.at(-1);
    state.builder.selectedSessionId = form.dataset.sessionId;
    state.builder.selectedNodeId = added?.id || "";
    state.builder.inlineAddOpen = false;
    state.builder.inlineAddType = "";
    state.builder.inlineAddSessionId = "";
    state.builder.inlineAddParentId = "";
  }
  if (mode === "add-exercise") {
    if (!data.exerciseId) return;
    setBuilderDraft(await addBuilderWorkingStructure(`/api/builder/nodes/${encodeURIComponent(form.dataset.nodeId)}/exercises`, "weekly-library-exercise", form.dataset.nodeId, exerciseAddPayload(data)));
    handlersForConfirmationTimeout = handlers;
    markExerciseJustAdded(form.dataset.nodeId);
  }
  if (mode === "add-custom-exercise") {
    setBuilderDraft(await addCustomBuilderExercise(form.dataset.nodeId, exerciseAddPayload(data)));
    state.builder.customExerciseOpen = false;
    handlersForConfirmationTimeout = handlers;
    markExerciseJustAdded(form.dataset.nodeId);
  }
  if (mode === "update-item") {
    const edit = pendingBuilderItemEdit(form.dataset.itemId);
    const payload = withoutUntouchedText(form.dataset.itemId, edit?.data || data);
    noteBuilderItemTextSent(form.dataset.itemId, payload);
    const deferredGroupPatch = draft.weeklyWorkingDraftItemPatches && !state.builder.k3 && shouldSyncBuilderBatch({ onSave: true });
    const itemPayload = deferredGroupPatch ? { ...payload, deferWeeklyWorkingItemPatch: true } : withBatchSyncPayload({ ...payload, responseMode: "item" });
    const result = await queuedBuilderApi(`/api/builder/items/${encodeURIComponent(form.dataset.itemId)}`, { method: "PATCH", body: JSON.stringify(itemPayload) });
    acknowledgeBuilderItemEdit(form.dataset.itemId, edit);
    if (result.item) {
      if (result.planId !== state.builder.draft?.plan.id) return;
      for (const block of state.builder.draft.blocks) {
        for (const session of block.sessions) {
          for (const node of session.nodes) {
            const item = node.items.find((value) => value.id === result.item.id);
            if (item) Object.assign(item, result.item);
          }
        }
      }
      preserveBuilderItemEdits(state.builder.draft);
    } else {
      setBuilderDraft(result);
    }
    if (!deferredGroupPatch && handlers.renderBuilderSectionItems?.()) return;
  }
  handlers.renderBuilder();
  // A new section opens its editor at once: its library as well.
  if (mode === "add-node") handlers.ensureBuilderExercises?.();
}
