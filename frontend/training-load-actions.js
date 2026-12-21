import { validRadarStyle, validRadarStyleKey } from './dashboard-radar-style.js';
import { referenceDisplays, setReferenceDisplay } from "./table-reference-display.js";
import { sessionTypeLabelOf } from "./activity-session-type.js";
import { dashboardUsesOrganizationFilter } from "./access.js";
import { calendarRpeMissing, calendarRpeOccurrence, scheduleRpeFollowUpOccurrence } from "./training-load-calendar-data.js";
import {GALLERY_CHOICES} from './training-load-gallery-editor.js';
import { defaultTableDescriptions, platformDailyReportPositions, tableDescriptionChoices, workspaceZoneChips, tablePresentationDefaults, orderedTableEditorColumns } from "./training-load-dashboard-table.js";
import { canSumComponentMetric, componentMetricKey, isComponentTableMetric, isComponentVolumeUnit } from "./daily-report-component-radar.js";
import { supportsTeamMatchHistory } from "./daily-report-team-radar.js";
import { canManageExternalSchedules } from "./permission-nav.js";
import { loadReferenceSection, referenceState, referencesMayBeLeft, referenceAction } from "./dashboard-references.js";
import {formatDate as formatDashboardReportDate} from './utils.js';
import {printDashboardPage} from './training-load-dashboard-print.js';
import {handleDashboardPageAction} from './training-load-pages-data.js';
import { beginRpeOpening, cancelRpeOpening } from "./rpe-opening.js";
import { emptyExternalScheduleDetail, emptyExternalScheduleForm, emptyGpexeImportState, emptyRpeForm, emptyTrainingLoadAnalysisState, emptyTrainingLoadFilter, emptyTrainingLoadFilterPicker, state } from "./state.js";
import { closeImportsOverlays } from "./gpexe-period-data.js";
import { applyRpeChangeAnswer, rpeChangeFormFields, rpeChangeIsUnchanged, rpeChangeRequestBody } from "./rpe-answer-change.js";
import { handleGpexeImportAction } from "./gpexe-import-actions.js";
import { simpleEditor, openSimpleEditor, leaveSimpleEditor, handleSimpleEditorAction } from './training-load-simple-actions.js';
import { analysisEditorPlan, analysisPageWriteBase, writtenAnalysisWidgetRevision, previewAnalysisMetricPanel, previewAnalysisWidgetEditor } from './training-load-analysis-data.js';
import {api} from './api.js';
import { athleteEditorPending, canOpenAthleteTemplate, leaveAthleteEditor, loadAthleteDraftList, platformAuthor } from './athlete-dashboard-drafts.js';
import {
  clearGpexeIdentities, closeGpexeCandidate, importsUnloadShouldWarn, loadGpexeImports, reloadGpexeCandidates } from "./gpexe-import-data.js";
import { estimateTargetsOf, importedActivityTarget, reviewHasWorkInFlight } from "./gpexe-estimate-link.js";
import { leaveTimezoneReview } from "./gpexe-timezone-data.js";
import { handleActivityRosterAction, loadRosterForOpenActivity, rosterMayBeLeft, rosterUnloadShouldWarn } from "./activity-roster-actions.js";
import { resetActivityRoster } from "./activity-roster-data.js";
import { lookUpSessionImportUndo, openSessionImportUndo } from "./training-load-import-undo.js";
import { dropVariablesForm, loadVariablesSection, resetVariables, variablesMayBeLeft, variablesUnloadShouldWarn } from "./metric-variables-actions.js";
import { emptyVariablesState, openForm as openVariableForm } from "./metric-variables-data.js";
import { loadSourceFieldsSection, resetSourceFields, sourceFieldsMayBeLeft, sourceFieldsUnloadShouldWarn } from "./source-fields-actions.js";
import { dropMappingsForms, loadMappingsSection, mappingsMayBeLeft, mappingsUnloadShouldWarn, requestMappingsOpen, resetMappings } from "./metric-mappings-actions.js";
import { boardMayBeLeft, boardUnloadShouldWarn, dropBoardForms, loadBoardSection, requestBoardOpen, resetBoard, takeBoardAfterSwitch } from "./metric-board-actions.js";
import { addDaysIso, addMonthsIso, localDateIsoInTimeZone, localMonthIsoInTimeZone, monthStartIso, weekMondayIso } from "./utils.js";
import {
  captureTrainingLoadAthleteWeeklyMutationContext,
  captureTrainingLoadWeeklyMutationContext,
  createExternalSchedule,
  invalidateAllTrainingLoadWeeklyGenerations,
  invalidateTrainingLoadAthleteWeeklyContext,
  invalidateTrainingLoadWeeklyContext,
  loadExternalScheduleDetail,
  loadPlannedRpeSetting,
  loadTrainingLoadAthleteToday,
  loadTrainingLoadAthleteHomeWeek,
  loadTrainingLoadAthleteWeekly,
  loadTrainingLoadOrgPickerData,
  loadTrainingLoadWeekly,
  resolvePlanOwnership,
  savePlannedRpeSetting,
  scheduleExternalAgain,
  setExternalScheduleStatus,
  submitRpe,
  submitExternalRpe,
  changeExternalRpe,
  toggleSessionRpeEnabled,
  toggleSessionTrainingLoadEnabled,
  trainingLoadMutationContextIsCurrentWorkspace,
  updateExternalSchedule,
} from "./training-load-data.js";
import {
  analysisChartInteractionGeneration,
  setAnalysisChartDay,
  BUILT_IN_FIXED_SCOPE,
  BUILT_IN_SERIES,
  addEditorSeries,
  analysisSeriesLimit,
  analysisEditorIsDirty,
  applyAnalysisPeriodPreset,
  ensureAnalysisPeriod,
  persistAnalysisDateSelection,
  clearAnalysisActivity,
  setAnalysisDateRange,
  archiveAnalysisDashboard,
  deleteAnalysisDashboard,
  cancelAnalysisLayoutDraft,
  cloneAnalysisDashboard,
  publishAnalysisSystemTemplate,
  closedAnalysisWidgetEditor,
  createAnalysisDashboard,
  deleteAnalysisWidget,
  editorSeriesEntry,
  emptyAnalysisMetricPanel,
  ensureAnalysisLayoutDraft,
  invalidateTrainingLoadAnalysis,
  loadAnalysisMetricDefinitions,
  loadDashboardDetail,
  loadTrainingLoadAnalysis,
  moveAnalysisWidgetMobile,
  moveEditorSeries,
  nudgeAnalysisWidget,
  openAnalysisWidgetEditor,
  queryAnalysisDashboard,
  resetAnalysisDashboardQuery,
  removeEditorSeries,
  resizeAnalysisWidget,
  saveAnalysisLayout,
  saveAnalysisMetricPanel,
  saveAnalysisWidgetEditor,
  setActiveAnalysisDashboard,
  setEditorSeriesMetric,
  setEditorWidgetType,
  setMetricPanelMetric,
  updateAnalysisDashboardMetadata,
  updateAnalysisLayoutDraft,
} from "./training-load-analysis-data.js";
import {
  captureTrainingLoadCalendarMutationContext,
  invalidateAllTrainingLoadCalendarGenerations,
  invalidateTrainingLoadCalendarContext,
  loadActivityDetail,
  loadCalendarMetricDefinitions,
  persistCalendarMetricSelection,
  restoreCalendarMetricSelection,
  loadOverviewCoverage,
  loadResultsAthleteActivities,
  loadTrainingLoadCalendarMonth,
  loadTrainingLoadCalendarWeek,
} from "./training-load-calendar-data.js";
import { isHiddenInClub } from "./metric-picker-visibility.js";
import { athleteQuestionsAnswered } from "./athlete-questions-data.js";
import { viewModuleOpen, viewSafeTrainingLoadSection, viewTrainingLoadSections } from "./view-modules.js";
import { athleteLoadPreviewHtml, externalCalendarMode, externalScheduleSubmitDisabled, externalScheduleSubmitLabel, isRpeFormValid, renderRpeSliderInnerHtml, trainingLoadFilterVisibleAthletes } from "./training-load-view.js";

let analysisLayoutPointer = null;
let analysisLayoutWindowCleanup = null;

function analysisEventPointerId(event) {
  return event?.pointerId ?? event?.pointerIdFallback ?? "mouse";
}

function analysisPointerEventMatches(pointer, event) {
  const eventPointerId = analysisEventPointerId(event);
  if (pointer.pointerId === eventPointerId) return true;
  return eventPointerId === "mouse" && pointer.pointerId !== "touch";
}

// Mirrors the project's own isMobileScheduleFormViewport()/isMobileViewport()
// pattern (tests-actions.js, media-modal.js) at the same 720px cutoff the
// Analysis grid itself switches to a stacked mobile layout at (styles.css) -
// pointer drag/resize is a desktop-only interaction there; mobile uses the
// Move up/down toolbar buttons instead (handleTrainingLoadAnalysisPointerDown
// below stays the single gate, so no handler needs its own check).
function analysisIsMobileLayoutViewport() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 720px)").matches;
}

// IA shell (Phase A): the one place `state.trainingLoad.section` is ever
// written - keeps `lastDataAnalysisSection` (state.js) in sync so switching
// to the Schedule space and back to Data & Analysis restores whichever of
// Activities/Athletes/Dashboards was last active, instead of always
// resetting to Activities. Every call site that assigns
// `state.trainingLoad.section` goes through this now, including
// app.js's own notification-driven openTrainingLoadResults - exported
// specifically so that (and any other future non-training-load-actions.js
// entry point) never has to fall back to a direct assignment.
// The one place that knows which loader a section's own data comes from, used
// by the section switch below and by app.js on entering the tab or after a
// workspace switch. A section without a weekly slot must never reach
// loadTrainingLoadWeekly.
export function loadTrainingLoadSectionData(section, render) {
  if (section === "today") return loadTrainingLoadCalendarWeek(render);
  if (section === "schedule" && viewTrainingLoadSections() !== null) return Promise.resolve();
  if (section === "analysis") return loadTrainingLoadAnalysis(render);
  if (section === "imports") return loadGpexeImports(render);
  if (section === "references") return loadReferenceSection(render);
  if (section === "variables") return loadVariablesSection(render);
  if (section === "source-fields") return loadSourceFieldsSection(render);
  if (section === "mappings") return loadMappingsSection(render);
  if (section === "board") return loadBoardSection(render);
  return loadTrainingLoadWeekly(section, render);
}

export function setHomeDashboardOrganization({ clubId, teamId }) {
  if (!dashboardUsesOrganizationFilter()) return;
  const a = state.trainingLoad.analysis;
  const filter = { clubIds: !teamId && clubId ? [clubId] : [], teamIds: teamId ? [teamId] : [], athleteIds: [] };
  if (["clubIds", "teamIds", "athleteIds"].every((key) => JSON.stringify(a.organizationFilter[key]) === JSON.stringify(filter[key]))) return;
  a.organizationFilter = filter;
  a.homeAthleteFilter = null;
  clearAnalysisActivity();
  resetAnalysisDashboardQuery();
}

export function setHomeDashboardAthlete(athlete) {
  const a = state.trainingLoad.analysis;
  const { id, name } = athlete;
  ensureAnalysisPeriod();
  a.organizationFilter = { clubIds: [], teamIds: [], athleteIds: [id] };
  a.homeAthleteFilter = { id, name };
  a.organizationFilterDraft = null;
  state.trainingLoad.filterPicker.open = false;
  state.trainingLoad.filterSnapshotAtOpen = null;
  setAnalysisChartDay(null);
  clearAnalysisActivity();
  resetAnalysisDashboardQuery();
}

export function setTrainingLoadSection(asked) {
  // Roles V-1: a view workspace stays on the sections of its open modules (view-modules.js).
  const section = viewSafeTrainingLoadSection(asked);
  // Leaving Imports drops the GPEXE names and dates of birth it held.
  if (state.trainingLoad.section === "imports" && section !== "imports") clearGpexeIdentities();
  state.trainingLoad.section = section;
  if (section !== "today" && state.trainingLoad.gpexe) state.trainingLoad.gpexe.activityReturn = null;
  if (section !== "today") {
    state.trainingLoad.analysis.pickingActivity = false;
    state.trainingLoad.analysis.activityCandidateId = "";
  }
  if (section === "today" || section === "results" || section === "analysis" || section === "overview" || section === "imports") {
    state.trainingLoad.lastDataAnalysisSection = section;
  }
}

// -------------------- Dashboards UX H1: overlays --------------------

function closeAnalysisPopovers() {
  const a = state.trainingLoad.analysis;
  const wasOpen = a.picker.open || Boolean(a.menu);
  if (a.picker.open) delete a.picker.returnedAthleteId;
  a.picker.open = false;
  a.menu = "";
  return wasOpen;
}

function exitAnalysisLayoutMode() {
  const a = state.trainingLoad.analysis;
  cancelAnalysisLayoutDraft();
  a.editMode = false;
  // H3: the widget editor keeps its own staged changes - only a clean one
  // closes along with layout mode.
  if (!analysisEditorIsDirty()) a.editor = closedAnalysisWidgetEditor();
}

// H3: the advanced widget editor's staged changes get the same protection
// as an unsaved layout. True when there is nothing to lose or the coach
// agreed (the editor is then closed without saving).
function releaseAnalysisEditorDraft() {
  if (!analysisEditorMayBeDiscarded()) return false;
  discardAnalysisEditorDraft();
  return true;
}

// H4: the question and the discard, separately - a leave that still depends on
// a request (workspace switch, a notification's mark-read) asks first and
// discards only once that request went through.
function analysisEditorMayBeDiscarded() {
  if (!leaveSimpleEditor({ discard: false })) return false;
  const a = state.trainingLoad.analysis;
  if (!a.editor?.open) return true;
  if (a.editor.saving) return false;
  return !analysisEditorIsDirty() || window.confirm("Discard your unsaved widget changes?");
}

function discardAnalysisEditorDraft() {
  simpleEditor.close();
  const a = state.trainingLoad.analysis;
  if (a.editor?.open) a.editor = closedAnalysisWidgetEditor();
}

// H2: moved-but-unsaved widgets are never dropped silently. Every Dashboards
// action that would reload the dashboard or leave it (Done, picking another
// dashboard, New/Rename/Archive/Delete/Use template, Choose activity,
// switching section) calls this first. Returns true when there is nothing
// to lose or the coach agreed - the draft is then discarded and layout mode
// ends - and false when the coach wants to keep editing.
function releaseAnalysisLayoutDraft() {
  if (!analysisLayoutMayBeDiscarded()) return false;
  discardAnalysisLayoutDraft();
  return true;
}

function analysisLayoutMayBeDiscarded() {
  const a = state.trainingLoad.analysis;
  return !a.editMode || !a.layoutDraft || window.confirm("Discard your unsaved layout changes?");
}

function discardAnalysisLayoutDraft() {
  const a = state.trainingLoad.analysis;
  if (a.editMode && a.layoutDraft) exitAnalysisLayoutMode();
}

// H2 (owner review of #93): leaving Training Load altogether - the main
// sidebar/rail or browser Back - asks the same question. app.js calls this
// BEFORE it changes state.activeTab or pushes history; false means the
// coach wants to keep arranging, so the navigation must not happen.
// Re-clicking the already-active Training load item counts too: it reloads
// the dashboard (loadActiveTab), which drops the draft just the same.
// H4: notification rows that open another screen and a workspace switch ask
// too, before they change anything (notifications.js, workspace-actions.js),
// with { discard: false }: a declined or failed request must not lose the
// draft. A notification then calls discardTrainingLoadLeaveDrafts right before
// it navigates; a successful workspace switch resets Training Load anyway
// (resetTrainingLoadForWorkspaceChange) or reloads the page.
export function confirmLeaveTrainingLoad(_nextTab, { discard = true } = {}) {
  if (['athlete-system-template','athlete-report-manager'].includes(state.activeTab)) return leaveAthleteEditor(discard);
  if (state.activeTab !== "training-load") return leaveSimpleEditor({ discard });
  // Imports (phase 4b): an import of several sessions that is still running
  // must not be lost unseen, and a selection made but not imported is asked
  // about. Both live in state and survive a move inside the app; a
  // workspace switch resets Training Load, so that is the case that loses
  // them.
  if (!referencesMayBeLeft()) return false;
  if (!importsBatchMayBeLeft(_nextTab)) return false;
  // Phase 5a3b: a roster write in flight or a result not confirmed is the
  // only local view of that outcome (same protection as an Imports result).
  if (!rosterMayBeLeft()) return false;
  // Data configuration: a variable being saved, a result not confirmed or a
  // form not saved is asked about; the reset of a workspace switch or the
  // leave below drops it.
  if ((state.trainingLoad.section === "references" || state.trainingLoad.analysis.editor?.tableCriteriaEditing) && !referencesMayBeLeft()) return false;
  if (state.trainingLoad.section === "variables" && !variablesMayBeLeft()) return false;
  if (state.trainingLoad.section === "source-fields" && !sourceFieldsMayBeLeft()) return false;
  if (state.trainingLoad.section === "mappings" && !mappingsMayBeLeft()) return false;
  if (state.trainingLoad.section === "board" && !boardMayBeLeft()) return false;
  if (!discard) return analysisEditorMayBeDiscarded() && analysisLayoutMayBeDiscarded();
  const left = releaseAnalysisEditorDraft() && releaseAnalysisLayoutDraft();
  // A variable form the coach agreed to leave is not shown again on return.
  if (left) dropVariablesForm();
  if (left && state.trainingLoad.sourceFields) state.trainingLoad.sourceFields.form = null;
  if (left) dropMappingsForms();
  if (left) dropBoardForms();
  // Leaving Training Load drops the GPEXE names and dates of birth the
  // Imports view held (they live in the open view's memory only).
  if (left && _nextTab !== "training-load") clearGpexeIdentities();
  return left;
}

function importsBatchMayBeLeft(nextTab) {
  const batch = state.trainingLoad.gpexe?.batch;
  const guideWrite = state.trainingLoad.gpexe?.guide?.write;
  const askNow = (question) => Boolean(globalThis.window?.confirm?.(question));
  // U4: "Use OptiMove variables" running or not confirmed - the same protection as an import.
  if ((guideWrite?.sending || guideWrite?.unknown) && nextTab !== "training-load" && !askNow(guideWrite.sending
    ? "OptiMove variables are being switched on. If you leave now, the result is not shown. Leave anyway?"
    : "The result of switching on an OptiMove variable is not confirmed. If you leave now, Check result is lost. Leave anyway?")) return false;
  // U5b: an undo running or not confirmed - the same protection as an import.
  const undoStep = state.trainingLoad.gpexe?.undo?.step;
  if ((undoStep === "sending" || undoStep === "unknown") && nextTab !== "training-load" && !askNow(undoStep === "sending"
    ? "Imported data is being deleted. If you leave now, the result is not shown. Leave anyway?"
    : "The result of deleting imported data is not confirmed. If you leave now, Check the result is lost. Leave anyway?")) return false;
  if (!batch) return true;
  const ask = askNow;
  // A workspace switch or a notification (nextTab null) resets Training
  // Load: that exit loses the result; a move inside the app keeps it.
  if (batch.sending) {
    // U6a-3: leaving really stops the import - the import itself checks that the screen is no longer Imports before every
    // further request; answering this question changes nothing by itself (the person may still stay).
    return ask(nextTab === null
      ? "Sessions are still being imported. If you switch workspace now, the sessions being imported right now finish but you won't see the result here, and the rest are not imported. Leave anyway?"
      : "Sessions are still being imported. If you leave now, the ones being imported right now finish and the rest are not imported; they stay under Imports to import again. Leave anyway?");
  }
  // A click on the Training load item itself reloads the tab and keeps the
  // Imports state: nothing to ask.
  if (nextTab === "training-load") return true;
  const chosen = Object.keys(batch.selected || {}).length;
  if (chosen && !batch.results && !batch.unknown) return ask(`You selected ${chosen} ${chosen === 1 ? "session" : "sessions"} for import but did not import ${chosen === 1 ? "it" : "them"} yet. Leave anyway?`);
  return true;
}

// app.js's "beforeunload" listener. While a batch import is running, or an
// outcome (a lost answer, an unconfirmed session) is not confirmed yet, the
// standard browser dialog asks before the page is left; the text is the
// browser's own (a custom one would not be shown). Otherwise nothing is
// blocked. Returns whether it asked.
export function handleTrainingLoadBeforeUnload(event) {
  if (!athleteEditorPending() && !simpleEditor.dirty && !simpleEditor.pending && !importsUnloadShouldWarn() && !rosterUnloadShouldWarn() && !variablesUnloadShouldWarn() && !sourceFieldsUnloadShouldWarn() && !mappingsUnloadShouldWarn() && !boardUnloadShouldWarn()) return false;
  event.preventDefault();
  // Legacy browsers read the flag from returnValue; the string is not shown.
  event.returnValue = "An import is still running or its result is not confirmed.";
  return true;
}

export function discardTrainingLoadLeaveDrafts() {
  if (state.activeTab === 'athlete-system-template') state.trainingLoad.analysis.athleteEditor = null;
  if (state.activeTab === 'athlete-report-manager') state.trainingLoad.analysis.athleteManager = null;
  if (state.activeTab !== "training-load") return;
  dropVariablesForm();
  if (state.trainingLoad.sourceFields) state.trainingLoad.sourceFields.form = null;
  dropMappingsForms();
  dropBoardForms();
  discardAnalysisEditorDraft();
  discardAnalysisLayoutDraft();
  clearGpexeIdentities();
}

// H2: widget Settings / Advanced settings / Delete reload the dashboard on
// success, which resets an unsaved layout draft - the widget menu disables
// them while a draft exists, and the handlers refuse them the same way.
function analysisWidgetActionsBlocked() {
  const a = state.trainingLoad.analysis;
  return Boolean((a.editMode && a.layoutDraft) || (a.pagesAvailable && (a.pageLoading || a.pageSaving || a.pagePending)));
}

// Escape (app.js's global keydown): closes the topmost Dashboards overlay -
// a popover first, then the dashboard dialog, then the metric panel (never
// while its save is in flight). Returns whether anything closed so the
// caller knows to re-render.
function cancelDashboardForm(a) {
  if (a.dashboardForm?.returnToPicker) a.picker.open = true;
  a.dashboardForm = null;
}

export function closeTrainingLoadAnalysisOverlay() {
  if (simpleEditor.model) return leaveSimpleEditor();
  const a = state.trainingLoad.analysis;
  if (closeAnalysisPopovers()) return true;
  if (a.dashboardForm && !a.dashboardForm.submitting) { cancelDashboardForm(a); return true; }
  if (a.metricPanel && !a.metricPanel.saving) { a.metricPanel = null; return true; }
  if (a.editor?.tableCriteriaEditing) {
    if (!referencesMayBeLeft()) return false;
    a.editor.tableCriteriaEditing = false;
    return true;
  }
  // H3: the advanced editor closes too - asking first when it holds unsaved changes.
  if (a.editor?.open && !a.editor.saving) return releaseAnalysisEditorDraft();
  return false;
}

// H3: the editor's Title and Label text fields update the draft on every
// keystroke WITHOUT a re-render (app.js's input handler). Re-rendering on
// their change/blur instead would replace the "Save changes" button between
// its mousedown and click, and the click would be lost.
export function setTrainingLoadAnalysisEditorText(input) {
  const editor = state.trainingLoad.analysis.editor;
  if (!editor?.draft || editor.saving) return;
  if (input.dataset.tlEditorField === "title") editor.draft.title = input.value ?? "";
  if (input.dataset.tlEditorField === "label") {
    const entry = editorSeriesEntry(editor.draft, input.dataset.seriesKey);
    if (entry) entry.fields.displayLabel = (input.value ?? "").trim() || null;
  }
}

// Live search inside the picker / metric panel (app.js's input handler
// calls this per keystroke, then re-renders and restores focus).
export function setTrainingLoadAnalysisSearch(kind, value) {
  const a = state.trainingLoad.analysis;
  if (kind === "picker") a.picker.search = value ?? "";
  else if (kind === "metric" && a.metricPanel) a.metricPanel.search = value ?? "";
  else if (kind === "advanced") a.metricPicker.search = value ?? "";
}

function openAnalysisMetricPanel(widget = null) {
  const a = state.trainingLoad.analysis;
  closeAnalysisPopovers();
  a.editor = closedAnalysisWidgetEditor();
  a.metricPanel = emptyAnalysisMetricPanel(widget);
}

// Phase B (shared weekly temporal context): given a consumer's own prior
// selectedDate/weekStart, returns the equivalent day in a NEW week -
// preserving THAT consumer's own weekday offset (never adopting whichever
// weekday the OTHER side happened to be on), clamped to 0-6 so a malformed
// or missing prior date never lands outside the new week. A consumer with
// no prior selectedDate at all (never yet visited) normalizes to the new
// week's Monday - always a valid member of the shared week, per the
// contract that a local selectedDate must never survive into a week it no
// longer belongs to.
function normalizeSelectedDateToNewWeek(oldSelectedDate, oldWeekStart, newWeekStart) {
  if (!oldSelectedDate || !oldWeekStart) return newWeekStart;
  const offsetDays = Math.round((new Date(`${oldSelectedDate}T00:00:00Z`) - new Date(`${oldWeekStart}T00:00:00Z`)) / 86400000);
  const clampedOffset = Math.min(6, Math.max(0, offsetDays));
  return addDaysIso(newWeekStart, clampedOffset);
}

// The one place `state.trainingLoad.dataAnalysisWeekStart` is ever written.
// Called from whichever side's own week-nav control (Prev/Next/Today, or a
// month-grid day click landing in a different week) just changed its own
// weekStart - propagates the new week to the OTHER Data & Analysis side
// (Activities' `calendar` nav or Athletes' `weekly.results` nav) so both
// always agree on one shared week, normalizing that other side's own
// selectedDate into it via normalizeSelectedDateToNewWeek above.
//
// Deliberately does NOT fetch the other side's data here - both
// loadTrainingLoadCalendarWeek and loadTrainingLoadWeekly already compute
// their own cache key from nav.weekStart, and the existing
// "training-load-section" action already unconditionally re-fetches
// whichever of Activities/Athletes' data the user actually switches to
// (see that handler below) - by the time that fires, this function has
// already left the right week/date queued in state for it to pick up. This
// also means an as-yet-unvisited side's own weekStart stops reading as
// empty, so its own "no weekStart yet -> bootstrap to today" branch
// correctly never overrides the week this function just set.
//
// `movedSide` is "calendar" or "results" - the side that just changed,
// which is left untouched here (it already updated itself).
export function syncDataAnalysisSharedWeek(newWeekStart, movedSide) {
  state.trainingLoad.dataAnalysisWeekStart = newWeekStart;
  if (movedSide !== "calendar") {
    const cal = state.trainingLoad.calendar;
    cal.selectedDate = normalizeSelectedDateToNewWeek(cal.selectedDate, cal.weekStart, newWeekStart);
    cal.weekStart = newWeekStart;
  }
  if (movedSide !== "results") {
    const res = state.trainingLoad.weekly.results;
    res.selectedDate = normalizeSelectedDateToNewWeek(res.selectedDate, res.weekStart, newWeekStart);
    res.weekStart = newWeekStart;
  }
  // Phase E: Overview is a third side of this same shared week, symmetric
  // with Athletes above - its weekly.overview nav slot just tracks this
  // new weekStart/selectedDate, same as Athletes; it does not eagerly
  // re-fetch here (same lazy-refetch-on-next-visit contract Activities/
  // Athletes already established) - the "switching section always
  // re-fetches" handler picks up the correct week once Overview is
  // actually opened. `overviewCoverage` (Overview's OWN second nav slot,
  // see state.js's own header comment) is deliberately NOT touched here -
  // unlike weekly.overview, its identity/staleness is owned entirely by
  // loadOverviewCoverage() itself (same isNewContext-clears-data guard
  // Phase D's loadResultsAthleteActivities uses), so an external write to
  // its weekStart here - without also clearing its data - would silently
  // reopen that exact same class of in-flight-staleness bug.
  if (movedSide !== "overview") {
    const ov = state.trainingLoad.weekly.overview;
    ov.selectedDate = normalizeSelectedDateToNewWeek(ov.selectedDate, ov.weekStart, newWeekStart);
    ov.weekStart = newWeekStart;
  }
}

function editableTemplateScope(a) {
  return !a.dashboard.is_template || a.dashboard.owner_scope === "club" && a.clubTemplateScopeId
    || a.dashboard.owner_scope === "system" && state.currentUser?.activeWorkspace?.type === "platform"
      && a.dashboardCanManage === true && (!a.pagesAvailable || a.pageCanManage === true) && !viewModuleOpen("dashboards");
}
function analysisLayoutCanEdit() {
  const a = state.trainingLoad.analysis;
  return state.trainingLoad.section === "analysis" && a.editMode && a.dashboard && a.dashboard.status !== "archived" && editableTemplateScope(a) && !a.saving && !analysisIsMobileLayoutViewport();
}

function analysisLayoutMetrics() {
  const grid = document.querySelector(".tl-analysis-grid");
  const rect = grid?.getBoundingClientRect?.();
  const width = Number(rect?.width) || 960;
  return { column: Math.max(1, (width - 110) / 12), row: 56 };
}

function analysisLayoutDraftEntry(widgetId) {
  return state.trainingLoad.analysis.layoutDraft?.find((entry) => entry.widgetId === widgetId) || null;
}

function patchAnalysisWidgetLayout(widgetId) {
  const entry = analysisLayoutDraftEntry(widgetId);
  if (!entry) return;
  const widget = [...document.querySelectorAll("[data-analysis-widget-id]")]
    .find((candidate) => candidate.dataset.analysisWidgetId === widgetId);
  if (!widget) return;
  widget.style.setProperty("--tl-x", String(entry.x));
  widget.style.setProperty("--tl-y", String(entry.y));
  widget.style.setProperty("--tl-w", String(entry.width));
  widget.style.setProperty("--tl-h", String(entry.height));
  widget.style.setProperty("--tl-mobile", String(entry.mobileOrder || 1));
}

function cleanupAnalysisLayoutWindowListeners() {
  analysisLayoutWindowCleanup?.();
  analysisLayoutWindowCleanup = null;
}

function analysisWindowPointerMove(event) {
  if (event.type?.startsWith("touch")) {
    const proxy = analysisTouchProxyEvent(event, analysisLayoutPointer?.captureTarget || event.target);
    if (proxy) handleTrainingLoadAnalysisPointerMove(proxy);
    return;
  }
  handleTrainingLoadAnalysisPointerMove(analysisMouseProxyEvent(event, analysisLayoutPointer?.captureTarget || event.target));
}

function analysisWindowPointerEnd(event) {
  if (event.type?.startsWith("touch")) {
    handleTrainingLoadAnalysisPointerEnd({ pointerIdFallback: "touch" });
    return;
  }
  handleTrainingLoadAnalysisPointerEnd(analysisMouseProxyEvent(event, analysisLayoutPointer?.captureTarget || event.target));
}

function installAnalysisLayoutWindowListeners() {
  cleanupAnalysisLayoutWindowListeners();
  const targetWindow = globalThis.window;
  const targetDocument = globalThis.document;
  const moveTargets = [targetWindow, targetDocument].filter((target) => target?.addEventListener);
  if (!moveTargets.length) return;
  moveTargets.forEach((target) => {
    target.addEventListener("pointermove", analysisWindowPointerMove, true);
    target.addEventListener("mousemove", analysisWindowPointerMove, true);
    target.addEventListener("touchmove", analysisWindowPointerMove, { passive: false, capture: true });
    target.addEventListener("pointerup", analysisWindowPointerEnd, true);
    target.addEventListener("pointercancel", analysisWindowPointerEnd, true);
    target.addEventListener("mouseup", analysisWindowPointerEnd, true);
    target.addEventListener("touchend", analysisWindowPointerEnd, { passive: true, capture: true });
    target.addEventListener("touchcancel", analysisWindowPointerEnd, { passive: true, capture: true });
  });
  analysisLayoutWindowCleanup = () => {
    moveTargets.forEach((target) => {
      target.removeEventListener("pointermove", analysisWindowPointerMove, true);
      target.removeEventListener("mousemove", analysisWindowPointerMove, true);
      target.removeEventListener("touchmove", analysisWindowPointerMove, true);
      target.removeEventListener("pointerup", analysisWindowPointerEnd, true);
      target.removeEventListener("pointercancel", analysisWindowPointerEnd, true);
      target.removeEventListener("mouseup", analysisWindowPointerEnd, true);
      target.removeEventListener("touchend", analysisWindowPointerEnd, true);
      target.removeEventListener("touchcancel", analysisWindowPointerEnd, true);
    });
  };
}

function analysisPointerTarget(event) {
  const explicitTarget = event.target.closest?.("[data-analysis-drag-handle], [data-analysis-resize-handle]");
  if (explicitTarget) return explicitTarget;
  if (event.target.closest?.(".tl-analysis-widget-body")) return null;
  const widget = event.target.closest?.("[data-analysis-widget-id]");
  if (!widget) return null;
  const interactiveTarget = event.target.closest?.("button, input, select, textarea, a, [role='button'], [data-action], .tl-popover");
  if (interactiveTarget) return null;
  return widget.querySelector?.("[data-analysis-drag-handle='true']") || null;
}

export function handleTrainingLoadAnalysisPointerDown(event, renderTrainingLoad) {
  if (analysisLayoutPointer) return true;
  if (!analysisLayoutCanEdit()) return false;
  const target = analysisPointerTarget(event);
  const widgetElement = target?.closest?.("[data-analysis-widget-id]");
  const widgetId = widgetElement?.dataset.analysisWidgetId;
  if (!target || !widgetId) return false;
  const entry = ensureAnalysisLayoutDraft().find((item) => item.widgetId === widgetId);
  if (!entry) return false;
  const pointerId = analysisEventPointerId(event);
  analysisLayoutPointer = {
    pointerId,
    mode: target.matches("[data-analysis-resize-handle]") ? "resize" : "drag",
    widgetId,
    startX: event.clientX,
    startY: event.clientY,
    initial: { ...entry },
    captureTarget: target,
    renderTrainingLoad,
  };
  try {
    if (event.pointerId != null) target.setPointerCapture?.(event.pointerId);
  } catch {
    // A detached target can reject capture during a fast rerender; document listeners still finish the gesture.
  }
  installAnalysisLayoutWindowListeners();
  event.preventDefault();
  event.stopPropagation?.();
  return true;
}

export function handleTrainingLoadAnalysisPointerMove(event) {
  const pointer = analysisLayoutPointer;
  if (!pointer || !analysisPointerEventMatches(pointer, event)) return false;
  const metrics = analysisLayoutMetrics();
  const dx = Math.round((event.clientX - pointer.startX) / metrics.column);
  const dy = Math.round((event.clientY - pointer.startY) / metrics.row);
  if (pointer.mode === "resize") {
    updateAnalysisLayoutDraft(pointer.widgetId, {
      width: Math.max(1, Math.min(12, Number(pointer.initial.width || 1) + dx)),
      height: Math.max(1, Number(pointer.initial.height || 1) + dy),
    });
  } else {
    updateAnalysisLayoutDraft(pointer.widgetId, {
      x: Math.max(0, Math.min(11, Number(pointer.initial.x || 0) + dx)),
      y: Math.max(0, Number(pointer.initial.y || 0) + dy),
    });
  }
  patchAnalysisWidgetLayout(pointer.widgetId);
  event.preventDefault();
  event.stopPropagation?.();
  return true;
}

export function handleTrainingLoadAnalysisPointerEnd(event) {
  if (!analysisLayoutPointer || ((event?.pointerId != null || event?.pointerIdFallback != null) && !analysisPointerEventMatches(analysisLayoutPointer, event))) return false;
  const pointer = analysisLayoutPointer;
  try {
    if (event?.pointerId != null) pointer.captureTarget?.releasePointerCapture?.(event.pointerId);
  } catch {
    // The pointer may already have been released by the browser.
  }
  analysisLayoutPointer = null;
  cleanupAnalysisLayoutWindowListeners();
  pointer.renderTrainingLoad?.();
  return true;
}

function analysisTouchProxyEvent(event, target) {
  const touch = event.touches?.[0] || event.changedTouches?.[0];
  if (!touch) return null;
  return {
    pointerIdFallback: "touch",
    clientX: touch.clientX,
    clientY: touch.clientY,
    target,
    preventDefault: () => {
      if (event.cancelable) event.preventDefault();
    },
  };
}

function analysisMouseProxyEvent(event, target) {
  return {
    pointerId: event.pointerId,
    pointerIdFallback: event.pointerId == null ? "mouse" : undefined,
    clientX: event.clientX,
    clientY: event.clientY,
    target,
    preventDefault: () => event.preventDefault(),
  };
}

function analysisDirectStart(event, target, renderTrainingLoad) {
  if (event.type?.startsWith("touch")) {
    const proxy = analysisTouchProxyEvent(event, target);
    const started = proxy ? handleTrainingLoadAnalysisPointerDown(proxy, renderTrainingLoad) : false;
    if (started) event.stopImmediatePropagation?.();
    return started;
  }
  const started = handleTrainingLoadAnalysisPointerDown(analysisMouseProxyEvent(event, target), renderTrainingLoad);
  if (started) event.stopImmediatePropagation?.();
  return started;
}

function analysisIsInteractiveTarget(target) {
  // .tl-popover: H2's widget "⋯" menu opens inside the widget, and its
  // non-button content (the "save or cancel first" note) must not start a
  // drag in layout mode.
  return Boolean(target.closest?.("button, input, select, textarea, a, [role='button'], [data-action], .tl-popover, .tl-analysis-widget-body"));
}

async function loadCriteriaVersion(editor, binding, render, selectedMetric) {
  const versions = editor.tableCriteriaVersions ??= {};
  let pending=versions[binding.versionId];
  if(!pending){
    pending=api(`/api/training-load/reference-tables/${encodeURIComponent(binding.tableId)}/versions/${encodeURIComponent(binding.versionId)}`);
    versions[binding.versionId]=pending;
  }
  try {
    const detail=await pending;
    versions[binding.versionId]=detail;
    const draft=editor.draft;
    const presentation=draft.tablePresentation;
    if(selectedMetric && draft.tableCriteria?.[selectedMetric]===binding
      && !presentation?.gameRadarOnly && !presentation?.boracGameRadar && !presentation?.componentRadar
      && ['athlete','session'].includes(draft.groupBy)
      && detail.fixedThresholds?.[selectedMetric]?.targets?.some(rule=>rule.name==='athlete_history'&&rule.history?.fallbackTargetName==='game_reference')){
      binding.targetName='athlete_history';
    }
  } catch {
    if(versions[binding.versionId]===pending)delete versions[binding.versionId];
    return;
  }
  if (editor===state.trainingLoad.analysis.editor) render?.();
}

export function bindTrainingLoadAnalysisLayoutInteractions(root = document, renderTrainingLoad) {
  const displayPicker = root.querySelector?.(".tl-display-picker");
  displayPicker?.closest(".tl-analysis-editor")?.addEventListener("pointerdown", event => {
    if (displayPicker.open && !displayPicker.contains(event.target)) displayPicker.open = false;
  });
  displayPicker?.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !displayPicker.open) return;
    event.stopPropagation();
    displayPicker.open = false;
    displayPicker.querySelector("summary")?.focus();
  });
  const criteria = root.querySelector?.("[data-table-criteria-disclosure]");
  criteria?.addEventListener("toggle", () => {
    if (!criteria.isConnected) return;
    state.trainingLoad.analysis.editor.tableCriteriaOpen = criteria.open;
    if (criteria.open && !state.trainingLoad.references?.initialized && !state.trainingLoad.references?.loading) void loadReferenceSection(renderTrainingLoad);
    if (criteria.open) {
      const editor=state.trainingLoad.analysis.editor;
      for (const binding of Object.values(editor.draft?.tableCriteria??{})) void loadCriteriaVersion(editor,binding,renderTrainingLoad);
    }
  });
  const grouping = root.querySelector?.("[data-table-group-disclosure]");
  grouping?.addEventListener("toggle", () => {
    if (grouping.isConnected) state.trainingLoad.analysis.editor.tableGroupOpen = grouping.open;
  });
  const workspace = root.querySelector?.(".tl-analysis-table-settings .tl-editor-variable-workspace");
  if (workspace) {
    let drag = null;
    const clearDrop = () => workspace.querySelector("[data-drop-side]")?.removeAttribute("data-drop-side");
    workspace.addEventListener("dragstart", event => {
      const source = event.target.closest("[data-table-metric-token], [data-table-metric-move]");
      if (!source || source.disabled || !event.dataTransfer) return;
      drag = { ...source.dataset };
      event.dataTransfer.setData("text/plain", "dashboard-metric");
    });
    workspace.addEventListener("dragover", event => {
      const target = event.target.closest("[data-table-metric-column], [data-table-metric-end]");
      clearDrop();
      if (!drag || !target) return;
      event.preventDefault();
      const box = target.getBoundingClientRect();
      target.dataset.dropSide = event.clientY < box.top + box.height / 2 ? "before" : "after";
    });
    workspace.addEventListener("drop", event => {
      const target = event.target.closest("[data-table-metric-column], [data-table-metric-end]");
      if (!drag || !target) return;
      event.preventDefault();
      const box = target.getBoundingClientRect();
      const dataset = { ...drag, targetKey: target.dataset.tableMetricColumn, after: event.clientY >= box.top + box.height / 2 };
      drag = null;
      clearDrop();
      void handleTrainingLoadAction({ dataset: { ...dataset, action: "training-load-analysis-table-add-metric" } }, { renderTrainingLoad });
    });
    workspace.addEventListener("dragend", () => { drag = null; clearDrop(); });
  }
  for (const grip of root.querySelectorAll?.("[data-table-dimension-grip]") ?? []) {
    grip.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0) return;
      grip.setPointerCapture(event.pointerId);
    });
    grip.addEventListener("pointerup", event => {
      if (!event.isPrimary || !grip.hasPointerCapture(event.pointerId)) return;
      const target = grip.ownerDocument.elementFromPoint(event.clientX, event.clientY)?.closest("[data-table-dimension-row]");
      if (!target || target.closest("[data-table-dimension-list]") !== grip.closest("[data-table-dimension-list]")) return;
      void handleTrainingLoadAction({ dataset: {
        action: "training-load-analysis-table-dimension-move",
        column: grip.dataset.tableDimensionGrip,
        targetColumn: target.dataset.tableDimensionRow,
      } }, { renderTrainingLoad });
    });
  }
  const widgets = root.querySelectorAll?.("[data-analysis-widget-id]") || [];
  widgets.forEach((widget) => {
    const dragHandle = widget.querySelector("[data-analysis-drag-handle='true']");
    const resizeHandle = widget.querySelector("[data-analysis-resize-handle]");
    if (dragHandle) {
      dragHandle.removeAttribute?.("draggable");
      ["pointerdown", "mousedown"].forEach((type) => {
        dragHandle.addEventListener(type, (event) => analysisDirectStart(event, dragHandle, renderTrainingLoad));
      });
      dragHandle.addEventListener("touchstart", (event) => analysisDirectStart(event, dragHandle, renderTrainingLoad), { passive: false });
    }
    if (resizeHandle) {
      ["pointerdown", "mousedown"].forEach((type) => {
        resizeHandle.addEventListener(type, (event) => analysisDirectStart(event, resizeHandle, renderTrainingLoad));
      });
      resizeHandle.addEventListener("touchstart", (event) => analysisDirectStart(event, resizeHandle, renderTrainingLoad), { passive: false });
    }
    ["pointerdown", "mousedown"].forEach((type) => widget.addEventListener(type, (event) => {
      if (!dragHandle || analysisIsInteractiveTarget(event.target)) return;
      analysisDirectStart(event, dragHandle, renderTrainingLoad);
    }));
    widget.addEventListener("touchstart", (event) => {
      if (!dragHandle || analysisIsInteractiveTarget(event.target)) return;
      analysisDirectStart(event, dragHandle, renderTrainingLoad);
    }, { passive: false });
  });
}

// Every data-action="training-load-*" click/input in the Athlete Home card/
// RPE form/weekly overlay and the coach Training Load tab routes through
// here - mirrors the per-feature dispatch convention every other tab
// already uses (handleWeeklyAction, handleTestsAction - see frontend/
// app.js's handleContentClick), deliberately its own module so this
// feature never shares state or code with tests-actions.js.

export async function handleTrainingLoadAction(action, { renderTrainingLoad, openWeeklyPlanForAthleteOnDate, openAthleteEditor, refreshRpeInbox }) {
  const type = action.dataset.action;
  if (!type?.startsWith("training-load-")) return false;
  if (type.startsWith('training-load-simple-')) {
    const handled = await handleSimpleEditorAction(action, renderTrainingLoad);
    if (!handled && state.trainingLoad.analysis.simpleAdvancedCreate) {
      state.trainingLoad.analysis.simpleAdvancedCreate = false;
      openAnalysisMetricPanel(null);
      await loadAnalysisMetricDefinitions();
      renderTrainingLoad();
    }
    return true;
  }
  if (simpleEditor.model) return true;
  if (type.startsWith('training-load-pages-')) {
    if (!['training-load-pages-name','training-load-pages-preset','training-load-pages-cancel'].includes(type) && !releaseAnalysisLayoutDraft()) { renderTrainingLoad(); return true; }
    return handleDashboardPageAction(action, renderTrainingLoad);
  }
  if (type.startsWith("training-load-gpexe-")) return handleGpexeImportAction(action, { renderTrainingLoad });
  if (type.startsWith("training-load-roster-")) return handleActivityRosterAction(action, { render: renderTrainingLoad });

  // -------------------- Athlete: Home card / session list --------------------

  if (type === "training-load-home-card-open") {
    const count = Number(action.dataset.count || 0);
    if (count === 1 && action.dataset.sessionId) {
      const current = beginRpeOpening();
      await openCurrentAthleteRating(action.dataset.sessionId, action.dataset.rpeSource, current);
      if (!current()) return true;
    } else {
      cancelRpeOpening();
      state.trainingLoad.rpeForm = null;
      state.trainingLoad.showSessionList = true;
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-close-list") {
    cancelRpeOpening();
    state.trainingLoad.showSessionList = false;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-open-rpe-form") {
    const current = beginRpeOpening();
    await openCurrentAthleteRating(action.dataset.sessionId, action.dataset.rpeSource, current);
    if (!current()) return true;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-rpe-change-open") {
    openRpeChangeFormForAssignment(action.dataset.assignmentId);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-close-rpe-form") {
    const closing = state.trainingLoad.rpeForm;
    if (closing?.mode === "change" && closing.saving) return true;
    // K4b: a change saved, refused as closed or not confirmed is read again too.
    const hadSaved = Boolean(closing?.savedFeedback) || Boolean(closing?.mode === "change" && (closing.locked || closing.unconfirmed));
    cancelRpeOpening();
    state.trainingLoad.rpeForm = null;
    // Item: "Posle uspešnog unosa zahtev nestaje sa Home-a" - re-fetch once
    // the confirmation is dismissed, so the Home card/list (and the
    // weekly overlay, if that's where this was opened from) reflect the
    // new rated status immediately, not on the next unrelated visit.
    // Correction round 2: the athlete weekly CACHE entry is already
    // dropped unconditionally at submit time (submitRpeForm below) -
    // regardless of whether the overlay happens to be open right now, so
    // a LATER open (this session, within the TTL) can never read a stale
    // pre-submit payload. This handler only needs to actually re-fetch and
    // repaint the overlay if it's visible right now - there's nothing to
    // show a reload for otherwise.
    if (hadSaved) {
      await loadTrainingLoadAthleteToday();
      // Home's "This week" row counts what still waits (owner, 2026-11-16, item 2): read again only once Home has read it.
      if (state.trainingLoad.athleteHomeWeek.data) await loadTrainingLoadAthleteHomeWeek();
      if (state.trainingLoad.athleteWeeklyOpen) {
        await loadTrainingLoadAthleteWeekly();
      }
    }
    renderTrainingLoad();
    return true;
  }

  // -------------------- Athlete: "This week" overlay (item 4 correction) --------------------
  // A permanent, always-visible entry point (unlike the Home card, which
  // only ever reflects TODAY's own unrated count and disappears at zero) -
  // a not-yet-rated session from yesterday or earlier has no other UI path
  // to reach otherwise.

  if (type === "training-load-athlete-weekly-open") {
    // Correction: every open must re-fetch, never skip just because a
    // previous open already populated .data - the coach may have changed
    // the plan, or a result may have been entered from another device,
    // since this overlay was last opened. The existing "athlete" request-
    // generation counter (loadTrainingLoadWeeklyInto) already guards
    // against a stale response landing after a newer one, so this is safe.
    // perf: opens and paints immediately (cached data if this exact week
    // was already viewed this session, or the shell + loading state
    // otherwise) via the onPainted callback - never waits on the network
    // just to show the overlay itself.
    // "Rate your sessions (N)" (owner, 2026-11-16, item 2): the sheet opens on this week's first day that waits for her
    // rating, so the button lands where its promise is (code review); otherwise it keeps its own week and day.
    const firstWaiting = action.dataset.firstWaiting;
    if (firstWaiting) {
      state.trainingLoad.athleteWeekly.weekStart = weekMondayIso(firstWaiting);
      state.trainingLoad.athleteWeekly.selectedDate = firstWaiting;
    }
    state.trainingLoad.athleteWeeklyOpen = true;
    renderTrainingLoad();
    await loadTrainingLoadAthleteWeekly(renderTrainingLoad);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-athlete-weekly-close") {
    state.trainingLoad.athleteWeeklyOpen = false;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-athlete-weekly-prev-week" || type === "training-load-athlete-weekly-next-week") {
    const nav = state.trainingLoad.athleteWeekly;
    const delta = type === "training-load-athlete-weekly-prev-week" ? -7 : 7;
    nav.weekStart = addDaysIso(nav.weekStart, delta);
    if (nav.selectedDate) nav.selectedDate = addDaysIso(nav.selectedDate, delta);
    renderTrainingLoad();
    await loadTrainingLoadAthleteWeekly(renderTrainingLoad);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-athlete-weekly-today") {
    const nav = state.trainingLoad.athleteWeekly;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = localDateIsoInTimeZone(timezone);
    nav.weekStart = weekMondayIso(today);
    nav.selectedDate = today;
    renderTrainingLoad();
    await loadTrainingLoadAthleteWeekly(renderTrainingLoad);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-athlete-weekly-select-day") {
    state.trainingLoad.athleteWeekly.selectedDate = action.dataset.date;
    renderTrainingLoad();
    return true;
  }

  // -------------------- Athlete: RPE form controls --------------------

  if (type === "training-load-rpe-slider-input") {
    const form = state.trainingLoad.rpeForm;
    if (!form || rpeFormFrozen(form)) return true;
    form.rpe = Number(action.value ?? action.target?.value ?? form.rpe);
    // Targeted patch (never a full re-render) - dragging the slider must
    // never lose slider focus/drag state, same convention as this app's
    // other continuous-input controls (see tests-actions.js's own slider
    // handling).
    const block = document.querySelector("[data-training-load-slider-block]");
    if (block) block.innerHTML = renderRpeSliderInnerHtml(form);
    patchSrpePreview(form);
    patchSaveButtonDisabled(form);
    return true;
  }
  if (type === "training-load-rpe-duration-input") {
    const form = state.trainingLoad.rpeForm;
    if (!form || rpeFormFrozen(form)) return true;
    const raw = action.value ?? action.target?.value ?? "";
    form.durationMinutes = raw === "" ? "" : Number(raw);
    patchSrpePreview(form);
    patchSaveButtonDisabled(form);
    return true;
  }
  if (type === "training-load-rpe-note-input") {
    const form = state.trainingLoad.rpeForm;
    if (!form || rpeFormFrozen(form)) return true;
    // No DOM patch, no re-render - a textarea already shows exactly what
    // was typed; re-rendering it would just fight the user's own cursor.
    form.note = action.value ?? action.target?.value ?? "";
    return true;
  }
  if (type === "training-load-rpe-submit") {
    const form = state.trainingLoad.rpeForm;
    await submitRpeForm(renderTrainingLoad);
    if (form?.savedFeedback && state.trainingLoad.rpeForm === form) refreshRpeInbox?.();
    return true;
  }

  // Training Load Schedule tab's quick RPE ON/OFF toggle. Turning RPE ON
  // never needs confirmation. Turning it OFF needs a real, server-checked
  // confirmation ONLY when the session already has a recorded result -
  // the backend's own 409 { error: "hasExistingResults" } is what decides
  // this, never a client-side guess, since the frontend's own session
  // object doesn't carry a reliable "how many results already exist"
  // count.
  if (type === "training-load-toggle-session-rpe") {
    const sessionId = action.dataset.sessionId;
    if (!sessionId) return true;
    const currentlyEnabled = action.dataset.currentlyEnabled === "true";
    const nextEnabled = !currentlyEnabled;
    const section = state.trainingLoad.section;
    // Correction round 2 (gap 1): captured BEFORE the request - a week-nav
    // click, filter confirm, or section switch while this toggle (and its
    // possible confirm-and-retry round trip below) is in flight must never
    // change WHICH cached entry gets dropped once the response lands (see
    // captureTrainingLoadWeeklyMutationContext's own header).
    const mutationContext = captureTrainingLoadWeeklyMutationContext(section);
    // Calendar (item 10) — its own independent week nav, captured
    // separately: a toggle fired from Schedule must still invalidate
    // whatever week the Calendar tab currently shows, even though the two
    // tabs' own weekStart values are otherwise fully decoupled.
    const calendarMutationContext = captureTrainingLoadCalendarMutationContext();
    try {
      await toggleSessionRpeEnabled(sessionId, nextEnabled);
    } catch (error) {
      if (error.status === 409 && error.message === "hasExistingResults") {
        if (!window.confirm("This session already has a recorded RPE result. Turning RPE off will stop new submissions, but the existing result stays in Athletes. Continue?")) {
          return true;
        }
        await toggleSessionRpeEnabled(sessionId, nextEnabled, true);
      } else {
        throw error;
      }
    }
    // A just-toggled session must reflect the new state immediately,
    // never a stale pre-toggle flash from cache. Scoped to just this one
    // session's own week (across every cached filter variant of it - see
    // invalidateTrainingLoadWeeklyContext's own header) - see
    // invalidateAllTrainingLoadWeeklyGenerations's own header for when a
    // WIDER invalidation is required instead. Correction round 3 (gap 3):
    // gated on the captured identity still being the CURRENT workspace -
    // a workspace switch mid-flight already fully reset everything for
    // the new workspace on its own (resetTrainingLoadForWorkspaceChange),
    // so invalidating/reloading here again, under a since-changed
    // context, would be redundant at best and a pointless extra fetch for
    // an unrelated workspace at worst.
    //
    // Correction round 4: the RELOAD below deliberately targets
    // state.trainingLoad.section read FRESH here (current, at reload
    // time), never the captured `section` this toggle actually started
    // from - if the coach has since switched to a different tab while the
    // PATCH was in flight, the view that needs refreshing is whichever
    // one is now VISIBLE, not the one the toggle happened to be clicked
    // from. invalidateTrainingLoadWeeklyContext above still correctly
    // uses the CAPTURED mutationContext (the mutation's own real, original
    // effect never moves just because the coach looked away) - only the
    // reload TARGET changes. Reproduced bug this fixes: Schedule's own
    // toggle invalidates the shared cache for its week across every
    // filter (gap 1's own fix) - if the coach switched to Today and
    // confirmed a new filter in the meantime, THAT filter-confirm's own
    // request could get invalidated too and discarded as stale; reloading
    // "schedule" here (the old, captured section, possibly not even
    // visible anymore) never touched Today's own now-empty nav at all -
    // see loadTrainingLoadWeeklyInto's own "invalidated-stale" self-heal
    // in training-load-data.js for the other half of this fix.
    const currentSection = state.trainingLoad.section;
    if (trainingLoadMutationContextIsCurrentWorkspace(mutationContext)) {
      invalidateTrainingLoadWeeklyContext(mutationContext);
      await loadTrainingLoadWeekly(currentSection, renderTrainingLoad);
    }
    if (trainingLoadMutationContextIsCurrentWorkspace(calendarMutationContext)) {
      invalidateTrainingLoadCalendarContext(calendarMutationContext);
    }
    renderTrainingLoad();
    return true;
  }

  // Training Activity Integration 2A: the OTHER half of the split
  // decision - "track this session in Training Load" at all. Same
  // confirm-before-disable contract, same cache-invalidation/reload
  // shape as training-load-toggle-session-rpe directly above (both
  // mutate the exact same plans.plan_sessions row, so both need the
  // exact same "which cached week entry to drop" care).
  if (type === "training-load-toggle-session-tracking") {
    const sessionId = action.dataset.sessionId;
    if (!sessionId) return true;
    const currentlyEnabled = action.dataset.currentlyEnabled === "true";
    const nextEnabled = !currentlyEnabled;
    const section = state.trainingLoad.section;
    const mutationContext = captureTrainingLoadWeeklyMutationContext(section);
    const calendarMutationContext = captureTrainingLoadCalendarMutationContext();
    try {
      await toggleSessionTrainingLoadEnabled(sessionId, nextEnabled);
    } catch (error) {
      if (error.status === 409 && error.message === "hasExistingResults") {
        if (!window.confirm("This session already has a recorded RPE result. Turning tracking off will also stop new RPE submissions, but the existing result stays in Athletes. Continue?")) {
          return true;
        }
        await toggleSessionTrainingLoadEnabled(sessionId, nextEnabled, true);
      } else {
        throw error;
      }
    }
    const currentSection = state.trainingLoad.section;
    if (trainingLoadMutationContextIsCurrentWorkspace(mutationContext)) {
      invalidateTrainingLoadWeeklyContext(mutationContext);
      await loadTrainingLoadWeekly(currentSection, renderTrainingLoad);
    }
    if (trainingLoadMutationContextIsCurrentWorkspace(calendarMutationContext)) {
      invalidateTrainingLoadCalendarContext(calendarMutationContext);
    }
    renderTrainingLoad();
    return true;
  }

  // -------------------- Coach: Schedule / Data & Analysis sections --------------------

  if (type === "training-load-back-to-imports") {
    const load = state.trainingLoad;
    const gx = load.gpexe;
    const target = gx?.activityReturn;
    if (load.section !== "today" || viewTrainingLoadSections() !== null || !target
      || target.activityId !== load.calendar.selectedActivityId || target.generation !== gx.generation
      || target.teamId !== gx.teamId || sessionUndoSending() || !rosterMayBeLeft()) return true;
    return handleTrainingLoadAction({ dataset: { action: "training-load-section", section: "imports" } },
      { renderTrainingLoad, openWeeklyPlanForAthleteOnDate });
  }
  if (type === "training-load-section") {
    // Imports P4: the phone's period sheet belongs to Imports; leaving it closes the sheet (P5: and the help).
    closeImportsOverlays(state.trainingLoad.gpexe);
    // Re-clicking the active Dashboards tab reloads it as well, so it asks too.
    if (state.trainingLoad.section === "analysis" && !(releaseAnalysisEditorDraft() && releaseAnalysisLayoutDraft())) {
      renderTrainingLoad();
      return true;
    }
    // Leaving Data configuration with a variable form open asks first; the
    // form stays when the coach stays.
    if (state.trainingLoad.section === "variables" && action.dataset.section !== "variables") {
      if (!variablesMayBeLeft()) {
        renderTrainingLoad();
        return true;
      }
      dropVariablesForm();
    }
    // The same for a source-field confirmation (phase 6).
    if (state.trainingLoad.section === "source-fields" && action.dataset.section !== "source-fields") {
      if (!sourceFieldsMayBeLeft()) {
        renderTrainingLoad();
        return true;
      }
      if (state.trainingLoad.sourceFields) state.trainingLoad.sourceFields.form = null;
    }
    // The same for a mapping's flow, panel or write (phase 8).
    if (state.trainingLoad.section === "mappings" && action.dataset.section !== "mappings") {
      if (!mappingsMayBeLeft()) {
        renderTrainingLoad();
        return true;
      }
      dropMappingsForms();
    }
    // The same for the board's unsaved placements or a save in flight (J18).
    if (state.trainingLoad.section === "board" && action.dataset.section !== "board") {
      if (!boardMayBeLeft()) {
        renderTrainingLoad();
        return true;
      }
      dropBoardForms();
    }
    // The setup stepper's "Choose my own" opens the board for the team on screen (J18, section 15.4).
    if (action.dataset.section === "board" && action.dataset.mbTeamId) requestBoardOpen({ teamId: action.dataset.mbTeamId });
    // Source fields' and Mappings' way back opens the Data configuration start screen.
    if (action.dataset.section === "variables" && action.dataset.dcHome !== undefined && state.trainingLoad.variables) {
      state.trainingLoad.variables.view = "home";
      state.trainingLoad.variables.node = null;
    }
    // Mappings' "Create it in Variables" opens the Variables list itself (phase 8).
    if (action.dataset.section === "variables" && action.dataset.dcView === "variables") {
      if (!state.trainingLoad.variables) state.trainingLoad.variables = emptyVariablesState();
      state.trainingLoad.variables.view = "variables";
      state.trainingLoad.variables.node = null;
      // S: the board's "New variable" opens the create form and keeps the way back to the same team's board.
      if (action.dataset.mbNewVariable !== undefined && action.dataset.mbReturnTeamId) {
        const v = state.trainingLoad.variables;
        v.boardReturn = { teamId: action.dataset.mbReturnTeamId, teamName: action.dataset.mbReturnTeamName || "" };
        v.notice = "";
        if (!v.form) v.form = openVariableForm("create");
      }
    }
    // S: the way back from Variables to the board it was opened from (the board is read again, with the new variable).
    if (action.dataset.section === "board" && action.dataset.mbBoardReturn !== undefined && state.trainingLoad.variables) state.trainingLoad.variables.boardReturn = null;
    // 7i-B2: "Use for your teams" and "See the teams using it" on one of
    // OptiMove's variables open a given mapping (and its switch-on panel).
    if (action.dataset.section === "mappings" && action.dataset.mmOpenMapping) {
      requestMappingsOpen({
        mappingId: action.dataset.mmOpenMapping,
        versionId: action.dataset.mmOpenVersion || null,
        from: action.dataset.mmFromLabel ? { label: action.dataset.mmFromLabel } : null,
      });
    }
    if (state.trainingLoad.analysis.pickingActivity && action.dataset.section === "today") {
      state.trainingLoad.analysis.pickingActivity = false;
      state.trainingLoad.analysis.activityCandidateId = "";
      state.trainingLoad.calendar.data = null;
      state.trainingLoad.calendar.monthData = null;
    }
    setTrainingLoadSection(action.dataset.section);
    // perf: the tab strip itself (and whatever this section's own
    // nav.data already holds - real data from an earlier visit this
    // session, or nothing yet) paints INSTANTLY on the switch, never
    // waiting on a network round trip just to show which tab is now
    // selected. loadTrainingLoadWeekly repaints again on its own the
    // instant a cache hit/loading state/fresh response is available (see
    // its own onPainted parameter). Switching to a section that's asking
    // for the exact same (workspace, week, filter) another section already
    // has fresh in the shared cache (training-load-data.js) now genuinely
    // skips the network round trip too, not just the loading flash - see
    // that file's own header comment for the TTL-based rationale.
    renderTrainingLoad();
    // "today" is now the Calendar tab (item 3 - the internal section key
    // stays "today", only the visible label changed) - it reads its own
    // canonical-activity-shaped data (training-load-calendar-data.js), never
    // the RPE-session-shaped state.trainingLoad.weekly.today, which nothing
    // renders anymore for this tab. Schedule/Athletes are completely
    // unaffected - same loadTrainingLoadWeekly call as before.
    //
    // Phase E: "overview" loads its own two, deliberately independent
    // blocks in parallel - loadTrainingLoadWeekly("overview", ...) (the
    // RPE/training-load block, reusing the exact same weekly cache/
    // bootstrap-to-today contract as today/schedule/results) and
    // loadOverviewCoverage (the activity/data-coverage block, its own
    // separate nav slot/namespace - see state.js's own header comment on
    // why these two never share a cache entry). loadTrainingLoadWeekly's
    // own bootstrap-to-today runs synchronously before its first internal
    // await, so weekly.overview.weekStart is already correct here without
    // needing to await it first.
    if (state.trainingLoad.section === "overview") {
      const weeklyPromise = loadTrainingLoadWeekly("overview", renderTrainingLoad);
      await Promise.all([weeklyPromise, loadOverviewCoverage(state.trainingLoad.weekly.overview.weekStart, renderTrainingLoad)]);
    } else {
      await Promise.all([
        loadTrainingLoadSectionData(state.trainingLoad.section, renderTrainingLoad),
        state.trainingLoad.section === "schedule" ? loadPlannedRpeSetting() : Promise.resolve(),
      ]);
    }
    renderTrainingLoad();
    return true;
  }

  // -------------------- Training Load 3B3: Analysis dashboards --------------------

  if (type === "training-load-analysis-radar-style-save") {
    const a = state.trainingLoad.analysis;
    const { widgetId, radarKey, radarColor, radarLine, radarReset } = action.dataset;
    const widget = a.widgets.find(item => item.id === widgetId);
    const appearance = widget?.display_config?.tablePresentation;
    const style = { color: radarColor, lineStyle: radarLine };
    const canEdit = a.dashboard && a.dashboard.status !== "archived" && a.dashboardCanManage
      && editableTemplateScope(a)
      && !viewModuleOpen("dashboards") && (!a.pagesAvailable || a.pageCanManage === true);
    const isRadar = widget?.widget_type === "table" && (appearance?.componentRadar
      ? radarKey === "reference" || radarKey?.startsWith("component-")
      : (appearance?.gameRadarOnly || appearance?.boracGameRadar) && ["reference","team"].includes(radarKey));
    if (!a.editMode || !canEdit || !isRadar || a.saving || analysisWidgetActionsBlocked()
      || !validRadarStyleKey(radarKey) || radarReset !== "true" && !validRadarStyle(style)) return true;
    const dashboardId = a.dashboard.id;
    const pageId = a.selectedPageId ?? null;
    const currentPage = () => state.trainingLoad.analysis === a && a.dashboard?.id === dashboardId && (a.selectedPageId ?? null) === pageId;
    const radarStyles = { ...appearance.radarStyles };
    if (radarReset === "true") delete radarStyles[radarKey];
    else radarStyles[radarKey] = style;
    const displayConfig = { ...widget.display_config, tablePresentation: { ...appearance, radarStyles } };
    const { systemReferenceOffer, ...editableDisplay } = displayConfig;
    const dialog = action.closest?.("dialog");
    const doc = action.ownerDocument;
    const errorLabel = dialog?.querySelector("[role=alert]");
    const hadFocus = Boolean(dialog?.contains(doc?.activeElement));
    const canRestoreFocus = () => hadFocus && dialog.open && (dialog.contains(doc.activeElement) || doc.activeElement === doc.body);
    const restoreFocus = allowed => {
      if (!allowed || (doc.activeElement !== doc.body && !dialog.contains(doc.activeElement))) return;
      const replacement = [...doc.querySelectorAll("[data-analysis-widget-id]")]
        .find(node => node.dataset.analysisWidgetId === widgetId);
      const pencil = [...(replacement?.querySelectorAll(".tl-radar-series-edit") ?? [])]
        .find(node => node.dataset.radarStyleKey === radarKey);
      const fallback = replacement?.querySelector(".tl-widget-menu-trigger");
      if (!pencil && fallback) fallback.dataset.radarReturnFocus = radarKey;
      const dashboardPicker = doc.querySelector('[data-action="training-load-analysis-open-picker"]');
      (pencil ?? fallback ?? dashboardPicker)?.focus({preventScroll:true});
    };
    if (errorLabel) errorLabel.textContent = "";
    a.saving = true;
    action.disabled = true;
    try {
      const response = await api(`${analysisPageWriteBase()}/widgets/${encodeURIComponent(widgetId)}`, {
        method:"PATCH", body:JSON.stringify({ expectedWidgetRevision:widget.revision, displayConfig:editableDisplay }),
      });
      if (!currentPage() || !a.widgets.includes(widget)) return true;
      const revision = writtenAnalysisWidgetRevision(response);
      if (!Number.isInteger(revision) || revision <= widget.revision) {
        throw new Error("Could not confirm the new style. Close and reload the widget before trying again.");
      }
      invalidateTrainingLoadAnalysis();
      widget.revision = revision;
      widget.display_config = displayConfig;
      a.notice = "Radar style saved.";
      a.saving = false;
      const returnFocus = canRestoreFocus();
      renderTrainingLoad();
      restoreFocus(returnFocus);
    } catch (error) {
      if (currentPage()) {
        if (error?.status === 409) {
          const returnFocus = canRestoreFocus();
          await loadDashboardDetail(dashboardId, renderTrainingLoad, { force:true });
          if (!currentPage()) return true;
          a.mutationError = "The widget changed on the server. Open the line editor and try again.";
          a.saving = false;
          renderTrainingLoad();
          restoreFocus(returnFocus);
        } else if (errorLabel?.isConnected) {
          errorLabel.textContent = error?.message || "Could not save the line style.";
        }
      }
    } finally {
      a.saving = false;
      action.disabled = false;
    }
    return true;
  }

  if (type === "training-load-analysis-select-dashboard") {
    // A picker option carries data-dashboard-id; a <button>'s own .value is
    // "" (not nullish), so the dataset must win over action.value here.
    const dashboardId = action.dataset.dashboardId ?? action.value ?? "";
    const a = state.trainingLoad.analysis;
    closeAnalysisPopovers();
    // Re-picking the dashboard that is already open while arranging it just
    // closes the picker - reloading it would drop the unsaved layout.
    if (dashboardId === a.selectedDashboardId && a.dashboard && a.editMode && a.layoutDraft) {
      renderTrainingLoad();
      return true;
    }
    if (!releaseAnalysisLayoutDraft()) {
      renderTrainingLoad();
      return true;
    }
    if (action.dataset.templatePreview === "true") a.dashboardForm = null;
    a.picker.search = "";
    resetAnalysisDashboardQuery();
    a.selectedDashboardId = dashboardId;
    a.dashboard = null;
    a.widgets = [];
    a.editMode = false;
    a.layoutDraft = null;
    renderTrainingLoad();
    if (dashboardId) {
      await loadDashboardDetail(dashboardId, renderTrainingLoad, { force: true });
      await queryAnalysisDashboard(renderTrainingLoad, { force: true });
    }
    renderTrainingLoad();
    return true;
  }
  // -------------------- Dashboards UX H1: picker, menus, dialog --------------------
  if (type === "training-load-analysis-open-picker") {
    const a = state.trainingLoad.analysis;
    const open = !a.picker.open;
    closeAnalysisPopovers();
    a.picker.open = open;
    delete a.picker.returnedAthleteId;
    if (!open) a.picker.search = "";
    renderTrainingLoad();
    if (open) document.querySelector("[data-tl-analysis-search='picker']")?.focus();
    return true;
  }
  if (type === "training-load-analysis-open-menu") {
    const a = state.trainingLoad.analysis;
    const menu = action.dataset.menu || "";
    const open = a.menu !== menu;
    closeAnalysisPopovers();
    a.menu = open ? menu : "";
    renderTrainingLoad();
    // H2: keyboard users land on the first available item of the menu
    // they just opened (Escape closes it again - closeTrainingLoadAnalysisOverlay).
    // When every item is disabled (widget menu over an unsaved layout), the
    // menu itself takes focus so its note is where the keyboard is.
    if (open) (document.querySelector(".tl-menu [role^='menuitem']:not([disabled])") || document.querySelector(".tl-menu[tabindex='-1']"))?.focus?.();
    return true;
  }
  if (type === "training-load-analysis-close-popovers") {
    closeAnalysisPopovers();
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-picker-search" || type === "training-load-analysis-panel-search") {
    // change/blur fallback - keystrokes already went through
    // setTrainingLoadAnalysisSearch (app.js) with a focus-preserving
    // re-render, so a change event carrying the same value must NOT
    // re-render again (that would replace the input and drop focus/caret
    // on Enter, or under automation that fires change per keystroke).
    const a = state.trainingLoad.analysis;
    const kind = type.endsWith("picker-search") ? "picker" : "metric";
    const current = kind === "picker" ? a.picker.search : (a.metricPanel?.search ?? "");
    if ((action.value ?? "") === current) return true;
    setTrainingLoadAnalysisSearch(kind, action.value ?? "");
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-period-preset") {
    closeAnalysisPopovers();
    if (!applyAnalysisPeriodPreset(action.dataset.preset)) { renderTrainingLoad(); return true; }
    await queryAnalysisDashboard(renderTrainingLoad);
    return true;
  }
  if (type === "training-load-retry-athlete-drafts") {
    if (canOpenAthleteTemplate()) {
      const refresh = loadAthleteDraftList(renderTrainingLoad);
      renderTrainingLoad();
      await refresh;
    }
    return true;
  }
  if (type === "training-load-analysis-new-dashboard" || type === "training-load-analysis-rename-dashboard") {
    const a = state.trainingLoad.analysis;
    const rename = type.endsWith("rename-dashboard");
    const returnToPicker = !rename && platformAuthor() && a.picker.open;
    if (rename && !a.dashboard) return true;
    closeAnalysisPopovers();
    if (!releaseAnalysisLayoutDraft()) { renderTrainingLoad(); return true; }
    a.dashboardForm = { mode: rename ? "rename" : "create", name: rename ? a.dashboard.name : "", description: "", error: "", submitting: false };
    if (returnToPicker) a.dashboardForm.returnToPicker = true;
    renderTrainingLoad();
    document.querySelector("[data-action='training-load-analysis-dashboard-form-name']")?.focus();
    return true;
  }
  if (type === "training-load-analysis-dashboard-audience" || type === "training-load-analysis-dashboard-starter") {
    const a = state.trainingLoad.analysis;
    const form = a.dashboardForm;
    if (!canOpenAthleteTemplate() || !a.canCreateDashboard || form?.mode !== "create") return true;
    if (type.endsWith("-starter")) {
      if (form.audience === "athletes") form.starter = action.value === "template" ? "template" : "blank";
      return true;
    }
    const audience = action.dataset.audience;
    if (!["staff","athletes"].includes(audience) || audience === (form.audience ?? "staff")) return true;
    const fields = action.closest?.("form");
    form.name = fields?.querySelector('[name="name"]')?.value ?? form.name;
    form.description = fields?.querySelector('[name="description"]')?.value ?? form.description;
    form.audience = audience;
    form.error = "";
    renderTrainingLoad();
    document.querySelector('[data-action="training-load-analysis-dashboard-audience"][aria-pressed="true"]')?.focus();
    return true;
  }
  if (type === "training-load-analysis-dashboard-form-name" || type === "training-load-analysis-dashboard-form-description") {
    const form = state.trainingLoad.analysis.dashboardForm;
    if (!form) return true;
    form[type.endsWith("-name") ? "name" : "description"] = action.value ?? "";
    return true;
  }
  if (type === "training-load-analysis-dashboard-form-cancel") {
    const a = state.trainingLoad.analysis;
    if (a.dashboardForm?.submitting) return true;
    cancelDashboardForm(a);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-dashboard-form-submit") {
    const a = state.trainingLoad.analysis;
    const form = a.dashboardForm;
    if (!form || form.submitting) return true;
    // The <form> submit lands here (app.js) - read the live inputs off it
    // so Enter works without waiting for a change event to fire first.
    const nameInput = action.querySelector?.("[data-action='training-load-analysis-dashboard-form-name']");
    if (nameInput) form.name = nameInput.value;
    const descriptionInput = action.querySelector?.("[data-action='training-load-analysis-dashboard-form-description']");
    if (descriptionInput) form.description = descriptionInput.value;
    const clubTemplateInput = action.querySelector?.('[name="clubTemplate"]');
    if (clubTemplateInput) form.clubTemplate = clubTemplateInput.checked;
    const name = form.name.trim();
    if (!name) {
      form.error = "Give the dashboard a name.";
      renderTrainingLoad();
      return true;
    }
    if (form.audience === "athletes") {
      const starter = action.querySelector?.('[name="starter"]')?.value ?? form.starter;
      if (form.mode !== "create" || !a.canCreateDashboard || !canOpenAthleteTemplate() || !openAthleteEditor) {
        form.error = "Athlete drafts are unavailable in this workspace.";
        renderTrainingLoad();
        return true;
      }
      await openAthleteEditor({initial:{name,description:form.description.trim(),starter:starter==="template"?"template":"blank"}});
      return true;
    }
    if (form.mode === "rename" && name === a.dashboard?.name) {
      a.dashboardForm = null;
      renderTrainingLoad();
      return true;
    }
    const clubTemplateScopeId = form.clubTemplate ? a.clubTemplateScopeId : null;
    form.submitting = true;
    form.error = "";
    renderTrainingLoad();
    const result = form.mode === "rename"
      ? await updateAnalysisDashboardMetadata({ name }, renderTrainingLoad)
      : await createAnalysisDashboard({ name, description: form.description.trim(), clubTemplateScopeId }, renderTrainingLoad);
    if (result) {
      a.dashboardForm = null;
      a.notice = form.mode === "rename" ? "Dashboard renamed." : `Dashboard "${name}" created.`;
    } else {
      // api.js surfaces the route's error CODE as the message - translate
      // the ones this dialog can actually hit; the stale-revision case has
      // already reloaded the dashboard (mutateDashboard) and set `notice`.
      const code = a.mutationError || a.notice || "";
      form.submitting = false;
      form.error = {
        conflict: "That name is already in use in this workspace - choose another.",
        invalidRequest: "The name or description is not valid (name 1-200 characters).",
      }[code] || code || "Could not save the dashboard.";
      a.mutationError = "";
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-open-workspaces") {
    const switcher = document.getElementById("workspaceToggle");
    if (switcher?.dataset.action === "workspace-toggle") {
      switcher.focus();
      if (switcher.getAttribute("aria-expanded") !== "true") switcher.click();
    }
    return true;
  }
  if (type === "training-load-analysis-publish-system-template") {
    const analysis = state.trainingLoad.analysis;
    const dashboard = analysis.dashboard;
    if (!dashboard || !analysis.canPublishSystemTemplate || analysis.saving) return true;
    closeAnalysisPopovers();
    if (window.confirm(`Publish a copy of “${dashboard.name}” as a system template for clubs?`)) {
      await publishAnalysisSystemTemplate(dashboard.id, renderTrainingLoad, action.dataset.systemReferenceTemplateId);
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-clone-template") {
    const templateId = action.dataset.templateId || action.value;
    if (!templateId) return true;
    closeAnalysisPopovers();
    if (!releaseAnalysisLayoutDraft()) { renderTrainingLoad(); return true; }
    const analysis = state.trainingLoad.analysis;
    const form = analysis.dashboardForm;
    if (analysis.saving || form?.submitting) return true;
    if (form) { form.submitting = true; form.error = ""; }
    const copy = await cloneAnalysisDashboard(templateId, renderTrainingLoad);
    if (form && analysis.dashboardForm === form) {
      if (copy) analysis.dashboardForm = null;
      else { form.submitting = false; form.error = analysis.mutationError; }
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-toggle-edit") {
    const a = state.trainingLoad.analysis;
    closeAnalysisPopovers();
    if (!a.editMode) {
      a.editMode = true;
    } else if (releaseAnalysisLayoutDraft()) {
      exitAnalysisLayoutMode();
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-set-active") {
    const dashboardId = state.trainingLoad.analysis.dashboard?.id || state.trainingLoad.analysis.selectedDashboardId;
    closeAnalysisPopovers();
    if (!dashboardId) return true;
    await setActiveAnalysisDashboard(dashboardId, renderTrainingLoad);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-period-from" || type === "training-load-analysis-period-to") {
    const a = state.trainingLoad.analysis;
    if (!action.value) return true;
    const changed = type.endsWith("from") ? "dateFrom" : "dateTo";
    const period = { ...a.period, [changed]: action.value };
    if (period.dateFrom > period.dateTo) period[changed === "dateFrom" ? "dateTo" : "dateFrom"] = action.value;
    setAnalysisDateRange(period);
    await queryAnalysisDashboard(renderTrainingLoad);
    return true;
  }
  // 3B3 UX slice: "Choose activity" hands off to the existing Calendar ->
  // activity detail flow instead of asking for a raw activity/component
  // UUID here. Phase F: the context bar's "Analyze this activity" button
  // (training-load-calendar-view.js) is an intra-space hand-off shown for
  // ANY open activity whose detail has loaded - pickingActivity only adds
  // the banner/Cancel affordance, it is no longer the gate for the button.
  if (type === "training-load-analysis-choose-activity") {
    if (!releaseAnalysisLayoutDraft()) { renderTrainingLoad(); return true; }
    if (!rosterMayBeLeft() || sessionUndoSending()) return true;
    const a = state.trainingLoad.analysis;
    const nav = state.trainingLoad.calendar;
    a.pickingActivity = true;
    a.activityCandidateId = a.runtimeFilter.activityId;
    const date = action.dataset.date || a.selectedActivity?.date;
    if (date) {
      nav.selectedDate = date;
      nav.weekStart = weekMondayIso(nav.selectedDate);
      nav.monthCursor = monthStartIso(nav.selectedDate);
    }
    nav.data = null;
    nav.monthData = null;
    nav.selectedActivityId = null;
    nav.selectedComponentId = null;
    nav.activityDetail = { activityId: null, data: null, loading: false, error: "" };
    resetActivityRoster(null);
    setTrainingLoadSection("today");
    renderTrainingLoad();
    await Promise.all([
      loadTrainingLoadCalendarWeek(renderTrainingLoad),
      nav.monthMode ? loadTrainingLoadCalendarMonth(renderTrainingLoad) : null,
    ]);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-cancel-choose-activity") {
    state.trainingLoad.analysis.pickingActivity = false;
    setTrainingLoadSection("analysis");
    renderTrainingLoad();
    await loadTrainingLoadAnalysis(renderTrainingLoad);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-open-in-analysis" || type === "training-load-analysis-apply-activity") {
    const a = state.trainingLoad.analysis;
    const nav = state.trainingLoad.calendar;
    if (!rosterMayBeLeft() || sessionUndoSending()) return true;
    const picking = type.endsWith("-apply-activity");
    if (picking !== a.pickingActivity) return true;
    const activityId = picking ? a.activityCandidateId : nav.selectedActivityId;
    const date = nav.selectedDate;
    const bucket = nav.data?.days.find((d) => d.date === date);
    const item = bucket?.items.find((i) => i.kind === "activity" && i.activityId === activityId);
    if (!activityId || picking && (!item || nav.activityDetail.loading)) return true;
    if (picking) await loadActivityDetail(activityId, renderTrainingLoad);
    const detail = nav.activityDetail?.data;
    if (!detail || nav.activityDetail.activityId !== activityId || state.trainingLoad.calendar !== nav
      || state.trainingLoad.analysis !== a || nav.selectedDate !== date
      || picking && (!a.pickingActivity || a.activityCandidateId !== activityId)) return true;
    ensureAnalysisPeriod();
    resetAnalysisDashboardQuery();
    setAnalysisChartDay(null);
    a.runtimeFilter.activityId = activityId;
    a.runtimeFilter.componentId = "";
    const activityType = item?.activityTypeKey ?? detail.activity?.activityTypeKey;
    const typeLabel = sessionTypeLabelOf(activityType, ["match", "training_session"].includes(activityType) ? null : nav.roster);
    a.selectedActivity = { id: activityId, name: item?.name || detail.activity?.name || "Activity", typeLabel, date };
    a.componentOptions = (detail.components || []).map((c) => ({ id: c.id, name: c.name }));
    persistAnalysisDateSelection();
    a.pickingActivity = false;
    setTrainingLoadSection("analysis");
    renderTrainingLoad();
    await loadTrainingLoadAnalysis(renderTrainingLoad);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-runtime-component-select") {
    state.trainingLoad.analysis.runtimeFilter.componentId = action.value || "";
    persistAnalysisDateSelection();
    await queryAnalysisDashboard(renderTrainingLoad);
    return true;
  }
  if (type === "training-load-analysis-clear-activity") {
    clearAnalysisActivity();
    await queryAnalysisDashboard(renderTrainingLoad);
    return true;
  }
  // -------------------- Dashboards UX H1: guided "Add metric" panel --------------------
  if (type === "training-load-analysis-add-widget" || type === "training-load-analysis-add-gallery-widget") {
    if (!state.trainingLoad.analysis.dashboard) return true;
    if (analysisWidgetActionsBlocked()) return true;
    if (type.endsWith("add-widget") && state.trainingLoad.analysis.simplePreview && await openSimpleEditor(null, renderTrainingLoad)) return true;
    openAnalysisMetricPanel(null);
    // The catalog load flips metricPicker.loading synchronously, so this
    // first render already shows "Loading metrics..." under the built-ins;
    // the panel itself never waits for the network.
    const loading = loadAnalysisMetricDefinitions();
    renderTrainingLoad();
    await loading;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-panel-close") {
    const a = state.trainingLoad.analysis;
    if (a.metricPanel?.saving) return true;
    // Cancel: staged edits are dropped. Nothing was sent - unless a partial
    // save already landed, in which case the footer read "Close" and the
    // server keeps what it has (panel.serverChanged, see
    // saveAnalysisMetricPanel).
    a.metricPanel = null;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-panel-pick-builtin" || type === "training-load-analysis-panel-pick-metric") {
    const panel = state.trainingLoad.analysis.metricPanel;
    if (!panel || panel.saving) return true;
    if (type.endsWith("builtin")) {
      const builtIn = BUILT_IN_SERIES.find((b) => b.key === action.dataset.builtInKey);
      if (builtIn) setMetricPanelMetric(panel, { kind: "builtin", key: builtIn.key, label: builtIn.label, unit: builtIn.unit || "" });
    } else {
      const def = (state.trainingLoad.analysis.metricPicker.definitions || []).find((d) => d.id === action.dataset.metricId);
      // A variable the club hides is not chosen (7i-B2), unless it is the one already chosen.
      if (def && (!isHiddenInClub(def) || panel.metric?.id === def.id)) setMetricPanelMetric(panel, { kind: "metric", id: def.id, label: def.label, unit: def.unit || "" });
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-panel-type") {
    const panel = state.trainingLoad.analysis.metricPanel;
    if (!panel || panel.saving) return true;
    panel.widgetType = action.dataset.widgetType || panel.widgetType;
    panel.galleryDraft=null;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-panel-chart") {
    const a = state.trainingLoad.analysis;
    const panel = a.metricPanel;
    const widget = a.widgets.find(row => row.id === panel?.widgetId);
    if (!panel || panel.saving || analysisWidgetActionsBlocked()) return true;
    const kind = action.dataset.chartKind;
    if (!panel.widgetId && a.pagesAvailable) {
      if (!["area","horizontal_bar","combined","heatmap","scatter","stacked","boxplot","radar"].includes(kind)) return true;
      const distribution=["heatmap","boxplot"].includes(kind);
      const count=kind==="radar"?3:["combined","scatter","stacked"].includes(kind)?2:1;
      const first=(a.metricPicker.definitions??[]).find(def=>def.id===panel.metric?.id&&["numeric","number"].includes(def.valueType));
      panel.galleryDraft={kind,series:Array.from({length:count},(_,index)=>({
        metricDefinitionId:index===0?first?.id??"":"",
        dataScopeLevel:index===0&&first?panel.scope:"session",
        analyticalAggregation:distribution?"none":"sum",
        ...(kind==="combined"?{mark:index===0?"bar":"line",axis:index===0?"primary":"secondary"}:{}),
      })),...(kind==="radar"?{tableId:"",versionId:"",anchorKey:""}:{}),...(kind==="stacked"?{additive:false}:{})};
      panel.groupBy=kind==="radar"?"athlete":"day";
      renderTrainingLoad();
      if(kind==="radar"&&!referenceState().initialized) void loadReferenceSection(renderTrainingLoad);
      return true;
    }
    if (!widget) return true;
    if (kind === "radar") {
      if (!a.referencesAvailable || !["line_chart", "bar_chart"].includes(widget.widget_type)) return true;
      await referenceAction('openBinding', widget.id);
      if (!a.referenceEditorOpen) return true;
      a.metricPanel = null;
      await referenceAction('bindingField', { key: 'mode', value: 'radar' });
    } else {
      if (!a.chartShapes || !["area", "horizontal_bar", "combined", "heatmap", "scatter", "stacked", "boxplot"].includes(kind)) return true;
      openAnalysisWidgetEditor(widget);
      const draft = a.editor.draft;
      setEditorWidgetType(draft, kind === "area" ? "line_chart" : "bar_chart");
      draft.galleryKind = kind;
      draft.galleryKeys = draft.series.map(row => row.key);
      a.metricPanel = null;
      void loadAnalysisMetricDefinitions().then(renderTrainingLoad);
    }
    renderTrainingLoad();
    return true;
  }
  if(type==="training-load-analysis-panel-gallery-field"){
    const a=state.trainingLoad.analysis,panel=a.metricPanel,draft=panel?.galleryDraft;
    if(!draft||panel.saving)return true;
    const {field,index}=action.dataset;
    const entry=draft.series[Number(index)];
    if(field==="referenceMode"&&draft.kind==="radar"){
      panel.galleryPreset=null;
      if(action.value==="team"){
        delete draft.tableId;
        delete draft.versionId;
        delete draft.anchorKey;
        draft.teamId="";
        draft.series.forEach(row=>{
          if(a.metricPicker.definitions.find(def=>def.id===row.metricDefinitionId)?.calculation){
            delete row.metricDefinitionId;
            row.analyticalAggregation="sum";
          }
        });
        panel.groupBy="cohort";
      }else{
        delete draft.teamId;
        Object.assign(draft,{tableId:"",versionId:"",anchorKey:""});
        panel.groupBy="athlete";
      }
    }
    else if(field==="tableId"&&draft.kind==="radar"&&Object.hasOwn(draft,"tableId")){
      const table=referenceState().tables.find(row=>row.id===action.value&&!row.archived&&row.published_version_id);
      panel.galleryPreset=null;
      panel.previewError="";
      Object.assign(draft,{tableId:table?.id??"",versionId:"",anchorKey:""});
      if(table){
        try{
          const detail=await api(`/api/training-load/reference-tables/${encodeURIComponent(table.id)}/versions/${encodeURIComponent(table.published_version_id)}`);
          if(a.metricPanel!==panel||panel.galleryDraft!==draft||draft.tableId!==table.id)return true;
          panel.galleryPreset=detail;
          draft.versionId=table.published_version_id;
          draft.anchorKey=detail.valueKinds.find(row=>row.key==="target")?.key??detail.valueKinds[0]?.key??"";
          if(!panel.titleTouched)panel.title=table.name;
          draft.series.forEach((seriesRow,i)=>{
            const column=detail.columns[i];
            seriesRow.metricDefinitionId=column?.definition_id??"";
            if(column)Object.assign(seriesRow,{dataScopeLevel:column.data_level,analyticalAggregation:column.aggregation});
          });
        }catch{
          if(a.metricPanel===panel&&panel.galleryDraft===draft&&draft.tableId===table.id)panel.previewError="The published reference could not be loaded.";
        }
      }
    }
    else if(field==="anchorKey")draft.anchorKey=action.value;
    else if(field==="teamId")draft.teamId=action.value;
    else if(field==="append"&&["area","horizontal_bar","combined","stacked","radar"].includes(draft.kind)&&draft.series.length<8){
      draft.series.push({dataScopeLevel:"session",analyticalAggregation:"sum",...(draft.kind==="combined"?{mark:"bar",axis:"primary"}:{})});
    }
    else if(field==="remove"&&entry&&["area","horizontal_bar","combined","stacked","radar"].includes(draft.kind)){
      const minimum=draft.kind==="radar"?3:["stacked","combined"].includes(draft.kind)?2:1;
      if(draft.series.length>minimum)draft.series.splice(Number(index),1);
    }
    else if(field==="additive")draft.additive=action.checked;
    else if(entry&&["metricDefinitionId","dataScopeLevel","analyticalAggregation","mark","axis"].includes(field)){
      if(field==="metricDefinitionId"){
        const builtin=BUILT_IN_SERIES.find(def=>def.key===action.value);
        const definition=builtin??a.metricPicker.definitions.find(def=>def.id===action.value);
        delete entry.metricDefinitionId;
        delete entry.builtInSeriesKey;
        if(builtin){
          entry.builtInSeriesKey=builtin.key;
          entry.dataScopeLevel=BUILT_IN_FIXED_SCOPE[builtin.key]??entry.dataScopeLevel;
        }else if(definition){
          entry.metricDefinitionId=definition.id;
          if(definition.scopeCapabilities?.length&&!definition.scopeCapabilities.includes(entry.dataScopeLevel))entry.dataScopeLevel=definition.scopeCapabilities[0];
        }
        if(index==="0"&&!panel.titleTouched&&definition)panel.title=definition.label;
        const column=panel.galleryPreset?.columns?.find(item=>item.definition_id===action.value);
        if(column)Object.assign(entry,{dataScopeLevel:column.data_level,analyticalAggregation:column.aggregation});
        const allowed=definition?.allowedAggregations??[];
        if(!["heatmap","boxplot"].includes(draft.kind)&&allowed.length&&!allowed.includes(entry.analyticalAggregation)){
          entry.analyticalAggregation=allowed.find(value=>value!=="none")??"sum";
        }
      }else entry[field]=action.value;
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-panel-title") {
    const panel = state.trainingLoad.analysis.metricPanel;
    if (!panel || panel.saving) return true;
    panel.title = action.value ?? "";
    panel.titleTouched = Boolean(panel.title.trim());
    if (!panel.titleTouched) panel.title = panel.metric?.label || "";
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-panel-field") {
    const panel = state.trainingLoad.analysis.metricPanel;
    const field = action.dataset.field;
    if (!panel || panel.saving || !["groupBy", "aggregation", "scope"].includes(field)) return true;
    // H3: a built-in series' data level is fixed by the catalog.
    if (field === "scope" && panel.metric?.kind === "builtin" && BUILT_IN_FIXED_SCOPE[panel.metric.key]) return true;
    panel[field] = action.value || panel[field];
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-panel-preview") {
    await previewAnalysisMetricPanel(renderTrainingLoad);
    return true;
  }
  if (type === "training-load-analysis-panel-save") {
    const panel = state.trainingLoad.analysis.metricPanel;
    if (!panel) return true;
    // The title input applies on change/blur; a click on Save may come
    // before that fires, so read the live value off the input first.
    const titleInput = document.querySelector("[data-action='training-load-analysis-panel-title']");
    if (titleInput && typeof titleInput.value === "string" && titleInput.value.trim()) panel.title = titleInput.value;
    await saveAnalysisMetricPanel(renderTrainingLoad);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-open-advanced") {
    const a = state.trainingLoad.analysis;
    closeAnalysisPopovers();
    const widget = a.widgets.find((w) => w.id === action.dataset.widgetId);
    if (!widget || analysisWidgetActionsBlocked()) { renderTrainingLoad(); return true; }
    a.metricPanel = null;
    openAnalysisWidgetEditor(widget);
    renderTrainingLoad();
    void loadAnalysisMetricDefinitions().then(renderTrainingLoad);
    return true;
  }
  if (type === "training-load-analysis-save-layout") {
    const a = state.trainingLoad.analysis;
    if (a.saving) return true;
    const saved = await saveAnalysisLayout(renderTrainingLoad);
    // H2: a saved layout ends layout mode. A refusal (stale revision - the
    // latest version was reloaded - or any other error) stays in it, so the
    // coach sees the message and can arrange again.
    if (saved) {
      exitAnalysisLayoutMode();
      a.notice = "Layout saved.";
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-cancel-layout") {
    // H2: Cancel is the explicit "throw the moves away" - no extra confirm.
    if (state.trainingLoad.analysis.saving) return true;
    exitAnalysisLayoutMode();
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-widget-left" || type === "training-load-analysis-widget-right" || type === "training-load-analysis-widget-up" || type === "training-load-analysis-widget-down") {
    const dx = type.endsWith("left") ? -1 : type.endsWith("right") ? 1 : 0;
    const dy = type.endsWith("up") ? -1 : type.endsWith("down") ? 1 : 0;
    nudgeAnalysisWidget(action.dataset.widgetId, dx, dy);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-widget-wider" || type === "training-load-analysis-widget-narrower") {
    resizeAnalysisWidget(action.dataset.widgetId, type.endsWith("wider") ? 1 : -1, 0);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-widget-mobile-up" || type === "training-load-analysis-widget-mobile-down") {
    moveAnalysisWidgetMobile(action.dataset.widgetId, type.endsWith("up") ? -1 : 1);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-archive") {
    closeAnalysisPopovers();
    // The action's own question first: an unsaved layout is only discarded
    // for an archive the coach actually goes through with.
    if (!window.confirm("Archive this dashboard? It will become read-only.")) { renderTrainingLoad(); return true; }
    if (!releaseAnalysisLayoutDraft()) { renderTrainingLoad(); return true; }
    await archiveAnalysisDashboard(renderTrainingLoad);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-delete-dashboard") {
    const a = state.trainingLoad.analysis;
    const target = a.dashboard;
    closeAnalysisPopovers();
    if (!target || a.saving) { renderTrainingLoad(); return true; }
    const widgetCount = (a.widgets || []).length;
    const whatElse = widgetCount === 0
      ? "It has no widgets yet; its settings (layout, filters) are deleted too."
      : `This also deletes ${widgetCount === 1 ? "its 1 widget" : `all ${widgetCount} of its widgets`} and every setting (metrics, layout, filters).`;
    const confirmed = window.confirm(
      `Permanently delete "${target.name}"?\n\n`
      + `${whatElse} It cannot be undone.\n\n`
      + (target.is_template && ["club", "system"].includes(target.owner_scope)
        ? "Existing copies are kept. Linked dashboards keep the current layout and stop receiving updates from this template."
        : "To keep it as a read-only record instead, choose Archive."),
    );
    // Same order as Archive: discard an unsaved layout only once the delete
    // itself is confirmed.
    if (!confirmed || !releaseAnalysisLayoutDraft()) { renderTrainingLoad(); return true; }
    await deleteAnalysisDashboard(renderTrainingLoad);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-edit-widget") {
    // Widget "Settings" opens the guided panel in edit mode (staged; Save/
    // Cancel); the full per-series editor stays behind "Advanced settings".
    const widget = state.trainingLoad.analysis.widgets.find((w) => w.id === action.dataset.widgetId);
    if (!widget || analysisWidgetActionsBlocked()) { closeAnalysisPopovers(); renderTrainingLoad(); return true; }
    closeAnalysisPopovers();
    if (state.trainingLoad.analysis.simplePreview && await openSimpleEditor(widget, renderTrainingLoad)) return true;
    // The panel labels a catalog-backed series from the loaded definitions,
    // so make sure they're in before staging the widget.
    await loadAnalysisMetricDefinitions();
    openAnalysisMetricPanel(widget);
    renderTrainingLoad();
    return true;
  }
  // -------------------- Dashboards UX H3: staged advanced editor --------------------
  // Every editor control below only changes editor.draft; "Save changes"
  // (training-load-analysis-editor-save) is the one place that writes.
  if (type === "training-load-analysis-close-editor") {
    releaseAnalysisEditorDraft();
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-editor-save") {
    await saveAnalysisWidgetEditor(renderTrainingLoad);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-editor-preview") {
    const editor = state.trainingLoad.analysis.editor;
    await previewAnalysisWidgetEditor(renderTrainingLoad);
    if (state.trainingLoad.analysis.editor === editor && (editor.preview || editor.previewError)) {
      document.querySelector(".tl-analysis-editor .tl-advanced-preview")?.focus();
    }
    return true;
  }
  if(type==='training-load-analysis-chart-period'){
    const a=state.trainingLoad.analysis;if(a.queryLoading||!a.widgets.some(w=>w.id===action.dataset.widgetId)||JSON.stringify(a.period)!==action.dataset.boundPeriod||Number(action.dataset.boundGeneration)!==analysisChartInteractionGeneration())return true;
    const from=action.dataset.dateFrom,to=action.dataset.dateTo;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(from??'')||!/^\d{4}-\d{2}-\d{2}$/.test(to??'')||to<from)return true;
    setAnalysisDateRange({dateFrom:from,dateTo:to});await queryAnalysisDashboard(renderTrainingLoad);return true;
  }
  if (type === "training-load-analysis-clear-home-athlete") {
    const a = state.trainingLoad.analysis;
    if (!a.homeAthleteFilter || action.dataset.athleteId !== a.homeAthleteFilter.id) return true;
    a.organizationFilter.athleteIds = [];
    if (a.organizationFilterDraft) a.organizationFilterDraft.athleteIds = [];
    a.homeAthleteFilter = null;
    resetAnalysisDashboardQuery();
    await queryAnalysisDashboard(renderTrainingLoad);
    return true;
  }
  if(type==='training-load-analysis-clear-chart-day'||type==='training-load-analysis-chart-day'){
    const a=state.trainingLoad.analysis;
    const date=action.dataset.dateFrom;
    if(type==='training-load-analysis-chart-day'&&(a.queryLoading||!a.widgets.some(widget=>widget.id===action.dataset.widgetId)
      ||Number(action.dataset.boundGeneration)!==analysisChartInteractionGeneration()
      ||!/^\d{4}-\d{2}-\d{2}$/.test(date??'')||date<a.period.dateFrom||date>a.period.dateTo))return true;
    setAnalysisChartDay(type==='training-load-analysis-chart-day'?date:null);
    await queryAnalysisDashboard(renderTrainingLoad);
    return true;
  }
  if(type==='training-load-reference-open'){await referenceAction('openBinding',action.dataset.widgetId);return true;}
  if(type==='training-load-analysis-team-radar-reference'){
    const a=state.trainingLoad.analysis;
    const widget=a.widgets.find(item=>item.id===action.dataset.widgetId);
    if(!widget||!a.pagesAvailable||!a.selectedPageId||!a.runtimeFilter.activityId||!supportsTeamMatchHistory(widget)
      || !['fixed','history'].includes(action.value))return true;
    (a.teamRadarReferences ??= {})[widget.id]=action.value==='history';
    await queryAnalysisDashboard(renderTrainingLoad);
    return true;
  }
  if(type==='training-load-analysis-print'){
    const a=state.trainingLoad.analysis;if(a.queryLoading||a.saving)return true;
    try{await printDashboardPage(document.querySelector('.tl-analysis-grid'),{title:a.dashboard?.name??'Dashboard',subtitle:[a.page?.name,formatDashboardReportDate(a.period.dateFrom),formatDashboardReportDate(a.period.dateTo)].filter(Boolean).join(' · ')});}catch(error){a.notice=error.message;renderTrainingLoad();}return true;
  }
  if(type==='training-load-analysis-gallery-kind'||type==='training-load-analysis-gallery-series'||type==='training-load-analysis-gallery-mark'||type==='training-load-analysis-gallery-additive'){
    const editor=state.trainingLoad.analysis.editor;if(!editor?.draft||editor.saving||!state.trainingLoad.analysis.chartShapes)return true;
    const d=editor.draft;
    if(type.endsWith('kind')){d.galleryKind=action.value;d.galleryKeys=d.series.map(e=>e.key);}
    else if(type.endsWith('series')){const keys=new Set(d.galleryKeys??d.series.map(e=>e.key));if(action.checked)keys.add(action.dataset.seriesKey);else keys.delete(action.dataset.seriesKey);d.galleryKeys=[...keys];}
    else if(type.endsWith('mark')){d.galleryMarks??={};d.galleryMarks[action.dataset.seriesKey]=action.value;}
    else d.galleryAdditive=action.checked;
    renderTrainingLoad();return true;
  }
  if(type==="training-load-analysis-component-table-mode" || type==="training-load-analysis-component-table-metric" || type==="training-load-analysis-component-table-remove"){
    const editor=state.trainingLoad.analysis.editor;
    const draft=editor?.draft;
    if(editor?.saving || draft?.widgetType!=="table" || !draft.tablePresentation?.componentRadar)return true;
    const appearance={...draft.tablePresentation};
    if(type.endsWith("-mode")){
      appearance.componentTableCustom=action.value==="custom";
      editor.tableMetricPickerOpen=false;
      editor.tableMetricReplace=false;
    }else{
      const entry=editorSeriesEntry(draft,action.dataset.seriesKey);
      const key=componentMetricKey(entry?.metric);
      const definition=state.trainingLoad.analysis.metricPicker.definitions?.find(item=>item.id===entry?.metric?.id);
      const unit=definition?.unit ?? BUILT_IN_SERIES.find(item=>item.key===entry?.metric?.key)?.unit;
      const removing=type.endsWith("-remove");
      if(!key || (!removing && !["average","sum"].includes(action.value))
        || action.value==="sum" && !canSumComponentMetric(unit,entry.fields.analyticalAggregation))return true;
      const columns={...appearance.componentTableColumns};
      const tableOnly=columns[key]?.tableOnly===true;
      if(removing){
        if (!columns[key]?.aggregation) return true;
        if (tableOnly) {
          const selected=removeEditorSeries(draft,entry.key);
          if (editor.seriesKey===entry.key) editor.seriesKey=selected;
        }
        delete columns[key];
      } else if(columns[key]?.aggregation) columns[key]={aggregation:action.value,tableOnly};
      else return true;
      appearance.componentTableColumns=columns;
    }
    draft.tablePresentation=appearance;
    editor.tableAppearanceOpen=true;
    renderTrainingLoad();
    return true;
  }
  if(type==="training-load-analysis-table-appearance"){
    const editor=state.trainingLoad.analysis.editor;
    const key=action.dataset.option;
    if(editor?.draft?.widgetType!=="table"||editor.saving||!Object.hasOwn(tablePresentationDefaults,key))return true;
    let next={...editor.draft.tablePresentation};
    if(key==="zoneChips"){
      if(!referenceDisplays.some(([mode])=>mode===action.value))return true;
      next=setReferenceDisplay(next,action.value,workspaceZoneChips(null,state.currentUser?.activeWorkspace));
    }else{
      const enabled=key==="freezeColumns" ? Number(action.value) : key==="gameRadarTotal" ? action.value==="total"
        : key==="gameRadarTeamHistory" ? action.value==="history" : action.checked;
      if(key==="freezeColumns" && ![0,1,2].includes(enabled))return true;
      next[key]=enabled;
      if(enabled===tablePresentationDefaults[key])delete next[key];
    }
    editor.draft.tablePresentation=Object.keys(next).length?next:null;
    editor.tableAppearanceOpen=true;
    const restoreZoneFocus=key==="zoneChips" && action.ownerDocument?.activeElement===action;
    renderTrainingLoad();
    if(restoreZoneFocus)action.ownerDocument.querySelector('.tl-analysis-editor [data-option="zoneChips"]')?.focus({preventScroll:true});
    return true;
  }
  if (["training-load-analysis-table-dimension", "training-load-analysis-table-dimension-move", "training-load-analysis-table-summary"].includes(type)) {
    const editor = state.trainingLoad.analysis.editor;
    if (editor?.draft?.widgetType !== "table" || editor.saving) return true;
    const draft = editor.draft;
    if (type.endsWith("-summary")) {
      const { scope, method } = action.dataset;
      if (!["athlete","table"].includes(scope) || !["sum","avg","min","max"].includes(method)) return true;
      const previous = draft.tableSummaries?.[scope] ?? [];
      const selected = action.checked ? [...new Set([...previous, method])] : previous.filter(item => item !== method);
      draft.tableSummaries = { ...draft.tableSummaries, [scope]: selected };
      if (!Object.values(draft.tableSummaries).some(items => items.length)) draft.tableSummaries = null;
    } else {
      const key = action.dataset.column;
      if (!["athlete","date","week","activity","type","team"].includes(key) || !draft.tableDimensions) return true;
      const dimensions = [...draft.tableDimensions];
      const index = dimensions.indexOf(key);
      if (type.endsWith("-move")) {
        const target = action.dataset.targetColumn ? dimensions.indexOf(action.dataset.targetColumn) : index + Number(action.dataset.direction);
        if (index < 0 || index === target || !Number.isInteger(target) || target < 0 || target >= dimensions.length) return true;
        dimensions.splice(index, 1);
        dimensions.splice(target, 0, key);
      } else if (action.checked && index < 0) dimensions.push(key);
      else if (!action.checked && index >= 0 && dimensions.length > 1) dimensions.splice(index, 1);
      draft.tableDimensions = dimensions;
      draft.tableColumns = dimensions.map((item, position) => ({ key: item, position }));
    }
    renderTrainingLoad();
    if (type.endsWith("dimension-move") && action.dataset.direction) {
      const row = globalThis.document?.querySelector(`[data-table-dimension-row="${action.dataset.column}"]`);
      const sameDirection = row?.querySelector(`[data-direction="${action.dataset.direction}"]:enabled`);
      (sameDirection ?? row?.querySelector("button:enabled"))?.focus();
    }
    return true;
  }
  if (type === "training-load-analysis-table-description") {
    const editor=state.trainingLoad.analysis.editor;
    if(editor?.draft?.widgetType!=="table"||editor.saving)return true;
    const draft=editor.draft,key=action.dataset.column;
    if(!tableDescriptionChoices(draft.groupBy,draft.tableDimensions, { position: platformDailyReportPositions(state.currentUser?.activeWorkspace, state.trainingLoad.analysis.dashboard) }).includes(key))return true;
    const columns=orderedTableEditorColumns(draft.series,draft.tableColumns??defaultTableDescriptions(draft.groupBy,draft.tableDimensions))
      .filter(column=>column.key!==key);
    if (action.dataset.add === "true" || action.checked) {
      const athleteIndex = columns.findIndex(column => column.key === "athlete");
      if (key === "position" && athleteIndex >= 0) columns.splice(athleteIndex + 1, 0, { key });
      else columns.push({ key });
    }
    draft.tableColumns=columns.flatMap((column,position)=>column.key?[{key:column.key,position}]:[]);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-widget-title" || type === "training-load-analysis-widget-type" || type === "training-load-analysis-widget-group") {
    const editor = state.trainingLoad.analysis.editor;
    if (!editor?.draft || editor.saving) return true;
    if (type.endsWith("title")) {
      // already applied per keystroke (setTrainingLoadAnalysisEditorText) - no re-render on blur
      if (editor.draft.title === (action.value ?? "")) return true;
      editor.draft.title = action.value ?? "";
    }
    else if (type.endsWith("type")) {
      const analysis=state.trainingLoad.analysis;
      const draft=editor.draft;
      const kind=action.value;
      if(kind==="radar"){
        const widget=analysis.widgets.find(row=>row.id===action.dataset.widgetId);
        if(!analysis.referencesAvailable||!["line_chart","bar_chart"].includes(widget?.widget_type)){
          editor.error="Save this widget as Line or Bar before setting up Radar.";
        }else if(analysisEditorPlan(widget,draft).length){
          editor.error="Save your widget changes before setting up Radar.";
        }else{
          await referenceAction('openBinding',widget.id);
          if(analysis.referenceEditorOpen){
            analysis.editor=closedAnalysisWidgetEditor();
            await referenceAction('bindingField',{key:'mode',value:'radar'});
          }
        }
        renderTrainingLoad();
        return true;
      }
      const gallery=analysis.chartShapes&&kind!=="standard"&&GALLERY_CHOICES.some(([key])=>key===kind);
      if(!gallery&&!["kpi","table","line_chart","bar_chart"].includes(kind))return true;
      editor.error="";
      setEditorWidgetType(draft,gallery?(kind==="area"?"line_chart":"bar_chart"):kind);
      if(draft.galleryKind!==(gallery?kind:"standard")){
        draft.galleryKind=gallery?kind:"standard";
        draft.galleryKeys=null;
      }
    }
    else {
      const draft = editor.draft;
      if (draft.widgetType === "table") {
        draft.tableDimensions = action.value === "custom" ? ["athlete", "week"] : null;
        draft.groupBy = draft.tableDimensions ? "athlete" : action.value || draft.groupBy;
        draft.tableColumns = defaultTableDescriptions(draft.groupBy, draft.tableDimensions);
      } else draft.groupBy = action.value || draft.groupBy;
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-widget-activity-filter" || type === "training-load-analysis-widget-component-filter") {
    const editor = state.trainingLoad.analysis.editor;
    if (!editor?.draft || editor.saving) return true;
    const next = { ...(editor.draft.localFilterOverride || {}) };
    delete next[type.endsWith("activity-filter") ? "activityId" : "componentId"];
    editor.draft.localFilterOverride = Object.keys(next).length ? next : null;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-delete-widget") {
    const a = state.trainingLoad.analysis;
    closeAnalysisPopovers();
    const target = a.widgets.find((w) => w.id === action.dataset.widgetId);
    if (!target || a.saving || analysisWidgetActionsBlocked()) { renderTrainingLoad(); return true; }
    const confirmed = window.confirm(
      `Delete "${target.title}"?\n\n`
      + "Its metrics and settings are removed from this dashboard. It cannot be undone.",
    );
    if (!confirmed) { renderTrainingLoad(); return true; }
    await deleteAnalysisWidget(action.dataset.widgetId, renderTrainingLoad);
    state.trainingLoad.analysis.editor = closedAnalysisWidgetEditor();
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-table-criteria-edit" || type === "training-load-analysis-table-criteria-back") {
    const editor = state.trainingLoad.analysis.editor;
    if (editor?.draft?.widgetType !== "table" || editor.saving) return true;
    if (type.endsWith("-back")) {
      if (!referencesMayBeLeft()) return true;
      editor.tableCriteriaEditing = false;
      referenceState().requestedTarget = null;
    } else {
      const table = state.trainingLoad.references?.tables?.find(item=>item.id===action.dataset.tableId);
      if (!table) return true;
      await referenceAction('open',table.id);
      if (editor!==state.trainingLoad.analysis.editor || state.trainingLoad.references?.detail?.table.id!==table.id) return true;
      const reference=referenceState();
      reference.requestedTarget=null;
      if(action.dataset.historyShortcut==="true"){
        const metric=action.dataset.metricId;
        const binding=editor.draft.tableCriteria?.[metric];
        const targets=reference.draft?.fixedThresholds?.[metric]?.targets??[];
        const name=binding?.targetName??(targets.some(target=>target.name==="normal")?"normal":targets[0]?.name);
        const index=targets.findIndex(target=>target.name===name);
        if(index>=0)reference.requestedTarget={tableId:table.id,metric,index,history:true};
      }
      editor.tableCriteriaEditing = true;
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-table-criteria" || type === "training-load-analysis-table-criteria-name") {
    const editor = state.trainingLoad.analysis.editor;
    const draft = editor?.draft;
    const id = action.dataset.metricId;
    if (draft?.widgetType !== "table" || editor.saving || !draft.series.some(item=>item.metric?.kind==="metric"&&item.metric.id===id)) return true;
    const next = { ...draft.tableCriteria };
    if(type.endsWith('-name')) {
      const binding=next[id];
      const policy=editor.tableCriteriaVersions?.[binding?.versionId]?.fixedThresholds?.[id];
      if(!policy?.targets?.some(target=>target.name===action.value))return true;
      next[id]={...binding,targetName:action.value};
    } else if (!action.value) delete next[id];
    else {
      const table = state.trainingLoad.references?.tables?.find(t=>t.id===action.value&&t.published_version_id&&!t.archived);
      if (!table) return true;
      next[id] = { tableId:table.id, versionId:table.published_version_id };
      void loadCriteriaVersion(editor,next[id],renderTrainingLoad,id);
    }
    draft.tableCriteria = Object.keys(next).length ? next : null;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-table-toggle-catalog" || type === "training-load-analysis-table-add-metric") {
    const analysis = state.trainingLoad.analysis;
    const editor = analysis.editor;
    if (editor?.draft?.widgetType !== "table" || editor.saving) return true;
    const componentTable = editor.draft.tablePresentation?.componentRadar && editor.draft.tablePresentation.componentTableCustom;
    if (componentTable) editor.tableAppearanceOpen = true;
    if (type.endsWith("toggle-catalog")) {
      const replace = action.dataset.replaceMetric === "true";
      editor.tableMetricPickerOpen = replace || editor.tableMetricReplace || !editor.tableMetricPickerOpen;
      editor.tableMetricReplace = replace;
      if (editor.tableMetricPickerOpen) analysis.metricPicker.search = "";
    } else {
      const { tableMetricMove, tableMetricKind, tableMetricToken, targetKey, after } = action.dataset;
      const draft = editor.draft;
      if (tableMetricMove && tableMetricMove === targetKey) return true;
      let entry;
      if (tableMetricMove && !tableMetricMove.startsWith("description:")) entry = editorSeriesEntry(draft, tableMetricMove);
      else if (tableMetricMove) {
        if (!tableDescriptionChoices(draft.groupBy, draft.tableDimensions, { position: platformDailyReportPositions(state.currentUser?.activeWorkspace, analysis.dashboard) }).includes(tableMetricMove.slice(12))) return true;
      }
      else {
        const definition = analysis.metricPicker.definitions?.find(item => item.id === tableMetricToken);
        const builtin = tableMetricKind === "builtin" && BUILT_IN_SERIES.some(item => item.key === tableMetricToken);
        const visibleMetric = tableMetricKind === "metric" && definition && !isHiddenInClub(definition);
        if (!builtin && !visibleMetric) return true;
        const metric = builtin ? { kind: "builtin", key: tableMetricToken } : { kind: "metric", id: tableMetricToken };
        const key = componentMetricKey(metric);
        const replacing = editor.tableMetricReplace ? editorSeriesEntry(draft, editor.seriesKey) : null;
        const existing=draft.series.find(other => other !== replacing && componentMetricKey(other.metric) === key);
        if (componentTable && !editor.tableMetricReplace && existing) {
          const columns={...draft.tablePresentation.componentTableColumns};
          if(columns[key]?.aggregation) return true;
          columns[key]={aggregation:"average",tableOnly:columns[key]?.tableOnly===true};
          draft.tablePresentation={...draft.tablePresentation,componentTableColumns:columns};
          editor.tableMetricPickerOpen=false;
          renderTrainingLoad();
          globalThis.document?.querySelector(".tl-component-table-settings .tl-table-open-catalog")?.focus({preventScroll:true});
          return true;
        }
        if (!editor.tableMetricReplace && draft.series.length >= analysisSeriesLimit("table")) return true;
        if (componentTable && !editor.tableMetricReplace && !isComponentTableMetric(definition)) return true;
        if (draft.tablePresentation?.componentRadar && existing) return true;
        entry = editor.tableMetricReplace ? editorSeriesEntry(draft, editor.seriesKey) : editorSeriesEntry(draft, addEditorSeries(draft, { chooseMetric: true }));
        if (!entry) return true;
        const oldKey = componentMetricKey(entry.metric);
        const formerColumn = draft.tablePresentation?.componentTableColumns?.[oldKey];
        if (editor.tableMetricReplace && formerColumn?.tableOnly && !isComponentTableMetric(definition)) return true;
        setEditorSeriesMetric(entry, metric);
        if ((!editor.tableMetricReplace && componentTable) || formerColumn?.tableOnly) {
          if (definition?.scopeCapabilities?.includes("component")) entry.fields.dataScopeLevel = "component";
          if (isComponentVolumeUnit(definition?.unit) && definition?.calculation?.kind !== "ratio"
            && (definition?.allowedAggregations ?? ["sum"]).includes("sum")) {
            entry.fields.analyticalAggregation = "sum";
            if (definition.calculation?.kind) entry.fields.aggregationRolePolicy = "all_including_derived";
          }
        }
        if (formerColumn || !editor.tableMetricReplace && componentTable) {
          const columns = {...draft.tablePresentation.componentTableColumns};
          if (oldKey) delete columns[oldKey];
          columns[key] = {
            aggregation: formerColumn?.aggregation === "sum" && canSumComponentMetric(definition?.unit, entry.fields.analyticalAggregation)
              ? "sum" : formerColumn?.aggregation === null ? null : "average",
            tableOnly: formerColumn?.tableOnly ?? true,
          };
          draft.tablePresentation = {...draft.tablePresentation, componentTableColumns: columns};
        }
      }
      if (!entry && !tableMetricMove) return true;
      if (!editor.tableMetricReplace || tableMetricMove) {
        const token = column => column.item?.key ?? "description:" + column.key;
        const columns = orderedTableEditorColumns(draft.series, draft.tableColumns ?? defaultTableDescriptions(draft.groupBy, draft.tableDimensions));
        const source = columns.findIndex(column => token(column) === (tableMetricMove ?? entry.key));
        if (source < 0) return true;
        const [moving] = columns.splice(source, 1);
        const anchor = columns.findIndex(column => token(column) === targetKey);
        const position = anchor < 0 ? columns.length : anchor + Number(Boolean(after));
        if (tableMetricMove && position === source) return true;
        columns.splice(position, 0, moving);
        draft.series = columns.flatMap(column => column.item ? [column.item] : []);
        draft.tableColumns = columns.flatMap((column, position) => column.key ? [{ key: column.key, position }] : []);
      }
      if (entry) editor.seriesKey = entry.key;
      editor.tableMetricPickerOpen = false;
      editor.tableMetricReplace = false;
    }
    renderTrainingLoad();
    const doc = globalThis.document;
    if (editor.tableMetricPickerOpen) doc?.querySelector("#tl-table-metric-catalog input")?.focus();
    else {
      const mobileButton = doc?.querySelector(".tl-table-open-catalog");
      const selectedRow = doc?.querySelector('.tl-analysis-table-settings .tl-analysis-series-row[aria-pressed="true"]');
      const tableButton = componentTable && doc?.querySelector(".tl-component-table-settings .tl-table-open-catalog");
      (tableButton && !tableButton.disabled ? tableButton : mobileButton?.getClientRects().length && !mobileButton.disabled ? mobileButton : selectedRow)?.focus({ preventScroll: true });
    }
    return true;
  }
  if (type === "training-load-analysis-add-series") {
    const editor = state.trainingLoad.analysis.editor;
    if (!editor?.draft || editor.saving) return true;
    const chooseMetric = action.dataset.chooseMetric === "true";
    editor.seriesKey = addEditorSeries(editor.draft, { chooseMetric });
    if (chooseMetric) state.trainingLoad.analysis.metricPicker.search = "";
    renderTrainingLoad();
    if (chooseMetric) {
      document.querySelector(".tl-analysis-editor [data-action='training-load-analysis-metric-search']")?.focus();
    }
    return true;
  }
  if (type === "training-load-analysis-select-series") {
    const editor = state.trainingLoad.analysis.editor;
    if (editor?.draft && editorSeriesEntry(editor.draft, action.dataset.seriesKey)) editor.seriesKey = action.dataset.seriesKey;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-series-bind-builtin" || type === "training-load-analysis-series-bind-metric") {
    const editor = state.trainingLoad.analysis.editor;
    const entry = editorSeriesEntry(editor?.draft, action.dataset.seriesKey || editor?.seriesKey);
    if (!entry || editor.saving) return true;
    if (type.endsWith("builtin")) {
      if (BUILT_IN_SERIES.some((b) => b.key === action.dataset.builtInKey)) setEditorSeriesMetric(entry, { kind: "builtin", key: action.dataset.builtInKey });
    } else if (action.dataset.metricId) {
      const def = (state.trainingLoad.analysis.metricPicker.definitions || []).find((d) => d.id === action.dataset.metricId);
      // A variable the club hides is not chosen (7i-B2), unless it is the one already on the series.
      if (!isHiddenInClub(def) || (entry.metric?.kind === "metric" && entry.metric.id === def.id)) setEditorSeriesMetric(entry, { kind: "metric", id: action.dataset.metricId });
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-analysis-series-up" || type === "training-load-analysis-series-down") {
    const editor = state.trainingLoad.analysis.editor;
    if (!editor?.draft || editor.saving) return true;
    const draft=editor.draft;
    const direction=type.endsWith("up")?-1:1;
    if(draft.widgetType==="table"){
      const columns=orderedTableEditorColumns(draft.series,draft.tableColumns??defaultTableDescriptions(draft.groupBy,draft.tableDimensions));
      const index=columns.findIndex(column=>action.dataset.column ? column.key===action.dataset.column : column.item?.key===action.dataset.seriesKey);
      const target=index+direction;
      if(index<0||target<0||target>=columns.length)return true;
      [columns[index],columns[target]]=[columns[target],columns[index]];
      draft.series=columns.flatMap(column=>column.item?[column.item]:[]);
      draft.tableColumns=columns.flatMap((column,position)=>column.key?[{key:column.key,position}]:[]);
    }else moveEditorSeries(draft,action.dataset.seriesKey,direction);
    renderTrainingLoad();
    const row = [...document.querySelectorAll(".tl-editor-variable-row")].find(element =>
      action.dataset.column
        ? element.dataset.tableMetricColumn === "description:" + action.dataset.column
        : element.querySelector(".tl-analysis-series-row")?.dataset.seriesKey === action.dataset.seriesKey);
    (row?.querySelector(`[data-action="${type}"]:not(:disabled)`) ?? row?.querySelector(".tl-analysis-series-row"))?.focus({ preventScroll: true });
    return true;
  }
  if (type === "training-load-analysis-delete-series") {
    const editor = state.trainingLoad.analysis.editor;
    if (!editor?.draft || editor.saving) return true;
    const key = action.dataset.seriesKey;
    const nextKey = removeEditorSeries(editor.draft, key);
    if (!editorSeriesEntry(editor.draft, editor.seriesKey)) editor.seriesKey = nextKey;
    renderTrainingLoad();
    const dialog = globalThis.document?.querySelector(".tl-analysis-editor");
    (dialog?.querySelector(".tl-analysis-series-row.is-active") ?? dialog?.querySelector("[data-choose-metric]"))?.focus({ preventScroll: true });
    return true;
  }
  if (type?.startsWith("training-load-analysis-series-")) {
    const map = {
      "training-load-analysis-series-label": "displayLabel",
      "training-load-analysis-series-axis": "axis",
      "training-load-analysis-series-color": "color",
      "training-load-analysis-series-scope": "dataScopeLevel",
      "training-load-analysis-series-aggregation": "analyticalAggregation",
      "training-load-analysis-series-source": "sourcePolicy",
      "training-load-analysis-series-role": "aggregationRolePolicy",
      "training-load-analysis-series-coverage": "coveragePolicy",
      "training-load-analysis-series-comparison": "comparisonPeriod",
    };
    const key = map[type];
    const editor = state.trainingLoad.analysis.editor;
    const entry = editorSeriesEntry(editor?.draft, action.dataset.seriesKey);
    if (key && entry && !editor.saving) {
      const raw = typeof action.value === "string" ? action.value : "";
      // the label is applied per keystroke already - no re-render on blur
      if (key === "displayLabel" && entry.fields.displayLabel === (raw.trim() || null)) return true;
      const nullable = key === "displayLabel" || key === "color" || key === "comparisonPeriod";
      const value = key === "displayLabel" ? raw.trim() : raw;
      if (value || nullable) entry.fields[key] = value || null;
      renderTrainingLoad();
      return true;
    }
  }
  if (type === "training-load-analysis-metric-search") {
    if (state.trainingLoad.analysis.metricPicker.search === (action.value ?? "")) return true;
    state.trainingLoad.analysis.metricPicker.search = action.value ?? "";
    renderTrainingLoad();
    return true;
  }

  // -------------------- Coach: Schedule tab's own master toggle (v9) --------------------

  if (type === "training-load-toggle-planned-rpe-master") {
    const setting = state.trainingLoad.plannedRpeSetting;
    // Guards one save in flight at a time, and never allows a click
    // before the real current value has even loaded (see this control's
    // own `disabled` attribute in training-load-view.js) - never toggles
    // off of a stale/unknown starting value.
    if (setting.saving || !setting.loaded) return true;
    const nextEnabled = !setting.enabled;
    // Turning OFF pauses every pending planned-RPE request at once - a
    // real, consequential action (not just a display preference), so it
    // gets the same explicit confirm dialog Schedule's own external-
    // schedule Cancel action already uses, never a silent one-click flip.
    if (!nextEnabled && !window.confirm("Turn off automatic planned RPE? Automatic requests will pause. Individual requests and saved ratings stay available.")) {
      return true;
    }
    setting.saving = true;
    setting.error = "";
    renderTrainingLoad();
    try {
      const result = await savePlannedRpeSetting(nextEnabled);
      setting.enabled = result.enabled;
      setting.enabledAt = result.enabledAt;
      setting.saving = false;
      // Correction round 2 (gap 1): the workspace master toggle governs
      // EVERY plan/session's own effective actionability across every
      // week, not just whatever week/filter happens to be on screen right
      // now - a narrow, single-key invalidation would leave every OTHER
      // already-cached week (a coach who browsed several weeks this
      // session) showing a stale pre-toggle state until its own TTL
      // happens to expire. Wide invalidation (bump every generation +
      // clear the whole weekly cache namespace) so any later visit to any
      // week/filter is guaranteed a real, fresh fetch - then refreshes the
      // currently-visible rows immediately for instant feedback.
      invalidateAllTrainingLoadWeeklyGenerations();
      invalidateAllTrainingLoadCalendarGenerations();
      await loadTrainingLoadWeekly(state.trainingLoad.section, renderTrainingLoad);
    } catch (error) {
      setting.saving = false;
      setting.error = error.message || "Could not save this setting.";
    }
    renderTrainingLoad();
    return true;
  }

  // -------------------- Coach: unresolved-plan RPE ownership resolution (correction round 2) --------------------
  //
  // A legacy plan the backfill couldn't deterministically attribute
  // (owner_scope='unresolved') never becomes actionable just because the
  // master switch is ON - a coach must explicitly assign it a real
  // workspace first. Both the single-row "Use current workspace for RPE"
  // button and the bulk banner action call the SAME resolvePlanOwnership,
  // sharing one `resolvingOwnership` in-flight guard (there's only ever
  // one resolve control visible/clickable at a time in this view) and
  // reloading the weekly payload immediately on success so every
  // affected row's own status pill/badge updates right away.
  if (type === "training-load-resolve-plan-ownership" || type === "training-load-resolve-all-unresolved") {
    if (state.trainingLoad.resolvingOwnership) return true;
    const planIds = type === "training-load-resolve-plan-ownership"
      ? [action.dataset.planId].filter(Boolean)
      : (action.dataset.planIds || "").split(",").map((id) => id.trim()).filter(Boolean);
    if (!planIds.length) return true;
    if (type === "training-load-resolve-all-unresolved") {
      const label = planIds.length === 1 ? "this 1 plan" : `all ${planIds.length} plans`;
      if (!window.confirm(`Assign your current workspace as the RPE owner of ${label}? This only affects plans with no workspace assigned yet - it never changes a plan that's already assigned.`)) {
        return true;
      }
    }
    state.trainingLoad.resolvingOwnership = true;
    state.trainingLoad.resolveOwnershipError = "";
    renderTrainingLoad();
    try {
      await resolvePlanOwnership(planIds);
      state.trainingLoad.resolvingOwnership = false;
      // Correction round 2 (gap 1): a resolved plan's own sessions can
      // appear in MULTIPLE weeks (a plan spans exactly one week, but the
      // bulk action can resolve several plans at once, each its own week) -
      // wide invalidation, same reasoning as the master toggle above.
      // Refreshes the currently-visible rows immediately so a just-
      // resolved plan's own session(s) drop the "workspace not assigned"
      // badge right away.
      invalidateAllTrainingLoadWeeklyGenerations();
      invalidateAllTrainingLoadCalendarGenerations();
      await loadTrainingLoadWeekly(state.trainingLoad.section, renderTrainingLoad);
    } catch (error) {
      state.trainingLoad.resolvingOwnership = false;
      state.trainingLoad.resolveOwnershipError = error.message || "Could not assign this workspace.";
    }
    renderTrainingLoad();
    return true;
  }

  if (["training-load-schedule-toggle-month", "training-load-schedule-prev-month", "training-load-schedule-next-month", "training-load-schedule-retry-month"].includes(type)) {
    const nav = state.trainingLoad.weekly.schedule;
    if (state.trainingLoad.section !== "schedule" || viewTrainingLoadSections() !== null) return true;
    if (type === "training-load-schedule-toggle-month") {
      if (nav.month) {
        nav.month = null;
        nav.weekStart = weekMondayIso(nav.selectedDate);
      } else {
        nav.selectedDate ||= localDateIsoInTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
        nav.month = { cursor: monthStartIso(nav.selectedDate) };
      }
    } else if (nav.month && type !== "training-load-schedule-retry-month") {
      const cursor = addMonthsIso(nav.month.cursor, type === "training-load-schedule-prev-month" ? -1 : 1);
      nav.month = { cursor };
      nav.selectedDate = cursor;
    }
    await loadTrainingLoadWeekly("schedule", renderTrainingLoad);
    return true;
  }

  if (type === "training-load-weekly-prev-week" || type === "training-load-weekly-next-week") {
    const section = action.dataset.section;
    const nav = state.trainingLoad.weekly[section];
    const delta = type === "training-load-weekly-prev-week" ? -7 : 7;
    nav.weekStart = addDaysIso(nav.weekStart, delta);
    if (nav.selectedDate) nav.selectedDate = addDaysIso(nav.selectedDate, delta);
    // Phase B: Athletes (section "results") is part of the shared Data &
    // Analysis week - "schedule" (and the unreachable legacy "today"
    // weekly nav slot) stay fully independent, untouched by this. Phase E:
    // Overview ("overview") is now a third side of that same shared week.
    if (section === "results" || section === "overview") syncDataAnalysisSharedWeek(nav.weekStart, section);
    // perf: the week label/nav updates instantly; loadTrainingLoadWeekly
    // paints again the instant it has something to show (cached data for
    // this week if already visited, or a loading state) via onPainted.
    renderTrainingLoad();
    // code-reviewer finding (Phase D): if an athlete's own detail is open,
    // its "canonical activities this week" section reads a SEPARATE,
    // athlete+week-keyed fetch (loadResultsAthleteActivities) that this
    // week-nav action must also re-trigger - otherwise the summary tiles
    // above it (which read the live weekly payload directly) update to the
    // new week while the activities list silently keeps showing the OLD
    // week's data under the same heading. Phase E: Overview's own coverage
    // block (a wholly separate nav slot/fetch) needs exactly the same
    // treatment whenever Overview's own nav moves.
    await Promise.all([
      loadTrainingLoadWeekly(section, renderTrainingLoad),
      section === "results" && state.trainingLoad.resultsAthleteId
        ? loadResultsAthleteActivities(state.trainingLoad.resultsAthleteId, nav.weekStart, renderTrainingLoad)
        : Promise.resolve(),
      section === "overview" ? loadOverviewCoverage(nav.weekStart, renderTrainingLoad) : Promise.resolve(),
    ]);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-weekly-today") {
    const section = action.dataset.section;
    const nav = state.trainingLoad.weekly[section];
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = localDateIsoInTimeZone(timezone);
    nav.weekStart = weekMondayIso(today);
    nav.selectedDate = today;
    if (section === "schedule" && nav.month) nav.month = { cursor: monthStartIso(today), weeks: new Map(), loading: true };
    if (section === "results" || section === "overview") syncDataAnalysisSharedWeek(nav.weekStart, section);
    renderTrainingLoad();
    await Promise.all([
      loadTrainingLoadWeekly(section, renderTrainingLoad),
      section === "results" && state.trainingLoad.resultsAthleteId
        ? loadResultsAthleteActivities(state.trainingLoad.resultsAthleteId, nav.weekStart, renderTrainingLoad)
        : Promise.resolve(),
      section === "overview" ? loadOverviewCoverage(nav.weekStart, renderTrainingLoad) : Promise.resolve(),
    ]);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-weekly-select-day") {
    state.trainingLoad.weekly[action.dataset.section].selectedDate = action.dataset.date;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-open-weekly-plan") {
    await openWeeklyPlanForAthleteOnDate?.(action.dataset.athleteId, action.dataset.date);
    return true;
  }

  // -------------------- Training Load Frontend 3A: Calendar --------------------

  if (type === "training-load-calendar-prev" || type === "training-load-calendar-next") {
    if (!rosterMayBeLeft() || sessionUndoSending()) return true;
    state.trainingLoad.analysis.activityCandidateId = "";
    const cal = state.trainingLoad.calendar;
    const delta = type === "training-load-calendar-prev" ? -1 : 1;
    if (cal.monthMode) {
      cal.monthCursor = addMonthsIso(cal.monthCursor || cal.weekStart, delta);
      renderTrainingLoad();
      await loadTrainingLoadCalendarMonth(renderTrainingLoad);
    } else {
      cal.weekStart = addDaysIso(cal.weekStart, delta * 7);
      if (cal.selectedDate) cal.selectedDate = addDaysIso(cal.selectedDate, delta * 7);
      // Phase B: week-mode Prev/Next is a real week change, shared with
      // Athletes - month-mode's own branch above only ever touches
      // monthCursor, deliberately never reaching this line or the shared
      // week (month browsing stays a local navigator, per the contract).
      syncDataAnalysisSharedWeek(cal.weekStart, "calendar");
      renderTrainingLoad();
      await loadTrainingLoadCalendarWeek(renderTrainingLoad);
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-today") {
    if (!rosterMayBeLeft() || sessionUndoSending()) return true;
    const cal = state.trainingLoad.calendar;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const today = localDateIsoInTimeZone(timezone);
    state.trainingLoad.analysis.activityCandidateId = "";
    cal.weekStart = weekMondayIso(today);
    cal.selectedDate = today;
    cal.selectedActivityId = null;
    cal.editActivityOpen = false;
    cal.selectedComponentId = null;
    resetActivityRoster(null);
    syncDataAnalysisSharedWeek(cal.weekStart, "calendar");
    if (cal.monthMode) cal.monthCursor = monthStartIso(today);
    renderTrainingLoad();
    await Promise.all([
      loadTrainingLoadCalendarWeek(renderTrainingLoad),
      cal.monthMode ? loadTrainingLoadCalendarMonth(renderTrainingLoad) : Promise.resolve(),
    ]);
    renderTrainingLoad();
    return true;
  }
  // Item 4: expanding/collapsing the calendar NEVER changes the current
  // selection — only the presentation (7-day strip vs. full month grid)
  // toggles; selectedDate/selectedActivityId are left completely alone.
  if (type === "training-load-calendar-rpe-filter") {
    const cal = state.trainingLoad.calendar;
    if (state.trainingLoad.section !== "today" || !rosterMayBeLeft() || sessionUndoSending()) return true;
    cal.rpeOnly = !cal.rpeOnly;
    cal.selectedActivityId = null;
    cal.selectedComponentId = null;
    resetActivityRoster(null);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-toggle-month") {
    const cal = state.trainingLoad.calendar;
    const monthMode = action.dataset.calendarView ? action.dataset.calendarView === "month" : !cal.monthMode;
    if (cal.monthMode === monthMode) return true;
    cal.monthMode = monthMode;
    if (cal.monthMode) {
      if (!cal.monthCursor) cal.monthCursor = monthStartIso(cal.selectedDate || cal.weekStart);
      renderTrainingLoad();
      await loadTrainingLoadCalendarMonth(renderTrainingLoad);
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-select-day") {
    if (!rosterMayBeLeft() || sessionUndoSending()) return true;
    const cal = state.trainingLoad.calendar;
    const date = action.dataset.date;
    if (date !== cal.selectedDate) state.trainingLoad.analysis.activityCandidateId = "";
    cal.selectedDate = date;
    // A new day resets any activity/component selection from a DIFFERENT
    // day — never leaves a stale "selected activity" pointing at a day
    // that's no longer on screen.
    cal.selectedActivityId = null;
    cal.selectedComponentId = null;
    resetActivityRoster(null);
    const newWeekStart = weekMondayIso(date);
    if (newWeekStart !== cal.weekStart) {
      cal.weekStart = newWeekStart;
      // Phase B: this is the ONLY place a month-grid day click (a genuinely
      // different week, possibly a different month) changes the shared
      // week - a week-mode day-strip click never reaches here at all,
      // since every day in that strip already belongs to cal.weekStart's
      // own week, so newWeekStart === cal.weekStart there and this whole
      // block (shared-week sync included) is skipped, exactly matching
      // "a same-week day click must never touch weekStart."
      syncDataAnalysisSharedWeek(newWeekStart, "calendar");
      renderTrainingLoad();
      await loadTrainingLoadCalendarWeek(renderTrainingLoad);
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-switch-open" || type === "training-load-calendar-switch-cancel") {
    const cal = state.trainingLoad.calendar;
    if (state.trainingLoad.analysis.pickingActivity || !cal.selectedActivityId) return true;
    cal.activitySwitchDraft = type.endsWith("-open") ? { selectedDate: cal.selectedDate, monthMode: false, candidate: null, retry: 0, answer: null } : null;
    renderTrainingLoad();
    if (!cal.activitySwitchDraft) document.querySelector('[data-action="training-load-calendar-switch-open"]')?.focus({ preventScroll: true });
    return true;
  }
  if (type === "training-load-calendar-switch-confirm") {
    const cal = state.trainingLoad.calendar;
    if (!cal.activitySwitchDraft || !action.dataset.activityId || !action.dataset.date || state.trainingLoad.analysis.pickingActivity) return true;
    if (action.dataset.activityId === cal.selectedActivityId && action.dataset.date === cal.selectedDate) {
      return handleTrainingLoadAction({ dataset: { action: "training-load-calendar-switch-cancel" } }, { renderTrainingLoad, openWeeklyPlanForAthleteOnDate });
    }
    if (!rosterMayBeLeft() || sessionUndoSending()) return true;
    const date = action.dataset.date;
    const weekStart = weekMondayIso(date);
    cal.activitySwitchDraft = null;
    cal.selectedDate = date;
    const moved = cal.weekStart !== weekStart;
    if (moved) {
      cal.weekStart = weekStart;
      cal.data = null;
      syncDataAnalysisSharedWeek(weekStart, "calendar");
    }
    await Promise.all([
      handleTrainingLoadAction({ dataset: { action: "training-load-calendar-select-activity", activityId: action.dataset.activityId } }, { renderTrainingLoad, openWeeklyPlanForAthleteOnDate }),
      moved ? loadTrainingLoadCalendarWeek(renderTrainingLoad) : null,
    ]);
    return true;
  }
  if (type === "training-load-calendar-edit-activity") {
    const nav = state.trainingLoad.calendar;
    if (!nav.selectedActivityId || nav.roster.activityId !== nav.selectedActivityId
      || !nav.roster.data?.viewer?.basis || nav.roster.writeLock) return true;
    if (nav.editActivityOpen && (!rosterMayBeLeft() || sessionUndoSending())) return true;
    nav.editActivityOpen = !nav.editActivityOpen;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-select-activity") {
    const cal = state.trainingLoad.calendar;
    const activityId = action.dataset.activityId;
    if (!activityId) return true;
    const a = state.trainingLoad.analysis;
    if (a.pickingActivity) {
      const day = cal.data?.days.find(item => item.date === cal.selectedDate);
      if (!day?.items.some(item => item.kind === "activity" && item.activityId === activityId)) return true;
      a.activityCandidateId = activityId;
      cal.activityDetail.error = "";
      renderTrainingLoad();
      return true;
    }
    // Phase 5a3b: closing a session with a roster write in flight or a
    // result not confirmed asks first (section 7's leave protection).
    if (activityId !== cal.selectedActivityId && !rosterMayBeLeft()) return true;
    // v76: a delete opened from this session that is being sent is seen to its end (its answer shows only here).
    if (activityId !== cal.selectedActivityId && sessionUndoSending()) return true;
    // The same session again keeps its roster state (a write in flight, a
    // result not confirmed); the roster read below then acts as a refresh.
    if (activityId !== cal.selectedActivityId) {
      resetActivityRoster(activityId);
      cal.editActivityOpen = false;
    }
    cal.activitySwitchDraft = null;
    cal.selectedActivityId = activityId;
    cal.selectedComponentId = null;
    cal.activityDetailTab = "overview";
    if (!restoreCalendarMetricSelection()) cal.metricPicker.selectedIds = null;
    cal.resultsSort = { column: "athlete", direction: "asc" };
    // Item 4 (mobile): after picking a specific activity, an EXPANDED
    // month grid collapses back to the 7-day strip to leave room for
    // results — never on desktop/tablet, and the user can always
    // re-expand via the same toggle.
    if (cal.monthMode && window.matchMedia && window.matchMedia("(max-width: 640px)").matches) {
      cal.monthMode = false;
    }
    renderTrainingLoad();
    // Fired alongside (not awaited before) the activity fetch — memoized
    // per workspace (loadCalendarMetricDefinitions's own header), so this
    // is a real network request only the FIRST time an activity is opened
    // this visit. Without this, the results table's default columns would
    // show generic "Metric" placeholders (no real label/unit/icon) until
    // the coach happened to open the metric picker at least once.
    void loadCalendarMetricDefinitions().then(renderTrainingLoad);
    await Promise.all([
      loadActivityDetail(activityId, renderTrainingLoad),
      loadRosterForOpenActivity(activityId, renderTrainingLoad),
    ]);
    renderTrainingLoad();
    await offerImportUndo(activityId, renderTrainingLoad);
    return true;
  }
  // v76: "Delete imported data" on the open imported session (training-load-import-undo.js).
  if (type === "training-load-session-undo-open") {
    await openSessionImportUndo(renderTrainingLoad, {
      // The session is gone: every cached view of the calendar is dropped (the week, the month, the activity, the overview),
      // then the day and the month are read again. The open detail keeps the result until Back to the day.
      afterDeleted: () => {
        invalidateAllTrainingLoadCalendarGenerations();
        return Promise.all([
          loadTrainingLoadCalendarWeek(renderTrainingLoad),
          state.trainingLoad.calendar.monthMode ? loadTrainingLoadCalendarMonth(renderTrainingLoad) : null,
        ]);
      },
    });
    return true;
  }
  if (type === "training-load-calendar-clear-activity") {
    if (!rosterMayBeLeft() || sessionUndoSending()) return true;
    const cal = state.trainingLoad.calendar;
    cal.selectedActivityId = null;
    cal.selectedComponentId = null;
    resetActivityRoster(null);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-select-detail-tab") {
    const cal = state.trainingLoad.calendar;
    cal.activityDetailTab = action.dataset.tlCalendarDetailTab;
    cal.roster.userPickedTab = true;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-select-component") {
    const cal = state.trainingLoad.calendar;
    cal.selectedComponentId = (action.dataset.componentId ?? action.value) || null;
    cal.resultsSort = { column: "athlete", direction: "asc" };
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-select-athlete") {
    state.trainingLoad.calendar.selectedResultsAthleteId = action.dataset.athleteId;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-close-athlete") {
    state.trainingLoad.calendar.selectedResultsAthleteId = null;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-sort") {
    const sort = state.trainingLoad.calendar.resultsSort;
    const column = action.dataset.column;
    sort.direction = sort.column === column && sort.direction === "asc" ? "desc" : "asc";
    sort.column = column;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-view-conflict") {
    try {
      state.trainingLoad.calendar.conflictValues = JSON.parse(action.dataset.values || "[]");
    } catch {
      state.trainingLoad.calendar.conflictValues = [];
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-conflict-close") {
    state.trainingLoad.calendar.conflictValues = null;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-metric-picker-open") {
    const picker = state.trainingLoad.calendar.metricPicker;
    picker.open = true;
    renderTrainingLoad();
    await loadCalendarMetricDefinitions();
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-metric-picker-close") {
    state.trainingLoad.calendar.metricPicker.open = false;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-builtin-metric-toggle") {
    const picker = state.trainingLoad.calendar.metricPicker;
    const key = action.dataset.metricId;
    if (!picker.open || !["rpe", "srpe", "duration"].includes(key)) return true;
    picker.hiddenBuiltIns = (picker.hiddenBuiltIns || []).includes(key)
      ? picker.hiddenBuiltIns.filter((id) => id !== key) : [...(picker.hiddenBuiltIns || []), key];
    persistCalendarMetricSelection();
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-metric-toggle") {
    const picker = state.trainingLoad.calendar.metricPicker;
    const metricId = action.dataset.metricId;
    if (!metricId || !picker.open) return true;
    const cal = state.trainingLoad.calendar;
    const detail = cal.activityDetail.activityId === cal.selectedActivityId ? cal.activityDetail.data : null;
    const definition = picker.definitions?.find(d => d.id === metricId);
    // The FIRST toggle interaction materializes `selectedIds` out of
    // whatever the smart default currently implies (see
    // pickedMetricColumns in training-load-calendar-view.js), so unchecking
    // one metric never silently discards every other one that was showing
    // by default a moment ago.
    let selectedIds = picker.selectedIds;
    if (selectedIds === null) {
      const currentIds = new Set();
      if (detail) {
        for (const f of detail.facts) if (f.factKind === "metric_value") currentIds.add(f.detail.metricDefinitionId);
      }
      selectedIds = currentIds.size <= 4 ? [...currentIds] : [];
    }
    if (!selectedIds.includes(metricId) && (
      isHiddenInClub(definition) ||
      (!definition && !Object.hasOwn(detail?.variableNamesById ?? {}, metricId) &&
        !detail?.facts?.some(f => f.factKind === "metric_value" && f.detail.metricDefinitionId === metricId))
    )) return true;
    picker.selectedIds = selectedIds.includes(metricId)
      ? selectedIds.filter(id => id !== metricId) : [...selectedIds, metricId];
    persistCalendarMetricSelection();
    renderTrainingLoad();
    return true;
  }

  // -------------------- Coach: Club/Team/Athletes filter picker --------------------

  if (type === "training-load-filter-open") {
    // perf: opens the panel IMMEDIATELY - it used to await the org-picker
    // fetch first, so the whole panel stayed closed for that entire round
    // trip on a coach's first-ever open this session (every later open is
    // already instant, since loadTrainingLoadOrgPickerData caches its own
    // result in state.trainingLoad.orgPickerData for the session). The
    // picker's own render (renderFilterTabPanelHtml) shows an explicit
    // loading message while orgPickerData is still null, never a
    // silently-empty "No clubs/teams/athletes available" that looks like
    // a real, final answer.
    state.trainingLoad.filterSnapshotAtOpen = { ...state.trainingLoad.filter, clubIds: [...state.trainingLoad.filter.clubIds], teamIds: [...state.trainingLoad.filter.teamIds], athleteIds: [...state.trainingLoad.filter.athleteIds] };
    if (state.trainingLoad.section === "analysis" && dashboardUsesOrganizationFilter()) {
      const { organizationFilter } = state.trainingLoad.analysis;
      state.trainingLoad.analysis.organizationFilterDraft = {
        clubIds: [...organizationFilter.clubIds], teamIds: [...organizationFilter.teamIds], athleteIds: [...organizationFilter.athleteIds],
      };
    }
    state.trainingLoad.filterPicker.open = true;
    renderTrainingLoad();
    await loadTrainingLoadOrgPickerData().catch(() => {});
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-filter-cancel") {
    state.trainingLoad.analysis.organizationFilterDraft = null;
    if (state.trainingLoad.filterSnapshotAtOpen) state.trainingLoad.filter = state.trainingLoad.filterSnapshotAtOpen;
    state.trainingLoad.filterSnapshotAtOpen = null;
    state.trainingLoad.filterPicker.open = false;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-filter-confirm") {
    const { analysis } = state.trainingLoad;
    const draft = analysis.organizationFilterDraft;
    const changedOrganization = draft &&
      ["clubIds", "teamIds"].some(key => JSON.stringify(draft[key]) !== JSON.stringify(analysis.organizationFilter[key]));
    if (draft) analysis.organizationFilter = draft;
    analysis.organizationFilterDraft = null;
    if (state.trainingLoad.section === "analysis" && changedOrganization) {
      clearAnalysisActivity();
      invalidateTrainingLoadAnalysis();
      analysis.queryResult = null;
    }
    state.trainingLoad.filterSnapshotAtOpen = null;
    state.trainingLoad.filterPicker.open = false;
    // Correction: Confirm used to re-fetch only the currently-open sub-tab -
    // the OTHER two kept showing data fetched under the OLD filter until
    // someone happened to switch to them. Every section's cached data is
    // dropped now (so a later switch into it always shows a real, fresh
    // fetch under the new filter, never a stale flash) and the CURRENT
    // section is refetched immediately for instant visible feedback.
    for (const key of Object.keys(state.trainingLoad.weekly)) state.trainingLoad.weekly[key].data = null;
    renderTrainingLoad();
    if (state.trainingLoad.section === "analysis") {
      invalidateTrainingLoadAnalysis();
      state.trainingLoad.analysis.queryResult = null;
      await loadTrainingLoadAnalysis(renderTrainingLoad);
      renderTrainingLoad();
      return true;
    }
    await loadTrainingLoadWeekly(state.trainingLoad.section, renderTrainingLoad);
    // Calendar (item 2's own "workspace and athlete/team filters"
    // requirement): the Calendar tab shares this exact Filter control but
    // reads a wholly separate state slice/cache (state.trainingLoad.calendar,
    // never state.trainingLoad.weekly) - without this, confirming a filter
    // while on Calendar silently did nothing to it at all. Gated on
    // `cal.weekStart` (only set once the Calendar has actually been opened
    // this session) so this stays a true no-op whenever Calendar has never
    // been visited - both in production (nothing to refresh yet) and for
    // every OLDER test in this suite that only ever exercises the
    // weekly-cache-backed Schedule/Athletes sections and never touches
    // state.trainingLoad.calendar at all. A previously-selected activity/
    // component may no longer be visible under the new filter, so that
    // selection is cleared exactly like a workspace switch already does
    // (resetTrainingLoadForWorkspaceChange's own reasoning).
    const cal = state.trainingLoad.calendar;
    if (cal.weekStart && (!rosterMayBeLeft() || sessionUndoSending())) return true;
    if (cal.weekStart) {
      cal.data = null;
      cal.monthData = null;
      cal.selectedActivityId = null;
      cal.selectedComponentId = null;
      cal.selectedResultsAthleteId = null;
      cal.activityDetail = { activityId: null, data: null, loading: false, error: "" };
      resetActivityRoster(null);
      renderTrainingLoad();
      await Promise.all([
        loadTrainingLoadCalendarWeek(renderTrainingLoad),
        cal.monthMode ? loadTrainingLoadCalendarMonth(renderTrainingLoad) : Promise.resolve(),
      ]);
    }
    // Phase E: Overview's coverage block shares this exact Filter control
    // too (reads the SAME calendarContextKey/trainingLoadFilterQuery
    // scope as Activities above) but lives in its own nav slot
    // (overviewCoverage), never state.trainingLoad.calendar - same
    // gate/eager-refresh shape as the Calendar block just above.
    //
    // code-reviewer finding (Phase E): `overviewCoverage.weekStart` is
    // NOT kept in sync by syncDataAnalysisSharedWeek (by design - see
    // that function's own comment on why an external write to it would
    // reopen the Phase D staleness-bug class), so it can lag behind the
    // real shared week if the week moved via Activities/Athletes while
    // Overview wasn't the open section. `overviewCoverage.weekStart`
    // still gates "has Overview ever been visited this session" (a
    // one-off historical fact, never wrong), but the week to actually
    // reload must be the canonical, always-synced
    // weekly.overview.weekStart - never overviewCoverage's own,
    // possibly-stale copy.
    const overviewCoverage = state.trainingLoad.overviewCoverage;
    if (overviewCoverage.weekStart) {
      overviewCoverage.data = null;
      renderTrainingLoad();
      await loadOverviewCoverage(state.trainingLoad.weekly.overview.weekStart, renderTrainingLoad);
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-filter-set-tab") {
    state.trainingLoad.filterPicker.tab = action.dataset.filterTab;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-filter-athlete-search") {
    state.trainingLoad.filterPicker.search = action.value ?? action.target?.value ?? "";
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-filter-toggle") {
    toggleFilterId(action.dataset.kind, action.dataset.id);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-filter-select-all") {
    selectAllFilter(action.dataset.kind);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-filter-clear") {
    clearFilter(action.dataset.kind);
    renderTrainingLoad();
    return true;
  }

  // -------------------- Coach: "New RPE session" (external scheduling) --------------------

  if (type === "training-load-open-schedule-form") {
    if (!canManageExternalSchedules()) return true;
    const defaultTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const fromActivities = action.dataset.fromActivities === "true" && state.trainingLoad.section === "today";
    const startDate = (fromActivities && state.trainingLoad.calendar.selectedDate)
      || localDateIsoInTimeZone(defaultTimezone);
    state.trainingLoad.scheduleForm = emptyExternalScheduleForm({
      timezone: defaultTimezone,
      startDate,
      calendarMonth: monthStartIso(startDate),
    });
    state.trainingLoad.scheduleForm.fromActivities = fromActivities;
    state.trainingLoad.scheduleDetail = null;
    renderTrainingLoad();
    void loadTrainingLoadOrgPickerData().then(renderTrainingLoad).catch(() => {});
    return true;
  }
  if (type === "training-load-close-schedule-form") {
    state.trainingLoad.scheduleForm = null;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-schedule-form-field") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    // For a real input/textarea, `action` IS the DOM element itself (see
    // app.js's own handleContentInput - it dispatches training-load-*
    // actions straight off the element, same convention as the RPE form's
    // own slider/duration/note inputs above), so its `name` HTML attribute
    // is read as a native property, never a dataset lookup.
    const name = action.name || action.dataset?.name;
    const value = action.value ?? action.target?.value ?? "";
    if (name && name in form) form[name] = value;
    // Never a full re-render on every keystroke - that would rebuild this
    // very input's own DOM node mid-typing and drop focus/subsequent
    // keystrokes (found live: typing "National team camp" landed as "").
    // Only the submit button's disabled/label state can depend on these
    // fields, so that's the only thing patched.
    patchScheduleSubmitButtonDom(form);
    return true;
  }
  if (type === "training-load-schedule-set-event-type") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    const value = action.dataset.eventType;
    form.eventType = form.eventType === value ? "" : value;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-schedule-set-recurrence") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    const isEdit = Boolean(form.editingScheduleId);
    const daily = action.dataset.daily === "true";
    form.scheduleKind = daily ? "daily" : isEdit ? "one_time" : "specific_dates";
    form.calendarOpen = true;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-toggle-advanced-settings") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    form.advancedSettingsOpen = !form.advancedSettingsOpen;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-toggle-notifications-section") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    form.notificationsSectionOpen = !form.notificationsSectionOpen;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-notification-rule-toggle") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    const kind = action.dataset.kind;
    let rule = form.notificationRules.find((r) => r.kind === kind);
    if (!rule) {
      rule = { kind, enabled: false, reminderOffsetMinutes: kind === "athlete_reminder" ? 60 : null };
      form.notificationRules.push(rule);
    }
    rule.enabled = !rule.enabled;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-notification-offset-input") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    const raw = Number(action.value ?? action.target?.value);
    const rule = form.notificationRules.find((r) => r.kind === "athlete_reminder");
    if (rule && Number.isFinite(raw) && raw > 0) rule.reminderOffsetMinutes = Math.trunc(raw);
    // No re-render - a live-typed number input, same "never fight the
    // user's own cursor/keystrokes" rule the note/name fields follow.
    return true;
  }

  // -------------------- New RPE session: calendar (click-only, no drag) --------------------

  if (type === "training-load-calendar-day-click") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    const date = action.dataset.date;
    const mode = externalCalendarMode(form);
    if (mode === "multi") {
      const index = form.selectedDates.indexOf(date);
      if (index >= 0) form.selectedDates.splice(index, 1);
      else form.selectedDates.push(date);
    } else if (mode === "single") {
      form.startDate = date;
      form.endDate = date;
    } else {
      // range (Daily): a two-click anchor - the first click starts a fresh
      // range, the second confirms start..end (sorted) and clears the
      // anchor, so the click right after that starts a brand-new range.
      if (!form.rangeAnchor) {
        form.rangeAnchor = date;
        form.startDate = date;
        form.endDate = date;
      } else {
        const [from, to] = form.rangeAnchor <= date ? [form.rangeAnchor, date] : [date, form.rangeAnchor];
        form.startDate = from;
        form.endDate = to;
        form.rangeAnchor = "";
      }
    }
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-prev-month" || type === "training-load-calendar-next-month") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    const timezone = form.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const [year, month] = (form.calendarMonth || localMonthIsoInTimeZone(timezone)).split("-").map(Number);
    const delta = type === "training-load-calendar-prev-month" ? -1 : 1;
    const next = new Date(Date.UTC(year, month - 1 + delta, 1));
    form.calendarMonth = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-calendar-remove-date") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    form.selectedDates = form.selectedDates.filter((d) => d !== action.dataset.date);
    renderTrainingLoad();
    return true;
  }

  // -------------------- New RPE session: recipients picker --------------------

  if (type === "training-load-open-recipient-picker") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    if (!state.trainingLoad.orgPickerData) await loadTrainingLoadOrgPickerData().catch(() => {});
    form.recipientPickerOpen = true;
    form.recipientPickerSnapshot = { athleteIds: form.athleteIds.slice(), teamIds: form.teamIds.slice(), clubIds: form.clubIds.slice() };
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-recipient-picker-cancel") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    if (form.recipientPickerSnapshot) {
      form.athleteIds = form.recipientPickerSnapshot.athleteIds.slice();
      form.teamIds = form.recipientPickerSnapshot.teamIds.slice();
      form.clubIds = form.recipientPickerSnapshot.clubIds.slice();
    }
    form.recipientPickerSnapshot = null;
    form.recipientPickerOpen = false;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-recipient-picker-confirm") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    form.recipientPickerSnapshot = null;
    form.recipientPickerOpen = false;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-recipient-picker-set-tab") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    form.recipientPickerTab = action.dataset.recipientTab;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-recipient-athlete-search") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    form.athleteSearch = action.value ?? action.target?.value ?? "";
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-recipient-picker-toggle") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    const key = recipientListKey(action.dataset.kind);
    const list = form[key];
    const index = list.indexOf(action.dataset.id);
    if (index >= 0) list.splice(index, 1);
    else list.push(action.dataset.id);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-recipient-picker-select-all") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    const kind = action.dataset.kind;
    const key = recipientListKey(kind);
    const items = kind === "club" ? state.trainingLoad.orgPickerData?.clubs || []
      : kind === "team" ? state.trainingLoad.orgPickerData?.teams || []
      : externalRecipientVisibleAthletesForActions(form);
    const selected = new Set(form[key]);
    for (const item of items) selected.add(item.id);
    form[key] = Array.from(selected);
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-recipient-picker-clear") {
    const form = state.trainingLoad.scheduleForm;
    if (!form) return true;
    form[recipientListKey(action.dataset.kind)] = [];
    renderTrainingLoad();
    return true;
  }

  // -------------------- New RPE session: submit (create/update) --------------------

  if (type === "training-load-schedule-submit") {
    if (!canManageExternalSchedules()) return true;
    await submitExternalScheduleForm(renderTrainingLoad);
    return true;
  }

  // -------------------- Schedule tab: external schedule detail/lifecycle --------------------

  if (type === "training-load-calendar-rpe-copy" || type === "training-load-calendar-rpe-remind") {
    const load = state.trainingLoad;
    const detail = load.scheduleDetail;
    if (!detail?.schedule || detail.followUp?.sending || load.scheduleForm || viewTrainingLoadSections() !== null
      || load.section !== (detail.fromActivities ? "today" : "schedule")) return true;
    const missing = calendarRpeMissing(scheduleRpeFollowUpOccurrence(load, detail));
    if (!missing.length) return true;
    const feedback = (message) => {
      if (state.trainingLoad !== load || load.scheduleDetail !== detail) return;
      detail.followUp = { feedback: message };
      renderTrainingLoad();
    };
    if (type === "training-load-calendar-rpe-copy") {
      try {
        await navigator.clipboard.writeText(missing.map((entry) => entry.name).join("\n"));
        feedback("Names copied.");
      } catch {
        feedback("Could not copy. You can select the names in the list.");
      }
      return true;
    }
    const assignmentIds = [...new Set(missing.map((entry) => entry.assignmentId).filter(Boolean))];
    if (!canManageExternalSchedules() || !assignmentIds.length) return true;
    if (!window.confirm(`Send an in-app RPE reminder to ${assignmentIds.length} ${assignmentIds.length === 1 ? "athlete" : "athletes"}?`)) return true;
    detail.followUp = { sending: true, feedback: "Sending reminders…" };
    renderTrainingLoad();
    try {
      const result = await api(`/api/training-load/external-schedules/${encodeURIComponent(detail.schedule.id)}/remind`, {
        method: "POST", body: JSON.stringify({ assignmentIds }),
      });
      const count = result.notifiedCount ?? 0;
      const skipped = assignmentIds.length - count;
      feedback(`Reminders sent: ${count}.${skipped ? ` Skipped: ${skipped}.` : ""}`);
    } catch {
      feedback("Reminders could not be confirmed. Check the list before trying again.");
    }
    return true;
  }
  if (type === "training-load-open-external-schedule") {
    const fromActivities = action.dataset.fromActivities === "true" && state.trainingLoad.section === "today";
    if (fromActivities && !calendarRpeOccurrence(state.trainingLoad.calendar, action.dataset.scheduleId).length) return true;
    await openExternalScheduleDetail(action.dataset.scheduleId, renderTrainingLoad, fromActivities);
    return true;
  }
  if (type === "training-load-close-external-schedule") {
    state.trainingLoad.scheduleDetail = null;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-open-edit-external-schedule") {
    if (!canManageExternalSchedules()) return true;
    await openEditExternalSchedule(action.dataset.scheduleId, renderTrainingLoad);
    return true;
  }
  if (type === "training-load-external-schedule-again") {
    if (!canManageExternalSchedules()) return true;
    await openExternalScheduleAgain(action.dataset.scheduleId, renderTrainingLoad);
    return true;
  }
  if (type === "training-load-set-external-schedule-status") {
    if (!canManageExternalSchedules()) return true;
    const scheduleId = action.dataset.scheduleId;
    const fromActivities = state.trainingLoad.scheduleDetail?.fromActivities === true;
    const statusAction = action.dataset.status; // "pause" | "resume" | "cancel"
    if (statusAction === "cancel" && !window.confirm("Cancel this RPE session? It can no longer be edited or reactivated - existing results stay available in Athletes.")) {
      return true;
    }
    try {
      await setExternalScheduleStatus(scheduleId, statusAction);
    } catch (error) {
      // K2b-2a-2b: a request a calendar question owns changes on its event.
      if (error?.data?.error !== "schedule_managed_by_calendar" || !state.trainingLoad.scheduleDetail) throw error;
      state.trainingLoad.scheduleDetail = { ...state.trainingLoad.scheduleDetail, error: "This RPE request belongs to a calendar event. Change it on the event." };
      renderTrainingLoad();
      return true;
    }
    // Correction round 2 (gap 1): this used to refresh only the detail
    // overlay, never the weekly cache at all - a paused/resumed/cancelled
    // schedule changes future occurrence generation and actionability
    // across every week it could still appear in, not just whichever week
    // happens to be on screen. Wide invalidation, then refresh both the
    // detail overlay and the currently-visible weekly view so its own rows
    // (Schedule's own management view, and Today's grouped rows) reflect
    // the new status immediately.
    invalidateAllTrainingLoadWeeklyGenerations();
    invalidateAllTrainingLoadCalendarGenerations();
    await Promise.all([
      openExternalScheduleDetail(scheduleId, renderTrainingLoad, fromActivities),
      refreshExternalScheduleCalendar(renderTrainingLoad, fromActivities),
    ]);
    return true;
  }

  // -------------------- Athletes (section key "results"): per-athlete drilldown (item 3) --------------------
  // A pure UI selection over the already-loaded weekly.results payload -
  // never a fetch, never touches state.trainingLoad.filter (see training-
  // load-view.js's own comment on filterWeeklyDataToAthlete for why).

  if (type === "training-load-results-open-athlete") {
    const athleteId = action.dataset.athleteId;
    state.trainingLoad.resultsAthleteId = athleteId;
    renderTrainingLoad();
    // Phase D: one batched fetch of this athlete's own canonical activities
    // for the shared week - never per-activity, never blocking the rest of
    // this view's own already-loaded session_feedback data from painting.
    await loadResultsAthleteActivities(athleteId, state.trainingLoad.weekly.results.weekStart, renderTrainingLoad);
    return true;
  }
  if (type === "training-load-results-close-athlete") {
    state.trainingLoad.resultsAthleteId = null;
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-open-imported-activity" || type === "training-load-estimate-in-activities") {
    const openOnly = type === "training-load-open-imported-activity";
    // 6b-C2 (decision (A)): from an imported session's review to the activity's Roster tab with this athlete's estimate open.
    // One write path: the Roster tab's own estimate panel (6b-C1). The review is left the way its Close leaves it.
    const gx = state.trainingLoad.gpexe;
    const detail = gx.detail;
    // Read again for the import shown now: an undo made in this review since removes the link.
    const t = openOnly ? importedActivityTarget(detail) : estimateTargetsOf(detail);
    const athleteId = openOnly ? null : action.dataset.athleteId;
    if (!t || (!openOnly && !t.athletes.some((a) => a.athleteId === athleteId))) return true;
    // An approval or an undo whose answer must be seen keeps the review (as its Close does).
    if (detail.approving || detail.verifying || gx.undo?.step === "sending") return true;
    // Every question before the review is closed: a No to any of them keeps it as it is.
    if (reviewHasWorkInFlight(detail)
      && !window.confirm("The attendance states of this import are still being saved, or their result is not confirmed yet. Leave the review and open Activities? Open the session again later to see their result.")) return true;
    const cal0 = state.trainingLoad.calendar;
    if (t.activityId !== cal0.selectedActivityId) {
      if (!rosterMayBeLeft()) return true;
      // Asked once: the hand-off below does not ask again for the session it opens.
      resetActivityRoster(t.activityId);
      cal0.selectedActivityId = null;
    }
    const preparedMinutes = detail.estimateDrafts?.get(athleteId);
    const refresh = closeGpexeCandidate();
    if (gx.undo && gx.undo.step !== "unknown") gx.undo = null;
    if (refresh) void reloadGpexeCandidates(renderTrainingLoad);
    if (openOnly) {
      leaveTimezoneReview(gx);
      closeImportsOverlays(gx);
      if (state.trainingLoad.scheduleDetail?.fromActivities) state.trainingLoad.scheduleDetail = null;
      gx.activityReturn = {
        activityId: t.activityId, teamId: gx.teamId, generation: gx.generation,
      };
    }
    await handleTrainingLoadAction({ dataset: { action: "training-load-results-view-activity-in-calendar", activityId: t.activityId, date: t.date } }, { renderTrainingLoad, openWeeklyPlanForAthleteOnDate });
    if (openOnly) return true;
    const cal = state.trainingLoad.calendar;
    // Another session's roster with a write in flight may have kept the coach there (its own question).
    if (cal.selectedActivityId !== t.activityId || !cal.roster?.data) return true;
    cal.activityDetailTab = "overview";
    cal.roster.userPickedTab = true;
    await handleActivityRosterAction({ dataset: { action: "training-load-roster-estimate-open", athleteId, preparedMinutes } }, { render: renderTrainingLoad });
    renderTrainingLoad();
    return true;
  }
  if (type === "training-load-results-view-activity-in-calendar") {
    // Deep-link hand-off (Phase D): "activity-specific athlete review stays
    // reachable as context" - jumps to Activities already on the right
    // day/activity, where the existing per-activity raw-values UI already
    // lives, rather than duplicating it inside Athletes.
    const cal = state.trainingLoad.calendar;
    // Derived directly from the target date, never trusted from cal's own
    // possibly-stale weekStart - Activities may never have been opened
    // yet this session, even though the shared week already has a real
    // value from Athletes' own side (Phase B only syncs on an actual
    // nav-button click, not on initial bootstrap).
    if (action.dataset.activityId !== cal.selectedActivityId && (!rosterMayBeLeft() || sessionUndoSending())) return true;
    // Same rule as select-activity: the same session keeps its roster state.
    if (action.dataset.activityId !== cal.selectedActivityId) resetActivityRoster(action.dataset.activityId);
    cal.weekStart = weekMondayIso(action.dataset.date);
    cal.selectedDate = action.dataset.date;
    cal.selectedActivityId = action.dataset.activityId;
    cal.selectedComponentId = null;
    cal.activityDetailTab = "overview";
    syncDataAnalysisSharedWeek(cal.weekStart, "calendar");
    setTrainingLoadSection("today");
    renderTrainingLoad();
    await Promise.all([
      loadTrainingLoadCalendarWeek(renderTrainingLoad),
      loadActivityDetail(action.dataset.activityId, renderTrainingLoad),
      loadRosterForOpenActivity(action.dataset.activityId, renderTrainingLoad),
    ]);
    renderTrainingLoad();
    await offerImportUndo(action.dataset.activityId, renderTrainingLoad);
    return true;
  }

  return false;
}

function recipientListKey(kind) {
  if (kind === "club") return "clubIds";
  if (kind === "team") return "teamIds";
  return "athleteIds";
}

// Mirrors training-load-view.js's own externalRecipientVisibleAthletes -
// duplicated (not imported) because that one is not exported; kept in sync
// deliberately since both read the exact same two state fields.
function externalRecipientVisibleAthletesForActions(form) {
  const roster = state.trainingLoad.orgPickerData?.athletes || [];
  const search = form.athleteSearch.trim().toLowerCase();
  return search ? roster.filter((a) => (a.name || "").toLowerCase().includes(search)) : roster;
}

// ------------------------------------------------------------
// External (outside-plan) RPE scheduling - form submit + schedule detail/
// lifecycle helpers.
// ------------------------------------------------------------

function patchScheduleSubmitButtonDom(form) {
  const button = document.querySelector("[data-training-load-schedule-submit]");
  if (!button) return;
  button.disabled = externalScheduleSubmitDisabled(form);
  button.textContent = externalScheduleSubmitLabel(form);
}

function buildExternalTargetsPayload(form) {
  const targets = [];
  for (const id of form.clubIds) targets.push({ kind: "club", id });
  for (const id of form.teamIds) targets.push({ kind: "team", id });
  for (const id of form.athleteIds) targets.push({ kind: "athlete", id });
  return targets;
}

function applyTargetsToForm(form, targets) {
  form.clubIds = targets.filter((t) => t.kind === "club").map((t) => t.clubId).filter(Boolean);
  form.teamIds = targets.filter((t) => t.kind === "team").map((t) => t.teamId).filter(Boolean);
  form.athleteIds = targets.filter((t) => t.kind === "athlete").map((t) => t.athleteId).filter(Boolean);
}

function buildExternalScheduleBody(form) {
  const base = {
    eventName: form.eventName.trim(),
    eventType: form.eventType || null,
    eventNote: form.eventNote.trim() || null,
    timezone: form.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    opensTime: form.opensTime,
    closesTime: form.closesTime,
    targets: buildExternalTargetsPayload(form),
    notificationRules: form.notificationRules.map((r) => ({ kind: r.kind, enabled: r.enabled, reminderOffsetMinutes: r.kind === "athlete_reminder" ? r.reminderOffsetMinutes : undefined })),
  };
  if (form.scheduleKind === "specific_dates") return { ...base, dates: form.selectedDates.slice() };
  if (form.scheduleKind === "daily") return { ...base, scheduleKind: "recurring", startDate: form.startDate, endDate: form.endDate };
  return { ...base, startDate: form.startDate };
}

async function submitExternalScheduleForm(renderTrainingLoad) {
  const form = state.trainingLoad.scheduleForm;
  if (!form || form.submitting) return;
  form.submitting = true;
  form.error = "";
  renderTrainingLoad();
  try {
    if (form.scheduleAgainFromId) {
      // Hardening correction (item 1): this form shows name/type/times/
      // note/timezone/targets/notifications as fully editable, exactly
      // like a real create - so it now SENDS the same full body a real
      // create would (buildExternalScheduleBody), never just the new
      // date(s). The backend runs the identical validator a real create
      // does, with the original schedule as the fallback for anything
      // this form happens to omit - every displayed field the coach
      // actually changes here now genuinely applies to the new schedule.
      await scheduleExternalAgain(form.scheduleAgainFromId, buildExternalScheduleBody(form));
    } else if (form.editingScheduleId) {
      const body = buildExternalScheduleBody(form);
      // PATCH never changes an existing schedule's own start date/kind -
      // only Schedule again (above) creates a schedule under a new date.
      delete body.dates;
      delete body.scheduleKind;
      delete body.startDate;
      await updateExternalSchedule(form.editingScheduleId, body);
    } else {
      await createExternalSchedule(buildExternalScheduleBody(form));
    }
    state.trainingLoad.scheduleForm = null;
    // Correction round 2 (gap 1): a create/edit/schedule-again can be a
    // recurring or multi-date (specific_dates) schedule spanning several
    // weeks, not just the one currently on screen - a narrow, single-week
    // invalidation would leave every OTHER already-cached week showing
    // stale pre-save rows. Wide invalidation unconditionally (simpler and
    // safer than branching on scheduleKind), then refresh the current
    // section immediately for instant feedback.
    invalidateAllTrainingLoadWeeklyGenerations();
    invalidateAllTrainingLoadCalendarGenerations();
    await refreshExternalScheduleCalendar(renderTrainingLoad, form.fromActivities);
  } catch (error) {
    form.submitting = false;
    form.error = error?.data?.error === "schedule_managed_by_calendar" ? "This RPE request belongs to a calendar event. Change it on the event." : error.message || "Could not save this RPE session.";
    renderTrainingLoad();
    return;
  }
  renderTrainingLoad();
}

function refreshExternalScheduleCalendar(render, fromActivities) {
  if (!fromActivities || state.trainingLoad.section !== "today") return loadTrainingLoadWeekly(state.trainingLoad.section, render);
  return Promise.all([
    loadTrainingLoadCalendarWeek(render),
    state.trainingLoad.calendar.monthMode ? loadTrainingLoadCalendarMonth(render) : null,
  ]);
}

async function openExternalScheduleDetail(scheduleId, renderTrainingLoad, fromActivities = false) {
  const load = state.trainingLoad;
  const pending = { ...emptyExternalScheduleDetail({ scheduleId, loading: true }), fromActivities };
  load.scheduleDetail = pending;
  renderTrainingLoad();
  try {
    const data = await loadExternalScheduleDetail(scheduleId);
    if (state.trainingLoad !== load || load.scheduleDetail !== pending) return;
    load.scheduleDetail = { scheduleId, fromActivities, schedule: data.schedule, targets: data.targets, loading: false, error: "" };
  } catch (error) {
    if (state.trainingLoad !== load || load.scheduleDetail !== pending) return;
    load.scheduleDetail = { ...emptyExternalScheduleDetail({ scheduleId, loading: false, error: error.message || "Could not load this schedule." }), fromActivities };
  }
  renderTrainingLoad();
}

// Falls back to the same 3-rule defaults a brand-new form starts with -
// only reachable for a schedule that predates the real create route ever
// inserting rows (a raw fixture/older schedule), matching the worker's
// own "absent row = enabled" reading exactly.
function notificationRulesFromApi(rules) {
  if (Array.isArray(rules) && rules.length) return rules.map((r) => ({ kind: r.kind, enabled: r.enabled, reminderOffsetMinutes: r.reminderOffsetMinutes }));
  return emptyExternalScheduleForm().notificationRules;
}

async function openEditExternalSchedule(scheduleId, renderTrainingLoad) {
  const data = await loadExternalScheduleDetail(scheduleId).catch(() => null);
  if (!data) return;
  const { schedule, targets } = data;
  const timezone = schedule.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const form = emptyExternalScheduleForm({
    editingScheduleId: schedule.id,
    eventName: schedule.eventName,
    eventType: schedule.eventType || "",
    eventNote: schedule.eventNote || "",
    scheduleKind: schedule.scheduleKind === "recurring" ? "daily" : schedule.scheduleKind === "dates" ? "specific_dates" : "one_time",
    startDate: schedule.startDate,
    endDate: schedule.endDate || schedule.startDate,
    // Fixed, read-only in edit mode - see renderExternalScheduleReadOnlyDatesHtml.
    datesList: schedule.scheduleKind === "dates" ? (schedule.dates || []) : [],
    opensTime: (schedule.opensTime || "").slice(0, 5),
    closesTime: (schedule.closesTime || "").slice(0, 5),
    timezone,
    calendarOpen: false,
    calendarMonth: localMonthIsoInTimeZone(timezone),
    notificationRules: notificationRulesFromApi(data.notificationRules),
  });
  applyTargetsToForm(form, targets);
  form.fromActivities = state.trainingLoad.scheduleDetail?.fromActivities === true;
  state.trainingLoad.scheduleForm = form;
  state.trainingLoad.scheduleDetail = null;
  renderTrainingLoad();
  void loadTrainingLoadOrgPickerData().then(renderTrainingLoad).catch(() => {});
}

async function openExternalScheduleAgain(scheduleId, renderTrainingLoad) {
  const data = await loadExternalScheduleDetail(scheduleId).catch(() => null);
  if (!data) return;
  const { schedule, targets } = data;
  const timezone = schedule.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const form = emptyExternalScheduleForm({
    scheduleAgainFromId: schedule.id,
    eventName: schedule.eventName,
    eventType: schedule.eventType || "",
    eventNote: schedule.eventNote || "",
    // A fresh pick, deliberately never pre-filled from schedule.dates -
    // "Schedule again... requires new dates" (never reuses the source's
    // own dates), matching how startDate is left blank below too.
    scheduleKind: schedule.scheduleKind === "recurring" ? "daily" : schedule.scheduleKind === "dates" ? "specific_dates" : "one_time",
    opensTime: (schedule.opensTime || "").slice(0, 5),
    closesTime: (schedule.closesTime || "").slice(0, 5),
    timezone,
    calendarOpen: true,
    calendarMonth: localMonthIsoInTimeZone(timezone),
    notificationRules: notificationRulesFromApi(data.notificationRules),
  });
  // Hardening correction (item 1): this used to be missing entirely - the
  // form opened with every recipient checkbox blank, so it never actually
  // showed what was about to be copied, and the coach had to re-pick
  // recipients from scratch even to keep the SAME ones. The source's own
  // targets still go through the same re-validation as any other change
  // once submitted (see the backend route) - this only pre-fills the form.
  applyTargetsToForm(form, targets);
  form.fromActivities = state.trainingLoad.scheduleDetail?.fromActivities === true;
  state.trainingLoad.scheduleForm = form;
  state.trainingLoad.scheduleDetail = null;
  renderTrainingLoad();
  void loadTrainingLoadOrgPickerData().then(renderTrainingLoad).catch(() => {});
}

function filterListForKind(kind) {
  if (kind === "club") return state.trainingLoad.filter.clubIds;
  if (kind === "team") return state.trainingLoad.filter.teamIds;
  return state.trainingLoad.filter.athleteIds;
}

function toggleFilterId(kind, id) {
  const list = filterListForKind(kind);
  const index = list.indexOf(id);
  if (index >= 0) list.splice(index, 1);
  else list.push(id);
}

// Correction: reuses training-load-view.js's own trainingLoadFilterVisibleAthletes
// (the workspace-scoped orgPickerData roster, search-filtered) instead of
// re-deriving a second, independent (and previously wrong) athlete list
// here - one source of truth for "which athletes does this picker
// currently show", so Select all can never select something the render
// path itself wouldn't have offered.
function selectAllFilter(kind) {
  const orgData = state.trainingLoad.orgPickerData;
  if (kind === "club") {
    state.trainingLoad.filter.clubIds = (orgData?.clubs || []).map((c) => c.id);
  } else if (kind === "team") {
    state.trainingLoad.filter.teamIds = (orgData?.teams || []).map((t) => t.id);
  } else {
    state.trainingLoad.filter.athleteIds = trainingLoadFilterVisibleAthletes().map((a) => a.id);
  }
}

function clearFilter(kind) {
  if (kind === "club") state.trainingLoad.filter.clubIds = [];
  else if (kind === "team") state.trainingLoad.filter.teamIds = [];
  else state.trainingLoad.filter.athleteIds = [];
}

// ------------------------------------------------------------
// Athlete RPE form helpers
// ------------------------------------------------------------

// Resolves a session (plus the calendar date it's on) by id from whichever
// athlete-facing list currently holds it - today's Home list, or (item 4
// correction) the "This week" overlay, which can hold a past/today session
// the Home card itself never shows once its own day has rolled forward.
// Matches by EITHER sessionId (planned) or externalAssignmentId (outside
// plan) - the two are mutually exclusive per row (mirrors the XOR identity
// on training_load.session_feedback), so a single `id` param unambiguously
// identifies exactly one session/assignment either way.
function findAthleteSessionById(id, source, date) {
  if (!id) return null;
  // An assignment and a plan session are different targets, even on the same day.
  const matches = s => {
    const kind = s.source || "planned";
    if (source && source !== kind) return false;
    return kind === "scheduled_external" ? s.externalAssignmentId === id : s.sessionId === id;
  };
  const today = state.trainingLoad.athleteToday;
  const todayMatch = (!date || today.date === date) && today.sessions.find(matches);
  if (todayMatch) return { session: todayMatch, date: state.trainingLoad.athleteToday.date };
  const weeklyDays = state.trainingLoad.athleteWeekly.data?.days || [];
  for (const day of weeklyDays) {
    if (date && day.date !== date) continue;
    const match = day.sessions.find(matches);
    if (match) return { session: match, date: day.date };
  }
  return null;
}

// Correction: a session that's already rated must never open a blank,
// re-submittable form - it would only ever end in a 409. This guard, PLUS
// the corresponding rows simply not being rendered as clickable in
// training-load-view.js, is the same "double gate" pattern already used
// elsewhere in this app (belt-and-suspenders, not redundant - one guard
// covers a stale DOM, the other covers any direct action dispatch).
async function openCurrentAthleteRating(id, source, current) {
  const load = state.trainingLoad;
  const row = source !== "scheduled_external" && load.athleteToday.sessions.find(s => s.sessionId === id);
  if (!row?.logicalSessionId || row.rated) return openRpeFormForSessionId(id, source);
  // A coach can republish a plan while Home is open, replacing physical IDs.
  const opened = await openPlannedRpeFromNotification(row.logicalSessionId, load.athleteToday.date, current);
  if (!opened && current() && state.activeTab === "athlete-home") {
    await loadTrainingLoadAthleteToday();
    if (current()) window.alert("This session cannot be rated right now.");
  }
}

function openRpeFormForSessionId(id, source, requestedDay) {
  const found = findAthleteSessionById(id, source, requestedDay);
  if (!found || found.session.rated || found.session.actionable === false) return false;
  return openConfirmedRpeForm(found.session, found.date);
}

function openConfirmedRpeForm(session, date) {
  state.trainingLoad.showSessionList = false;
  state.trainingLoad.rpeForm = emptyRpeForm({
    sessionId: session.sessionId || "",
    externalAssignmentId: session.externalAssignmentId || "",
    source: session.source || "planned",
    sessionName: session.sessionName,
    amPm: session.amPm,
    bta: session.bta,
    sessionTime: session.sessionTime,
    date,
  });
  return true;
}

// External invitation/reminder/manual-reminder notification click (athlete
// side) - deep-links straight to the athlete's own RPE form for that exact
// assignment, same as tapping it from Home would (mirrors tests-actions.js's
// own openAssignment for the WELLNESS equivalent). Notification clicks can
// happen before Home's own data has ever been fetched this session (e.g.
// straight after login), so this always fetches fresh first - today, then
// (only if not found there) the athlete's own weekly overlay, for a
// slightly stale notification pointing at an earlier day.
export async function openExternalAssignmentFromNotification(assignmentId, current = beginRpeOpening()) {
  return openDatedRating(assignmentId, "scheduled_external", undefined, current);
}

async function openDatedRating(id, source, date, current = beginRpeOpening()) {
  const load = state.trainingLoad;
  await loadTrainingLoadAthleteToday();
  if (!current() || load.athleteToday.error) return false;
  if (!findAthleteSessionById(id, source, date)) {
    await loadTrainingLoadAthleteWeekly();
    if (!current() || load.athleteWeekly.error) return false;
  }
  return openRpeFormForSessionId(id, source, date);
}

// Check the published version without borrowing or replacing the user's open week.
export async function openPlannedRpeFromNotification(logicalSessionId, date, current = beginRpeOpening()) {
  if (!logicalSessionId || !/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !current()) return false;
  try {
    const week = await api("/api/training-load/weekly?weekStart=" + encodeURIComponent(weekMondayIso(date)));
    if (!current()) return false;
    const match = week.days?.find(day => day.date === date)?.sessions.find(session =>
      session.source === "planned" && session.logicalSessionId === logicalSessionId && session.actionable === true && !session.rated);
    return match?.sessionId ? openConfirmedRpeForm(match, date) : false;
  } catch {
    return false;
  }
}

// K4a: the Calendar's selected week is independent of the athlete's overlay.
export async function openRpeFormOnDate(id, date, source = "planned") {
  const nav = state.trainingLoad.athleteWeekly;
  const kept = { weekStart: nav.weekStart, selectedDate: nav.selectedDate, data: nav.data };
  const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(date || "") ? weekMondayIso(date) : "";
  const moved = Boolean(weekStart) && nav.weekStart !== weekStart;
  if (moved) Object.assign(nav, { weekStart, selectedDate: date, data: null });
  try {
    return await openDatedRating(id, source, date);
  } finally {
    if (moved && nav.weekStart === weekStart) Object.assign(nav, kept);
  }
}

function patchSrpePreview(form) {
  const el = document.querySelector("[data-training-load-srpe-preview]");
  if (!el) return;
  const duration = Number(form.durationMinutes);
  const live = form.durationMinutes !== "" && Number.isFinite(duration) && duration > 0 ? form.rpe * duration : null;
  el.innerHTML = athleteLoadPreviewHtml(live);
}

function patchSaveButtonDisabled(form) {
  const button = document.querySelector(".training-load-rpe-save");
  if (!button) return;
  if (form.mode === "change" && form.unconfirmed) button.disabled = form.saving;
  else button.disabled = form.saving || !isRpeFormValid(form) || (form.mode === "change" && rpeChangeIsUnchanged(form));
}

// K4b: while a change is in flight, not confirmed or refused as closed, its fields do not move.
function rpeFormFrozen(form) {
  return form.mode === "change" && (form.saving || form.unconfirmed || form.locked);
}

// K4b: "Change" on a rated external row (Home, the list, the weekly overlay).
// Opens the RPE form filled in with the saved answer; the server decides
// whether the change is still allowed.
function openRpeChangeFormForAssignment(assignmentId) {
  cancelRpeOpening();
  const found = assignmentId ? findAthleteSessionById(assignmentId, "scheduled_external") : null;
  if (!found || !found.session.rated || !found.session.changeable || found.session.source !== "scheduled_external") return;
  const { session, date } = found;
  state.trainingLoad.showSessionList = false;
  state.trainingLoad.rpeForm = emptyRpeForm({
    externalAssignmentId: session.externalAssignmentId,
    source: "scheduled_external",
    sessionName: session.sessionName,
    date,
    ...rpeChangeFormFields(session),
  });
}

// K4b on the athlete's Calendar: the same change form, from the row her own weekly read returned (athlete-calendar-
// answers.js). `dateLabel` is the Calendar's day ("Monday 12.10"). Answers the form it opened, or null.
export function openRpeChangeFormFromRow(row, { date = "", title = "", dateLabel = "" } = {}) {
  cancelRpeOpening();
  if (!row || !row.rated || !row.changeable || row.source !== "scheduled_external" || !row.externalAssignmentId) return null;
  state.trainingLoad.showSessionList = false;
  state.trainingLoad.rpeForm = emptyRpeForm({
    externalAssignmentId: row.externalAssignmentId,
    source: "scheduled_external",
    sessionName: title || row.sessionName,
    date: date || row.date,
    dateLabel,
    ...rpeChangeFormFields(row),
  });
  return state.trainingLoad.rpeForm;
}

function newRequestKey() {
  return globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = Math.floor(Math.random() * 16); return (c === "x" ? r : (r % 4) + 8).toString(16); });
}

async function submitRpeChangeForm(renderTrainingLoad) {
  const form = state.trainingLoad.rpeForm;
  if (!form || form.saving || form.locked) return;
  if (!form.unconfirmed && (!isRpeFormValid(form) || rpeChangeIsUnchanged(form))) return;
  const body = rpeChangeRequestBody(form, newRequestKey);
  form.saving = true;
  form.error = "";
  renderTrainingLoad();
  const athleteWeeklyContext = captureTrainingLoadAthleteWeeklyMutationContext(form.date);
  const invalidate = () => {
    if (trainingLoadMutationContextIsCurrentWorkspace(athleteWeeklyContext)) invalidateTrainingLoadAthleteWeeklyContext(athleteWeeklyContext);
    invalidateAllTrainingLoadCalendarGenerations();
  };
  let outcome;
  try {
    const result = await changeExternalRpe(form.externalAssignmentId, body);
    // A change the server confirmed drops the cached reads even when the form was replaced meanwhile.
    if (result?.outcome === "changed" || result?.outcome === "replayed") invalidate();
    if (state.trainingLoad.rpeForm !== form) return;
    outcome = applyRpeChangeAnswer(form, { result });
  } catch (error) {
    // A result not confirmed may have committed: drop the cached reads too.
    invalidate();
    if (state.trainingLoad.rpeForm !== form) return;
    outcome = applyRpeChangeAnswer(form, { error });
  }
  if (outcome === "unchanged") state.trainingLoad.rpeForm = null;
  renderTrainingLoad();
}

async function submitRpeForm(renderTrainingLoad) {
  const form = state.trainingLoad.rpeForm;
  if (form?.mode === "change") return submitRpeChangeForm(renderTrainingLoad);
  if (!form || form.saving || !isRpeFormValid(form)) return;
  form.saving = true;
  form.error = "";
  renderTrainingLoad();
  // Correction round 3 (gap 2): captured BEFORE the request, from the
  // session/assignment's own actual date (form.date - set for BOTH
  // planned and outside-plan/external forms by openRpeFormForSessionId in
  // this same file), never from state.trainingLoad.athleteWeekly.weekStart.
  // The overlay's own last-viewed week and the week the RATED SESSION IS
  // IN are two different things - Home can open the form for a not-yet-
  // rated session from ANY earlier day, regardless of which week (if any)
  // the overlay was browsed to and closed on beforehand. Using the
  // overlay's own weekStart here invalidated the WRONG week's cache entry
  // whenever they diverged, leaving the actually-affected week's entry
  // stale.
  const athleteWeeklyContext = captureTrainingLoadAthleteWeeklyMutationContext(form.date);
  try {
    const result = form.source === "scheduled_external"
      ? await submitExternalRpe(form.externalAssignmentId, { rpe: form.rpe, durationMinutes: Number(form.durationMinutes), note: form.note })
      : await submitRpe(form.sessionId, { rpe: form.rpe, durationMinutes: Number(form.durationMinutes), note: form.note });
    form.saving = false;
    form.savedFeedback = result.feedback;
    // Correction round 2 (gap 3) + round 3 (gap 3): drop the athlete
    // weekly cache entry for the session's own actual week UNCONDITIONALLY
    // on a successful submit, never only when the overlay happens to be
    // open - a submit from Home (the overlay closed) must never leave an
    // earlier-loaded weekly cache entry stale for a LATER open this
    // session (within the cache's own TTL) to read back. Gated on the
    // captured identity still being the CURRENT workspace, same reasoning
    // as the session RPE toggle above.
    if (trainingLoadMutationContextIsCurrentWorkspace(athleteWeeklyContext)) {
      invalidateTrainingLoadAthleteWeeklyContext(athleteWeeklyContext);
    }
    // Calendar (item 10): the acting identity here is the ATHLETE, not any
    // particular coach — there is no single coach workspace context to
    // capture at this mutation site the way the coach-side toggles above
    // can. A real submit can materialize a brand-new training.activity
    // (see trainingActivityMaterialize.js), which any coach who manages
    // this athlete could be looking at right now — wide invalidation, same
    // "can't narrow the blast radius, so don't guess" reasoning as the
    // workspace master toggle above.
    invalidateAllTrainingLoadCalendarGenerations();
    if (state.trainingLoad.rpeForm === form) {
      // Completing a calendar question removes its card before Done refreshes Home.
      // Keep that exact assignment from briefly resurfacing as a second pending RPE.
      const external = form.source === "scheduled_external";
      const confirmed = row => {
        const match = external
          ? row.source === "scheduled_external" && row.externalAssignmentId === form.externalAssignmentId
          : row.source !== "scheduled_external" && row.sessionId === form.sessionId;
        return match ? { ...row, rated: true, feedback: result.feedback } : row;
      };
      const { athleteToday, athleteHomeWeek } = state.trainingLoad;
      if (athleteToday.date === form.date) athleteToday.sessions = athleteToday.sessions.map(confirmed);
      if (athleteHomeWeek.data?.days) {
        athleteHomeWeek.data = { ...athleteHomeWeek.data, days: athleteHomeWeek.data.days.map(day =>
          day.date === form.date ? { ...day, sessions: day.sessions.map(confirmed) } : day) };
      }
      if (external) athleteQuestionsAnswered(form.externalAssignmentId);
    }
  } catch (error) {
    form.saving = false;
    form.error = error.message || "Could not save this session's feedback.";
  }
  renderTrainingLoad();
}

// ------------------------------------------------------------
// Workspace switch (item 2/3 correction) - the old workspace's filter
// selection, org-picker roster, and cached weekly payload (coach tabs AND
// the athlete overlay - a workspace switch also changes which athlete
// profile "athlete" workspace means) must never leak into the new one.
// invalidateAllTrainingLoadWeeklyGenerations() bumps every request-
// generation counter FIRST, so an already-in-flight response for the OLD
// workspace can never land afterward and overwrite the reset state, even
// if Training load isn't the tab that's currently open (see that
// function's own comment in training-load-data.js).
// ------------------------------------------------------------
export function resetTrainingLoadForWorkspaceChange() {
  simpleEditor.close();
  // Bumping the generation counter makes an in-flight response for the OLD
  // workspace bail out via its own early-return before it ever reaches the
  // line that clears `loading` - so `loading` must be reset HERE too, or a
  // request that was in flight at the moment of the switch leaves its
  // section stuck showing a permanent spinner.
  invalidateAllTrainingLoadWeeklyGenerations();
  invalidateAllTrainingLoadCalendarGenerations();
  for (const key of Object.keys(state.trainingLoad.weekly)) {
    state.trainingLoad.weekly[key].data = null;
    state.trainingLoad.weekly[key].error = "";
    state.trainingLoad.weekly[key].loading = false;
  }
  // Calendar (item 10): the OLD workspace's own week/month/activity-detail
  // data, and any activity/component/athlete selection made under it, must
  // never survive into the new workspace — a stale selection pointing at
  // an activityId the new workspace may not even be authorized to see is
  // worse than just resetting to "no selection".
  const cal = state.trainingLoad.calendar;
  cal.data = null; cal.error = ""; cal.loading = false;
  cal.monthMode = false; cal.monthData = null; cal.monthError = ""; cal.monthLoading = false; cal.monthCursor = "";
  cal.selectedActivityId = null; cal.selectedComponentId = null; cal.selectedResultsAthleteId = null;
  cal.activityDetail = { activityId: null, data: null, loading: false, error: "" };
  resetActivityRoster(null);
  cal.metricPicker = { open: false, search: "", selectedIds: null, definitions: null, loading: false, error: "" };
  invalidateTrainingLoadAnalysis();
  state.trainingLoad.analysis = emptyTrainingLoadAnalysisState();
  state.trainingLoad.athleteWeekly.data = null;
  state.trainingLoad.athleteWeekly.error = "";
  state.trainingLoad.athleteWeekly.loading = false;
  // Home's own week (item 2): another workspace's count must never show (code review).
  state.trainingLoad.athleteHomeWeek = { weekStart: "", selectedDate: "", data: null, loading: false, error: "" };
  state.trainingLoad.resultsAthleteActivities = { athleteId: "", weekStart: "", data: null, loading: false, error: "" };
  state.trainingLoad.overviewCoverage = { weekStart: "", data: null, loading: false, error: "" };
  state.trainingLoad.filter = emptyTrainingLoadFilter();
  state.trainingLoad.filterPicker = emptyTrainingLoadFilterPicker();
  state.trainingLoad.filterSnapshotAtOpen = null;
  state.trainingLoad.orgPickerData = null;
  // Data configuration: the old workspace's variables (and an open form) never
  // show in the new one; the screen itself is left, since the new workspace
  // may not offer it.
  resetVariables();
  resetSourceFields();
  resetMappings();
  // S: a switch made from a board's own link lands on the other board of the same team.
  const boardTeam = takeBoardAfterSwitch(state.currentUser?.activeWorkspace);
  resetBoard();
  if (boardTeam) {
    requestBoardOpen({ teamId: boardTeam });
    setTrainingLoadSection("board");
  } else if (state.trainingLoad.section === "variables" || state.trainingLoad.section === "source-fields" || state.trainingLoad.section === "mappings" || state.trainingLoad.section === "board") setTrainingLoadSection(state.trainingLoad.lastDataAnalysisSection || "today");
  // GPEXE imports: the old object's generation is bumped first, so a check
  // still being polled for the OLD workspace's team stops by itself.
  state.trainingLoad.gpexe.generation += 1;
  state.trainingLoad.gpexe = emptyGpexeImportState();
  // (v9) The OLD workspace's own enabled/enabledAt must never keep
  // showing (even briefly) once a switch has started - `loaded: false`
  // puts the toggle control back into its disabled "not yet known" state
  // until the new workspace's own fresh GET lands.
  state.trainingLoad.plannedRpeSetting = { enabled: false, enabledAt: null, loaded: false, loading: false, saving: false, error: "" };
}

// v76: once the open session's roster is read (it names the session's team), ask whether it is an import this viewer may
// delete. Helper reads only: nothing is offered on any failure.
async function offerImportUndo(activityId, render) {
  const cal = state.trainingLoad.calendar;
  if (cal.selectedActivityId !== activityId) return;
  const roster = cal.roster;
  const teamId = roster?.activityId === activityId ? roster.data?.activity?.ownerTeamId : null;
  if (!teamId) return;
  const item = cal.data?.days?.flatMap((d) => d.items || []).find((i) => i.kind === "activity" && i.activityId === activityId) || null;
  const label = item?.name || roster.data?.activity?.name || "this session";
  const day = item?.occurredLocalDate || roster.data?.activity?.occurredLocalDate || "";
  await lookUpSessionImportUndo(activityId, render, { teamId, origin: item?.origin || null, label, day });
}

// A delete opened from the open session, with its request on the way.
function sessionUndoSending() {
  const u = state.trainingLoad.gpexe?.undo;
  return Boolean(u && u.origin === "session" && u.step === "sending");
}
