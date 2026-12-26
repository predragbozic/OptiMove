import { mountTemplateSchedule } from "./template-schedule.js";
import { installInstructionTools } from "./exercise-instruction.js";
import { beginAthleteEditor, athleteEditorProps, athleteManagerProps, returnFromAthleteEditor } from './athlete-dashboard-drafts.js';
import { captureRecordedMetricsScroll, restoreRecordedMetricsScroll } from "./activity-recorded-metrics-scroll.js";
import { disposeGpsSources, mountGpsSources } from "./gps-source-ui.js";
import { syncFitnessRoster } from "./athlete-fitness.js";
import { personalPatch, resolveDateConflict } from "./athlete-personal-patch.js";
import { observeImportReviews, presentReviewLock } from "./gpexe-visibility.js";
import { activityCalendarFocus, restoreActivityCalendarFocus, bindActivityCalendarSwipe, disposeActivityMetricsControls, mountActivityMetricsControls } from "./training-load-calendar-view.js";
import { disposeDataConfigSearch, mountDataConfigSearch } from "./data-config-home-view.js";
import { mountReferenceIslands, disposeReferenceIslands } from "./dashboard-references.js";
import { mountTrainingLoadViewSchedules } from "./training-load-view-schedules.js";
import { mountDashboardControls, disposeDashboardControls, closeDashboardControlPanel } from "./dashboard-controls.js";
import { captureChangedFields, restoreChangedFields } from "./form-keep.js";
import { api } from "./api.js";
import { openExerciseClassification } from "./exercise-classification.js";
import { accessScopeLabel, currentUserWorkspaceContextParts, isAthleteMode, isViewWorkspace, roleLabel } from "./access.js";
import { permissionTabAllowed, viewSettingsSections } from "./permission-nav.js";
import { viewModuleOpen } from "./view-modules.js";
import {
  renderInviteAccept as renderInviteAcceptAction,
  renderLogin as renderLoginAction,
  submitInviteAccept as submitInviteAcceptAction,
  submitInviteLogin as submitInviteLoginAction,
} from "./auth-actions.js";
import {
  renderJoinPage as renderJoinPageAction,
  submitJoinApply as submitJoinApplyAction,
  submitJoinLogin as submitJoinLoginAction,
} from "./join-actions.js";
import {
  renderVerifyEmailPage as renderVerifyEmailPageAction,
  submitResendVerification as submitResendVerificationAction,
} from "./email-verification-actions.js";
import {
  renderForgotPassword as renderForgotPasswordAction,
  renderResetPassword as renderResetPasswordAction,
  submitForgotPassword as submitForgotPasswordAction,
  submitResetPassword as submitResetPasswordAction,
} from "./password-reset-actions.js";
import {
  renderConfirmEmailChange as renderConfirmEmailChangeAction,
  submitConfirmEmailChange as submitConfirmEmailChangeAction,
} from "./email-change-actions.js";
import { renderCheckInContent, renderCheckInPage as renderCheckInPageAction, submitCheckInLogin as submitCheckInLoginAction } from "./check-in-actions.js";
import { handleDataSourcesAction, submitDataSourcesForm } from "./data-sources-actions.js";
import { handleAppHealthAction } from "./app-health-actions.js";
import { handleSessionTypesAction, submitSessionTypesForm } from "./session-types-actions.js";
import { loadSessionTypesSettings, resetSessionTypesForWorkspaceChange } from "./session-types-data.js";
import { renderSessionTypesPanelHtml } from "./session-types-view.js";
import { PASTEL_COLORS, selectTaxonomyCategory } from "./taxonomy-view.js";
import { taxonomyReadOnly } from "./taxonomy-view.js";
import { detached, guardHandler, installAppErrorCapture } from "./app-errors-capture.js";
import { observeWorkspaceChanges, readOrganization, verifyWorkspace } from "./workspace-sync.js";
import { enterDataSourcesSection, loadDataSources, resetGpsTeam } from "./data-sources-data.js";
import { handleStorageAdminAction, submitStorageAdminForm } from "./media-storage-admin-actions.js";
import { ensureDriveImportStatus, handleDriveImportAction, handleDriveImportBeforeUnload, handleDriveImportChange, handleDriveImportPointer, handleDriveImportToggle } from "./drive-import-actions.js";
import { resetDriveImportForWorkspaceChange } from "./drive-import-data.js";
import { enterStorageAdminSection, loadStorageAdmin, storageAdminContext, storageAdminNeedsLoad } from "./media-storage-admin-data.js";
import { handleSourceConnectionsAction, handleSourceConnectionsBeforeUnload, handleSourceConnectionsInput, submitSourceConnectionsForm } from "./source-connections-actions.js";
import { handleVariablesAction, handleVariablesInput, submitVariablesForm } from "./metric-variables-actions.js";
import { closeIconPicker, handleIconPickerInput, trapIconPickerTab } from "./icon-picker.js";
import { enterIconGallery, handleIconGalleryAction, handleIconGalleryInput } from "./icon-gallery.js";
import { handleSourceFieldsAction, handleSourceFieldsInput, sourceFieldsThresholdsToggled, submitSourceFieldsForm } from "./source-fields-actions.js";
import { handleMappingsAction, handleMappingsInput } from "./metric-mappings-actions.js";
import { closeBoardOverlay, dropFieldOnVariable, handleBoardAction, handleBoardInput, boardBeforeSwitch, boardSwitchFailed, metricBoardParkedToggled } from "./metric-board-actions.js";
import { endSourceFieldDrag, dropSourceFieldDrag, leaveSourceFieldDrag, overSourceFieldDrag, startSourceFieldDrag } from "./metric-board-drag.js";
import { enterSourceConnectionsSection, importSourceEntry, loadSourceConnections, setImportSourceEntry, sourceConnectionsNeedLoad } from "./source-connections-data.js";
import { endTestsCalendarDrag, extendTestsCalendarDrag, handleTestsAction, handleTestsScheduleAthleteSearchInput, handleTestsScheduleFormField, handleTestsSliderInput, isTestsCalendarDragging, openAssignment as openTestAssignmentForm, resetTestsScheduleFormForWorkspaceChange, startTestsCalendarDrag, submitTestsForm } from "./tests-actions.js";
import { loadPendingCount as loadTestsPendingCount, loadTests, reportDeviceTimezone } from "./tests-data.js";
import { handleTestsLibraryInput, renderTests, renderTestsBadge } from "./tests-view.js";
import {
  renderAthleteHeaderToolbarHtml,
  renderAthleteListHtml,
  renderAthleteSettingsHtml,
} from "./athlete-view.js";
import { renderCoachAccountHtml } from "./coach-account.js";
import { saveContentLanguage } from "./account-language.js";
import {
  renderAthleteProgramCardsRailHtml,
  renderAthleteProgramsPanelHtml,
} from "./athlete-programs-view.js";
import {
  handleBuilderDraftAction,
  handleBuilderItemAction,
  handleBuilderPlanAction,
  handleBuilderWorkspaceAction,
  resetTemplateCopyForWorkspaceChange,
  builderLibraryDropBlocked,
  dropBuilderLibraryExercise,
  moveBuilderItemTo,
  clearBuilderSessionTime,
  submitBuilderForm as submitBuilderFormAction,
  changeBuilderCover,
  submitBuilderPlanForK3,
} from "./builder-actions.js";
import { clearK3Memory, k3CheckResult, k3Context, k3KeepEditing, k3SaveAndLink, k3ToggleSession, k3TryLinking, setK3BuilderRender } from "./central-calendar-k3-actions.js";
import { ensureBuilderExercises, resetBuilderExercisesForWorkspaceChange, invalidateBuilderDraftsCache, loadBuilderDrafts, loadBuilderExercises, loadBuilderExercisesDetached, loadBuilderNodePresets, refreshBuilderDraft } from "./builder-data.js";
import { renderCopyPlanModal } from "./builder-modals.js";
import { renderBuilder, renderBuilderAddFeedback, renderBuilderExerciseViewChange, renderBuilderFiltersChange, renderBuilderSectionItems, renderBuilderDiscardProgress, renderBuilderBatchSwitchProgress, renderBuilderDraftOpenProgress } from "./builder-view.js";
import { clearBuilderItemEdits, rememberBuilderItemEdit } from "./builder-item-edits.js";
import {
  handleCoachProfileAction,
  loadCoaches as loadCoachesAction,
  openCoachProfile as openCoachProfileAction,
  submitCoachContactForm as submitCoachContactFormAction,
  submitCoachProfileForm as submitCoachProfileFormAction,
} from "./coach-profile-actions.js";
import { renderCoachesHtml } from "./coach-profiles.js";
import { homeCalendarAccess, homeDashboardAccess } from "./coach-home-calendar.js";
import { coachHomeDayAthleteKeys, coachHomePickerRows, coachHomeWorkspaceLabel, renderCoachHomeHtml, renderCoachHomeAthleteRows, renderViewHomeHtml } from "./coach-home.js";
import { bindCoachHomeCarousels, captureCoachHomeView, handleCoachHomeAction, renderCoachHomeSection, restoreCoachHomeView } from "./coach-home-actions.js";
import { answerSaveFirst, builderEventMade, builderEventTargets, builderEventsResetForWorkspaceChange, checkBuilderEventsResult, chooseSessionEvent, chooseWholeDay, loadBuilderEvents, setBuilderEventsRender } from "./builder-events-row.js";
import { appHistoryEntryOf, appHistoryTopEntry, beginAppBack, clearAppHistoryEntries, endAppBack, popAppHistoryEntry, pushAppHistoryEntry, skipStaleAppBackEntry, takeAppBackEntry } from "./app-history.js";
import { athleteSwitcherScrollIntoView } from "./athlete-switcher.js";
import { mountWeeklyLayout, unmountWeeklyLayout, readWeeklyLayout } from "./weekly-layout.js";
import { chooseWeeklyGroup, noteNotInSession, renderWeeklyK6Html, switchWeeklyAthlete, toggleWeeklyStrip, weeklyBackToCalendar, weeklyFlowFromHome } from "./weekly-k6-actions.js";
import { slotPathFor, weeklyDayItems } from "./weekly-k6.js";
import { findExistingWeeklyPlan, openExistingWeeklyPlan, renderWeeklyExistingHtml } from "./weekly-open-existing.js";
import { captureCentralCalendarView, centralCalendarCanCreateEvents, centralCalendarEventRoster, centralCalendarLayout, centralCalendarMayBeLeft, centralCalendarRosterIndex, centralCalendarUncertainWrites, closeCentralCalendarPanel, handleCentralCalendarAction, handleCentralCalendarBeforeUnload, handleCentralCalendarInput, handleCentralCalendarKeydown, openCentralCalendarAt, openCentralCalendarCreateForBuilder, openCreateForm, restoreCentralCalendarPlace, restoreCentralCalendarView, setCentralCalendarBuilderReturn, submitCentralCalendarEventForm } from "./central-calendar-actions.js";
import { invalidateCentralCalendarCache, loadCentralCalendar as loadCentralCalendarData, resetCentralCalendarForWorkspaceChange } from "./central-calendar-data.js";
import { claimImportsReturn, clearGpsReview, importsReturnFor, setImportsReturn, setImportsReturnOutcome } from "./central-calendar-gps-review.js";
import { centralCalendarLongDate, renderCentralCalendarHtml } from "./central-calendar-view.js";
import { bindCentralCalendarGestures } from "./central-calendar-gestures.js";
import { bindCentralCalendarTimePicker } from "./central-calendar-time-picker.js";
import { athleteMatches, clearAthleteFilters, handleAthleteFilter } from "./athlete-list-tools.js";
import { handleWeeklyTemplateAction } from "./builder-weekly-template-actions.js";
import { handleWeeklyAssignAction, updateWeeklyAssignStartDate } from "./builder-weekly-assign-actions.js";
import { weeklyCopyPreviewText } from "./builder-weekly-assign-view.js";
import { handleSaveWeeksAction, updateSaveWeeksName } from "./builder-weekly-save-actions.js";
import { coachHomeViewRoster, invalidateCoachHomeCache, loadCoachHome as loadCoachHomeData, loadCoachHomeExtras, loadMoreCoachHomeExercises, resetCoachHomeForWorkspaceChange } from "./coach-home-data.js";
import { bindEventWeatherPanels, eventWeatherPanelHtml } from "./event-weather-panel.js";
import { mountWeatherHome, observeWeatherHome, updateWeatherActivities } from "./weather-home.js";
import { coachHomeSelectedDate } from "./coach-home-data.js";
import { renderAthleteHomeHtml, repaintAthleteHomeGps } from "./athlete-home.js";
import { athleteGpsLocked, athleteGpsRecovery, athleteGpsWeek, retryAthleteGpsSession, verifyAthleteGpsSession } from "./athlete-gps-data.js";
import { bindHomeWeekSwipe, homeWeek, moveHomeWeek, pauseHomeWeek, readHomeDay, refreshHomeWeek, resetHomeWeek } from "./athlete-home-week.js";
import { athleteHomeContextKey, invalidateAthleteHomeCache, loadAthleteHome as loadAthleteHomeData } from "./athlete-home-data.js";
import { loadAthleteHomeEvents, resetAthleteHomeEvents } from "./athlete-home-events-data.js";
import { handleAthleteHomeEventsAction } from "./athlete-home-events-actions.js";
import { athleteCalendarDayLabel, athleteCalendarPlace, athleteCalendarReturnFor, athleteCalendarState, claimAthleteCalendarReturn, discardAthleteCalendar, loadAthleteCalendar, refreshCalendarGps, resetAthleteCalendar, restoreAthleteCalendarPlace, setAthleteCalendarReturn } from "./athlete-calendar-data.js";
import { athleteCalendarAnswered, enterAthleteCalendar, handleAthleteCalendarAction, scrollAthleteCalendarToDay } from "./athlete-calendar-actions.js";
import { repaintAthleteCalendarGps, renderAthleteCalendarBackBarHtml, renderAthleteCalendarHtml } from "./athlete-calendar-view.js";
import { athleteQuestionsTick, loadAthleteQuestions, resetAthleteQuestions } from "./athlete-questions-data.js";
import { answerAthleteQuestion, athleteQuestionsBack, beginAthleteHomeLoad, closeAthleteQuestionsPrompt, setAthleteQuestionsPromptHandlers, handleAthleteQuestionsAction, handleAthleteQuestionsKeydown, maybeShowAthleteQuestionsPrompt, openCalendarQuestion } from "./athlete-questions-actions.js";
import { clearPendingIdentityLoads, importSettingsToggled, importsChooseToggled } from "./gpexe-import-data.js";
import { bindPeriodDrag } from "./gpexe-period-drag.js";
import { closeImportsOverlays, closePeriodSheet } from "./gpexe-period-data.js";
import { enterImportsOnDay, IMPORTS_PHONE_QUERY } from "./central-calendar-imports-entry.js";
import { trapPeriodSheetTab } from "./gpexe-period-drag.js";
import { closeFixFromKey } from "./gpexe-import-actions.js";
import { handleUndoReasonInput } from "./gpexe-undo-data.js";
import { handleTimezoneInput } from "./gpexe-timezone-data.js";
import { activityRosterDisclosureToggled, closeActivityRosterOverlay, rosterMayBeLeft } from "./activity-roster-actions.js";
import { resetActivityRoster } from "./activity-roster-data.js";
import { bindTrainingLoadAnalysisLayoutInteractions, closeTrainingLoadAnalysisOverlay, confirmLeaveTrainingLoad, discardTrainingLoadLeaveDrafts, handleTrainingLoadAction, handleTrainingLoadBeforeUnload, loadTrainingLoadSectionData, setHomeDashboardAthlete, setHomeDashboardOrganization, setTrainingLoadAnalysisEditorText, openExternalAssignmentFromNotification, openPlannedRpeFromNotification, openRpeChangeFormFromRow, openRpeFormOnDate, resetTrainingLoadForWorkspaceChange, setTrainingLoadAnalysisSearch, setTrainingLoadSection, syncDataAnalysisSharedWeek } from "./training-load-actions.js";
import { beginRpeOpening } from "./rpe-opening.js";
import { loadPlannedRpeSetting, loadTrainingLoadAthleteHomeWeek, loadTrainingLoadAthleteToday, loadTrainingLoadWeekly } from "./training-load-data.js";
import { renderTrainingLoadHomeCardHtml, renderTrainingLoadWeekButtonHtml, renderTrainingLoadAthleteOverlaysHtml, renderTrainingLoadCoachHtml } from "./training-load-view.js";
import "./training-load-analysis-echarts.js";
import { els } from "./dom.js";
import { statusState } from "./status-state.js";
import {
  handleExerciseDetailAction,
  handleExerciseLibraryAction,
  invalidateExercisesCache,
  keptExerciseItemIds,
  resetExercisesForWorkspaceChange,
  loadExercises,
  reloadExerciseLibrarySurface,
  showMoreExercises,
  submitExerciseTagForm as submitExerciseTagFormAction,
} from "./exercise-actions.js";
import {
  isExerciseItem,
  renderExerciseDetailHtml,
  renderExerciseListHtml,
  renderOrganizationSummaryHtml,
} from "./exercise-view.js";
import {
  renderExerciseLibraryHtml,
  syncExerciseFilterSearch,
} from "./exercise-library.js";
import { closeExerciseViewMenus, replaceExerciseThumbWithInitials } from "./exercise-view-modes.js";
import { startBuilderItemDrag } from "./builder-item-drag.js";
import { installBuilderBarTooltip } from "./builder-bar-tooltip.js";
import { dropBuilderLibraryDrag, endBuilderLibraryDrag, endStaleBuilderLibraryDrag, leaveBuilderLibraryDrag, overBuilderLibraryDrag, startBuilderLibraryDrag } from "./builder-library-drag.js";
import { dropVariableDrag, endVariableDrag, leaveVariableDrag, overVariableDrag, startVariableDrag } from "./data-config-drag.js";
import { dropBlocked, dropVariableOnCategory } from "./metric-classification-drag.js";
import { AUTOGROW_SELECTOR, autosizeTextarea } from "./textarea-autosize.js";
import { toggleClampedTitle } from "./title-clamp.js";
import { openExerciseCollections } from "./exercise-collections.js";
import {
  closeExerciseEditor,
  handleExerciseEditorAction,
  handleExerciseEditorChange,
  handleExerciseEditorInput,
  handleExerciseMediaBeforeUnload,
  openExerciseEditor,
  renderExerciseEditorHtml,
} from "./exercise-editor.js";
import {
  parseImageFallbacks,
} from "./media.js";
import { checkSessionName, flushSessionNames, hasSessionNameEdits, pruneSessionNames, requireValidSessionNames } from "./builder-session-name.js";
import { closeMedia, handleFullscreenChange, handleMediaAction } from "./media-modal.js";
import { startAppUpdateWatch } from "./app-update.js";
import { CALENDAR_SETTINGS_ICON_HOST, calendarSettingsMayBeLeft, handleCalendarMapImage, handleCalendarSettingsAction, handleCalendarSettingsBeforeUnload, handleCalendarSettingsInput, submitCalendarSettingsForm } from "./calendar-settings-actions.js";
import { calendarSettingsNeedLoad, enterCalendarSettingsSection, loadCalendarSettings, resetCalendarSettingsForWorkspaceChange } from "./calendar-settings-data.js";
import { renderCalendarSettingsPanelHtml } from "./calendar-settings-view.js";
import { syncCalendarDefaults } from "./calendar-defaults.js";
import { handleRolesAction, handleRolesBeforeUnload, handleRolesInput, rolesMayBeLeft, submitRolesForm } from "./roles-actions.js";
import { leaveClubLicence, syncClubLicence } from "./club-licence-actions.js";
import { leaveRolesLayers, syncRolesLayers } from "./roles-layers-actions.js";
import { resetClubLicence } from "./club-licence-data.js";
import { enterRolesSection, loadRoles, markRolesUsersStale, loadWho, resetRolesForWorkspaceChange, rolesContext, rolesNeedLoad, rolesUsersAvailable, whoNeedsLoad } from "./roles-data.js";
import { renderRolesAssignHtml, renderRolesPanelHtml, renderRolesWhoHtml } from "./roles-view.js";
import { installThumbnailResolver, retryExpiredMediaImage } from "./media-playback.js";
import {
  closeMessagesIfOutside,
  handleMessageAction,
  handleMessagesBack,
  handleMessagesPanelInput,
  openMessageConversation,
  renderMessages,
  resetMessagesState,
  submitMessageForm,
} from "./messages.js";
import {
  ensureTemplateScopeIsVisible,
  renderLibraryNav,
  renderMobileNavState,
  filterSettingsSections,
  syncSettingsNavigation,
  renderRailState,
  templateScopeMeta,
  visibleTemplateScopes,
} from "./navigation.js";
import {
  closeAthleteAccountModal,
  closeAthleteInviteModal,
  closeManageAccountModal,
  handleOrganizationAction,
  handleOrganizationFilterInput,
  changeNewAccountScope,
  restoreNewAccountScope,
  handleOrganizationSelectChange,
  syncGrantBlockButton,
  syncOrganizationAccessGroupMaster,
  submitAthleteAccountEmailChangeForm,
  submitOrganizationAccessForm,
  submitOrganizationForm as submitOrganizationFormAction,
} from "./organization-actions.js";
import {
  normalizeOrganizationSelection,
  canGiveRoleFromAccount,
  renderOrganizationPanelHtml,
  renderOrganizationUserSelectionBar,
  USER_DIRECTORY_FILTER,
  visibleOrganizationUsers,
} from "./organization-view.js";
import {
  closeTaxonomyDialog,
  handleTaxonomyAction,
  loadTaxonomyData,
  openTaxonomyDialog,
  submitTaxonomyForm,
} from "./taxonomy-actions.js";
import { loadPositions, resetPositions } from "./positions-data.js";
import { handlePositionAction, submitPositionForm } from "./positions-actions.js";
import {
  closeNotificationsIfOutside,
  closeProgramPushAlerts,
  handleNotificationAction,
  notificationActionGuard,
  loadNotifications,
  onPlannedRpeChange,
  offerPhoneOnboarding,
  renderHomeInstallReminder,
  openProgramPushNotice,
  renderNotifications,
  resetProgramPushSession,
} from "./notifications.js";
import { renderPlanMoreMenu } from "./plan-actions-view.js";
import {
  btaNodes as buildBtaNodes,
  categoryOrSectionNodes as buildCategoryOrSectionNodes,
  createNode,
  dayGroupNodesFromItems as buildDayGroupNodesFromItems,
  groupNodes as buildGroupNodes,
  nextNodes as buildNextNodes,
  sectionOrExerciseNodes as buildSectionOrExerciseNodes,
  sessionNodes as buildSessionNodes,
  structureNodes as buildStructureNodes,
} from "./program-structure.js";
import {
  applyTemplateAccessScope,
  applyTemplateClientFilters,
  renderProgramInfoModal,
  templateFilterOptionMatches,
  templateFilterSuggestions,
} from "./program-library.js";
import {
  athleteLibraryFilters,
  renderTemplateDetailHtml,
  renderTemplateFiltersViewHtml,
  renderTemplateLibraryPageHtml,
  renderTemplateLibraryResultsOnlyHtml,
  renderTemplatePreviewModalViewHtml,
  renderTemplateToolbarHtml,
} from "./program-library-view.js";
import {
  captureMetadataFormDraft,
  capturePreviewScroll,
  handleTemplateMetadataKeydown,
  restoreMetadataFormDraft,
  restorePreviewScroll,
  scheduleProgramCoverPreview,
  showProgramCoverPreviewError,
  syncTemplateMetadataForm,
} from "./program-preview.js";
import {
  handleTemplateLibraryAction,
  openTemplatePreviewFromCoachProgram,
  submitProgramTagForm as submitProgramTagFormAction,
  submitTemplateMetadataForm as submitTemplateMetadataFormAction,
  submitTemplateReviewForm as submitTemplateReviewFormAction,
} from "./program-library-actions.js";
import {
  loadTemplates as loadTemplatesData,
  loadTemplateOptionsInBackground as loadTemplateOptionsInBackgroundData,
} from "./program-library-data.js";
import {
  renderNodeDetailHtml,
  renderNodeButtonHtml,
  renderProgramDayCardHtml,
  renderProgramNodeOverlayHtml,
  renderProgramRootHtml,
  renderProgramToolbarHtml,
  renderWeeklyRootHtml,
  scrollWeekToDay,
  renderWeekCalendarDayHtml,
} from "./program-view.js";
import {
  emptyBuilderState,
  emptyTemplateFilters,
  emptyTemplatePreview,
  emptyTaxonomyState,
  state,
} from "./state.js";
import {
  addDaysIso,
  clean,
  countLabel,
  debounce,
  escapeAttr,
  escapeHtml,
  formatDate,
  localDateIso,
  monthStartIso,
  weekMondayIso,
} from "./utils.js";
import {
  buildWeeklyCalendarMonth,
  clampMonth,
  flattenDayGroups,
  groupItems,
  selectedWeeklyDay,
  weekIndexForDate,
  weeklyCalendarDayMap,
  weeklyCalendarMonthRange,
} from "./weekly-plan.js";
import { handleWeeklyAction } from "./weekly-actions.js";
import { loadWeekly as loadWeeklyData } from "./weekly-data.js";
import { invalidateProgramsCache, loadPrograms as loadProgramsData } from "./programs-data.js";
import { renderUserControls } from "./user-controls.js";
import { startInboxRefresh } from "./inbox-refresh.js";
import { startRealtimeInbox, stopRealtimeInbox } from "./realtime.js";
import { closeWorkspaceSwitcherIfOutside, handleWorkspaceAction, renderWorkspaceSwitcher } from "./workspace-actions.js";
import { buildContextKey, clearAllViewCache, dedupeRequest, getCacheRevision, invalidateCacheEntry, loadCachedView, setCacheData, setCacheError } from "./view-cache.js";
import { createContentSwipe } from "./content-swipe.js";
import { installExerciseHeaderReveal } from "./exercise-header-reveal.js";
import { markCurrentTab, revealActiveTab } from "./om-tabs.js";

let inboxRefresh = null;
// The plan "Open that draft" opens after a refused weekly create (weekly-open-existing.js); never read from the DOM.
let weeklyExistingPlan = null;
// The Exercise Library's top bar and search row brought back by a pull up
// (exercise-header-reveal.js); kept in step with the screen by renderTabs().
let exerciseHeaderReveal = null;
let coachHomeRows = [];
let coachHomePicker = { mode: "", query: "" };
let workspaceRosterGeneration = 0;
let reportEntryGeneration = 0;
let libraryNavigationGeneration = 0;
// True until a roster has been read for the current workspace (the first load, a workspace
// switch in flight, a failed read): the athlete list then stays blank and never says
// "No athletes here" about a roster it has not seen.
let athleteRosterPending = true;

init();

async function init() {
  // B3: a long press on a Builder bar icon shows its tooltip and does not run it (a window capture listener, so it
  // stops the click before the app's own listeners, whichever is installed first).
  installBuilderBarTooltip();
  bindEvents();
  // From here the menu button has its own listener; earlier taps were counted by index.html / athlete.html and
  // are replayed below, once the signed-in shell is shown (never into a sign-in or invite screen).
  window.__omMenuBound = true;
  // Option A (A2): a signed-in browser reports its own errors, in a closed shape and without any text of them.
  installAppErrorCapture({ getUser: () => state.currentUser, getScreen: () => state.activeTab });
  state.railExpanded = window.matchMedia("(min-width: 900px)").matches;
  state.exerciseLayout = window.matchMedia("(max-width: 760px)").matches ? "vertical" : "horizontal";
  renderRailState();
  // A newer deploy than the one this page runs: a notice at the top with
  // Refresh and Later (the app installed on an iPhone keeps an old version
  // until iOS restarts it). Never refreshes by itself; an unsaved Training
  // Load draft (a dashboard layout, Advanced settings) is asked about first.
  startAppUpdateWatch({ mayLeave: () => confirmLeaveTrainingLoad(null, { discard: false }) && centralCalendarMayBeLeft() && calendarSettingsMayBeLeft() && rolesMayBeLeft() });
  if (window.location.pathname === "/invite") {
    await renderInviteAcceptAction({ renderUserControls, setStatus });
    return;
  }
  if (window.location.pathname === "/join") {
    await renderJoinPageAction({ renderUserControls, setStatus });
    return;
  }
  if (window.location.pathname === "/verify-email") {
    await renderVerifyEmailPageAction({ renderUserControls, setStatus });
    return;
  }
  if (window.location.pathname === "/forgot-password") {
    await renderForgotPasswordAction({ renderUserControls, setStatus });
    return;
  }
  if (window.location.pathname === "/reset-password") {
    await renderResetPasswordAction({ renderUserControls, setStatus });
    return;
  }
  if (window.location.pathname === "/confirm-email-change") {
    await renderConfirmEmailChangeAction({ renderUserControls, setStatus });
    return;
  }
  if (window.location.pathname.startsWith("/tests/check-in/")) {
    await renderCheckInPageAction({ renderUserControls, setStatus });
    return;
  }
  await loadSession();
  if (!state.currentUser) {
    renderLoginAction({ renderUserControls, setStatus });
    return;
  }
  renderUserControls();
  renderNotifications();
  renderMessages();
  if (state.currentUser.activeWorkspace?.type === "athlete" && !document.body.classList.contains("athlete-mode")) {
    window.location.replace("/athlete" + window.location.search);
    return;
  }
  // The signed-in shell: a menu tap made before app.js was bound opens the menu now (an even count leaves it closed).
  if ((window.__omEarlyMenuTaps || 0) % 2 === 1) toggleMobileNav();
  window.__omEarlyMenuTaps = 0;
  applyDefaultInitialTab();
  ensureBackGuard();
  startInboxPolling();
  // Phase 4 correction: reported at authenticated app bootstrap, not only
  // when the athlete happens to manually open the Tests tab - the nav
  // badge fetch right below already calls GET /athlete/today, which can
  // itself trigger materialization server-side, so the timezone report
  // must complete first (see tests-data.js's reportDeviceTimezone for the
  // full race-condition reasoning). No-ops instantly for a coach session.
  await reportDeviceTimezone();
  void loadTestsPendingCount().then(renderTestsBadge);
  startRealtimeInbox((connected) => {
    state.realtimeOffline = !connected;
    renderConnectionIndicator();
  }, refreshExerciseLibraryAccess, () => inboxRefresh?.realtimeSignal());
  const noticeId = new URLSearchParams(window.location.search).get("notification");
  if (!noticeId) void offerPhoneOnboarding();
  await loadAthletes();
  if (noticeId && /^[0-9a-f-]{36}$/i.test(noticeId)) await openProgramPushNotice(noticeId);
}

// Called both from init()'s bootstrap path (a page load/reload with an
// already-active session) and from the login-form submit handler in
// handleGlobalSubmit (a fresh sign-in while already on /athlete, where
// document.body already carries athlete-mode and so never takes the
// window.location.replace("/athlete") branch that would otherwise force a
// full reload through init() again) - both are real ways an athlete session
// can begin, and each needs this decided exactly once, the same way.
// state.activeTab is always fresh off state.js's own default ("weekly") the
// first time either path runs it - it is never restored from a previous
// session - so this only ever changes it once per sign-in.
function applyDefaultInitialTab() {
  if (isAthleteMode()) {
    // Athlete Home is the athlete shell's own landing screen - Weekly plan
    // remains a separate, explicitly-chosen tab (see the sidebar's own
    // data-athlete-tab="calendar" button), so a sign-in must never land an
    // athlete session on "weekly" the way it used to before this tab
    // existed.
    if (state.activeTab === "coach-home" || state.activeTab === "weekly") state.activeTab = "athlete-home";
  } else if (state.activeTab === "weekly" && !state.selectedAthleteId) {
    state.activeTab = "coach-home";
  }
}

// A menu library item (Coaches, Builder, Program Library and its sections,
// Exercise Library, Tests, Training load, Settings, Account), from the menu
// itself or from a Home card that opens the same place. Resolves once the
// tab has loaded; false when the coach chose to stay (an unsaved Training
// Load draft).
function openLibraryTab({ libraryTab, templateScope, programLibrarySection, organizationSection } = {}) {
  if (!confirmLeaveTrainingLoad(libraryTab)) return Promise.resolve(false);
  libraryNavigationGeneration += 1;
  if (state.activeTab !== libraryTab) pushAppHistory();
  state.activeTab = libraryTab;
  if (templateScope) {
    state.programLibrarySection = "programs";
    state.templateScope = templateScope;
    if (state.templateScope !== "my_programs") state.templateFilters.lifecycle = "all";
    ensureTemplateScopeIsVisible();
  }
  if (programLibrarySection) state.programLibrarySection = programLibrarySection;
  if (organizationSection) {
    state.organization.section = organizationSection;
    state.organization.addFormOpen = false;
  }
  state.selectedProgramId = null;
  state.selectedTemplateId = null;
  state.navStack = [];
  state.athletesExpanded = false;
  state.weekSelectorOpen = false;
  state.openWeekCalendarOnLoad = false;
  collapseRailAfterNav();
  renderAthleteListState();
  renderTabs();
  renderLibraryNav();
  return Promise.resolve(loadActiveTab()).then(() => true);
}

function bindEvents() {
  els.athleteSearch?.addEventListener("input", renderAthleteList);
  els.athletesToggle?.addEventListener("click", toggleAthletesList);
  els.railToggle?.addEventListener("click", toggleRail);
  els.mobileNavToggle?.addEventListener("click", toggleMobileNav);
  els.mobileNavBackdrop?.addEventListener("click", closeMobileNav);
  // The central calendar's event form (K2a-2) is asked before the logout
  // request, never after it: a "No" keeps the session and the form.
  els.signOut?.addEventListener("click", () => {
    if (centralCalendarMayBeLeft({ final: "sign-out" }) && calendarSettingsMayBeLeft({ final: "sign-out" }) && rolesMayBeLeft({ final: "sign-out" })) void signOut();
  });
  els.calendarToggle?.addEventListener("click", openCentralCalendarFromRail);
  // The central calendar draws itself again when a layout breakpoint is
  // crossed (a phone's day strip against a week's columns, the time grid
  // and the side panel of a wide screen) - central-calendar-actions.js's
  // centralCalendarLayout reads the same two queries.
  for (const query of ["(max-width: 760px)", "(max-width: 1023px)"]) {
    window.matchMedia?.(query)?.addEventListener?.("change", () => renderCentralCalendar());
  }
  els.tabs.forEach((tab) => {
    tab.addEventListener("click", (event) => {
      // Dashboards UX H2: an unsaved Dashboards layout asks before leaving
      // Training Load. Declined: stop here - and stop the same click from
      // reaching handleGlobalClick's own [data-tab] branch as well.
      if (!confirmLeaveTrainingLoad(tab.dataset.tab)) {
        event.stopPropagation();
        return;
      }
      if (state.activeTab !== tab.dataset.tab) pushAppHistory();
      state.activeTab = tab.dataset.tab;
      state.selectedProgramId = null;
      state.selectedTemplateId = null;
      state.navStack = [];
      if (state.activeTab === "weekly") state.openWeekCalendarOnLoad = true;
      collapseRailAfterNav();
      renderTabs();
      renderLibraryNav();
      detached(loadActiveTab(), "open-tab");
    });
  });
  els.libraryTabs.forEach((button) => {
    button.addEventListener("click", () => { detached(openLibraryTab(button.dataset), "open-tab"); });
  });
  els.athleteTabs.forEach((button) => {
    button.addEventListener("click", () => {
      const targetTab = button.dataset.athleteTab || "weekly";
      if (!confirmLeaveTrainingLoad(targetTab === "calendar" ? "weekly" : targetTab)) return;
      if (state.activeTab !== targetTab) pushAppHistory();
      state.selectedProgramId = null;
      state.selectedTemplateId = null;
      state.navStack = [];
      state.weekSelectorOpen = false;
      // hotfix/athlete-mobile-navigation: was targetTab === "calendar" -
      // same bug as athlete-home-quick-tab, see athlete-mobile-navigation.test.mjs.
      state.openWeekCalendarOnLoad = false;
      state.activeTab = targetTab === "calendar" ? "weekly" : targetTab;
      collapseRailAfterNav();
      renderTabs();
      renderLibraryNav();
      detached(loadActiveTab(), "open-tab");
    });
  });

  observeWeatherHome(els.content);
  bindEventWeatherPanels(els.content, () => state.currentUser?.id);
  els.content.addEventListener("click", guardHandler(handleContentClick));
  // Builder section editor on phones: a name cut to two lines unfolds on tap.
  els.content.addEventListener("click", (event) => { toggleClampedTitle(event.target); });
  // A click anywhere on the page folds an open exercise card "⋯" menu. iOS
  // Safari sends no click to the document for a tap on a non-interactive
  // area, so a press outside every menu folds them too (never one inside a
  // menu: folding it on press would hide the item before its click lands);
  // Escape folds them all (the Escape handler below).
  document.addEventListener("click", (event) => closeExerciseViewMenus(event.target, els.content));
  document.addEventListener("pointerdown", (event) => {
    if (!event.target?.closest?.(".exercise-view-menu")) closeExerciseViewMenus(event.target, els.content);
  });
  els.toolbar.addEventListener("click", (event) => {
    const action = event.target.closest("[data-action]");
    if (!action?.dataset.action?.startsWith("builder-")) return;
    void handleBuilderAction(action).catch(renderBuilderError);
  });
  els.content.addEventListener("submit", guardHandler(handleContentSubmit));
  installInstructionTools(document);
  els.content.addEventListener("input", handleContentInput);
  els.content.addEventListener("keydown", handleBuilderSearchKeydown);
  els.content.addEventListener("keydown", handleSessionNameKeydown);
  els.content.addEventListener("keydown", handleTemplateMetadataKeydown);
  // Central calendar (K2a-2): Enter in the event form's athlete search never submits it.
  els.content.addEventListener("keydown", (event) => handleCentralCalendarKeydown(event, { render: renderCentralCalendar }));
  // Text fields that grow with their text (textarea-autosize.js), wherever
  // they are rendered (the content area and the Builder's modals).
  document.addEventListener("input", (event) => {
    if (event.target.matches?.(AUTOGROW_SELECTOR)) autosizeTextarea(event.target);
  });
  els.content.addEventListener("change", guardHandler(handleContentChange));
  // K2c-3: a session's Event: [▾] and the day's Whole day.
  els.content.addEventListener("change", (event) => void handleBuilderEventsChange(event.target));
  // Data configuration -> Variables: a select or a level box also reports its
  // choice through "change", for a browser that fires no "input" for it.
  els.content.addEventListener("change", (event) => handleVariablesInput(event.target, { render: renderActiveTrainingLoadSurface }));
  // Data configuration -> Source fields: the operator select (and the comparison's team) report through "change" too.
  els.content.addEventListener("change", (event) => handleSourceFieldsInput(event.target, { render: renderActiveTrainingLoadSurface }));
  // Central calendar (K2a-2): the event form's select, dates and boxes too.
  els.content.addEventListener("change", (event) => handleCentralCalendarInput(event.target, { render: renderCentralCalendar }));
  // Settings -> Calendar (K2b-1c): a choice in its form (a select, a colour, a box).
  els.content.addEventListener("change", (event) => handleCalendarSettingsInput(event.target, { render: renderCalendarSettingsSurface }));
  // Settings -> Roles and the role assignment in Users (roles plan R3): a choice in their forms.
  els.content.addEventListener("change", (event) => handleRolesInput(event.target, { render: renderRolesSurface, renderUsers: renderRolesUsersSurface }, "change"));
  // Data configuration -> Mappings: a checkbox, a radio or a select reports its choice through "change".
  els.content.addEventListener("change", (event) => { if (event.target?.matches?.("select, input[type=checkbox], input[type=radio]")) handleMappingsInput(event.target, { render: renderActiveTrainingLoadSurface }); });
  // Imports (phase 4b): the sessions calendar is a <details>; the browser
  // opens and folds it itself, and its own "toggle" event (it does not
  // bubble, hence the capture) keeps that state for the next repaint. A
  // click handler would race the browser's toggle.
  els.content.addEventListener("toggle", (event) => {
    const panel = event.target;
    if (panel?.dataset?.rosterDisclosure) {
      activityRosterDisclosureToggled(panel);
      return;
    }
    // I3: Source fields' team thresholds fold keeps its open state across repaints.
    if (panel?.classList?.contains("source-fields-inventory-thresholds")) {
      sourceFieldsThresholdsToggled(panel.open);
      return;
    }
    // The board's "Not available yet" group keeps its open state across repaints.
    if (panel?.classList?.contains("mb-parked")) {
      metricBoardParkedToggled(panel.open);
      return;
    }
    const settings = panel?.classList?.contains("imports-settings");
    const choose = panel?.classList?.contains("imports-choose");
    if (!settings && !choose) return;
    // Inserting an open <details> fires "toggle" too: only a change from
    // what was rendered is the coach's own choice.
    if (panel.open === (panel.dataset.renderedOpen === "1")) return;
    // IMP1: "Choose sessions" shows the checkboxes on the Ready rows, so it repaints; nothing is sent.
    if (choose) {
      importsChooseToggled(panel.open);
      renderTrainingLoad();
      // The repaint drew a new fold: the keyboard keeps its place on it.
      els.content.querySelector(".imports-choose > summary")?.focus({ preventScroll: true });
      return;
    }
    importSettingsToggled(panel.open);
  }, true);
  // hotfix/mobile-messages-test-regression: #messagePanel lives in the
  // topbar's <header>, not inside #content, so the search input's `input`
  // events can never reach the listener above - a separate, equally
  // one-time delegated listener directly on the persistent #messagePanel
  // node. Attached once here (bindEvents runs once at startup), never
  // per-render - see handleMessagesPanelInput's own comment in messages.js.
  els.messagePanel?.addEventListener("input", handleMessagesPanelInput);
  els.content.addEventListener("focusin", handleContentFocusIn);
  const contentSwipe = createContentSwipe({ content: els.content, onSwipe: handleHorizontalSwipe, isMediaOpen: () => !els.mediaModal?.hidden });
  els.content.addEventListener("touchstart", contentSwipe.start, { passive: true });
  els.content.addEventListener("touchend", contentSwipe.end, { passive: true });
  bindHomeWeekSwipe(els.content);
  exerciseHeaderReveal = installExerciseHeaderReveal({
    isActive: () => (state.activeTab === "exercises" && !isAthleteMode())
      || (state.activeTab === "central-calendar" && centralCalendarLayout() === "phone"),
    includeToolbar: () => state.activeTab === "exercises",
  });
  // Specific-dates calendar click-and-drag (Phase 2.5): Pointer Events, not
  // separate mouse/touch listeners - one code path drives mouse AND touch
  // drags identically (see handleContentPointerMove's own comment for why
  // mouseover-style delegation can't work for touch). pointerdown starts a
  // drag on a day cell, pointermove (on `document`, gated to only look up a
  // day cell while a drag is actually in progress) extends it while the
  // pointer is held down, and pointerup/pointercancel - both on `document`,
  // not #content, since the pointer can be released/cancelled anywhere -
  // always end it. See tests-actions.js's start/extend/endTestsCalendarDrag.
  els.content.addEventListener("pointerdown", handleContentPointerDown);
  // Imports P4: a mouse or pen drag across the period chooser's days (two taps do the same).
  bindPeriodDrag(els.content, () => renderActiveTrainingLoadSurface());
  observeImportReviews({ state, api, render: renderTrainingLoad });
  // Imports P4: the period sheet is a phone's; a wider layout (a turned tablet) closes it, so its dialog role and the
  // Escape / Back step never outlive it.
  window.matchMedia?.("(max-width: 760px)")?.addEventListener?.("change", (event) => {
    if (!event.matches && closeImportsOverlays(state.trainingLoad?.gpexe) && state.activeTab === "training-load") renderTrainingLoad();
  });
  // Data configuration's Categories screen on a computer: drag a variable onto
  // a category (PR-2). Each handler leaves alone a drag that is not its own.
  els.content.addEventListener("dragstart", (event) => { startVariableDrag(event, { isBlocked: dropBlocked }); });
  els.content.addEventListener("dragover", overVariableDrag);
  els.content.addEventListener("dragleave", leaveVariableDrag);
  els.content.addEventListener("drop", (event) => {
    dropVariableDrag(event, {
      onDrop: (variableId, categoryId) => { void dropVariableOnCategory(variableId, categoryId, { render: renderActiveTrainingLoadSurface }); },
    });
  });
  els.content.addEventListener("dragend", endVariableDrag);
  // Data configuration's board on a computer: drag a GPEXE column onto a variable (J18). Its own drag type.
  els.content.addEventListener("dragstart", (event) => { startSourceFieldDrag(event, { isBlocked: () => Boolean(state.trainingLoad.board?.write) }); });
  els.content.addEventListener("dragover", overSourceFieldDrag);
  els.content.addEventListener("dragleave", leaveSourceFieldDrag);
  els.content.addEventListener("drop", (event) => {
    dropSourceFieldDrag(event, { onDrop: (fieldId, variableId) => { void dropFieldOnVariable(fieldId, variableId, { render: renderActiveTrainingLoadSurface }); } });
  });
  els.content.addEventListener("dragend", endSourceFieldDrag);
  // The board's panel: its tick and its Required box report through "change".
  els.content.addEventListener("change", (event) => { if (event.target?.matches?.("[data-mb-tick], [data-mb-required]")) handleBoardInput(event.target, { render: renderActiveTrainingLoadSurface }); });
  // Builder section on a computer: drag a library exercise onto the Added list.
  els.content.addEventListener("dragstart", (event) => { startBuilderLibraryDrag(event, { isBlocked: builderLibraryDropBlocked }); });
  els.content.addEventListener("dragover", overBuilderLibraryDrag);
  els.content.addEventListener("dragleave", leaveBuilderLibraryDrag);
  els.content.addEventListener("drop", (event) => {
    dropBuilderLibraryDrag(event, {
      onDrop: (exerciseId, index) => {
        void dropBuilderLibraryExercise(exerciseId, index, { renderBuilder, renderBuilderSectionItems, renderBuilderAddFeedback, refreshBuilderDraft }).catch(renderBuilderError);
      },
    });
  });
  els.content.addEventListener("dragend", endBuilderLibraryDrag);
  document.addEventListener("pointermove", endStaleBuilderLibraryDrag, { passive: true });
  document.addEventListener("pointermove", handleContentPointerMove);
  document.addEventListener("touchstart", (event) => {
    const normalized = normalizeTouchPointerEvent(event);
    if (normalized) handleContentPointerDown(normalized);
  }, { passive: false, capture: true });
  document.addEventListener("touchmove", (event) => {
    const normalized = normalizeTouchPointerEvent(event);
    if (normalized) handleContentPointerMove(normalized);
  }, { passive: false, capture: true });
  // Item 2 (Daily auto-close): endTestsCalendarDrag() returns true exactly
  // when it just auto-closed the calendar on a genuinely completed range -
  // that's a structural show/hide the lightweight patchTestsCalendarDom()
  // can't express, so only THAT case gets a full renderTests().
  document.addEventListener("pointerup", () => { if (endTestsCalendarDrag()) renderTests(); });
  document.addEventListener("pointercancel", () => { if (endTestsCalendarDrag()) renderTests(); });
  document.addEventListener("touchend", () => { if (endTestsCalendarDrag()) renderTests(); }, { passive: true, capture: true });
  document.addEventListener("touchcancel", () => { if (endTestsCalendarDrag()) renderTests(); }, { passive: true, capture: true });
  document.addEventListener("click", guardHandler(handleGlobalClick));
  document.addEventListener("submit", guardHandler(handleGlobalSubmit));
  document.addEventListener("load", handleCalendarMapImage, true);
  document.addEventListener("error", handleImageError, true);
  // R2 pictures (FE-1): whatever renders one, its short-lived address is
  // asked for in a batch on the next frame - see media-playback.js.
  installThumbnailResolver(document.body);
  // K2b-2a-3: the questions' prompt first - Escape is its Later, Tab stays inside it.
  document.addEventListener("keydown", handleAthleteQuestionsKeys);
  setAthleteQuestionsPromptHandlers(athleteQuestionHandlers);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (closeTaxonomyDialog(els.content, renderOrganizationPanel) !== null) {
      event.preventDefault();
      return;
    }
    if (!els.mediaModal?.hidden) { closeMedia(); return; }
    if (state.activeTab === "templates" && state.templatePreview?.weeklyAssign?.open) {
      event.preventDefault();
      void handleBuilderAction({ dataset: { action: "builder-tw-assign-close" } });
      return;
    }
    // Same chain as handleAppBack(): the viewer, then handleMessagesBack().
    if (handleMessagesBack()) return;
    if (closeTopExerciseLayer(event)) return;
    // No unsaved-changes state exists inside the Specific Program overlay
    // today (it's a read-only detail view), so Escape can always close it.
    closeSpecificProgramOverlay();
    if (state.athleteExitConfirmOpen) closeAthleteExitConfirm();
    if (state.mobileNavOpen) closeMobileNav();
    // Central calendar (K1b): Escape closes the open item panel.
    if (closeCentralCalendarPanel(renderCentralCalendar)) return;
    // K2c-3: the Builder's "This plan isn't saved yet" closes as its Cancel (never while it saves).
    if (state.activeTab === "builder" && !state.workspaceSwitcher.open && state.builder.events?.ask && !state.builder.events.ask.busy) {
      state.builder.events.ask = null;
      renderBuilder();
      return;
    }
    // Imports P4: the phone's period sheet closes, and the focus goes back to "Find new sessions" (P5: the help closes
    // first, and the focus goes back to "How importing works").
    const importsHelp = Boolean(state.trainingLoad?.gpexe?.helpOpen);
    // Fix flow: the step sheet closes like its × (it asks first while a change is on its way).
    if (state.activeTab === "training-load" && state.trainingLoad.section === "imports" && closeFixFromKey(renderTrainingLoad)) return;
    if (state.activeTab === "training-load" && state.trainingLoad.section === "imports" && closePeriodSheet(state.trainingLoad?.gpexe)) {
      renderTrainingLoad();
      document.querySelector(importsHelp ? ".imports-help-open" : ".imports-find-phone")?.focus?.({ preventScroll: true });
      return;
    }
    closeMedia();
    closeExerciseViewMenus(null, els.content);
    if (state.organizationUserManage.open) closeManageAccountModal(renderOrganizationPanel);
    if (state.organizationInvite.open) closeAthleteInviteModal(renderOrganizationPanel);
    if (state.athleteAccountManage.open) closeAthleteAccountModal(renderOrganizationPanel);
    if (state.workspaceSwitcher.open) {
      state.workspaceSwitcher.open = false;
      renderWorkspaceSwitcher();
    }
    // The shared icon picker closes without choosing; the focus goes back
    // to the button that opened it.
    if (state.iconPicker) {
      const closed = closeIconPicker();
      if (closed?.host === "metric-variables" && state.activeTab === "training-load") renderTrainingLoad();
      if (closed?.host === CALENDAR_SETTINGS_ICON_HOST) renderCalendarSettingsSurface();
      if (closed?.returnFocus) document.querySelector(closed.returnFocus)?.focus?.();
      return;
    }
    // Dashboards UX H1: picker/menus, the dashboard dialog and the metric
    // panel close on Escape (topmost first - see closeTrainingLoadAnalysisOverlay).
    if (state.activeTab === "training-load" && state.trainingLoad.section === "analysis" && closeTrainingLoadAnalysisOverlay()) {
      renderTrainingLoad();
    }
    // Phase 5a3b: the roster's reason list / sheet and its inline
    // confirmation close on Escape (never while a save is in flight).
    if (state.activeTab === "training-load" && closeActivityRosterOverlay()) {
      renderTrainingLoad();
    }
    // J18: the board's sheet, panel or review closes on Escape (never while a save is in flight).
    if (state.activeTab === "training-load" && state.trainingLoad.section === "board") closeBoardOverlay(renderActiveTrainingLoadSurface);
  });
  document.addEventListener("fullscreenchange", handleFullscreenChange);
  document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
  // The open icon picker is modal: Tab stays inside it.
  document.addEventListener("keydown", (event) => { trapIconPickerTab(event); });
  // Imports P4: the open period sheet is modal too.
  document.addEventListener("keydown", (event) => { trapPeriodSheetTab(event); });
  window.addEventListener("popstate", handleBrowserBack);
  document.addEventListener("visibilitychange", () => detached(refreshAthleteGpsOnReturn(document.hidden), "athlete-gps-return"));
  window.addEventListener("pagehide", () => detached(refreshAthleteGpsOnReturn(true), "athlete-gps-hide"));
  window.addEventListener("pageshow", event => {
    if (event.persisted) detached(refreshAthleteGpsOnReturn(document.hidden), "athlete-gps-return");
  });
  // Imports (phase 4b): a running batch import or an unconfirmed outcome
  // asks (the browser's own dialog) before a reload or close.
  window.addEventListener("beforeunload", handleTrainingLoadBeforeUnload);
  // Settings -> Source connections (F3c3): a Connect / Test / bind / Unbind
  // in flight, or an unconfirmed outcome, asks the same way.
  window.addEventListener("beforeunload", handleSourceConnectionsBeforeUnload);
  // Exercise media (FE-2): an upload in flight asks the same way.
  window.addEventListener("beforeunload", (event) => handleExerciseMediaBeforeUnload(event, state));
  // Import from Google Drive: files on their way ask the same way.
  window.addEventListener("beforeunload", handleDriveImportBeforeUnload);
  // Central calendar (K2a-2): an event save in flight, not confirmed or not made.
  window.addEventListener("beforeunload", handleCentralCalendarBeforeUnload);
  // Settings -> Calendar (K2b-1c): a setting being saved, not confirmed or not saved.
  window.addEventListener("beforeunload", handleCalendarSettingsBeforeUnload);
  window.addEventListener("beforeunload", handleRolesBeforeUnload);
  // Import from Google Drive: an opened <details> of its card survives the
  // repaints of a running import (toggle does not bubble: caught on the way
  // down), and a repaint of its card waits while a pointer is down, then
  // comes right after.
  document.addEventListener("toggle", handleDriveImportToggle, true);
  document.addEventListener("pointerdown", handleDriveImportPointer, true);
  document.addEventListener("pointerup", handleDriveImportPointer, true);
  document.addEventListener("pointercancel", handleDriveImportPointer, true);
}

async function loadSession() {
  const data = await api("/api/auth/me");
  state.currentUser = data.user || null;
}

async function handleContentSubmit(event) {
  if (state.workspaceConflict || state.workspaceSwitcher.pending) { event.preventDefault(); return; }
  // Dashboards UX H1: the "New dashboard"/"Rename" dialog is a real <form>
  // so Enter submits it - routed to the same training-load-* handler as a
  // click would be, never a page navigation.
  // The form deliberately carries no data-action (handleContentClick would
  // otherwise submit it on any click inside) - the submit action is
  // synthesized here, with querySelector so the handler can read the live
  // inputs off the form.
  const trainingLoadForm = event.target.closest("form[data-tl-analysis-form]");
  if (trainingLoadForm) {
    event.preventDefault();
    await handleTrainingLoadAction({
      dataset: { action: `training-load-analysis-${trainingLoadForm.dataset.tlAnalysisForm}-form-submit` },
      querySelector: (selector) => trainingLoadForm.querySelector(selector),
    }, { renderTrainingLoad: renderActiveTrainingLoadSurface, openWeeklyPlanForAthleteOnDate, openAthleteEditor });
    return;
  }

  // Training Load -> Data configuration -> Variables: create a variable or a
  // new version of one.
  const variablesForm = event.target.closest("[data-metric-variables-form]");
  if (variablesForm) {
    event.preventDefault();
    await submitVariablesForm(variablesForm, { render: renderActiveTrainingLoadSurface });
    return;
  }
  // Training Load -> Data configuration -> Source fields: confirm a unit or a meaning.
  if (event.target.closest("[data-source-fields-form]")) {
    event.preventDefault();
    await submitSourceFieldsForm({ render: renderActiveTrainingLoadSurface });
    return;
  }
  // Central calendar (K2a-2): create, edit or cancel an event.
  if (event.target.closest("[data-cc-event-form]")) {
    event.preventDefault();
    await submitCentralCalendarEventForm({ render: renderCentralCalendar });
    return;
  }

  const inviteForm = event.target.closest("#inviteAcceptForm");
  if (inviteForm) {
    event.preventDefault();
    await submitInviteAcceptAction(inviteForm, { loadSession });
    return;
  }

  const inviteLoginForm = event.target.closest("#inviteLoginForm");
  if (inviteLoginForm) {
    event.preventDefault();
    await submitInviteLoginAction(inviteLoginForm, { loadSession });
    return;
  }

  const joinApplyForm = event.target.closest("#joinApplyForm");
  if (joinApplyForm) {
    event.preventDefault();
    await submitJoinApplyAction(joinApplyForm);
    return;
  }

  const joinLoginForm = event.target.closest("#joinLoginForm");
  if (joinLoginForm) {
    event.preventDefault();
    await submitJoinLoginAction(joinLoginForm);
    return;
  }

  const resendVerificationForm = event.target.closest("#resendVerificationForm");
  if (resendVerificationForm) {
    event.preventDefault();
    await submitResendVerificationAction(resendVerificationForm);
    return;
  }

  const forgotPasswordForm = event.target.closest("#forgotPasswordForm");
  if (forgotPasswordForm) {
    event.preventDefault();
    await submitForgotPasswordAction(forgotPasswordForm);
    return;
  }

  const resetPasswordForm = event.target.closest("#resetPasswordForm");
  if (resetPasswordForm) {
    event.preventDefault();
    await submitResetPasswordAction(resetPasswordForm);
    return;
  }

  const organizationForm = event.target.closest("[data-organization-form]");
  if (organizationForm) {
    event.preventDefault();
    await submitOrganizationFormAction(organizationForm, { loadAthletes, renderOrganizationPanel });
    return;
  }

  const dataSourcesForm = event.target.closest("[data-data-sources-form]");
  if (dataSourcesForm) {
    event.preventDefault();
    await submitDataSourcesForm(dataSourcesForm, { render: renderDataSourcesSurface, refresh: checkGpsOrganization });
    return;
  }

  const rolesForm = event.target.closest("[data-roles-form]");
  if (rolesForm) {
    event.preventDefault();
    await submitRolesForm(rolesForm, { render: renderRolesSurface, renderUsers: renderRolesUsersSurface, refreshOrganization: () => renderOrganizationPanel() });
    return;
  }
  const sessionTypesForm = event.target.closest("[data-session-types-form]");
  if (sessionTypesForm) {
    event.preventDefault();
    await submitSessionTypesForm(sessionTypesForm, { render: renderSessionTypesSurface });
    return;
  }
  const calendarSettingsForm = event.target.closest("[data-calendar-settings-form]");
  if (calendarSettingsForm) {
    event.preventDefault();
    await submitCalendarSettingsForm(calendarSettingsForm, { render: renderCalendarSettingsSurface });
    return;
  }

  const sourceConnectionsForm = event.target.closest("[data-source-connections-form]");
  if (sourceConnectionsForm) {
    event.preventDefault();
    await submitSourceConnectionsForm(sourceConnectionsForm, { render: renderDataSourcesSurface });
    return;
  }

  // Settings -> Storage (R2 media, PR 5): the defaults form and a limit form.
  const storageAdminForm = event.target.closest("[data-storage-admin-form]");
  if (storageAdminForm) {
    event.preventDefault();
    await submitStorageAdminForm(storageAdminForm, { render: renderDataSourcesSurface });
    return;
  }

  const organizationAccessForm = event.target.closest("[data-organization-access-form]");
  if (organizationAccessForm) {
    event.preventDefault();
    await submitOrganizationAccessForm(organizationAccessForm, { refreshOrganizationData, renderOrganizationPanel });
    return;
  }

  const athleteAccountEmailChangeForm = event.target.closest("[data-organization-athlete-account-form='email-change-request']");
  if (athleteAccountEmailChangeForm) {
    event.preventDefault();
    await submitAthleteAccountEmailChangeForm(athleteAccountEmailChangeForm, { renderOrganizationPanel });
    return;
  }

  const positionForm = event.target.closest("[data-position-form]");
  if (positionForm) {
    event.preventDefault();
    await submitPositionForm(positionForm, { renderOrganizationPanel });
    return;
  }

  const taxonomyForm = event.target.closest("[data-taxonomy-form]");
  if (taxonomyForm) {
    event.preventDefault();
    await submitTaxonomyForm(taxonomyForm, { renderOrganizationPanel });
    return;
  }

  const tagForm = event.target.closest("[data-exercise-tag-form]");
  if (tagForm) {
    event.preventDefault();
    await submitExerciseTagFormAction(tagForm, { renderExercises, setLoading });
    return;
  }

  const programTagForm = event.target.closest("[data-program-tag-form]");
  if (programTagForm) {
    event.preventDefault();
    await submitProgramTagFormAction(programTagForm, { renderTemplateLibrary });
    return;
  }

  const templateMetadataForm = event.target.closest("[data-template-metadata-form]");
  if (templateMetadataForm) {
    event.preventDefault();
    await submitTemplateMetadataFormAction(templateMetadataForm, { loadTemplates });
    return;
  }

  const templateReviewForm = event.target.closest("[data-template-review-form]");
  if (templateReviewForm) {
    event.preventDefault();
    await submitTemplateReviewFormAction(templateReviewForm, { loadTemplates, renderTemplateLibrary });
    return;
  }

  const coachProfileForm = event.target.closest("[data-coach-profile-form]");
  if (coachProfileForm) {
    event.preventDefault();
    await submitCoachProfileFormAction(coachProfileForm, { loadCoaches });
    return;
  }

  const coachContactForm = event.target.closest("[data-coach-contact-form]");
  if (coachContactForm) {
    event.preventDefault();
    await submitCoachContactFormAction(coachContactForm, { renderCoachContext });
    return;
  }

  const testsForm = event.target.closest("[data-tests-form]");
  if (testsForm) {
    event.preventDefault();
    await submitTestsForm(testsForm, { renderTests: renderActiveTestsSurface });
    return;
  }

  const checkInLoginForm = event.target.closest("#checkInLoginForm");
  if (checkInLoginForm) {
    event.preventDefault();
    await submitCheckInLoginAction(checkInLoginForm);
    return;
  }

  const form = event.target.closest("#loginForm");
  if (form) {
    event.preventDefault();
    const formData = new FormData(form);
    const error = form.querySelector(".login-error");
    if (error) error.textContent = "";
    const button = form.querySelector("button[type='submit']");
    if (button) button.disabled = true;
    try {
      const data = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: formData.get("email"),
          password: formData.get("password"),
        }),
      });
      state.currentUser = data.user;
      // Defensive, not load-bearing: signOut() always does a hard
      // window.location.replace("/"), which already resets the entire
      // `state` module (including organization.data) AND view-cache.js's
      // in-memory store via a fresh page load/module re-evaluation before
      // this login form can ever be submitted again. Cleared explicitly
      // anyway so cached data (Organization, and since perf/main-navigation-
      // cache, Coaches/Program Library/Exercise Library/Builder drafts too)
      // can never be attributed to the wrong account, even if that reload
      // behavior changes later.
      state.organization.data = null;
      clearAllViewCache();
      resetMessagesState();
      // /login only returns the compatible base user shape - reload the
      // full /me shape (capabilities/activeWorkspace/availableWorkspaces)
      // before deciding which shell to land in below.
      await loadSession();
      document.body.classList.remove("login-mode");
      renderUserControls();
      renderNotifications();
      renderMessages();
      if (state.currentUser.activeWorkspace?.type === "athlete" && !document.body.classList.contains("athlete-mode")) {
        window.location.replace("/athlete");
        return;
      }
      startInboxPolling();
      applyDefaultInitialTab();
      ensureBackGuard();
      void offerPhoneOnboarding();
      await loadAthletes();
    } catch (loginError) {
      if (error) error.textContent = loginError.message || "Login failed.";
    } finally {
      if (button) button.disabled = false;
    }
    return;
  }

  // Account -> Exercise language: only the caller's own account
  // (account-language.js).
  const contentLanguageForm = event.target.closest("[data-account-form='content-language']");
  if (contentLanguageForm) {
    event.preventDefault();
    await saveContentLanguage(contentLanguageForm, { api, currentUser: state.currentUser });
    return;
  }

  // security/verified-email-change: password-only now - see
  // PUT /api/auth/me/credentials's own header comment in
  // backend/src/routes/auth.js for why this can never touch users.email,
  // even via a hand-crafted request.
  const passwordChangeForm = event.target.closest("[data-account-form='password-change']");
  if (passwordChangeForm) {
    event.preventDefault();
    const formData = new FormData(passwordChangeForm);
    const error = passwordChangeForm.querySelector(".builder-error");
    const success = passwordChangeForm.querySelector(".builder-success");
    if (error) error.textContent = "";
    if (success) success.textContent = "";
    const button = passwordChangeForm.querySelector("button[type='submit']");
    const newPassword = String(formData.get("newPassword") || "");
    const confirmNewPassword = String(formData.get("confirmNewPassword") || "");
    const currentPassword = String(formData.get("currentPassword") || "");
    if (newPassword !== confirmNewPassword) {
      if (error) error.textContent = "New passwords do not match.";
      return;
    }
    if (button) button.disabled = true;
    try {
      await api("/api/auth/me/credentials", {
        method: "PUT",
        body: JSON.stringify({ newPassword, currentPassword }),
      });
      passwordChangeForm.reset();
      if (success) success.textContent = "Password changed. Other signed-in devices have been signed out.";
    } catch (submitError) {
      if (error) error.textContent = submitError.message || "Could not change your password.";
    } finally {
      if (button) button.disabled = false;
    }
    return;
  }

  // security/verified-email-change: only ever REQUESTS a verified change -
  // users.email is untouched until the link sent to the new address is
  // confirmed. See POST /api/auth/account/email-change/request.
  const emailChangeRequestForm = event.target.closest("[data-account-form='email-change-request']");
  if (emailChangeRequestForm) {
    event.preventDefault();
    const formData = new FormData(emailChangeRequestForm);
    const error = emailChangeRequestForm.querySelector(".builder-error");
    const success = emailChangeRequestForm.querySelector(".builder-success");
    if (error) error.textContent = "";
    if (success) success.textContent = "";
    const button = emailChangeRequestForm.querySelector("button[type='submit']");
    const newEmail = String(formData.get("newEmail") || "").trim();
    const currentPassword = String(formData.get("currentPassword") || "");
    if (button) button.disabled = true;
    try {
      await api("/api/auth/account/email-change/request", {
        method: "POST",
        body: JSON.stringify({ newEmail, currentPassword }),
      });
      await refreshAccountSettingsView();
    } catch (submitError) {
      if (error) error.textContent = emailChangeErrorMessage(submitError);
      if (button) button.disabled = false;
    }
    return;
  }

  // feature/athlete-programs-profile: PATCH /api/athlete-profile only ever
  // touches public.athletes (first_name/last_name/image_url/birth_date/
  // phone/country/city) - it never reaches users.email/password/role, so
  // this can never interact with the Login email or Change password forms
  // above/below it. Every field here is on the endpoint's allowlist (see
  // backend/src/routes/athleteProfile.js) - the body sent below is
  // exhaustive, never spreads formData directly, so a stray/renamed input
  // can't silently smuggle an extra field into the request. On success,
  // invalidate the Home cache (Home shows this same name/photo) so the
  // next visit to Home reflects the change instead of serving a stale
  // cached response - Home isn't on screen right now, so there's nothing
  // to update in place there, only its cache entry.
  const personalDataForm = event.target.closest("[data-account-form='personal-data']");
  if (personalDataForm) {
    event.preventDefault();
    const error = personalDataForm.querySelector(".builder-error");
    const success = personalDataForm.querySelector(".builder-success");
    if (error) error.textContent = "";
    if (success) success.textContent = "";
    const button = personalDataForm.querySelector("button[type='submit']");
    const patch = personalPatch(personalDataForm);
    if (!Object.keys(patch).length) {
      if (success) success.textContent = "No changes to save.";
      return;
    }
    if (button) button.disabled = true;
    try {
      const updated = await api("/api/athlete-profile", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      invalidateAthleteHomeCache();
      // Re-render in place with the server's own returned values (no extra
      // profile fetch, no loading-placeholder flash) so the avatar preview,
      // name inputs, and a success message all update in one pass - Home
      // itself isn't on screen right now, so its cache invalidation above
      // is what makes ITS greeting/photo correct on the next visit there.
      if (state.activeTab === "athlete-settings") {
        const emailChangeStatus = await api("/api/auth/account/email-change/status").catch(() => null);
        if (state.activeTab !== "athlete-settings") return;
        const athlete = state.athletes.find((entry) => entry.athlete_id === state.selectedAthleteId);
        els.content.innerHTML = renderAthleteSettingsHtml(athlete, state.currentUser, emailChangeStatus, updated);
        const savedForm = els.content.querySelector("[data-account-form='personal-data']");
        const savedSuccess = savedForm?.querySelector(".builder-success");
        if (savedSuccess) savedSuccess.textContent = "Personal data saved.";
      }
    } catch (submitError) {
      if (error && submitError.status === 409 && typeof submitError.data?.currentBirthDate === "string") {
        resolveDateConflict(personalDataForm, error, submitError.data.currentBirthDate);
        return;
      }
      if (error) error.textContent = submitError.message || "Could not save your personal data.";
      if (button) button.disabled = false;
    }
    return;
  }

  const builderForm = event.target.closest("[data-builder-form]");
  if (!builderForm) return;
  event.preventDefault();
  const submitButton = builderForm.querySelector("button[type='submit']");
  const error = builderForm.querySelector(".builder-error");
  if (error) error.textContent = "";
  if (submitButton) submitButton.disabled = true;
  try {
    await submitBuilderFormAction(builderForm, { loadBuilderExercises, ensureBuilderExercises: ensureBuilderExercisesQuietly, renderBuilder, renderBuilderSectionItems, renderBuilderAddFeedback });
  } catch (builderError) {
    // Session fields keep their own retry prompt and any more recent input error.
    if (builderForm.dataset.builderForm === "update-session") return;
    if (error) error.textContent = builderError.message || "Could not save this change.";
    else renderBuilderError(builderError);
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
}

function applyBuilderNodePresetMatch(nameInput) {
  const form = nameInput.closest("form");
  if (!form) return;
  const nodeType = form.querySelector('[name="nodeType"]')?.value || "";
  const typedName = nameInput.value.trim().toLowerCase();
  if (!typedName) return;
  const preset = (state.builder.nodePresets || []).find(
    (candidate) => candidate.node_type === nodeType && candidate.name.trim().toLowerCase() === typedName,
  );
  if (!preset) return;
  const colorInput = form.querySelector('[name="color"]');
  const iconInput = form.querySelector('[name="iconUrl"]');
  if (colorInput && preset.color) colorInput.value = preset.color;
  if (iconInput) iconInput.value = preset.icon_url || "";
}

// Live "type to narrow it down" filtering for the domain/category/section
// preset picker (renderPresetPicker, builder-structure.js) - restores what
// a native <datalist> gave for free before Phase D replaced it with this
// icon-capable custom list (icons aren't possible in a native datalist
// option). Every keystroke here is a targeted DOM patch (row .hidden
// toggles + one classList.toggle on the container), never a renderBuilder()
// - the whole point is to keep typing in this exact input, so a full
// re-render that replaces the input node would drop focus mid-keystroke.
function filterBuilderPresetPicker(nameInput) {
  const form = nameInput.closest("form");
  const picker = form?.querySelector(".builder-preset-picker");
  if (!picker) return;
  const typed = nameInput.value.trim().toLowerCase();
  const options = picker.querySelectorAll(".builder-preset-picker-option");
  let anyVisible = false;
  options.forEach((option) => {
    const matches = !typed || (option.dataset.presetNameLower || "").includes(typed);
    option.hidden = !matches;
    if (matches) anyVisible = true;
  });
  picker.classList.toggle("is-open", Boolean(typed) && anyVisible);
}

const FOCUS_SCROLL_TOP_SELECTOR = "[data-builder-exercise-search], .builder-quick-dose input, .builder-section-library .exercise-filter-field select, .builder-section-library .exercise-filter-field input";

function handleContentFocusIn(event) {
  if (window.innerWidth > 560) return;
  const field = event.target.closest?.(FOCUS_SCROLL_TOP_SELECTOR);
  if (!field) return;
  requestAnimationFrame(() => field.scrollIntoView({ behavior: "smooth", block: "start" }));
}

function handleContentPointerDown(event) {
  // Builder section: drag an added exercise by its grip to a new position.
  if (startBuilderItemDrag(event, {
    // Also while a library exercise dropped on the list is being added
    // and placed (dropBuilderLibraryExercise).
    isBlocked: builderLibraryDropBlocked,
    onDrop: (itemId, index) => {
      void moveBuilderItemTo(itemId, index, { renderBuilder, renderBuilderSectionItems, refreshBuilderDraft }).catch(renderBuilderError);
    },
  })) return true;
  const dayEl = event.target.closest('[data-action="tests-calendar-day-mousedown"]');
  if (!dayEl) return false;
  if (startTestsCalendarDrag(dayEl)) {
    event.preventDefault(); // stops the browser's own text-selection/touch-scroll from fighting the calendar drag
    return true;
  }
  return false;
}

// Pointer Events don't give touch drags the mouse's own "mouseover fires on
// whatever element is now under the pointer" behavior - a touch pointer's
// move events keep reporting the ORIGINAL pointerdown target throughout the
// whole gesture (same underlying platform behavior as plain Touch Events).
// document.elementFromPoint() is the standard, input-agnostic way around
// that: it works identically for mouse and touch, so this one handler
// drives both instead of needing separate mouse/touch code paths.
// isTestsCalendarDragging() gates the elementFromPoint() call itself (not
// cheap to run on every pointermove across the whole app) to only the
// moments a calendar drag is actually in progress.
function handleContentPointerMove(event) {
  if (!isTestsCalendarDragging()) return false;
  const dayEl = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-action="tests-calendar-day-mousedown"]');
  if (!dayEl) return false;
  if (extendTestsCalendarDrag(dayEl)) {
    event.preventDefault(); // stops the page/panel from scrolling under an in-progress touch drag
    return true;
  }
  return false;
}

function normalizeTouchPointerEvent(event) {
  const touch = event.touches?.[0] || event.changedTouches?.[0];
  if (!touch) return null;
  return {
    pointerIdFallback: "touch",
    clientX: touch.clientX,
    clientY: touch.clientY,
    target: event.target,
    preventDefault: () => {
      if (event.cancelable) event.preventDefault();
    },
  };
}

// Builder section editor: the search already runs while the coach types, so
// Enter (the keyboard's Search key) only puts the field away - on a phone the
// keyboard closes and the search row shows Tile / Big / List again.
function handleBuilderSearchKeydown(event) {
  if (event.key !== "Enter" || event.isComposing || !event.target.matches?.("[data-builder-exercise-search]")) return;
  event.preventDefault();
  event.target.blur();
}

function handleSessionNameKeydown(event) {
  if (event.key !== "Enter" || event.isComposing || !event.target.matches?.(".builder-session-name-input")) return;
  event.preventDefault();
  if (!event.repeat) event.target.form.requestSubmit();
}

function handleContentInput(event) {
  if (event.target.matches(".builder-session-name-input")) {
    checkSessionName(event.target.form);
    return;
  }
  if (event.target.matches("[data-athlete-filter]")) {
    handleAthleteFilter(event.target);
    if (event.target.dataset.athleteFilter === USER_DIRECTORY_FILTER) {
      const bar = els.content.querySelector(".organization-user-selection-bar");
      if (bar) bar.outerHTML = renderOrganizationUserSelectionBar(state.organizationUserSelection, visibleOrganizationUsers(state.organization.data));
    }
    return;
  }
  if (event.target.matches("[data-coach-home-search]")) {
    coachHomePicker.query = event.target.value;
    const list = els.content.querySelector(".coach-home-picker-list");
    if (list) list.innerHTML = coachHomePickerListHtml();
    return;
  }
  // The create-form's name input has no value= binding to state, so a full
  // re-render (e.g. opening the athlete picker) would otherwise wipe it -
  // mirror every keystroke into state, same idea as createAthleteId.
  const createNameInput = event.target.closest(".builder-create-form input[name='name']");
  if (createNameInput) {
    state.builder.createName = createNameInput.value;
    return;
  }
  if (event.target.matches(".builder-create-form input[name='coverImageUrl']")) {
    state.builder.createCoverImageUrl = event.target.value;
    return;
  }
  if (event.target.matches(".builder-create-form textarea[name='note']")) {
    state.builder.createNote = event.target.value;
    return;
  }

  // Re-arm the SAME per-item debounced autosave (see scheduleBuilderItemAutosave)
  // on every keystroke, not only on blur ("change", handled below in
  // handleContentChange) - see that function's comment for why blur-only
  // debouncing still let a mid-typing rebuild wipe out characters.
  const updateItemForm = event.target.closest('[data-builder-form="update-item"][data-builder-autosave]');
  if (updateItemForm && event.target.matches("input, textarea")) {
    scheduleBuilderItemAutosave(updateItemForm);
    return;
  }

  const orgFilter = event.target.closest("[data-org-select-filter]");
  if (orgFilter) {
    handleOrganizationFilterInput(orgFilter);
    return;
  }

  const presetNameInput = event.target.closest("[data-builder-preset-name-input]");
  if (presetNameInput) {
    applyBuilderNodePresetMatch(presetNameInput);
    filterBuilderPresetPicker(presetNameInput);
    return;
  }

  const exerciseFilterSearch = event.target.closest("[data-exercise-filter-search]");
  if (exerciseFilterSearch) {
    syncExerciseFilterSearch(exerciseFilterSearch);
    return;
  }

  // Weekly program templates (builder-weekly-template-actions.js).
  const twStartDate = event.target.closest("[data-tw-start-date]");
  if (twStartDate) {
    updateWeeklyAssignStartDate(twStartDate);
    return;
  }
  const twSaveName = event.target.closest("[data-tw-save-name]");
  if (twSaveName) {
    updateSaveWeeksName(twSaveName);
    return;
  }
  const templateKindInput = event.target.closest("[data-builder-template-kind]");
  if (templateKindInput) {
    state.builder.createTemplateKind = templateKindInput.value;
    const nameInput = templateKindInput.form?.querySelector('input[name="name"]');
    if (nameInput) state.builder.createName = nameInput.value;
    renderBuilder();
    return;
  }
  const copyWeekStartInput = event.target.closest("[data-builder-copy-week-start]");
  if (copyWeekStartInput) {
    state.builder.copyWeekStart = copyWeekStartInput.value;
    const label = copyWeekStartInput.closest("label");
    label.querySelector("[data-copy-date-preview]").textContent = weeklyCopyPreviewText(copyWeekStartInput.value);
    label.querySelector("[data-weekly-copy-error]").hidden = true;
    return;
  }
  const weekStartInput = event.target.closest("[data-builder-week-start]");
  if (weekStartInput) {
    state.builder.weekStart = weekStartInput.value;
    return;
  }
  // Training Load Frontend 3A: metric picker search (item 8) — filtering
  // is synchronous over already-loaded definitions (no network round trip
  // per keystroke), so this re-renders immediately; focus/cursor position
  // is restored right after, same "never lose focus after a rerender"
  // convention item 11 requires everywhere else in this feature.
  const metricPickerSearch = event.target.closest("[data-tl-calendar-metric-search]");
  if (metricPickerSearch) {
    state.trainingLoad.calendar.metricPicker.search = metricPickerSearch.value;
    const selectionStart = metricPickerSearch.selectionStart;
    const selectionEnd = metricPickerSearch.selectionEnd;
    renderTrainingLoad();
    const restored = els.content.querySelector("[data-tl-calendar-metric-search]");
    if (restored) {
      restored.focus();
      restored.setSelectionRange(selectionStart, selectionEnd);
    }
    return;
  }
  const templateSearch = event.target.closest("[data-template-filter='search']");
  if (templateSearch) {
    state.templateFilters.search = templateSearch.value;
    state.selectedTemplateId = null;
    state.templatePreview = emptyTemplatePreview();
    debounceTemplateResultRender();
    return;
  }
  const templateTextFilter = event.target.closest("input[data-template-filter]");
  if (templateTextFilter && templateTextFilter.type !== "checkbox") {
    state.templateFilters[templateTextFilter.dataset.templateFilter] = templateTextFilter.value;
    syncTemplateFilterSuggestions(templateTextFilter);
    state.selectedTemplateId = null;
    state.templatePreview = emptyTemplatePreview();
    debounceTemplateResultRender();
    return;
  }
  // Library settings: the cover picture follows the link while it is typed,
  // the open-ended access note follows the access length (program-preview.js).
  const metadataInput = event.target.closest("[data-template-metadata-form] input[name='coverImageUrl'], [data-template-metadata-form] input[name='accessDurationDays']");
  if (metadataInput) {
    if (metadataInput.name === "coverImageUrl") scheduleProgramCoverPreview(metadataInput);
    else syncTemplateMetadataForm(metadataInput.form, metadataInput);
    return;
  }
  if (handleExerciseEditorInput(state, event)) return;

  const wellnessSlider = event.target.closest("[data-action='tests-slider-input']");
  if (wellnessSlider) {
    handleTestsSliderInput(wellnessSlider);
    return;
  }
  const testsAthleteSearch = event.target.closest("[data-action='tests-schedule-athlete-search']");
  if (testsAthleteSearch) {
    handleTestsScheduleAthleteSearchInput(testsAthleteSearch);
    return;
  }

  // Training load's RPE slider/duration/note inputs and the coach filter's
  // athlete-search box all carry their own data-action directly on the
  // input element itself (same convention as the WELLNESS slider above) -
  // handleTrainingLoadAction reads the live value straight off it.
  // The shared icon picker and Settings -> Icons narrow their grids in place.
  if (handleIconPickerInput(event.target)) return;
  if (handleIconGalleryInput(event.target)) return;
  // Tests -> Test Library: the search narrows the list in place.
  if (handleTestsLibraryInput(event.target)) return;
  // Data configuration -> Variables: the form's values and the list filter.
  if (handleUndoReasonInput(event.target)) return;
  if (handleTimezoneInput(event.target)) return;
  if (handleSourceConnectionsInput(event.target)) return;
  if (handleVariablesInput(event.target, { render: renderActiveTrainingLoadSurface })) return;
  // Data configuration -> Source fields: the confirmation form's values.
  if (filterSettingsSections(event.target)) return;
  if (handleSourceFieldsInput(event.target)) return;
  // Central calendar (K2a-2): the event form's values.
  if (handleCentralCalendarInput(event.target, { render: renderCentralCalendar })) return;
  // Settings -> Calendar (K2b-1c): the open form's typed values.
  if (handleCalendarSettingsInput(event.target, { render: renderCalendarSettingsSurface })) return;
  // Settings -> Roles / Users (R3): typed values.
  if (handleRolesInput(event.target, { render: renderRolesSurface, renderUsers: renderRolesUsersSurface }, "input")) return;
  // Data configuration -> Mappings: typed values (a choice reports through "change").
  if (event.target?.closest?.("[data-mm-field]")) {
    if (event.target.matches?.("input[type=text], textarea")) handleMappingsInput(event.target, { render: renderActiveTrainingLoadSurface });
    return;
  }

  const trainingLoadInput = event.target.closest("[data-action^='training-load-']");
  if (trainingLoadInput && trainingLoadInput.matches("input, textarea")) {
    // Dashboards UX H1: the dashboard picker's and the metric panel's
    // search boxes filter per keystroke over already-loaded lists - same
    // re-render + focus/cursor restore as the Activities metric picker
    // above, so typing is never interrupted.
    const analysisSearch = trainingLoadInput.dataset.tlAnalysisSearch;
    if (analysisSearch) {
      setTrainingLoadAnalysisSearch(analysisSearch, trainingLoadInput.value);
      const selectionStart = trainingLoadInput.selectionStart;
      const selectionEnd = trainingLoadInput.selectionEnd;
      renderTrainingLoad();
      const restored = els.content.querySelector(`[data-tl-analysis-search='${analysisSearch}']`);
      if (restored) {
        restored.focus();
        if (typeof restored.setSelectionRange === "function" && selectionStart !== null) restored.setSelectionRange(selectionStart, selectionEnd);
      }
      return;
    }
    // Dashboards UX H3: the widget editor's Title/Label go straight into the
    // staged draft per keystroke, without a re-render.
    if (trainingLoadInput.dataset.tlEditorField) {
      setTrainingLoadAnalysisEditorText(trainingLoadInput);
      return;
    }
    // Other Analysis text fields apply on change/blur. Re-rendering on every
    // keystroke would replace the input node and interrupt typing.
    if (trainingLoadInput.dataset.action.startsWith("training-load-analysis-")) return;
    void handleTrainingLoadAction(trainingLoadInput, { renderTrainingLoad: renderActiveTrainingLoadSurface, openWeeklyPlanForAthleteOnDate });
    return;
  }

  const input = event.target.closest("[data-builder-exercise-search]");
  if (!input) return;
  state.builder.exerciseQuery = input.value;
  debounceBuilderSearch();
}

async function handleContentChange(event) {
  if (event.target.matches("[data-builder-cover-file]")) {
    void changeBuilderCover(event.target, renderBuilder);
    return;
  }
  if (selectTaxonomyCategory(event.target)) return;
  if (event.target.matches("[data-taxonomy-dialog] input[name='color']")) {
    const color = event.target.value;
    const original = state.taxonomy.editPreset?.color || PASTEL_COLORS[0];
    state.taxonomy.draftColor = color.toLowerCase() === original.toLowerCase() ? "" : color;
    return;
  }
  // Exercise media (FE-2): the editor's hidden file input chose a file.
  if (handleExerciseEditorChange(state, exerciseEditorHandlers, event)) return;
  if (await handleTestsContentChange(event)) return;
  // J19 U2a: choosing the OptiMove team of a pair sends nothing; the choice is kept for the confirmation.
  const pairTeamSelect = event.target.closest("[data-action='source-connections-pair-team']");
  if (pairTeamSelect) {
    void handleSourceConnectionsAction(pairTeamSelect, { render: renderDataSourcesSurface });
    return;
  }
  const trainingLoadControl = event.target.closest("[data-action^='training-load-']");
  if (trainingLoadControl && trainingLoadControl.matches("select, input")) {
    const panelBody = trainingLoadControl.closest(".tl-metric-panel-body");
    const renderTrainingLoad = panelBody ? () => {
      const scrollTop = document.querySelector(".tl-metric-panel-body")?.scrollTop ?? 0;
      renderActiveTrainingLoadSurface();
      const updatedBody = document.querySelector(".tl-metric-panel-body");
      if (updatedBody) updatedBody.scrollTop = scrollTop;
    } : renderActiveTrainingLoadSurface;
    void handleTrainingLoadAction(trainingLoadControl, { renderTrainingLoad, openWeeklyPlanForAthleteOnDate });
    return;
  }
  // Mirror the create-form's color-palette hidden input into state, same
  // reasoning as createNameInput above - fires for both a swatch pick and a
  // custom-color pick, since both end up setting this hidden input's value
  // and dispatching change on it (see taxonomy-actions.js / pastelCustom below).
  const createColorInput = event.target.closest(".builder-create-form input[name='color']");
  if (createColorInput) {
    state.builder.createColor = createColorInput.value;
    return;
  }

  const orgFilter = event.target.closest("[data-org-select-filter]");
  if (orgFilter) {
    handleOrganizationFilterInput(orgFilter);
    return;
  }

  const newAccountScope = event.target.closest("[data-new-account-scope]");
  if (newAccountScope) {
    await changeNewAccountScope(newAccountScope);
    return;
  }

  const organizationClubSelect = event.target.closest("[data-organization-club-select]");
  if (organizationClubSelect) {
    handleOrganizationSelectChange(organizationClubSelect.closest("form"));
    return;
  }

  // Manage account -> Application blocks: Grant block waits for a chosen block.
  const grantSelect = event.target.closest('[data-manage-account-add="block"] select');
  if (grantSelect) { syncGrantBlockButton(grantSelect); return; }
  // Settings -> Storage -> Import from Google Drive: the prepared folder.
  if (await handleDriveImportChange(event, { render: renderDataSourcesSurface })) return;

  const athleteAccessInput = event.target.closest("[data-athlete-access-key]");
  if (athleteAccessInput) {
    syncOrganizationAccessGroupMaster(athleteAccessInput);
    return;
  }

  const builderFilter = event.target.closest("[data-builder-exercise-filter]");
  if (builderFilter) {
    state.builder.exerciseFilters[builderFilter.dataset.builderExerciseFilter] =
      builderFilter.type === "checkbox" ? builderFilter.checked : builderFilter.value;
    renderBuilderFiltersChange();
    debounceBuilderSearch();
    return;
  }

  const templateFilter = event.target.closest("[data-template-filter]");
  if (templateFilter) {
    if (templateFilter.dataset.templateFilter === "scope") {
      state.templateScope = templateFilter.value || "my_programs";
      if (state.templateScope !== "my_programs") state.templateFilters.lifecycle = "all";
    }
    else if (templateFilter.dataset.templateFilter === "freeOnly") state.templateFilters.pricing = templateFilter.checked ? "free" : "all";
    else state.templateFilters[templateFilter.dataset.templateFilter] = templateFilter.value;
    state.selectedTemplateId = null;
    state.templatePreview = emptyTemplatePreview();
    renderTemplateLibraryResults();
    return;
  }

  // Library settings: Pricing, shelf, status, license, access length and the
  // cover link update their dependent parts in place (program-preview.js).
  const metadataForm = event.target.closest("[data-template-metadata-form]");
  if (metadataForm && syncTemplateMetadataForm(metadataForm, event.target)) return;

  const pastelCustom = event.target.closest("[data-pastel-custom-color]");
  if (pastelCustom) {
    const palette = pastelCustom.closest("[data-pastel-target]");
    const hidden = palette?.querySelector('input[type="hidden"]');
    if (hidden) {
      hidden.value = pastelCustom.value;
      hidden.dispatchEvent(new Event("change", { bubbles: true }));
    }
    palette?.querySelectorAll(".pastel-swatch").forEach((swatch) => swatch.classList.remove("is-selected"));
    const customSwatch = pastelCustom.closest(".pastel-swatch-custom");
    if (customSwatch) {
      customSwatch.classList.add("is-selected");
      customSwatch.style.background = pastelCustom.value;
    }
    const currentSwatch = palette?.querySelector(".pastel-current-swatch");
    if (currentSwatch) {
      currentSwatch.style.background = pastelCustom.value;
      currentSwatch.classList.remove("is-empty");
    }
    palette?.classList.remove("is-open");
    return;
  }

  const quickAddTime = event.target.closest("[data-builder-quick-add-time]");
  if (quickAddTime) {
    state.builder.sessionQuickAdd.time = quickAddTime.value;
    return;
  }

  const form = event.target.closest("[data-builder-autosave]");
  // Session AM/PM and training-phase are <select> elements sharing this
  // SAME autosave form with the name/time <input>s (see
  // renderSessionEditPhaseSelects in builder-structure.js) - excluding
  // "select" here meant a real, live-confirmed bug: changing AM to PM (or
  // the training phase) fired a genuine `change` event that this guard
  // then silently dropped, so the PATCH was never sent.
  if (!form || !event.target.matches("input, textarea, select")) return;
  // update-item forms (Sets/Reps/Load/Instruction) are the one autosave form
  // with several sibling fields a coach tabs through quickly (Sets -> Reps ->
  // Load). Each field's own blur fires this "change" handler independently -
  // saving immediately on every single one meant a fast Tab-Tab-Tab could
  // have an earlier field's save+DOM-rebuild (renderBuilderSectionItems,
  // builder-view.js) land WHILE the coach is already typing into the next
  // field, resetting it back to its last-saved (not yet including what was
  // just typed) value mid-keystroke - reported live as "kao da izbacuje pa
  // unese upis, kasni". Debouncing per item coalesces a whole Sets/Reps/Load
  // pass into one save+rebuild after the coach actually pauses, and since
  // FormData is only read once the debounced call finally fires, it always
  // captures whatever is currently in the DOM - never stale.
  if (form.dataset.builderForm === "update-item") {
    scheduleBuilderItemAutosave(form);
    return;
  }
  try {
    await submitBuilderFormAction(form, { loadBuilderExercises, ensureBuilderExercises: ensureBuilderExercisesQuietly, renderBuilder, renderBuilderSectionItems, renderBuilderAddFeedback });
  } catch (error) {
    renderBuilderError(error);
  }
}

async function handleTestsContentChange(event) {
  const testsScheduleField = event.target.closest("[data-action='tests-schedule-form-field']");
  if (!testsScheduleField) return false;
  handleTestsScheduleFormField(testsScheduleField);
  renderTests();
  return true;
}
const builderAutosaveTimers = new Map();
const BUILDER_ITEM_AUTOSAVE_DEBOUNCE_MS = 500;

// Shared by both the "change" (blur) and "input" (every keystroke) paths
// below for an update-item form - keyed per item, so typing anywhere across
// Sets/Reps/Load/Instruction keeps pushing the save+rebuild further out.
// Blur-only debouncing (the original fix) still lost text in a very
// realistic pattern: blur Sets, pause a beat deciding what to type, THEN
// start typing Reps - if that pause exceeded 500ms, Sets' own debounced
// save could fire and rebuild the DOM (renderBuilderSectionItems) WHILE the
// coach was mid-keystroke on Reps, wiping the in-progress (not yet blurred,
// so not yet reflected in any saved FormData) characters - reported live as
// letters constantly vanishing while typing. Re-arming this same timer on
// every "input" event too, not only "change", means the save (and the
// rebuild it triggers) only ever fires 500ms after the coach's TRUE last
// keystroke anywhere in the item's own form, never mid-typing.
//
// That alone still isn't enough on a real network: the debounce only
// delays WHEN the save is DISPATCHED, not how long the round trip to the
// server takes once it's underway. On localhost the PATCH + response is
// near-instant, so there's essentially no gap - but against a real deploy
// (Render's response time, not zero) a coach can easily type MORE
// characters during the second or so between "the save fired" and "the
// response came back and renderBuilderSectionItems() rebuilt the DOM from
// it". That rebuild reads state.builder.draft, which only reflects the
// FormData snapshot taken when THIS save was dispatched - so it silently
// overwrote the coach's newer, not-yet-saved keystrokes with the older
// value, restoring focus/cursor position (renderBuilderSectionItems
// already does that carefully) but not the newer text itself. A per-item
// generation counter closes this: every keystroke bumps it, and a save's
// own response only gets applied to the screen if no NEWER keystroke
// happened while it was in flight - a stale response still updates
// state.builder.draft in the background (harmless; the next, newer save
// - already scheduled by that later keystroke - reads the DOM fresh and
// will supersede it shortly) but never touches what's on screen.
const builderItemAutosaveGeneration = new Map();
const builderItemAutosaveTasks = new Map();
const builderItemAutosaveInFlight = new Set();
function scheduleBuilderItemAutosave(form) {
  const key = form.dataset.itemId || form;
  rememberBuilderItemEdit(key, Object.fromEntries(new FormData(form)));
  const generation = (builderItemAutosaveGeneration.get(key) || 0) + 1;
  builderItemAutosaveGeneration.set(key, generation);
  clearTimeout(builderAutosaveTimers.get(key));
  const save = () => {
    builderAutosaveTimers.delete(key);
    builderItemAutosaveTasks.delete(key);
    const isStale = () => builderItemAutosaveGeneration.get(key) !== generation;
    const request = submitBuilderFormAction(form, {
      loadBuilderExercises,
      renderBuilder: () => { if (!isStale()) renderBuilder(); },
      // Returning true when stale mirrors renderBuilderSectionItems()'s own
      // "handled" signal (submitBuilderForm only falls through to
      // handlers.renderBuilder() when this returns falsy) - a stale
      // response is fully handled by doing nothing to the screen.
      renderBuilderSectionItems: () => (isStale() ? true : renderBuilderSectionItems()),
      renderBuilderAddFeedback,
    });
    builderItemAutosaveInFlight.add(request);
    request.then(() => builderItemAutosaveInFlight.delete(request), () => {
      builderItemAutosaveInFlight.delete(request);
      if (!isStale()) builderItemAutosaveTasks.set(key, save);
    });
    request.catch(renderBuilderError);
    return request;
  };
  builderItemAutosaveTasks.set(key, save);
  builderAutosaveTimers.set(key, setTimeout(save, BUILDER_ITEM_AUTOSAVE_DEBOUNCE_MS));
}

async function flushBuilderAutosaves() {
  await flushSessionNames();
  while (builderItemAutosaveTasks.size || builderItemAutosaveInFlight.size) {
    const requests = [...builderItemAutosaveInFlight];
    for (const [key, save] of [...builderItemAutosaveTasks]) {
      clearTimeout(builderAutosaveTimers.get(key));
      requests.push(save());
    }
    await Promise.all(requests);
  }
}

async function cancelBuilderAutosaves() {
  for (const key of builderItemAutosaveGeneration.keys()) {
    clearTimeout(builderAutosaveTimers.get(key));
    builderItemAutosaveGeneration.set(key, builderItemAutosaveGeneration.get(key) + 1);
  }
  builderAutosaveTimers.clear();
  builderItemAutosaveTasks.clear();
  await Promise.allSettled([...builderItemAutosaveInFlight]);
  clearBuilderItemEdits();
}

async function cancelBuilderItemAutosave(key) {
  clearTimeout(builderAutosaveTimers.get(key));
  builderAutosaveTimers.delete(key);
  builderItemAutosaveTasks.delete(key);
  builderItemAutosaveGeneration.set(key, (builderItemAutosaveGeneration.get(key) || 0) + 1);
  await Promise.allSettled([...builderItemAutosaveInFlight]);
}

// A failed library load says so in place, with Try again
// (loadBuilderExercises), so the caller has nothing more to do with it.
function ensureBuilderExercisesQuietly() {
  void ensureBuilderExercises()?.catch(() => {});
}

let builderSearchTimer = null;
function debounceBuilderSearch() {
  clearTimeout(builderSearchTimer);
  // loadBuilderExercises() now patches only the results list and never touches the
  // search input itself, so there is nothing to restore focus/selection for here
  // anymore -- doing so anyway would fight the user's own cursor position with a
  // stale (pre-fetch) offset, which is what used to make it look like typed letters
  // landed mid-word.
  builderSearchTimer = setTimeout(() => loadBuilderExercisesDetached(), 250);
}

let templateSearchTimer = null;
function debounceTemplateSearch() {
  clearTimeout(templateSearchTimer);
  const focus = captureTemplateFilterFocus();
  templateSearchTimer = setTimeout(() => loadTemplates({ restoreFocus: focus }), 250);
}

function debounceTemplateResultRender() {
  clearTimeout(templateSearchTimer);
  templateSearchTimer = setTimeout(renderTemplateLibraryResults, 160);
}

function captureTemplateFilterFocus() {
  const active = document.activeElement;
  if (!active?.matches?.("input[data-template-filter]")) return null;
  return {
    filter: active.dataset.templateFilter,
    start: active.selectionStart,
    end: active.selectionEnd,
  };
}

function restoreTemplateFilterFocus(focus) {
  if (!focus?.filter) return;
  requestAnimationFrame(() => {
    const escapedFilter = window.CSS?.escape ? CSS.escape(focus.filter) : String(focus.filter).replace(/"/g, '\\"');
    const input = document.querySelector(`input[data-template-filter="${escapedFilter}"]`);
    if (!input) return;
    input.focus({ preventScroll: true });
    if (typeof input.setSelectionRange === "function" && focus.start !== null && focus.end !== null) {
      input.setSelectionRange(focus.start, focus.end);
    }
  });
}

function syncTemplateFilterSuggestions(input) {
  const listId = input.getAttribute("list");
  if (!listId) return;
  const list = document.getElementById(listId);
  if (!list) return;
  const prefix = clean(input.value).toLowerCase();
  const values = templateFilterSuggestions(input.dataset.templateFilter, state.templateOptions, state.lastTemplates);
  const matches = prefix ? values.filter((value) => templateFilterOptionMatches(value, prefix)) : values;
  list.innerHTML = `<option value="All"></option>${matches.map((value) => `<option value="${escapeAttr(value)}"></option>`).join("")}`;
}

async function signOut() {
  resetProgramPushSession();
  try {
    await api("/api/auth/logout", { method: "POST" });
    await closeProgramPushAlerts().catch(() => {});
  } finally {
    stopInboxPolling();
    // Explicit even though the reload below tears it down anyway - the
    // athlete Back-button guard must never be nominally active post-logout.
    window.removeEventListener("popstate", handleBrowserBack);
    clearAppHistoryEntries();
    // A deliberate navigation: the Imports reload/close guard does not ask.
    state.deliberateNavigation = true;
    state.currentUser = null;
    // Defensive, not load-bearing: window.location.replace("/") below
    // already reloads the page (a fresh module evaluation resets
    // view-cache.js's in-memory store on its own), so no cached
    // Coaches/Organization/Program Library/Exercise Library/Builder-drafts
    // data could survive into the next session regardless. Cleared
    // explicitly anyway so that invariant is self-evident here, not just an
    // accident of the reload, in case that ever changes. Same reasoning for
    // resetMessagesState() - a typed-but-not-yet-cleared search must never
    // be attributable to whichever account logs in next.
    clearAllViewCache();
    // K3: the event-planning memory of this tab (ids and slot keys) goes too.
    clearK3Memory();
    // K5-4: the GPS marks read for this sign-in (numbers only) go with it.
    clearGpsReview();
    // The unconfirmed GPEXE name loads (a request key per team, memory only)
    // belong to this sign-in alone.
    clearPendingIdentityLoads();
    resetMessagesState();
    window.location.replace("/");
  }
}

// Keep an open Home up to date on bell changes without replacing a form,
// the selected week or the weather panel. Read the athlete's own data.
onPlannedRpeChange(refreshHomeRatings);
function refreshHomeRatings() {
  const load = state.trainingLoad;
  const user = state.currentUser;
  const current = () => state.activeTab === "athlete-home" && state.currentUser === user
    && user?.activeWorkspace?.type === "athlete" && load === state.trainingLoad
    && !document.hidden && !athleteGpsLocked();
  if (!current() || !els.content.querySelector("[data-home-rpe]")) return;
  void Promise.all([loadTrainingLoadAthleteToday(), loadAthleteQuestions({ fresh: true })]).then(() => {
    if (!current()) return;
    athleteQuestionsTick({ force: true });
    const card = els.content.querySelector("[data-home-rpe]");
    if (card && !load.athleteToday.error) card.innerHTML = renderTrainingLoadHomeCardHtml(load.athleteToday);
  });
  void loadTrainingLoadAthleteHomeWeek(() => {
    if (!current()) return;
    const week = els.content.querySelector("[data-home-sessions]");
    if (week) week.innerHTML = renderTrainingLoadWeekButtonHtml(load.athleteHomeWeek);
  }, { fresh: true });
}

function startInboxPolling() {
  if (!inboxRefresh && state.currentUser) inboxRefresh = startInboxRefresh();
}

function stopInboxPolling() {
  inboxRefresh?.stop();
  inboxRefresh = null;
  stopRealtimeInbox();
}

function toggleAthletesList() {
  if (!state.athletesExpanded) pushAppHistory();
  state.athletesExpanded = !state.athletesExpanded;
  if (state.athletesExpanded) state.weekSelectorOpen = false;
  renderAthleteList();
  renderLibraryNav();
  if (state.athletesExpanded) {
    requestAnimationFrame(() => {
      els.athleteList.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }
}

function toggleRail() {
  state.railExpanded = !state.railExpanded;
  renderRailState();
}

function toggleMobileNav() {
  if (state.mobileNavOpen) { closeMobileNav(); return; }
  state.mobileNavOpen = true;
  renderMobileNavState();
}

function closeMobileNav() {
  if (!state.mobileNavOpen) return;
  // A closed drawer is hidden on a phone (styles.css), so focus left inside it would sit on a hidden control:
  // it goes back to the menu button that opened the drawer.
  const focusInDrawer = Boolean(document.activeElement?.closest?.(".sidebar"));
  state.mobileNavOpen = false;
  renderMobileNavState();
  // On a phone the athlete list lives inside the drawer (the bottom bar's Athletes opens both): it closes with it, so
  // the page is never left marked as having the athlete list open (body.athletes-drawer-open and its scrim).
  if (state.athletesExpanded) {
    state.athletesExpanded = false;
    renderAthleteListState();
    renderLibraryNav();
  }
  if (!focusInDrawer) return;
  // On a phone the drawer is opened by the bottom bar's Athletes (the header's menu button is hidden there).
  // (Athletes moved to More by Edit menu: focus goes to More, where it was opened from.)
  const opener = els.mobileNavToggle?.offsetParent ? els.mobileNavToggle
    : (document.querySelector('.om-bottom-nav [data-nav-id="athletes"]') || document.querySelector('.om-bottom-nav [data-nav-id="more"]'));
  opener?.focus({ preventScroll: true });
}

function collapseRailAfterNav() {
  if (state.railExpanded && !window.matchMedia("(min-width: 900px)").matches) {
    state.railExpanded = false;
    renderRailState();
  }
  closeMobileNav();
}

// The rail's Calendar item opens the central calendar (K1b, D1): the
// club's, team's or private coach's calendar over GET /api/calendar. The
// athlete's weekly plan it used to open stays reachable from Athletes ->
// athlete, Coach Home and the calendar's own item panel (D5); its month
// picker stays inside the weekly plan (the week-title button).
function openCentralCalendarFromRail() {
  if (!confirmLeaveTrainingLoad("central-calendar")) return;
  if (state.activeTab !== "central-calendar") pushAppHistory();
  state.activeTab = "central-calendar";
  state.selectedProgramId = null;
  state.selectedTemplateId = null;
  state.navStack = [];
  state.athletesExpanded = false;
  state.weekSelectorOpen = false;
  state.openWeekCalendarOnLoad = false;
  collapseRailAfterNav();
  renderAthleteListState();
  renderTabs();
  renderLibraryNav();
  detached(loadActiveTab(), "open-tab");
}

function handleImageError(event) {
  if (handleCalendarMapImage(event)) return;
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;

  // An R2 picture whose short-lived address failed asks for a new one once
  // (media-playback.js); only after that do its fallbacks apply.
  if (retryExpiredMediaImage(image)) return;

  const fallbacks = parseImageFallbacks(image.dataset.fallbacks);
  const next = fallbacks.shift();
  if (next) {
    image.dataset.fallbacks = JSON.stringify(fallbacks);
    image.src = next;
    return;
  }

  if (image.classList.contains("builder-batch-photo")) {
    image.remove();
    return;
  }

  if (image.classList.contains("program-metadata-cover-image") && showProgramCoverPreviewError(image)) return;

  // An exercise picture (exercise-view-modes.js renderExerciseThumb) whose
  // image and video covers all failed: show the exercise's initials.
  if (replaceExerciseThumbWithInitials(image)) return;

  if (image.classList.contains("avatar")) {
    const fallback = document.createElement("span");
    fallback.className = "avatar-fallback";
    fallback.textContent = image.alt || "?";
    image.replaceWith(fallback);
    return;
  }

  // hotfix/mobile-messages-test-regression: message-avatar-photo's alt is
  // deliberately empty (decorative - the participant's name always sits
  // right next to it), so unlike the generic .avatar branch above, the
  // fallback text comes from data-initials, not image.alt.
  if (image.classList.contains("message-avatar-photo")) {
    const fallback = document.createElement("span");
    fallback.className = "message-avatar";
    fallback.textContent = image.dataset.initials || "?";
    image.replaceWith(fallback);
    return;
  }

  if (image.classList.contains("athlete-hero-image")) {
    const fallback = document.createElement("div");
    fallback.className = "athlete-hero-fallback";
    fallback.textContent = image.alt || "?";
    image.replaceWith(fallback);
    return;
  }

  if (image.classList.contains("media-thumb") || image.classList.contains("media-image-full") || image.classList.contains("media-image-secondary")) {
    const previewUrl = image.dataset.previewUrl || "";
    if (previewUrl) {
      const frame = document.createElement("iframe");
      frame.className = image.classList.contains("media-thumb") ? "media-preview-frame" : "media-frame";
      frame.src = previewUrl;
      frame.setAttribute("loading", "lazy");
      frame.setAttribute("tabindex", "-1");
      frame.setAttribute("aria-hidden", "true");
      image.replaceWith(frame);
      return;
    }
  }

  image.classList.add("image-missing");
}

// hotfix/athlete-home-mobile-layout: the athlete shell has no separate Home
// nav button (removed from the sidebar/drawer) - the OptiMove logo is the
// only way back to Home, from any athlete tab. Must work identically no
// matter which athlete view is currently on screen.
function goHome() {
  state.navStack = [];
  if (isAthleteMode()) {
    if (state.activeTab !== "athlete-home") pushAppHistory();
    state.activeTab = "athlete-home";
    state.selectedProgramId = null;
    state.selectedTemplateId = null;
    state.weekSelectorOpen = false;
    state.openWeekCalendarOnLoad = false;
    collapseRailAfterNav();
    renderTabs();
    renderLibraryNav();
    detached(loadActiveTab(), "open-tab");
    return;
  }
  renderCurrentNode();
}

// Dashboards UX H4: the question only - see confirmLeaveTrainingLoad.
const askLeaveTrainingLoad = () => confirmLeaveTrainingLoad(null, { discard: false });

async function handleGlobalClick(event) {
  const tab = event.target.closest("[data-tab]");
  if (tab) {
    const nextTab = tab.dataset.tab;
    if (!confirmLeaveTrainingLoad(nextTab)) return;
    setImportSourceEntry(state.activeTab === "training-load" && nextTab === "organization" && tab.dataset.settingsSection === "sourceConnections");
    if (state.activeTab !== nextTab) pushAppHistory();
    state.activeTab = nextTab;
    state.selectedProgramId = null;
    state.selectedTemplateId = null;
    state.navStack = [];
    // ui/athlete-program-navigation-icons: clicking the Weekly plans tab
    // must only switch views, never auto-open the calendar/month picker -
    // that stays reachable only through the Weekly header's own date/period
    // button (data-action="week-toggle", handleWeeklyAction) and the
    // sidebar's #calendarToggle, both unaffected by this reset.
    if (state.activeTab === "weekly") state.openWeekCalendarOnLoad = false;
    // U6b: a link into one Settings section (the Imports setup stepper's "Open Source connections"); the section's
    // own entry read runs in loadActiveTab, and its routes decide again who may see it.
    if (nextTab === "organization" && tab.dataset.settingsSection) state.organization.section = tab.dataset.settingsSection;
    renderTabs();
    renderLibraryNav();
    detached(loadActiveTab(), "open-tab");
    return;
  }

  const action = event.target.closest("[data-action]");
  if (!action) {
    closeNotificationsIfOutside(event.target);
    closeMessagesIfOutside(event.target);
    closeWorkspaceSwitcherIfOutside(event.target);
    return;
  }
  // The media dialog is outside #content. Keep the full-screen request
  // in the original click, before any asynchronous workspace checks.
  if (els.mediaModal?.contains(action)) return handleMediaAction(action);
  // A workspace switch resets the central calendar too: its event form asks first (K2a-2).
  if (await handleWorkspaceAction(action, { onWorkspaceChanged, beforeSwitch: boardBeforeSwitch, afterSwitchFailed: boardSwitchFailed, confirmLeave: (leave) => askLeaveTrainingLoad() && centralCalendarMayBeLeft({ final: leave?.reload ? "switch" : false }) && calendarSettingsMayBeLeft({ final: "switch" }) && rolesMayBeLeft({ final: "switch" }) })) {
    // This shortcut lives outside the workspace menu, so a failed switch
    // must be visible here even when that menu is closed.
    const hint = action.closest(".builder-template-copy-row")?.querySelector("[data-builder-workspace-hint]");
    if (hint && state.workspaceSwitcher.error) {
      hint.setAttribute("role", "alert");
      hint.textContent = state.workspaceSwitcher.error;
    }
    return;
  }
  if (await handleNotificationAction(action, { openEventWeather: openEventWeatherFromNotification, openProgramRequests: notInViewWorkspace(openProgramRequests), openTestAssignment: notInViewWorkspace(openTestAssignment), openTestsToday: notInViewWorkspace(openTestsToday), openTestsResults: notInViewWorkspace(openTestsResults), openTrainingLoadAssignment: notInViewWorkspace(openTrainingLoadAssignment), openPlannedRpe: notInViewWorkspace(openPlannedRpeNotification), openTrainingLoadResults: notInViewWorkspace(openTrainingLoadResults), openCalendarQuestion: notInViewWorkspace((questionId) => openCalendarQuestion(questionId, athleteQuestionHandlers())), openWeeklyPlanFromNotification: notInViewWorkspace(openWeeklyPlanOnDate), openSpecificProgramFromNotification: notInViewWorkspace(openSpecificProgramFromNotification), confirmLeave: askLeaveTrainingLoad, discardLeave: discardTrainingLoadLeaveDrafts })) {
    renderMessages();
    return;
  }
  if (await handleMessageAction(action)) {
    renderNotifications();
    return;
  }
  if (action.dataset.action === "home") goHome();
  if (action.dataset.action === "imports-back-to-calendar") {
    // K5-4 3.2: the band exists only on the step the mark pushed, so the app's Back returns to the calendar's place.
    if (state.appHistoryDepth > 0 && importsReturnFor(appHistoryTopEntry())) window.history.back();
    return;
  }
  if (action.dataset.action === "brand-home") {
    closeMobileNav();
    if (document.body.classList.contains("athlete-mode")) {
      goHome();
    } else if (state.activeTab !== "coach-home") {
      if (!confirmLeaveTrainingLoad("coach-home")) return;
      pushAppHistory();
      state.activeTab = "coach-home";
      state.selectedProgramId = null;
      state.selectedTemplateId = null;
      state.navStack = [];
      collapseRailAfterNav();
      renderTabs();
      renderLibraryNav();
      await loadActiveTab();
    }
  }
  if (action.dataset.action === "home-open-club") {
    // The platform admin's Home: open one club in Settings (the club selected there).
    if (state.activeTab !== "organization") pushAppHistory();
    state.activeTab = "organization";
    state.organization.section = "athletes";
    state.organization.selectedClubId = action.dataset.clubId || "";
    state.organization.selectedTeamId = "";
    state.selectedProgramId = null;
    state.selectedTemplateId = null;
    state.navStack = [];
    state.athletesExpanded = false;
    state.weekSelectorOpen = false;
    state.openWeekCalendarOnLoad = false;
    collapseRailAfterNav();
    renderAthleteListState();
    renderTabs();
    renderLibraryNav();
    await loadActiveTab();
    return;
  }
  if (action.dataset.action === "home-add-athlete") {
    if (state.activeTab !== "organization") pushAppHistory();
    state.activeTab = "organization";
    state.organization.section = "athletes";
    state.organization.addFormOpen = true;
    state.selectedProgramId = null;
    state.selectedTemplateId = null;
    state.navStack = [];
    state.athletesExpanded = false;
    state.weekSelectorOpen = false;
    state.openWeekCalendarOnLoad = false;
    collapseRailAfterNav();
    renderAthleteListState();
    renderTabs();
    renderLibraryNav();
    await loadActiveTab();
  }
  if (action.dataset.action === "exit-confirm-stay") {
    closeAthleteExitConfirm();
    return;
  }
  if (action.dataset.action === "exit-confirm-exit") {
    confirmAthleteExit();
    return;
  }
  if (action.dataset.action === "sidebar-submenu-toggle") {
    const key = action.dataset.submenuKey || "";
    if (key) {
      const submenuEl = document.querySelector(`[data-sidebar-submenu="${key}"]`);
      const currentlyOpen = submenuEl?.classList.contains("is-open");
      state.sidebarSubmenuOpen[key] = !currentlyOpen;
      renderLibraryNav();
      if (!currentlyOpen && document.body.classList.contains("mobile-nav-open")) {
        submenuEl?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }
  closeNotificationsIfOutside(event.target);
  closeMessagesIfOutside(event.target);
  closeWorkspaceSwitcherIfOutside(event.target);
}

async function handleGlobalSubmit(event) {
  const messageForm = event.target.closest("[data-message-form]");
  if (!messageForm) return;
  event.preventDefault();
  await submitMessageForm(messageForm);
}

// Which swipes count, and where, is content-swipe.js's (an exercise's detail
// has its own, stricter rule; the tree and the weeks keep theirs).
function handleHorizontalSwipe(direction) {
  if (els.content.querySelector(".exercise-detail")) {
    const ids = state.exerciseDetail.ids || [];
    const currentIndex = ids.indexOf(state.exerciseDetail.currentId);
    if (direction < 0 && currentIndex <= 0) {
      returnToNodeParent();
      return;
    }
    moveExerciseDetail(direction);
    return;
  }

  if (state.navStack.length) {
    const siblingState = nodeSiblingState();
    if (direction > 0 && siblingState.canGoNext) {
      moveNodeSibling(1);
      return;
    }
    if (direction < 0 && siblingState.canGoPrevious) {
      moveNodeSibling(-1);
      return;
    }
    if (direction < 0) {
      state.navStack.pop();
      renderCurrentNode();
    }
    return;
  }

  if (state.activeTab === "weekly") {
    moveWeek(direction);
  }
}

function pushAppHistory() {
  ensureBackGuard();
  window.history.pushState({ optimove: true }, "", window.location.href);
  state.appHistoryDepth += 1;
  // Where the user was, for Back (app-history.js): one entry per history state.
  const entry = appHistoryEntryOf(state, { athleteCalendar: state.activeTab === "athlete-calendar" ? athleteCalendarPlace() : null });
  pushAppHistoryEntry(entry);
  // K4a: the step Open training pushes is the one that shows Back to calendar.
  claimAthleteCalendarReturn(entry);
  // K5-4: and so is the step a GPS mark's click pushes.
  claimImportsReturn(entry);
}

function ensureBackGuard() {
  if (state.backGuardReady || !state.currentUser) return;
  window.history.replaceState({ optimoveBase: true }, "", window.location.href);
  window.history.pushState({ optimoveGuard: true }, "", window.location.href);
  state.backGuardReady = true;
}

// hotfix/athlete-home-mobile-layout: for the athlete shell specifically, a
// Back press with nothing internal left to close must never hand control
// straight to the browser's native confirm() - it shows the styled
// Exit OptiMove? modal instead (Stay/Exit), matching this app's own visual
// language rather than an OS-level dialog. The coach shell's existing
// window.confirm() flow below is completely untouched.
// handleAppBack's answer when Back would have left the current screen but
// the coach chose to stay (Dashboards UX H2: an unsaved Dashboards layout).
const BACK_STAYED = "stayed";

function handleBrowserBack() {
  if (state.allowBrowserExit) return;
  if (athleteQuestionsBrowserBack()) return; // K2b-2a-3
  if (state.appHistoryDepth > 0) {
    state.appHistoryDepth -= 1;
    const leftTab = state.activeTab;
    beginAppBack(popAppHistoryEntry());
    let result;
    let done;
    try {
      result = handleAppBack();
    } finally {
      // Never left over for a later press outside a popstate (a back button).
      done = endAppBack();
    }
    const { entry, taken } = done;
    // A press that closed an overlay keeps the place it did not use: the
    // next Back still returns there (an entry of this same tab is used up).
    const unused = !taken && result && result !== BACK_STAYED && entry && entry.tab !== leftTab;
    if (result === BACK_STAYED || unused) {
      // The browser has already stepped back one entry - put it back, so the
      // address bar and the next Back press behave as if nothing happened.
      window.history.pushState({ optimove: true }, "", window.location.href);
      state.appHistoryDepth += 1;
      pushAppHistoryEntry(entry);
    }
    return;
  }
  if (handleAppBack()) {
    window.history.pushState({ optimoveGuard: true }, "", window.location.href);
    return;
  }
  if (isAthleteMode()) {
    // Re-arm the guard state immediately - the browser has already moved
    // back one entry by the time this popstate handler runs, so this
    // restores the address bar to where it was BEFORE showing the modal.
    // Exit (confirmAthleteExit) is the only path that's allowed to
    // actually move past this guard again.
    window.history.pushState({ optimoveGuard: true }, "", window.location.href);
    openAthleteExitConfirm();
    return;
  }
  if (window.confirm("Exit OptiMove?")) {
    state.allowBrowserExit = true;
    window.history.back();
    return;
  }
  window.history.pushState({ optimoveGuard: true }, "", window.location.href);
}

function restoreAppPlace(place) {
  state.activeTab = place.tab;
  state.selectedProgramId = null;
  state.selectedTemplateId = null;
  state.navStack = [];
  state.athletesExpanded = false;
  state.weekSelectorOpen = false;
  state.openWeekCalendarOnLoad = false;
  if (place.calendar) restoreCentralCalendarPlace(place.calendar);
  // K4a: the athlete's Calendar as it was left (its week, day and scroll), never its defaults.
  if (place.athleteCalendar) restoreAthleteCalendarPlace(place.athleteCalendar);
  renderAthleteListState();
  renderTabs();
  renderLibraryNav();
  detached(loadActiveTab(), "open-tab");
}

function handleAppBack() {
  const taxonomy = closeTaxonomyDialog(els.content, renderOrganizationPanel);
  if (taxonomy !== null) return taxonomy || BACK_STAYED;
  if (!els.mediaModal?.hidden) {
    closeMedia();
    return true;
  }
  if (state.activeTab === "templates" && state.templatePreview?.weeklyAssign?.open) {
    if (state.templatePreview.weeklyAssign.sending) return BACK_STAYED;
    void handleBuilderAction({ dataset: { action: "builder-tw-assign-close" } });
    return true;
  }

  // feature/mobile-messages-fullscreen: menu -> Hide-confirm -> thread-to-
  // list -> close-Messages, in that exact priority order - see
  // handleMessagesBack()'s own comment in messages.js for why this lives
  // there (shared with the Escape handler below) and why only the last
  // two steps are gated to mobile.
  if (handleMessagesBack()) return true;

  if (state.athleteExitConfirmOpen) {
    closeAthleteExitConfirm();
    return true;
  }

  if (state.mobileNavOpen) {
    closeMobileNav();
    return true;
  }

  if (state.activeTab === "builder" && state.builder.weeklyAssign?.sending) return BACK_STAYED;
  const exerciseLayer = closeTopExerciseLayer();
  if (exerciseLayer) return exerciseLayer;

  // Central calendar (K1b): an open item panel closes before anything else
  // of the screen (the Training Load drawers' own rule).
  const calendar = closeCentralCalendarPanel(renderCentralCalendar);
  if (calendar) return calendar; // a kept form: BACK_STAYED

  // Drilled into a node (domain/category/section) from inside the Specific
  // Program overlay: step back ONE level and stay inside the overlay - this
  // must run before the overlay-close check below, otherwise Back from a
  // drilled-in node used to skip straight past the section/exercise list
  // and close the whole overlay instead of just stepping up one level
  // (reported live as exercises "disappearing" - the overlay closed under
  // the user rather than showing the level above).
  if (state.navStack.length) {
    state.navStack.pop();
    renderCurrentNode();
    return true;
  }

  // A Specific Program open as an internal overlay must close on Back
  // before the browser is ever allowed to leave the app/tab - there is no
  // "unsaved changes" state inside this read-only detail view today, so
  // closing here is always safe (see closeSpecificProgramOverlay's own
  // comment for what "close" actually touches - never els.toolbar). Only
  // reached once navStack is empty (see above) - i.e. the user is already
  // at the overlay's own root day/block list.
  if (closeSpecificProgramOverlay()) return true;

  // Imports P4: the phone's period sheet closes before anything else of the screen (a hidden athlete list included).
  // P5: the help closes first, and the focus goes back to "How importing works".
  const backHelp = Boolean(state.trainingLoad?.gpexe?.helpOpen);
  if (state.activeTab === "training-load" && state.trainingLoad.section === "imports" && closeFixFromKey(renderTrainingLoad)) return true;
  if (state.activeTab === "training-load" && state.trainingLoad.section === "imports" && closePeriodSheet(state.trainingLoad?.gpexe)) {
    renderTrainingLoad();
    if (backHelp) document.querySelector(".imports-help-open")?.focus?.({ preventScroll: true });
    return true;
  }

  if (state.activeTab === "training-load" && ["variables", "source-fields", "mappings", "board", "references"].includes(state.trainingLoad.section)) {
    const back = els.content.querySelector("[data-mb-board-return], .metric-variables-back, .tl-reference-workspace [data-action='training-load-section'][data-section='variables']");
    if (back) {
      if (back.disabled) return BACK_STAYED;
      back.click();
      return true;
    }
  }

  if (state.weekSelectorOpen) {
    state.weekSelectorOpen = false;
    renderWeeklyRoot(state.lastWeeklyData);
    return true;
  }

  if (state.athletesExpanded) {
    state.athletesExpanded = false;
    renderAthleteListState();
    return true;
  }

  // The athlete shell's own root/landing tab is athlete-home (no separate
  // Home nav item exists - see goHome()); the coach shell's is Home (K1b,
  // D1: the rail's Calendar is the central calendar now, and the weekly
  // plan without a picked athlete is only "No athlete selected.").
  // The place the last in-app step left (app-history.js): the tab, and the
  // calendar's view, week, day and open panel. Asked the same as a tab click.
  // K3 (2.6): Back waits while Save and link is running.
  if (state.activeTab === "builder" && state.builder.k3?.saving && !state.builder.k3.saved) return BACK_STAYED;
  const backTo = takeAppBackEntry(state.activeTab);
  if (backTo) {
    if (!confirmLeaveTrainingLoad(backTo.tab)) return BACK_STAYED;
    restoreAppPlace(backTo);
    return true;
  }
  // A stale place of this same tab: one more step back, to the next older
  // place (its popstate pops it); Home only once the stack is empty.
  if (skipStaleAppBackEntry(state.activeTab) && state.appHistoryDepth > 0) {
    window.history.back();
    return true;
  }

  const rootTab = isAthleteMode() ? "athlete-home" : "coach-home";
  if (state.activeTab !== rootTab) {
    if (!confirmLeaveTrainingLoad(rootTab)) return BACK_STAYED;
    state.activeTab = rootTab;
    state.selectedProgramId = null;
    state.selectedTemplateId = null;
    state.openWeekCalendarOnLoad = false;
    renderTabs();
    renderLibraryNav();
    detached(loadActiveTab(), "open-tab");
    return true;
  }

  return false;
}

// hotfix/athlete-home-mobile-layout: the athlete-only "confirm before
// leaving the app" flow, reusing the exact same allowBrowserExit/
// window.history.back() mechanism the coach shell's native confirm()
// already relies on above - Exit here is not a new exit path, just a
// styled trigger for the same one.
function openAthleteExitConfirm() {
  if (!els.exitConfirmModal) return;
  state.athleteExitConfirmOpen = true;
  renderAthleteExitConfirmModal();
}

function closeAthleteExitConfirm() {
  if (!state.athleteExitConfirmOpen) return;
  state.athleteExitConfirmOpen = false;
  renderAthleteExitConfirmModal();
}

// The only function that is ever allowed to set allowBrowserExit for the
// athlete shell - a single real exit, never re-showing this same modal for
// the resulting popstate (handleBrowserBack's very first line returns
// immediately once allowBrowserExit is true).
function confirmAthleteExit() {
  state.athleteExitConfirmOpen = false;
  renderAthleteExitConfirmModal();
  state.allowBrowserExit = true;
  window.history.back();
}

function renderAthleteExitConfirmModal() {
  if (!els.exitConfirmModal) return;
  els.exitConfirmModal.hidden = !state.athleteExitConfirmOpen;
}

async function loadAthletes() {
  document.body.classList.remove("login-mode");
  setStatus("Loading");
  try {
    const data = await api("/api/admin/athletes");
    state.athletes = data.adminRows || [];
    athleteRosterPending = false;
    // organization-actions.js reuses this same function as its post-mutation
    // athlete-roster reload (create/archive/restore athlete, coach/team/club
    // relationship archive/restore - see handleOrganizationAction's
    // loadAthletes call sites) - Home's "today" overview lists exactly this
    // roster (GET /api/athletes/today, filtered the same way), so every one
    // of those mutations must invalidate it too, not just the initial
    // session bootstrap call this function also serves as.
    invalidateCoachHomeCache();
    // The central calendar's teams, chips and cards follow the same roster
    // and memberships (K1b) - the same reasoning.
    invalidateCentralCalendarCache();
    const athleteParam = new URLSearchParams(window.location.search).get("athlete");
    const requestedAthlete = state.athletes.find((athlete) => athlete.athlete_id === athleteParam);
    state.selectedAthleteId = requestedAthlete?.athlete_id || state.athletes[0]?.athlete_id || null;
    renderAthleteList();
    await loadActiveTab();
    setStatus("Online");
  } catch (error) {
    setStatus("Error");
    renderError(error);
  }
}

// Roles R4-4: a notification is the person's, not the workspace's. In a view workspace (club_view / team_view) a
// notification that opens a module goes to Home instead: the module is not reachable there (its menu entry is hidden).
// The view module (view-modules.js) a notification opener belongs to; an opener of no module never opens in a view
// workspace (the calendar question opener is an athlete's).
function viewModuleOfOpener(open) {
  if (open === openProgramRequests || open === openWeeklyPlanOnDate || open === openSpecificProgramFromNotification) return "programs";
  // V-4: Tests Today is not opened in V (GET /today writes the day's occurrences): its link stays Home.
  if (open === openTestsToday) return "";
  if (open === openTestAssignment) return "tests";
  if (open === openTestsResults) return "tests_results";
  if (open === openTrainingLoadAssignment || open === openPlannedRpeNotification || open === openTrainingLoadResults) return "load_athlete";
  return "";
}

function notInViewWorkspace(open) {
  return (...args) => {
    // Every notification opener leaves Settings without loadActiveTab: the Club licence island goes with it.
    leaveClubLicence();
    leaveRolesLayers();
    void syncSettingsNavigation();
    if (!isViewWorkspace()) return open(...args);
    // V-0: once a module opens for a view workspace (its V step), that module's notification links open too.
    if (viewModuleOpen(viewModuleOfOpener(open))) return open(...args);
    state.activeTab = "coach-home";
    return loadActiveTab();
  };
}

async function loadActiveTab() {
  if (state.activeTab !== "organization" || state.organization.section !== "sourceConnections") setImportSourceEntry(false);
  disposeGpsSources();
  disposeAthleteReportIsland();
  if (state.activeTab !== "weekly") unmountWeeklyLayout();
  if (isAthleteMode() && state.activeTab === "coach-home") state.activeTab = "athlete-home";
  renderTabs();
  renderLibraryNav();
  // Roles R4-4: the Club licence and role-layer islands live only in Settings; leaving it unmounts them at once.
  if (state.activeTab !== "organization") {
    leaveClubLicence();
    leaveRolesLayers();
    void syncSettingsNavigation();
  }
  if (state.activeTab === "athlete-settings") return renderAthleteSettings();
  if (state.activeTab === "coach-account") return renderCoachAccount();
  if (state.activeTab === "athlete-library") return renderAthleteLibrary();
  // Switching between Settings sub-tabs (Overview/Users/Clubs/Teams/Athletes/
  // Tags & Presets/Join links) keeps state.activeTab === "organization" the
  // whole time - every one of those clicks routes through here. Reuse
  // whatever's already cached instead of re-fetching the full
  // /api/organization payload on every single sub-tab click; a genuine first
  // entry into Settings this session (state.organization.data still null)
  // still fetches, since renderOrganizationPanel falls back to `refresh ||
  // !state.organization.data`. Explicit refreshes (mutations, workspace
  // switch - see onWorkspaceChanged) call renderOrganizationPanel()/
  // refreshOrganizationData() directly and are untouched by this.
  if (state.activeTab === "organization") {
    try { await verifyWorkspace(); } catch { return; }
    if (state.activeTab !== "organization" || state.workspaceConflict) return;
    // Coming back to Settings is the other way into Data sources (the first
    // is its sub-tab button): read the chosen team again. This belongs on
    // the entry event, never in renderOrganizationPanel itself - that one is
    // also the Data sources repaint, so a reset there would loop.
    if (state.organization.section === "dataSources") enterDataSourcesSection();
    if (state.organization.section === "sourceConnections") enterSourceConnectionsSection();
    if (state.organization.section === "storage") enterStorageAdminSection();
    if (state.organization.section === "icons") enterIconGallery();
    if (state.organization.section === "calendar") enterCalendarSettingsSection();
    if (state.organization.section === "roles") enterRolesSection();
    // Users reads the club's roles and who holds them again on entry (a role may have changed in Roles meanwhile).
    if (state.organization.section === "users") markRolesUsersStale();
    return renderOrganizationPanel({ refresh: false });
  }
  if (state.activeTab === "coach-home") return loadCoachHome();
  if (state.activeTab === "central-calendar") return loadCentralCalendar();
  if (state.activeTab === "athlete-home") return loadAthleteHome();
  if (state.activeTab === "athlete-training-report" && isAthleteMode()) return renderAthleteReportSurface(false);
  if (state.activeTab === "athlete-report-manager" && !isAthleteMode()) return renderAthleteReportSurface(true);
  if (state.activeTab === "athlete-system-template") {
    if (!isAthleteMode() && state.currentUser?.activeWorkspace?.type === "platform" && !viewModuleOpen("dashboards")
        && state.trainingLoad.analysis.athleteEditor?.owner === state.currentUser.id) {
      return renderAthleteReportSurface(true,true);
    }
    state.activeTab = isAthleteMode() ? "athlete-home" : "coach-home";
    return loadActiveTab();
  }
  if (state.activeTab === "athlete-calendar") return loadAthleteCalendarTab();
  if (state.activeTab === "weekly") return loadWeekly();
  if (state.activeTab === "programs") return loadPrograms();
  if (state.activeTab === "templates") return loadTemplates();
  if (state.activeTab === "coaches") return loadCoaches();
  if (state.activeTab === "builder") return loadBuilder();
  if (state.activeTab === "tests") return loadTests({ setLoading, renderTests });
  if (state.activeTab === "training-load") return loadTrainingLoad();
  return loadExercises({ renderExercises, setLoading });
}

async function loadCoaches({ forceRefresh = false } = {}) {
  els.context.textContent = "Coach directory";
  els.title.textContent = "Coaches";
  els.toolbar.innerHTML = "";
  return loadCoachesAction({ setLoading, renderCoaches, forceRefresh });
}

async function loadCoachHome({ forceRefresh = false } = {}) {
  coachHomePicker = { mode: "", query: "" };
  state.navStack = [];
  els.context.textContent = "Overview";
  els.title.textContent = "Home";
  els.toolbar.innerHTML = "";
  if (isViewWorkspace()) {
    state.coachHome.viewReadOnly = true;
    renderCoachHome({ rows: viewModuleOpen("athletes") ? coachHomeViewRoster(state.athletes || []) : [] });
    return loadCoachHomeExtras({ onChange: refreshCoachHomeSection, forceRefresh });
  }
  // The calendar's dots, the chosen day and the exercise and program strips
  // load beside the roster, each drawing its own card when it arrives.
  if (state.currentUser?.activeWorkspace?.type !== "platform") detached(loadCoachHomeExtras({ onChange: refreshCoachHomeSection, forceRefresh }), "open-tab");
  return loadCoachHomeData({ setLoading, renderCoachHome, forceRefresh });
}

// Central calendar (K1b, docs/ai/central-calendar-k1b-plan.md): the rail's
// Calendar item. One read per visible range (central-calendar-data.js);
// the shell paints the title and the workspace, the module the rest.
async function loadCentralCalendar({ forceRefresh = false } = {}) {
  state.navStack = [];
  els.context.textContent = coachHomeWorkspaceLabel(state.currentUser?.activeWorkspace);
  els.title.textContent = "Calendar";
  els.toolbar.innerHTML = "";
  renderCentralCalendar();
  await loadCentralCalendarData({ render: renderCentralCalendar, forceRefresh });
}

function renderCentralCalendar() {
  if (state.activeTab !== "central-calendar") return;
  // K6: the Weekly plan's switcher flow ends when the calendar is back on screen.
  state.centralCalendar.weeklyFlow = null;
  // A repaint keeps the chip rows' sideways scroll and the focused control.
  const snapshot = captureCentralCalendarView(els.content.querySelector(".central-calendar"));
  els.content.innerHTML = renderCentralCalendarHtml(state.centralCalendar, {
    today: localDateIso(), layout: centralCalendarLayout(), roster: centralCalendarRosterIndex(),
    // K2a-2: New event where this workspace may create one; the event form's athletes.
    canCreate: centralCalendarCanCreateEvents(), eventRoster: centralCalendarEventRoster(),
    // The event saves left unconfirmed in this workspace, each with Check result.
    uncertainWrites: centralCalendarUncertainWrites(),
  });
  const calendar = els.content.querySelector(".central-calendar");
  if (calendar?.querySelector(".cc-sheet")) {
    for (const region of calendar.children) {
      if (!region.classList.contains("cc-body") && !region.classList.contains("k3-sheet-layer")) region.inert = true;
    }
    const background = calendar.querySelector(".cc-main");
    if (background) background.inert = true;
  }
  restoreCentralCalendarView(calendar, snapshot);
  bindCentralCalendarGestures(calendar);
  bindCentralCalendarTimePicker(calendar, state.centralCalendar.form);
  // K6: the chosen athlete's pill stays in view after every repaint.
  athleteSwitcherScrollIntoView(els.content);
}

// D14: the item panel's button to the Training Load activity - the detail
// when the card holds one activity (the hand-off Athletes -> Activities
// already makes), Activities on that day when it folds several. The TL
// Activities screen may still hold a roster write in flight or a result not
// confirmed (phase 5a3b): its own question is asked BEFORE the tab changes,
// so a "No" leaves the calendar exactly as it was; after a "Yes" the roster
// state is dropped here, so the reused TL branches never ask twice.
// K5-1: `tab: "roster"` opens the activity on its Roster tab (the pair of
// assignments the GPEXE review hand-off makes, training-load-actions.js).
async function openTrainingLoadFromCalendar({ activityId, date, tab = "" }) {
  if (!confirmLeaveTrainingLoad("training-load")) return;
  const cal = state.trainingLoad.calendar;
  if (!activityId || activityId !== cal.selectedActivityId) {
    if (!rosterMayBeLeft()) return;
    resetActivityRoster(activityId || null);
  }
  pushAppHistory();
  state.activeTab = "training-load";
  state.navStack = [];
  state.selectedProgramId = null;
  state.selectedTemplateId = null;
  els.context.textContent = "Training load";
  els.title.textContent = "Training load";
  els.toolbar.innerHTML = "";
  renderTabs();
  renderLibraryNav();
  if (activityId) {
    await handleTrainingLoadAction({ dataset: { action: "training-load-results-view-activity-in-calendar", activityId, date } }, { renderTrainingLoad, openWeeklyPlanForAthleteOnDate });
    const tlCal = state.trainingLoad.calendar;
    // The coach may have left meanwhile, or another roster's own question kept Training Load where it was.
    if (tab === "roster" && state.activeTab === "training-load" && tlCal.selectedActivityId === activityId && tlCal.roster) {
      tlCal.activityDetailTab = "overview";
      tlCal.roster.userPickedTab = true;
      renderTrainingLoad();
    }
    return;
  }
  // The day: Activities' own day selection (its week change and shared-week
  // sync included), then the section's read, instant when that week is cached.
  setTrainingLoadSection("today");
  await handleTrainingLoadAction({ dataset: { action: "training-load-calendar-select-day", date } }, { renderTrainingLoad, openWeeklyPlanForAthleteOnDate });
  await loadTrainingLoadSectionData("today", renderTrainingLoad);
  renderTrainingLoad();
}

// K5-1 (central-calendar-k5-12-contract.md 1.2): an RPE request's schedule in
// Training Load › Schedule, on the week of its day. Training Load's leave
// guard first, then the calendar's place for Back, then the tab.
async function openTrainingLoadScheduleFromCalendar({ scheduleId, date }) {
  if (!confirmLeaveTrainingLoad("training-load")) return;
  pushAppHistory();
  state.activeTab = "training-load";
  state.navStack = [];
  state.selectedProgramId = null;
  state.selectedTemplateId = null;
  els.context.textContent = "Training load";
  els.title.textContent = "Training load";
  els.toolbar.innerHTML = "";
  renderTabs();
  renderLibraryNav();
  setTrainingLoadSection("schedule");
  const nav = state.trainingLoad.weekly.schedule;
  nav.weekStart = weekMondayIso(date);
  nav.selectedDate = date;
  renderTrainingLoad();
  // The section's own reads, as loadTrainingLoad makes them for Schedule.
  await Promise.all([loadTrainingLoadSectionData("schedule", renderTrainingLoad), loadPlannedRpeSetting()]);
  if (state.activeTab !== "training-load" || state.trainingLoad.section !== "schedule") return;
  await handleTrainingLoadAction({ dataset: { action: "training-load-open-external-schedule", scheduleId } }, { renderTrainingLoad, openWeeklyPlanForAthleteOnDate });
}

// K5-1: a test schedule's day in Tests › Today - the week and the day, then
// that schedule's day group (who has answered, the reminder).
async function openTestsDayFromCalendar({ scheduleId, date }) {
  pushAppHistory();
  state.activeTab = "tests";
  state.tests.section = "today";
  state.tests.scheduleDetail = null;
  state.tests.form = null;
  state.navStack = [];
  state.tests.weekly.today.weekStart = weekMondayIso(date);
  state.tests.weekly.today.selectedDate = date;
  renderTabs();
  renderLibraryNav();
  await loadTests({ setLoading, renderTests });
  if (state.activeTab !== "tests" || state.tests.section !== "today") return;
  await handleTestsAction({ dataset: { action: "tests-weekly-open-today-session", scheduleId, date } }, { renderTests: renderActiveTestsSurface });
}

// K5-4 (docs/ai/central-calendar-k5-4-contract.md 3.1): a GPS mark opens Training Load > Imports with its day chosen
// in Imports' own period chooser. Here: the leave question, the history step with its Back to calendar marker, and
// Training Load; central-calendar-imports-entry.js does the rest (Imports' own loader, chooseDay, the phone's sheet,
// the chosen day's read). The calendar writes nothing into Imports and never starts a search.
async function openImportsOnDay({ teamId, day }) {
  if (!confirmLeaveTrainingLoad("training-load")) return;
  // The coach goes to change what the marks count: the return reads them again (code review), never a stale "2 to review".
  clearGpsReview();
  setImportsReturn({ day });
  pushAppHistory();
  state.activeTab = "training-load";
  state.navStack = [];
  state.selectedProgramId = null;
  state.selectedTemplateId = null;
  els.context.textContent = "Training load";
  els.title.textContent = "Training load";
  els.toolbar.innerHTML = "";
  renderTabs();
  renderLibraryNav();
  const outcome = await enterImportsOnDay({
    teamId, day, render: renderTrainingLoad,
    phone: Boolean(window.matchMedia?.(IMPORTS_PHONE_QUERY)?.matches),
    scrollToChooser: () => els.content.querySelector(".gps-date-focus, #imports-period")?.scrollIntoView?.({ block: "start" }),
    stillThere: () => state.activeTab === "training-load",
  });
  // Imports opened as it was (busy, or the day refused): the band says the day was not chosen (UX review).
  setImportsReturnOutcome(outcome);
  if (state.activeTab === "training-load") renderImportsBackBand();
}

// "05.11.", as Imports' own period chooser writes a day.
function shortImportsDay(day) {
  return `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
}

// Back to calendar on Imports (contract 3.2): drawn on every Training Load paint from the step's marker, so a reload of
// Training Load draws it again and a later step never keeps it.
function renderImportsBackBand() {
  const back = importsReturnFor(appHistoryTopEntry());
  const existing = els.toolbar.querySelector(".cc-imports-back");
  if (!back) {
    existing?.remove();
    return;
  }
  const html = `<div class="cc-imports-back"><button type="button" class="plain-button cc-imports-back-button" data-action="imports-back-to-calendar"><span aria-hidden="true">‹</span> Back to calendar</button><span class="cc-imports-back-day">${escapeHtml(centralCalendarLongDate(back.day))}</span>${back.notChosen ? `<p class="cc-imports-back-note" role="status">${escapeHtml(`Imports is busy, so ${shortImportsDay(back.day)} was not chosen. Choose it under Find new sessions once the search or import is done.`)}</p>` : ""}</div>`;
  if (existing) existing.outerHTML = html;
  else els.toolbar.insertAdjacentHTML("beforeend", html);
}

function coachWeatherScope(user) {
  return JSON.stringify(["coach", user?.id, user?.activeWorkspace?.type, user?.activeWorkspace?.scopeId]);
}

function renderCoachHome({ rows, error, clubs = [] }) {
  coachHomeRows = rows || [];
  // A late answer (the roster, the clubs) never draws Home over the screen the user opened meanwhile;
  // opening Home again reads it again. The calendar's render has the same guard.
  if (state.activeTab !== "coach-home") return;
  // A redraw (the athlete list opening, a background refresh) keeps every
  // strip where the coach left it and the focus where it was.
  const view = captureCoachHomeView(els.content.querySelector(".coach-home"));
  const viewHome = { rows: coachHomeRows, picker: coachHomePicker, home: state.coachHome };
  els.content.innerHTML = isViewWorkspace()
    ? renderViewHomeHtml(state.currentUser, viewSettingsSections(), {
      ...viewHome,
      showCalendar: viewModuleOpen("calendar") && viewModuleOpen("athletes"),
      showPlans: viewModuleOpen("athletes") && viewModuleOpen("programs"),
      showPrograms: viewModuleOpen("programs"),
    })
    : renderCoachHomeHtml({ ...viewHome, error, user: state.currentUser, clubs });
  const home = els.content.querySelector(".coach-home");
  mountCoachHomeCalendar(home, clubs);
  const workspace = state.currentUser?.activeWorkspace;
  const club = clubs.find(item => String(item.id) === String(workspace?.type === "club" ? workspace.scopeId : workspace?.clubId));
  const privateDay = workspace?.type === "private_coach" ? coachHomeSelectedDate() : null;
  const access = homeCalendarAccess(state.currentUser);
  mountWeatherHome(home, { scope: coachWeatherScope(state.currentUser), viewerId: state.currentUser?.id,
    privateDay, ...(!privateDay && !access?.plan && !access?.load ? { locationReady: true, rows: [] } : {}),
    clubCity: club?.city ? [club.city, club.country].filter(Boolean).join(", ") : undefined });
  void renderHomeInstallReminder(home);
  restoreCoachHomeView(home, view);
  bindCoachHomeCarousels(home, { onNearEnd: loadMoreCoachHomeOnNearEnd });
  const dialog = els.content.querySelector(".coach-home-picker");
  if (dialog) {
    dialog.showModal();
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeCoachHomePicker(); });
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeCoachHomePicker();
    });
    dialog.querySelector("input")?.focus();
  }
}

function mountCoachHomeCalendar(home, clubs) {
  const container = home?.querySelector("[data-coach-home-calendar]");
  const user = state.currentUser;
  const access = homeCalendarAccess(user);
  if (!container || !access) return;
  const workspace = user.activeWorkspace;
  void import("./react-build/islands.js").then(({ mountIsland, CoachHomeCalendar }) => {
    if (!container.isConnected || user !== state.currentUser || state.activeTab !== "coach-home") return;
    const mounted = mountIsland(container, CoachHomeCalendar, {
      identity: JSON.stringify([user.id, workspace.type, workspace.scopeId, access]),
      workspace, access, clubs,
      onWeatherActivities: (answer) => {
        if (container.isConnected && user === state.currentUser && state.activeTab === "coach-home") {
          updateWeatherActivities(coachWeatherScope(user), answer);
        }
      },
      athleteImages: new Map((state.athletes || []).filter((athlete) => athlete.athlete_uuid && athlete.athlete_image_url)
        .map((athlete) => [athlete.athlete_uuid, athlete.athlete_image_url])),
      onPlan: ({ date, key, scope }) => {
        if (state.activeTab !== "coach-home" || user !== state.currentUser) return;
        state.centralCalendar.filters = { teamIds: scope.teamIds, kinds: [], eventKinds: [], showCancelled: false };
        Object.assign(state.centralCalendar.switcher, { athleteKey: "", answer: null, status: "idle" });
        openCentralCalendarAt({ date, key });
        openCentralCalendarFromRail();
      },
      onPlayer: ({ athlete, date, players }) => {
        if (state.activeTab !== "coach-home" || user !== state.currentUser || !homeCalendarAccess(user)?.players) return;
        const rosterId = centralCalendarRosterIndex().get(athlete.id);
        const platform = workspace.type === "platform";
        if (!rosterId && !platform) return;
        const flow = weeklyFlowFromHome(players.map(({ id }) => id), athlete.id);
        if (!rosterId) {
          void openWeeklyPlanForAthleteOnDate(athlete.id, date, { flow: { ...flow, homeAthleteUuid: athlete.id } });
          return;
        }
        void openWeeklyPlanForAthleteOnDate(rosterId, date, { flow });
      },
      onCreate: ({ date, scope, teamName }) => {
        if (state.activeTab !== "coach-home" || user !== state.currentUser || !homeCalendarAccess(user)?.create) return;
        state.centralCalendar.filters = { teamIds: scope.teamIds, kinds: [], eventKinds: [], showCancelled: false };
        openCentralCalendarAt({ date });
        openCentralCalendarFromRail();
        const target = scope.teamId && teamName ? { kind: "team", id: scope.teamId, name: teamName } : null;
        detached(openCreateForm(renderCentralCalendar, { day: date, target }), "home-calendar-new-event");
      },
      onReports: (target) => {
        if (state.activeTab !== "coach-home" || user !== state.currentUser || !homeCalendarAccess(user)?.dashboard) return;
        detached(openCoachHomeDashboard(target), "home-calendar");
      },
    }, { name: "coach_home_calendar" });
    const cleanup = new MutationObserver(() => {
      if (container.isConnected) return;
      cleanup.disconnect();
      mounted.unmount();
    });
    cleanup.observe(els.content, { childList: true });
  });
}

async function openCoachHomeDashboard({ scope, date, activityId }) {
  if (!confirmLeaveTrainingLoad("training-load")) return;
  const user = state.currentUser;
  setHomeDashboardOrganization(scope);
  const options = { renderTrainingLoad, openWeeklyPlanForAthleteOnDate };
  if (activityId) {
    await openTrainingLoadFromCalendar({ activityId, date });
    if (state.activeTab !== "training-load" || state.currentUser !== user || state.trainingLoad.calendar.selectedActivityId !== activityId) return;
    return handleTrainingLoadAction({ dataset: { action: "training-load-analysis-open-in-analysis" } }, options);
  }
  setTrainingLoadSection("analysis");
  if (!await openLibraryTab({ libraryTab: "training-load" }) || state.activeTab !== "training-load" || state.currentUser !== user) return;
  return handleTrainingLoadAction({ dataset: { action: "training-load-analysis-choose-activity", date } }, options);
}

// One Home card drawn again once its data changed (coach-home-actions.js
// renderCoachHomeSection), never while another screen is open.
function refreshCoachHomeSection(section, appended) {
  if (state.activeTab !== "coach-home") return;
  renderCoachHomeSection(els.content, section, { rows: coachHomeRows, appended, onNearEnd: loadMoreCoachHomeOnNearEnd });
  const user = state.currentUser;
  if (section === "day" && user?.activeWorkspace?.type === "private_coach") {
    mountWeatherHome(els.content.querySelector(".coach-home"), {
      scope: coachWeatherScope(user), viewerId: user.id, privateDay: coachHomeSelectedDate(),
    });
  }
}

// After a failed page only its Try again loads it again, never a scroll.
function loadMoreCoachHomeOnNearEnd(track) {
  if (track === "exercises" && !state.coachHome.exercises.moreError) void loadMoreCoachHomeExercises({ onChange: refreshCoachHomeSection });
}

// The open athlete list's rows for the search field (coach-home.js).
function coachHomePickerListHtml() {
  return renderCoachHomeAthleteRows(coachHomePickerRows(coachHomeRows, coachHomePicker, state.coachHome), coachHomePicker);
}

function closeCoachHomePicker() {
  const mode = coachHomePicker.mode;
  els.content.querySelector(".coach-home-picker")?.close();
  coachHomePicker = { mode: "", query: "" };
  els.content.querySelector(`[data-action="coach-home-picker-open"][data-mode="${mode}"]`)?.focus();
}

// `deepLink`: Home was opened by a notification click (or another deep link), so the questions' prompt is not shown.
async function loadAthleteHome({ forceRefresh = false, deepLink = false } = {}) {
  // K2b-2a-3: only the latest Home load may show the questions' prompt.
  const load = beginAthleteHomeLoad();
  state.navStack = [];
  els.context.textContent = "Home";
  els.title.textContent = "Home";
  els.toolbar.innerHTML = "";
  // A new load starts at "loading": an earlier failure is not shown while this one runs (only its own failure is).
  state.lastAthleteHomeError = "";
  // Training load's own Session feedback card is deliberately NOT part of
  // the cached GET /api/athlete-home payload (see training-load-data.js's
  // own header comment - rated/not-rated status changes on nearly every
  // visit, most of all right after a submit) - fetched as its own,
  // uncached, parallel call instead.
  return Promise.all([
    loadAthleteHomeData({ setLoading, renderAthleteHome, forceRefresh }),
    loadTrainingLoadAthleteToday().then(renderAthleteHomeFromCache),
    // Owner, 2026-11-16 (item 2): the "This week" row counts the sessions waiting for her rating.
    loadTrainingLoadAthleteHomeWeek(renderAthleteHomeFromCache),
    refreshAthleteReportEntry(),
    // Her events of the next 14 days (K2b-1e, D28): her own GET /api/calendar, painted into Home's section.
    loadAthleteHomeEvents({ render: renderAthleteHomeFromCache, forceRefresh }),
    // Her open questions of events (K2b-2a-3): the card at the top of Home, and the soft prompt once the reads settled.
    loadAthleteQuestions({ render: renderAthleteHomeFromCache }),
  ]).then((results) => {
    maybeShowAthleteQuestionsPrompt({ athleteMode: isAthleteMode(), deepLink, load });
    return results;
  });
}

// K2b-2a-3: the phone's Back (handleBrowserBack) on the questions' prompt is its Later, as Escape; the history entry the
// browser consumed is put back, so the next Back behaves as before. False when no prompt is open.
function athleteQuestionsBrowserBack() {
  if (!athleteQuestionsBack(athleteQuestionHandlers())) return false;
  window.history.pushState(state.appHistoryDepth > 0 ? { optimove: true } : { optimoveGuard: true }, "", window.location.href);
  return true;
}

// K2b-2a-3: the prompt's keys (registered before the app's Escape handler, which it stops when it handled one).
function handleAthleteQuestionsKeys(event) {
  handleAthleteQuestionsKeydown(event, athleteQuestionHandlers());
}

// K2b-2a-3: what the questions' Answer / Later / notification click call (athlete-questions-actions.js).
function athleteQuestionHandlers() {
  return {
    // Home is already loaded (the card, the prompt, or the notification path's loadHome): only the form opens, with no
    // second Home load (code review, LOW).
    openRpe: async (assignmentId) => {
      const current = beginRpeOpening();
      await openExternalAssignmentFromNotification(assignmentId, current);
      if (!current()) return "superseded";
      renderActiveTrainingLoadSurface();
    },
    openWellness: (assignmentId) => openTestAssignment(assignmentId),
    rpeFormOpenFor: (assignmentId) => String(state.trainingLoad.rpeForm?.externalAssignmentId || "") === String(assignmentId),
    wellnessFormOpenFor: (assignmentId) => String(state.tests.form?.assignmentId || "") === String(assignmentId) && state.tests.form?.canSubmit !== false,
    render: renderAthleteHomeFromCache,
    reload: () => loadAthleteQuestions({ render: renderAthleteHomeFromCache }),
    loadHome: async () => {
      state.activeTab = "athlete-home";
      state.navStack = [];
      renderTabs();
      renderLibraryNav();
      await loadAthleteHome({ deepLink: true });
    },
  };
}

// The athlete's Calendar (K4a, docs/ai/central-calendar-k4a-contract.md section 2): her week by days. `weekStart`
// (Home's See all) opens a given week; the rail opens the week last shown, this week at first.
async function openEventWeatherFromNotification(eventId, recovery) {
  const current = notificationActionGuard();
  if (!current()) return false;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(eventId)) return false;
  const account = state.currentUser?.id;
  try {
    const path = "/api/calendar/events/" + eventId + "/my-weather-place";
    const { event } = await api(recovery ? path + "?purpose=recovery" : path);
    if (!current() || state.currentUser?.id !== account || state.currentUser?.activeWorkspace?.type !== "athlete") return false;
    const html = eventWeatherPanelHtml(event, { athlete: true, recovery });
    if (!html) return false;
    els.content.querySelector("[data-weather-notice-dialog]")?.remove();
    const dialog = document.createElement("dialog");
    dialog.dataset.weatherNoticeDialog = "";
    dialog.setAttribute("aria-label", recovery ? "Training recovery" : "Training weather and hydration");
    dialog.innerHTML = '<form method="dialog"><button type="submit" class="plain-button">Close</button></form>' + html;
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    els.content.append(dialog);
    dialog.showModal();
    const disclosure = dialog.querySelector("details");
    disclosure.open = true;
    return true;
  } catch {
    return false;
  }
}

async function loadAthleteCalendarTab({ weekStart = "" } = {}) {
  state.navStack = [];
  els.context.textContent = "Your schedule";
  els.title.textContent = "Calendar";
  els.toolbar.innerHTML = "";
  return enterAthleteCalendar({ render: renderAthleteCalendar, weekStart, loadQuestions: () => loadAthleteQuestions() });
}

// A confirmed RPE answer given from the Calendar (the Training Load form it opened over itself): the week is read
// again once. Only a form the Calendar opened counts - one saved on Home and left open does not.
const athleteCalendarOpenedForms = new WeakSet();
const athleteCalendarSavedForms = new WeakSet();
let athleteCalendarLastForm = null; // the Calendar-opened form drawn last (K4b: an unconfirmed change closed)
let calendarMount;
function releaseCalendar() {
  if (!calendarMount) return;
  calendarMount.ui?.unmountIsland(calendarMount.host);
  calendarMount = null;
}

function paintCalendar(change) {
  if (!calendarMount?.host.isConnected) {
    releaseCalendar();
    els.content.innerHTML = '<div data-calendar-verification></div><div data-calendar-host><p role="status">Loading calendar…</p></div><div data-calendar-overlays></div>';
    const mount = calendarMount = { host: els.content.querySelector("[data-calendar-host]") };
    void import("./react-build/islands.js").then(ui => {
      if (calendarMount !== mount || !mount.host.isConnected || state.activeTab !== "athlete-calendar") return;
      mount.ui = ui;
      paintCalendar("gps");
    }).catch(() => {
      if (calendarMount !== mount || !mount.host.isConnected) return;
      mount.fallback = true;
      paintCalendar("fallback");
    });
  }
  const { ui, host, fallback } = calendarMount;
  if (athleteGpsRecovery() === "reload") {
    updateAthleteGpsNotice();
    return;
  }
  const slice = athleteCalendarState();
  const options = { questions: state.athleteQuestions?.rows || [] };
  if (ui) {
    ui.mountIsland(host, ui.AthleteCalendar, { slice: { ...slice }, ...options }, { name: "athlete_calendar" });
  } else if (fallback) {
    if (change === "gps") repaintAthleteCalendarGps(host, slice, options);
    else host.innerHTML = renderAthleteCalendarHtml(slice, options);
  }
  if (change !== "gps") els.content.querySelector("[data-calendar-overlays]").innerHTML = renderTrainingLoadAthleteOverlaysHtml();
  updateAthleteGpsNotice();
}

function renderAthleteCalendar(change) {
  if (state.activeTab !== "athlete-calendar") return;
  const form = state.trainingLoad.rpeForm;
  paintCalendar(change);
  if (change === "gps") return;
  if (form?.savedFeedback && athleteCalendarOpenedForms.has(form) && !athleteCalendarSavedForms.has(form)) {
    athleteCalendarSavedForms.add(form);
    const notice = form.mode === "change" ? "Your answer was changed." : "Your answer was saved.";
    detached(athleteCalendarAnswered({ render: renderAthleteCalendar, loadQuestions: () => loadAthleteQuestions(), notice }), "athlete-calendar-answered");
  }
  // K4b: a change refused as closed (answer_locked) reads the week again once, with no sentence (the form said it),
  // so the card shows "Answers closed at …".
  if (form?.mode === "change" && form.locked && athleteCalendarOpenedForms.has(form) && !athleteCalendarSavedForms.has(form)) {
    athleteCalendarSavedForms.add(form);
    detached(athleteCalendarAnswered({ render: renderAthleteCalendar, loadQuestions: () => loadAthleteQuestions(), notice: "" }), "athlete-calendar-locked");
  }
  // K4b: a change form the Calendar opened and closed while its result was not confirmed (the server may have written
  // it): the week is read again once, so the card never keeps a value read before the request.
  const left = athleteCalendarLastForm;
  athleteCalendarLastForm = form && athleteCalendarOpenedForms.has(form) ? form : null;
  if (left && left !== form && left.mode === "change" && left.unconfirmed && !athleteCalendarSavedForms.has(left)) {
    athleteCalendarSavedForms.add(left);
    detached(athleteCalendarAnswered({ render: renderAthleteCalendar, loadQuestions: () => loadAthleteQuestions(), notice: "" }), "athlete-calendar-unconfirmed");
  }
}

// The Calendar's buttons (contract 2.3). A planned session's or an RPE request's RPE opens the Training Load form over
// the Calendar (the form Home opens, Q4); an event question opens its form as Home's list does; a test opens Tests.
// Open training opens her Weekly plan on the card's day (one history step that holds the Calendar's place); the plan
// shows Back to calendar on that step.
function athleteCalendarHandlers() {
  const opened = () => {
    if (state.trainingLoad.rpeForm) athleteCalendarOpenedForms.add(state.trainingLoad.rpeForm);
  };
  const rateById = async (id, date, source) => {
    if (await openRpeFormOnDate(id, date, source)) opened();
    else athleteCalendarState().notice = "This session can't be rated right now.";
    renderAthleteCalendar();
  };
  return {
    render: renderAthleteCalendar,
    loadQuestions: () => loadAthleteQuestions(),
    rateQuestion: async (questionId) => {
      const answered = await answerAthleteQuestion(questionId, { ...athleteQuestionHandlers(), render: renderAthleteCalendar, reload: () => loadAthleteQuestions() });
      if (answered) opened();
      return answered;
    },
    rateSession: (id, date) => rateById(id, date, "planned"),
    openGps: row => openAthleteGpsReport(row, "athlete-calendar"),
    updateGpsNotice: updateAthleteGpsNotice,
    rateAssignment: (id, date) => rateById(id, date, "scheduled_external"),
    // K4b: Change on her own RPE request card opens the change form from her own weekly row (athlete-calendar-actions.js).
    changeAnswer: (row, { date, title } = {}) => {
      if (openRpeChangeFormFromRow(row, { date, title, dateLabel: date ? athleteCalendarDayLabel(date) : "" })) opened();
      renderAthleteCalendar();
    },
    openTest: async (assignmentId) => {
      pushAppHistory();
      await openTestAssignment(assignmentId);
    },
    openTraining: async ({ date, title }) => {
      // openWeeklyPlanOnDate pushes the one step (its entry holds the Calendar's place).
      setAthleteCalendarReturn({ date, title });
      await openWeeklyPlanOnDate(date);
    },
    // Back to calendar: the same step back as the phone's Back.
    back: () => {
      if (state.appHistoryDepth > 0) window.history.back();
      else handleAppBack();
    },
  };
}

function updateAthleteGpsNotice() {
  const check = els.content.querySelector("[data-calendar-verification]");
  if (check && state.activeTab === "athlete-calendar") {
    const overlays = els.content.querySelector("[data-calendar-overlays]");
    const host = els.content.querySelector("[data-calendar-host]");
    const locked = athleteGpsLocked();
    const reload = athleteGpsRecovery() === "reload";
    // During /me keep inputs mounted, but inaccessible. A verified mismatch
    // discards both the rendered tree and any in-flight private responses.
    host.hidden = overlays.hidden = locked;
    if (reload) {
      discardAthleteCalendar();
      releaseCalendar();
      host.replaceChildren();
      overlays.replaceChildren();
      state.trainingLoad.rpeForm = null;
    }
    check.innerHTML = !locked ? "" : !athleteGpsRecovery() ? '<p role="status">Checking your account…</p>' :
      `<p data-gps-notice role="status">${reload ? "Your session changed. Reload to check your account." : "Unable to verify your account. Check your connection."}
       <button type="button" class="plain-button" data-action="athlete-gps-recover">${reload ? "Reload" : "Retry"}</button></p>`;
    return;
  }
  const header = els.content.querySelector(".athlete-home-week-head, .athlete-calendar .ac-head");
  if (!header) return;
  header.parentElement.querySelector("[data-gps-notice]")?.remove();
  const recovery = athleteGpsRecovery();
  if (!recovery) return;
  const reload = recovery === "reload";
  header.insertAdjacentHTML("afterend", `<p data-gps-notice role="status">
    ${reload ? "Your session changed. Reload to check your account." : "Unable to verify your account. Check your connection."}
    <button type="button" class="plain-button compact-button" data-action="athlete-gps-recover">${reload ? "Reload" : "Retry"}</button></p>`);
}

function paintHomeWeek() {
  if (state.activeTab !== "athlete-home") return;
  const week = homeWeek();
  repaintAthleteHomeGps(els.content, week, athleteGpsWeek(week.from));
}

async function refreshAthleteGpsOnReturn(hidden) {
  if (!isAthleteMode() || state.currentUser?.activeWorkspace?.type !== "athlete") return;
  const verified = verifyAthleteGpsSession(hidden);
  if (state.activeTab === "athlete-calendar") updateAthleteGpsNotice();
  pauseHomeWeek();
  paintHomeWeek();
  if (state.activeTab === "athlete-calendar" && els.content.querySelector(".athlete-gps-mark")) {
    renderAthleteCalendar("gps");
  }
  const confirmed = await verified;
  updateAthleteGpsNotice();
  if (!confirmed || document.hidden || athleteGpsLocked()) return;
  if (state.activeTab === "athlete-calendar") {
    if (state.trainingLoad.rpeForm || els.content.querySelector(".athlete-calendar [data-event-weather][open]")) {
      return refreshCalendarGps(() => renderAthleteCalendar("gps"));
    }
    return loadAthleteCalendar({ render: renderAthleteCalendar, forceRefresh: true });
  }
  if (state.activeTab === "athlete-home") {
    refreshHomeRatings();
    return refreshHomeWeek(paintHomeWeek);
  }
}

async function openAthleteGpsReport(row, source) {
  if (state.activeTab !== source || !isAthleteMode() || !row?.reportId || !athleteGpsWeek(row.day).includes(row)) return;
  pushAppHistory();
  state.activeTab = "athlete-training-report";
  state.navStack = [];
  disposeAthleteReportIsland();
  renderTabs();
  renderLibraryNav();
  return renderAthleteReportSurface(false, false, {
    initialSelection: { day: row.day, activityId: row.activityId },
    initialReportId: row.reportId,
    backLabel: source === "athlete-home" ? "Back to Home" : "Back to calendar",
  });
}

// Home, the rail and More share one assignment check, even as Home repaints.
async function refreshAthleteReportEntry() {
  const generation = ++reportEntryGeneration;
  const context = athleteHomeContextKey();
  const result = await api("/api/training-load/athlete-reports/self").catch(() => null);
  if (generation !== reportEntryGeneration || !isAthleteMode() || context !== athleteHomeContextKey()) return;
  const available = Array.isArray(result?.reports) && result.reports.length > 0;
  if (available === state.athleteReportAvailable) return;
  state.athleteReportAvailable = available;
  renderLibraryNav();
  renderAthleteHomeFromCache();
}

// state.lastAthleteHomeData is the only way a training-load athlete action
// (rate a session, dismiss the saved confirmation) can redraw the WHOLE
// Home surface (header/wellness/today/week-strip/quick actions, not just
// its own card) without re-fetching GET /api/athlete-home itself.
let athleteReportIsland;
function disposeAthleteReportIsland() {
  if (!athleteReportIsland) return;
  athleteReportIsland.islands.unmountIsland(athleteReportIsland.host);
  athleteReportIsland=null;
}
async function mountAthleteReportIsland(host, name, props) {
  if (!host) return;
  const islands=await import('./react-build/islands.js');
  if (!host.isConnected) return;
  disposeAthleteReportIsland();
  islands.mountIsland(host,islands[name],props,{name:'athlete_report'});
  athleteReportIsland={host,islands};
}
function mountAthleteReportEntry() {
  if (!state.athleteReportAvailable) return;
  return mountAthleteReportIsland(els.content.querySelector('[data-athlete-report-entry]'),'AthleteReportEntry',{
    onOpen:()=>document.querySelector('[data-athlete-tab="athlete-training-report"]:not([hidden])')?.click(),
  });
}
function openAthleteEditor(entry={}) {
  if (isAthleteMode() || state.activeTab !== 'training-load' || state.trainingLoad.section !== 'analysis' || !beginAthleteEditor(entry)) return;
  pushAppHistory();
  state.activeTab = 'athlete-system-template';
  return loadActiveTab();
}
function renderAthleteReportSurface(manage,system=false,gpsEntry=null) {
  if (!manage) ++reportEntryGeneration;
  const analysis=state.trainingLoad.analysis;
  const editor=system?athleteEditorProps(analysis):manage?athleteManagerProps(analysis):null;
  els.context.textContent=manage?'Training load':'';
  els.title.textContent=system?'Dashboards':manage?'Athlete dashboards':'Training Load';
  els.toolbar.innerHTML='';
  els.content.innerHTML='<div data-athlete-report></div>';
  return mountAthleteReportIsland(els.content.querySelector('[data-athlete-report]'),
    system?'AthleteSystemTemplate':manage?'AthleteReportManager':'AthleteTrainingReport',{
      ...editor,
      ...gpsEntry,
      viewerScope: manage ? JSON.stringify([state.currentUser?.activeWorkspace?.type, state.currentUser?.id,
        state.currentUser?.activeWorkspace?.scopeId, !!state.currentUser?.activeWorkspace?.view])
        : JSON.stringify(["athlete", state.currentUser?.id, state.currentUser?.activeWorkspace?.scopeId]),
      onUnassigned:()=>{
        if (!manage && state.activeTab === "athlete-training-report") {
          state.athleteReportAvailable = false;
          renderLibraryNav();
        }
      },
      onBack:()=>{
        if (gpsEntry && state.appHistoryDepth > 0) return window.history.back();
        if (system && !returnFromAthleteEditor(analysis,editor.entry)) return;
        state.activeTab=manage?'training-load':'athlete-home';
        detached(loadActiveTab(), "open-tab");
      },
    });
}

function renderAthleteHome({ data, error }) {
  if (data) state.lastAthleteHomeData = data;
  // Kept for the repaints that follow (the week's count, Training Load): a failed Home read stays said, never replaced by
  // "Loading your home..." (code review of #583).
  state.lastAthleteHomeError = data ? "" : error || "";
  if (data) void refreshHomeWeek(paintHomeWeek);
  const viewedWeek = homeWeek(data);
  els.content.innerHTML = renderAthleteHomeHtml({ data, error, viewedWeek, gpsActivities: athleteGpsWeek(viewedWeek.from) });
  updateAthleteGpsNotice();
  void mountAthleteReportEntry();
  const home = els.content.querySelector(".athlete-home");
  mountWeatherHome(home, { scope: JSON.stringify(["athlete", state.currentUser?.id, state.currentUser?.activeWorkspace?.scopeId]),
    ...athleteHomeWeather() });
  void renderHomeInstallReminder(home);
}

function renderAthleteHomeFromCache() {
  if (state.activeTab !== "athlete-home") return;
  const data = state.lastAthleteHomeData;
  const viewedWeek = homeWeek(data);
  els.content.innerHTML = renderAthleteHomeHtml({ data, error: data ? "" : state.lastAthleteHomeError || "", viewedWeek, gpsActivities: athleteGpsWeek(viewedWeek.from) });
  updateAthleteGpsNotice();
  void mountAthleteReportEntry();
  const home = els.content.querySelector(".athlete-home");
  mountWeatherHome(home, { scope: JSON.stringify(["athlete", state.currentUser?.id, state.currentUser?.activeWorkspace?.scopeId]),
    ...athleteHomeWeather() });
  void renderHomeInstallReminder(home);
}

function athleteHomeWeather() {
  const { status, weatherRows } = state.athleteHomeEvents;
  const failed = status === "error" || status === "hidden";
  return { rows: status === "ready" ? weatherRows : [], athlete: true, athleteId: state.currentUser?.id,
    locationReady: status === "ready" || failed, failed };
}

// Coach "Training load" tab (Schedule / Data & Analysis) - own weekly fetch,
// same request-generation-token guard as Tests' own weekly nav (see
// training-load-data.js's loadTrainingLoadWeekly).
// Correction: menu-cache-policy.js declares this tab "always-refresh" (the
// same reasoning as Tests' own entry - rated/not-rated status changes on
// nearly every visit) - every entry into this tab must issue a real fetch,
// never skip it just because SOME data already happens to be sitting in
// state from an earlier visit this session. `forceRefresh` used to gate an
// otherwise-skipped fetch; it's kept as a parameter only so callers that
// want to be explicit about why they're here still can, but it no longer
// changes behavior - loadTrainingLoadWeekly always runs.
async function loadTrainingLoad() {
  state.navStack = [];
  els.context.textContent = "Training load";
  els.title.textContent = "Training load";
  els.toolbar.innerHTML = "";
  // Roles V-1: a view workspace opens on the sections of its open modules (Data configuration's Variables).
  setTrainingLoadSection(state.trainingLoad.section);
  // perf: renders the tab shell (Schedule / Data & Analysis nav + whatever
  // this section's own nav.data/loading already says) BEFORE awaiting
  // anything below - previously this whole function awaited the fetch
  // first, so the content area (including the nav strip itself) stayed
  // whatever it was before for the full round trip. loadTrainingLoadWeekly
  // now also paints again on its own (instantly from cache, or once
  // "loading" is set) via the onPainted callback passed below, so this
  // first call just guarantees the nav/section shell itself is never
  // waiting on network at all.
  renderTrainingLoad();
  // (v9) Same "workspace switch must immediately load the new
  // workspace's own value, never carry over the old one" rule as every
  // other workspace-scoped Training Load fetch - this function runs both
  // on a fresh tab entry AND right after a workspace switch (see
  // onWorkspaceChanged above), so gating on the currently-active section
  // here covers both triggers with one check.
  // "today" is the Calendar tab (item 3) — its own canonical-activity
  // read model, opening on today's date on first entry exactly like the
  // old Today tab did (loadTrainingLoadCalendarWeek seeds weekStart/
  // selectedDate to today on its own first call, same convention as
  // loadTrainingLoadWeekly).
  await Promise.all([
    loadTrainingLoadSectionData(state.trainingLoad.section, renderTrainingLoad),
    state.trainingLoad.section === "schedule" ? loadPlannedRpeSetting() : Promise.resolve(),
  ]);
  renderTrainingLoad();
}

function renderTrainingLoad() {
  // A paint that lands after an await (a read finishing, a section load) must not draw Training Load over the
  // screen the coach went to meanwhile (Back to Home while Training Load was loading drew it under the Home title).
  if (state.activeTab !== "training-load") return;
  if (state.trainingLoad.section === "imports" && (state.workspaceConflict || state.trainingLoad.gpexe?.reviewLocked)) {
    disposeGpsSources();
    presentReviewLock(els.content, state.workspaceConflict || state.trainingLoad.gpexe.reviewLocked === "failed");
    return;
  }
  // IMP1: a search repaints Imports every 2 s; the tab row keeps where the person scrolled it, and the active tab is
  // brought into view only when it is not.
  const importsRowLeft = state.trainingLoad.section === "imports" ? els.content.querySelector(".imports-tabs")?.scrollLeft || 0 : 0;
  const pickerScroll = els.content.querySelector(".tl-metric-picker-body")?.scrollTop;
  const calendarFocus = activityCalendarFocus(els.content);
  const recordedScroll = captureRecordedMetricsScroll(els.content);
  const editorBefore = els.content.querySelector(".tl-analysis-editor");
  const editorScrollTop = editorBefore?.scrollTop ?? 0;
  const editorOptionsOpen = editorBefore?.querySelector("[data-editor-data-options]")?.open;
  disposeReferenceIslands();
  disposeDashboardControls();
  disposeDataConfigSearch();
  disposeActivityMetricsControls();
  disposeGpsSources();
  els.content.innerHTML = renderTrainingLoadCoachHtml();
  if (state.trainingLoad.section === "imports") detached(mountGpsSources(els.content), "gps_source");
  restoreRecordedMetricsScroll(els.content, recordedScroll);
  const editorAfter = els.content.querySelector(".tl-analysis-editor");
  if (editorBefore && editorAfter) {
    const editorOptions = editorAfter.querySelector("[data-editor-data-options]");
    if (editorOptions) editorOptions.open = Boolean(editorOptionsOpen);
    editorAfter.scrollTop = editorScrollTop;
  }
  void mountDashboardControls(els.content, renderTrainingLoad);
  void mountReferenceIslands(els.content, renderTrainingLoad);
  detached(mountDataConfigSearch(els.content), "data_config_search");
  const restoreMetricScroll = () => {
    const picker = els.content.querySelector(".tl-metric-picker-body");
    if (picker && Number.isFinite(pickerScroll)) picker.scrollTop = pickerScroll;
  };
  restoreMetricScroll();
  detached(mountActivityMetricsControls(els.content).then(restoreMetricScroll), "activity_metrics_controls");
  restoreActivityCalendarFocus(els.content, calendarFocus);
  bindActivityCalendarSwipe(els.content);
  void mountTrainingLoadViewSchedules(els.content);
  renderImportsBackBand();
  if (state.trainingLoad.section === "imports") keepImportsTabRow(importsRowLeft);
  if (state.trainingLoad.section === "analysis") {
    bindTrainingLoadAnalysisLayoutInteractions(els.content, renderActiveTrainingLoadSurface);
  }
}

// revealActiveTab scrolls the row only when the active tab is out of view (and marks the fades either way).
function keepImportsTabRow(left) {
  const row = els.content.querySelector(".imports-tabs");
  if (row) row.scrollLeft = left;
  revealActiveTab(els.content);
}

// Every training-load-* action can fire from either surface it appears on
// (the athlete's own Home card/RPE form, or the coach's Training load tab)
// - picks the right re-render for whichever is actually on screen, same
// convention as renderActiveTestsSurface below.
function renderActiveTrainingLoadSurface() {
  if (state.activeTab === "athlete-home") return renderAthleteHomeFromCache();
  if (state.activeTab === "athlete-calendar") return renderAthleteCalendar();
  if (state.activeTab === "training-load") return renderTrainingLoad();
}

// Schedule tab click-through ("klik otvara postojeći Weekly plan/session,
// ne pravi poseban RPE schedule") - reuses the EXACT same navigation
// coach-home-open-athlete already does (select the athlete, land on a
// specific date in the real Weekly plan Calendar), never a new view.
async function openWeeklyPlanForAthleteOnDate(athleteId, date, { flow = null, slot = null } = {}) {
  // K6-2: only a plan opened from the calendar carries the athlete switcher; any other way in ends it.
  state.centralCalendar.weeklyFlow = flow;
  state.selectedAthleteId = athleteId;
  state.athletesExpanded = false;
  const opened = await openWeeklyPlanOnDate(date);
  // A lost load shows the screen's error line: nothing of an earlier athlete's plan is read as this one's.
  if (opened === false) return;
  // K6-3: an event's slot opens by the same drill-in as a tap (one history entry per level); an athlete without
  // that session keeps the day open and says so (F6).
  if (flow && slot && state.centralCalendar.weeklyFlow === flow) {
    const path = slotPathFor(weeklyDayItems(state.lastWeeklyData, weekMondayIso(date), date), slot);
    if (path.length) {
      for (const node of path) {
        pushAppHistory();
        state.navStack.push(node);
      }
      renderCurrentNode();
    } else {
      noteNotInSession(flow, date);
      renderWeeklyRoot(state.lastWeeklyData);
    }
  }
}

// Mirrors weekly-actions.js's "week-day-select" branch exactly (same
// selectedWeekIndex/viewedWeekStart/selectedWeekDay/pendingScrollDate/
// weekCalendarMonth assignment), applied once loadWeekly() has resolved -
// from Athlete Home's own "Open today's training" button and week-strip day
// clicks, both of which need to land on a SPECIFIC date rather than
// whatever week Calendar would otherwise default to.
async function openWeeklyPlanOnDate(date, stillRequested) {
  if (state.activeTab !== "weekly") pushAppHistory();
  state.selectedProgramId = null;
  state.selectedTemplateId = null;
  state.navStack = [];
  state.activeTab = "weekly";
  state.openWeekCalendarOnLoad = false;
  collapseRailAfterNav();
  renderTabs();
  renderLibraryNav();
  const loaded = await loadWeekly();
  if (stillRequested && (!stillRequested() || state.activeTab !== "weekly")) return false;
  // A lost answer with nothing to show: the screen's error line (renderError) stays; a blank week must not replace it.
  if (loaded?.outcome === "error") return false;
  const weeks = state.lastWeeklyData?.weeks || [];
  const weekIndex = weekIndexForDate(weeks, date);
  state.selectedWeekIndex = weekIndex >= 0 ? weekIndex : 0;
  state.viewedWeekStart = weekMondayIso(date);
  state.selectedWeekDay = date;
  state.pendingScrollDate = date;
  state.weekSelectorOpen = false;
  state.weekCalendarMonth = monthStartIso(date);
  state.navStack = [];
  renderWeeklyRoot(state.lastWeeklyData);
}

// K6: the switcher's own loader paints only while the coach is still in this flow on the Weekly tab: a slow answer for
// the athlete switched to never draws over the calendar the coach went back to (review MEDIUM).
function loadWeeklyForSwitcher() {
  const flow = state.centralCalendar.weeklyFlow;
  const live = () => state.activeTab === "weekly" && state.centralCalendar.weeklyFlow === flow;
  return loadWeeklyData({
    // No "Loading…" screen: the header (busy) and the plan being left stay in view, with Back to calendar one tap away.
    setLoading: () => {},
    renderEmpty: (text) => { if (live()) renderEmpty(text); },
    renderError: (error) => { if (live()) renderError(error); },
    renderAthleteHeader: (data) => { if (live()) renderAthleteHeader(data); },
    renderWeeklyRoot: (data) => { if (live()) renderWeeklyRoot(data); },
  }, {});
}

async function loadWeekly(options = {}) {
  return loadWeeklyData(
    { setLoading, renderEmpty, renderError, renderAthleteHeader, renderWeeklyRoot },
    options,
  );
}

async function loadPrograms(options = {}) {
  return loadProgramsData(
    { renderEmpty, setLoading, renderError, renderAthleteHeader, renderProgramToolbar, renderProgramRoot },
    options,
  );
}

async function loadTemplates(options = {}) {
  // Program Library's own list (/api/templates, see program-library-data.js
  // for its own caching) never depends on Organization data - the only
  // thing here that reads it is the sidebar's "Requests" badge count (see
  // updateProgramLibraryNavLabels/renderLibraryNav), which is allowed to be
  // a beat behind. If Organization data is already cached (fresh or stale -
  // renderOrganizationPanel/refreshOrganizationData own its own freshness),
  // this never fires at all. If nothing is cached yet this session, refresh
  // it in the background - never awaited here - so a slow /api/organization
  // can never delay the template list itself.
  if (state.activeTab === "templates" && state.currentUser?.role !== "athlete" && !state.organization.data) {
    void refreshOrganizationData({ silent: true }).then(() => {
      if (state.activeTab === "templates") renderLibraryNav();
    });
  }
  return loadTemplatesData(programLibraryDataContext(), options);
}

async function openProgramRequests() {
  state.activeTab = "templates";
  state.programLibrarySection = "requests";
  state.templatePreview = emptyTemplatePreview();
  state.selectedTemplateId = null;
  state.navStack = [];
  state.athletesExpanded = false;
  renderTabs();
  renderLibraryNav();
  await loadTemplates();
}

// Specific Program just published/assigned - opens the athlete's own
// Specific Programs view with that exact plan selected, resolved by id
// (mirrors the click handling wireProgramToolbar/wireAthleteProgramsPanel
// already use when a program card/chip is clicked directly).
async function openSpecificProgramFromNotification(planId) {
  const current = notificationActionGuard();
  if (!current()) return;
  if (state.activeTab !== "programs") pushAppHistory();
  state.activeTab = "programs";
  state.selectedProgramId = planId;
  state.selectedTemplateId = null;
  state.navStack = [];
  collapseRailAfterNav();
  renderTabs();
  renderLibraryNav();
  await loadPrograms();
  if (!current() || state.activeTab !== "programs") return;
  const programs = state.lastProgramBundle?.programs || [];
  openSpecificProgramOverlay();
  renderProgramToolbar(programs);
  renderProgramRoot(programs.find((program) => program.id === state.selectedProgramId));
}

// WELLNESS invitation/reminder click (athlete side) - switches to Tests and
// opens the athlete's own assignment form directly, same as tapping it from
// Today would. openTestAssignmentForm (tests-actions.js's own openAssignment)
// already 404s safely if this assignment somehow isn't this athlete's own -
// see GET /api/tests/assignments/:id's own athlete_id check.
async function openTestAssignment(assignmentId) {
  state.activeTab = "tests";
  state.navStack = [];
  renderTabs();
  renderLibraryNav();
  await openTestAssignmentForm(assignmentId, renderTests);
}

// Coach live digest click - switches to Tests -> Today. loadTests()/
// loadTestsSection() (tests-data.js) already branch internally on
// isAthleteMode(), so this same function also correctly opens the
// ATHLETE's own Today list when called from an athlete session (Home's
// "multiple WELLNESS assignments waiting" card, item 5) - no separate
// athlete-only variant needed.
async function openTestsToday() {
  state.activeTab = "tests";
  state.tests.section = "today";
  state.tests.scheduleDetail = null;
  state.tests.form = null;
  state.navStack = [];
  renderTabs();
  renderLibraryNav();
  await loadTests({ setLoading, renderTests });
}

// Final coach digest click - switches to Tests -> Results, filtered to the
// schedule this occurrence belongs to (the same scheduleId filter the
// Results tab's own UI already supports).
async function openTestsResults(scheduleId) {
  state.activeTab = "tests";
  state.tests.section = "results";
  state.tests.resultsScheduleId = scheduleId || "";
  state.tests.scheduleDetail = null;
  state.tests.form = null;
  state.navStack = [];
  renderTabs();
  renderLibraryNav();
  await loadTests({ setLoading, renderTests });
}

// training_load external invitation/reminder/manual-reminder click
// (athlete side) - switches to the athlete's own Home and opens the RPE
// form for this exact assignment directly, same as tapping the Home card
// would. openExternalAssignmentFromNotification (training-load-actions.js)
// re-fetches Today (and, if not found there, the athlete's own weekly
// overlay) before opening the form, since a notification click can happen
// before Home's own data has ever been loaded this session.
async function openPlannedRpeNotification(logicalSessionId, date) {
  state.activeTab = "athlete-home";
  state.navStack = [];
  const current = beginRpeOpening();
  await loadAthleteHome({ deepLink: true });
  if (!current()) return;
  const opened = await openPlannedRpeFromNotification(logicalSessionId, date, current);
  if (!current()) return;
  renderTabs();
  renderLibraryNav();
  renderActiveTrainingLoadSurface();
  if (!opened && state.activeTab === "athlete-home") window.alert("This session cannot be rated right now.");
}

async function openTrainingLoadAssignment(assignmentId) {
  state.activeTab = "athlete-home";
  state.navStack = [];
  const current = beginRpeOpening();
  await loadAthleteHome({ deepLink: true });
  if (!current()) return;
  await openExternalAssignmentFromNotification(assignmentId, current);
  if (!current()) return;
  renderTabs();
  renderLibraryNav();
  renderActiveTrainingLoadSurface();
}

// Final digest click (coach side) - switches to Training load -> Results,
// on the week containing the occurrence's own scheduled date (from the
// notification's own metadata.scheduledDate - see
// trainingLoadNotificationWorker.js's own runFinalDigestPhase).
async function openTrainingLoadResults(scheduledDate) {
  state.activeTab = "training-load";
  setTrainingLoadSection("results");
  state.navStack = [];
  if (scheduledDate) {
    const nav = state.trainingLoad.weekly.results;
    nav.weekStart = weekMondayIso(scheduledDate);
    nav.selectedDate = scheduledDate;
    // Phase B: this is a real entry point into Athletes' own week, same as
    // any of its Prev/Next/Today controls - must keep the Data & Analysis
    // shared week in sync too, or switching to Activities right after
    // opening a notification would show a stale, unrelated week.
    syncDataAnalysisSharedWeek(nav.weekStart, "results");
  }
  renderTabs();
  renderLibraryNav();
  await loadTrainingLoadWeekly("results");
  renderTrainingLoad();
}

async function loadTemplateOptionsInBackground() {
  return loadTemplateOptionsInBackgroundData({ renderTemplateLibraryResults });
}

function programLibraryDataContext() {
  return {
    renderError,
    renderTemplateLibrary,
    renderTemplateLibraryResults,
    restoreTemplateFilterFocus,
    setStatus,
    setLoading,
  };
}

async function openCoachProfile(profileId) {
  return openCoachProfileAction(profileId, { renderCoachContext });
}

function renderCoachContext() {
  if (state.activeTab === "coaches") return renderCoaches();
  if (state.activeTab === "templates" || state.activeTab === "athlete-library") return renderTemplateLibrary(state.lastTemplates);
  return renderCurrentNode();
}

function renderCoaches() {
  els.content.innerHTML = renderCoachesHtml({
    coaches: state.coaches,
    currentUser: state.currentUser,
    programInfo: state.programInfo,
    renderProgramInfoModal,
    renderTemplatePreviewModal,
  });
  mountPreviewDays();
}

function mountPreviewDays(refresh) {
  const preview = state.templatePreview;
  void mountTemplateSchedule(els.content, preview, node => {
    if (state.workspaceConflict || state.workspaceSwitcher.pending || preview !== state.templatePreview || !preview.open) return;
    pushAppHistory();
    state.navStack.push(node);
    renderCurrentNode();
  }, refresh);
}

async function handleContentClick(event) {
  if (state.workspaceConflict || state.workspaceSwitcher.pending) return;
  const action = event.target.closest("[data-action]");
  if (!action) return;

  const type = action.dataset.action;
  if(type==='open-athlete-report-manager'&&!isAthleteMode()){
    pushAppHistory();
    state.activeTab='athlete-report-manager';
    return loadActiveTab();
  }
  if(type==='open-athlete-system-template')return openAthleteEditor({draftId:action.dataset.athleteDraftId});
  // Opening a native list must not repaint the review before its change event.
  if (action.matches("select") && action.closest(".tl-metric-panel, .tl-analysis-editor, .gpexe-session-review")) return;
  if (type?.startsWith('training-load-simple-') && action.matches('input, select, textarea')) return;
  // 3B3 UX slice: clicking anywhere in the Analysis From/To field (not just
  // the tiny native calendar-icon glyph) opens the date picker. The label
  // wraps the input, so a click on the "From"/"To" text also lands here via
  // the browser's own label -> control click forwarding (target becomes the
  // input itself either way). Returns immediately - the click itself never
  // changed the field's value, so it must not fall through into the
  // period-from/period-to query-refresh branch further down (shared with
  // handleContentChange, which is what actually fires once the picker's own
  // native "change" event carries a real new date) - letting it fall
  // through fired a needless /query POST on every open, and the render it
  // triggered replaced this very <input> mid-open, closing the picker
  // that had just been shown.
  if (type === "training-load-analysis-period-from" || type === "training-load-analysis-period-to") {
    action.showPicker?.();
    return;
  }
  if (type.startsWith("builder-")) {
    void handleBuilderAction(action).catch(renderBuilderError);
    return;
  }
  if (type === "weekly-k6-pick") {
    await switchWeeklyAthlete(action.dataset.athleteKey || "", { loadWeekly: loadWeeklyForSwitcher, renderCurrent: renderCurrentNode });
    return;
  }
  if (type === "weekly-k6-strip-toggle") {
    if (toggleWeeklyStrip()) renderCurrentNode();
    return;
  }
  if (type === "weekly-k6-group") {
    await chooseWeeklyGroup(action.dataset.teamId || "", { loadWeekly: loadWeeklyForSwitcher, renderCurrent: renderCurrentNode });
    return;
  }
  if (type === "weekly-back-to-calendar") {
    const toHome = state.centralCalendar.weeklyFlow?.origin === "home";
    weeklyBackToCalendar({
      renderCurrent: () => {},
      goBack: () => window.history.back(),
      fallback: () => {
        state.activeTab = toHome ? "coach-home" : "central-calendar";
        renderTabs();
        renderLibraryNav();
        void Promise.resolve(loadActiveTab()).catch(() => {});
      },
    });
    return;
  }
  if (type.startsWith("central-calendar-")) {
    await handleCentralCalendarAction(action, {
      render: renderCentralCalendar, openWeeklyPlanForAthleteOnDate, openTrainingLoad: openTrainingLoadFromCalendar,
      openTrainingLoadSchedule: openTrainingLoadScheduleFromCalendar, openTests: openTestsDayFromCalendar, openBuilder: openBuilderForK3,
      openImports: openImportsOnDay,
    });
    return;
  }
  // K5-5: "Open in calendar" from Tests' week, the Training Load calendar and Coach Home's day.
  if (type === "open-in-central-calendar") {
    openCentralCalendarOnDay({ date: action.dataset.date, view: action.dataset.view });
    return;
  }
  if (type === "back") {
    if (state.appHistoryDepth > 0) window.history.back();
    else handleAppBack();
    return;
  }
  if (type === "home") {
    goHome();
    return;
  }
  if (type === "confirm-email-change") {
    await submitConfirmEmailChangeAction(action);
    return;
  }
  if (type === "email-change-resend" || type === "email-change-cancel") {
    await submitEmailChangeAction(type, action);
    return;
  }
  if (type === "coach-home-picker-open") {
    const mode = ["load", "day"].includes(action.dataset.mode) ? action.dataset.mode : "plan";
    coachHomePicker = { mode, date: mode === "day" ? action.dataset.date || "" : "", query: "" };
    renderCoachHome({ rows: coachHomeRows, error: "" });
    return;
  }
  // An empty day on Home: plan it in the Calendar.
  if (type === "coach-home-plan-session") {
    // The Calendar opens on the chosen day (its anchor and selected day); its read seeds them only when empty.
    const date = /^\d{4}-\d{2}-\d{2}$/.test(action.dataset.date || "") ? action.dataset.date : "";
    if (date) {
      state.centralCalendar.anchor = date;
      state.centralCalendar.selectedDate = date;
    }
    openCentralCalendarFromRail();
    return;
  }
  if (type === "coach-home-picker-close") {
    closeCoachHomePicker();
    return;
  }
  // The short Home of a view workspace (roles R4): opens one Settings section it may see.
  if (type === "view-home-open-settings") {
    const section = action.dataset.section || "";
    if (viewSettingsSections().includes(section)) await openLibraryTab({ libraryTab: "organization", organizationSection: section });
    return;
  }
  // Home's error state (renderErrorStateHtml, coach-home.js): the same
  // loader the tab entry uses, forced past the cache - a failed first load
  // is never cached, a stale good entry must not be re-shown as the answer.
  if (type === "coach-home-retry") {
    await loadCoachHome({ forceRefresh: true });
    return;
  }
  if (type === "coach-home-open-athlete") {
    if (isViewWorkspace() && (!viewModuleOpen("athletes") || !viewModuleOpen("programs") || action.dataset.mode === "load")) return;
    const row = coachHomeRows.find((entry) => entry.athleteId === action.dataset.athleteId);
    if (!row) return;
    if (action.dataset.mode === "load") {
      if (!row.athleteUuid) return;
      closeCoachHomePicker();
      if (state.currentUser?.activeWorkspace?.type === "club" && homeDashboardAccess(state.currentUser)) {
        setHomeDashboardAthlete({ id: row.athleteUuid, name: row.athlete });
        setTrainingLoadSection("analysis");
        await openLibraryTab({ libraryTab: "training-load" });
        return;
      }
      pushAppHistory();
      collapseRailAfterNav();
      state.trainingLoad.filter.athleteIds = [row.athleteUuid];
      state.trainingLoad.filter.clubIds = [];
      state.trainingLoad.filter.teamIds = [];
      state.selectedAthleteId = row.athleteId;
      els.context.textContent = "Training load";
      els.title.textContent = row.athlete;
      els.toolbar.innerHTML = "";
      renderAthleteList();
      await openTrainingLoadResults();
      await handleTrainingLoadAction({ dataset: { action: "training-load-results-open-athlete", athleteId: row.athleteUuid } }, { renderTrainingLoad, openWeeklyPlanForAthleteOnDate });
      return;
    }
    closeCoachHomePicker();
    pushAppHistory();
    state.selectedAthleteId = action.dataset.athleteId;
    state.athletesExpanded = false;
    state.activeTab = "weekly";
    state.selectedProgramId = null;
    state.selectedTemplateId = null;
    state.navStack = [];
    state.openWeekCalendarOnLoad = false;
    collapseRailAfterNav();
    renderAthleteList();
    renderTabs();
    renderLibraryNav();
    // PR2: a row of Home's day list opens the plan with the day's athletes in the switcher (back goes to Home).
    state.centralCalendar.weeklyFlow = action.dataset.mode === "day" && /^\d{4}-\d{2}-\d{2}$/.test(action.dataset.date || "")
      ? weeklyFlowFromHome(coachHomeDayAthleteKeys(coachHomeRows, state.coachHome, action.dataset.date), row.athleteUuid || "")
      : null;
    if (action.dataset.mode === "day") await openWeeklyPlanOnDate(/^\d{4}-\d{2}-\d{2}$/.test(action.dataset.date || "") ? action.dataset.date : localDateIso());
    else await loadWeekly();
    return;
  }
  // Home's library cards: the title opens the library itself, the menu's
  // way; an exercise or a program opens in it.
  if (type === "coach-home-open-library") {
    if (isViewWorkspace()) {
      const scopes = visibleTemplateScopes();
      const templateScope = scopes.includes(state.templateScope) ? state.templateScope : scopes[0];
      if (action.dataset.library === "programs" && viewModuleOpen("programs") && templateScope) {
        await openLibraryTab({ libraryTab: "templates", templateScope });
      }
      return;
    }
    await openLibraryTab(action.dataset.library === "programs" ? { libraryTab: "templates", templateScope: "my_programs" } : { libraryTab: "exercises" });
    return;
  }
  if (type === "coach-home-open-exercise") {
    const exercise = state.coachHome.exercises.items.find((entry) => String(entry.id) === action.dataset.exerciseId);
    if (!exercise || !(await openLibraryTab({ libraryTab: "exercises" })) || state.activeTab !== "exercises") return;
    // In the library's own list (with its order around it) when it is there,
    // else on its own - the library may be filtered or not yet paged that far.
    const itemId = (state.exerciseDetail.ids || []).find((id) => String(getItemById(id)?.id) === String(exercise.id)) || registerItem(exercise);
    pushAppHistory();
    await renderExerciseDetail(getItemById(itemId), itemId);
    return;
  }
  if (type === "coach-home-open-program") {
    const template = state.coachHome.programs.items.find((entry) => String(entry.plan_id) === action.dataset.templateId);
    if (!template || (isViewWorkspace() && (!viewModuleOpen("programs") || !visibleTemplateScopes().includes(template.homeScope)))) return;
    const contextKey = buildContextKey(currentUserWorkspaceContextParts());
    const workspaceGeneration = workspaceRosterGeneration;
    const templateScope = template.homeScope || "my_programs";
    const navigation = openLibraryTab({ libraryTab: "templates", templateScope });
    const navigationGeneration = libraryNavigationGeneration;
    if (!(await navigation)
      || workspaceGeneration !== workspaceRosterGeneration
      || contextKey !== buildContextKey(currentUserWorkspaceContextParts())
      || navigationGeneration !== libraryNavigationGeneration
      || state.workspaceSwitcher.pending
      || state.activeTab !== "templates"
      || state.programLibrarySection !== "programs"
      || state.templateScope !== templateScope
      || (isViewWorkspace() && !viewModuleOpen("programs"))) return;
    await openTemplatePreviewFromCoachProgram(template, () => renderTemplateLibrary(state.lastTemplates));
    return;
  }
  if (handleCoachHomeAction(action, { root: els.content, onChange: refreshCoachHomeSection })) return;
  if (type === "athlete-gps-recover" && isAthleteMode()) {
    if (athleteGpsRecovery() === "reload") return window.location.reload();
    if (athleteGpsRecovery() === "retry" && !document.hidden) return refreshAthleteGpsOnReturn(false);
    return;
  }
  if (["athlete-home-week", "athlete-home-week-today", "athlete-home-week-retry"].includes(type)) {
    if (state.activeTab !== "athlete-home" || !isAthleteMode()) return;
    if (athleteGpsLocked() && !await retryAthleteGpsSession(updateAthleteGpsNotice)) return;
    if (type !== "athlete-home-week-retry") moveHomeWeek(Number(action.dataset.delta) || 0);
    const loading = refreshHomeWeek(paintHomeWeek);
    paintHomeWeek();
    return loading;
  }
  if (type === "athlete-home-open-day" && state.activeTab === "athlete-home" && isAthleteMode()) {
    if (athleteGpsLocked() && !await retryAthleteGpsSession(updateAthleteGpsNotice)) return;
    const date = action.dataset.date;
    const choice = await readHomeDay(date, paintHomeWeek);
    if (!choice) return;
    if (choice.report) return openAthleteGpsReport(choice.report, "athlete-home");
    // Keep both choices when training plans or multiple recordings share a day.
    if (choice.calendar) {
      pushAppHistory();
      state.activeTab = "athlete-calendar";
      athleteCalendarState().selectedDate = date;
      renderTabs();
      renderLibraryNav();
      await loadAthleteCalendarTab({ weekStart: date });
      if (state.activeTab === "athlete-calendar" && athleteCalendarState().selectedDate === date) scrollAthleteCalendarToDay(date);
      return;
    }
  }
  if (type === "athlete-home-open-today" || type === "athlete-home-open-day") {
    await openWeeklyPlanOnDate(action.dataset.date || localDateIso());
    return;
  }
  if (type === "athlete-home-open-wellness") {
    const count = Number(action.dataset.count || 0);
    // A single open assignment deep-links straight to it (the exact same
    // flow a WELLNESS notification click already uses); more than one
    // routes to the athlete's own Tests -> Today list instead of guessing
    // which one to open.
    if (count === 1 && action.dataset.assignmentId) await openTestAssignment(action.dataset.assignmentId);
    else await openTestsToday();
    return;
  }
  if (type === "specific-program-close") {
    closeSpecificProgramOverlay();
    return;
  }
  if (type === "athlete-home-quick-tab") {
    const targetTab = action.dataset.targetTab || "weekly";
    const nextTab = targetTab === "calendar" ? "weekly" : targetTab;
    if (state.activeTab !== nextTab) pushAppHistory();
    state.selectedProgramId = null;
    state.selectedTemplateId = null;
    state.navStack = [];
    state.weekSelectorOpen = false;
    // hotfix/athlete-mobile-navigation: no longer targetTab === "calendar" -
    // see athlete-mobile-navigation.test.mjs for why.
    state.openWeekCalendarOnLoad = false;
    state.activeTab = nextTab;
    collapseRailAfterNav();
    renderTabs();
    renderLibraryNav();
    await loadActiveTab();
    return;
  }
  // K2b-2a-3: the questions' Answer on Home's card (the prompt has its own listener, athlete-questions-actions.js).
  if (type?.startsWith("athlete-questions-")) {
    await handleAthleteQuestionsAction(action, athleteQuestionHandlers());
    return;
  }
  // Home's Upcoming events (K2b-1e): Try again, Show N more / Show fewer. Gated by its prefix, so every other click
  // keeps reaching the handlers below without an await.
  // K4a: Home's See all opens the Calendar on the current week.
  if (type === "athlete-home-events-see-all") {
    if (state.activeTab !== "athlete-calendar") pushAppHistory();
    state.activeTab = "athlete-calendar";
    state.navStack = [];
    renderTabs();
    renderLibraryNav();
    await loadAthleteCalendarTab({ weekStart: localDateIso() });
    return;
  }
  // K4a: the athlete's Calendar (its week, its day strip and its cards' buttons).
  if (type?.startsWith("athlete-calendar-")) {
    await handleAthleteCalendarAction(action, athleteCalendarHandlers());
    return;
  }
  if (type?.startsWith("athlete-home-events-")) {
    await handleAthleteHomeEventsAction(action, { render: renderAthleteHomeFromCache });
    return;
  }
  if (type === "weekly-continue-copy") {
    const builder = state.builder;
    const remaining = builder.remainingWeek;
    if (!remaining || remaining.planId !== action.dataset.planId || action.disabled || !action.isConnected) return;
    action.disabled = true;
    try {
      const draft = await openExistingWeeklyPlan({ ...remaining, status: "draft" });
      if (state.builder !== builder || state.activeTab !== "weekly" || !action.isConnected) return;
      if (draft.plan.id !== remaining.planId || draft.plan.status !== "draft") {
        action.textContent = "Draft no longer available";
        return;
      }
      state.builder = emptyBuilderState({ planType: "weekly", entryType: "weekly", weekStart: remaining.weekStart, draft });
      state.activeTab = "builder";
      state.navStack = [];
      renderTabs();
      renderLibraryNav();
      await loadBuilder();
    } finally { action.disabled = false; }
    return;
  }
  if (type === "weekly-create-plan") {
    if (isAthleteMode() || state.currentUser?.role === "athlete") return;
    const athleteId = state.selectedAthleteId;
    const weekStart = state.viewedWeekStart || weekMondayIso(localDateIso());
    state.activeTab = "builder";
    state.navStack = [];
    renderTabs();
    renderLibraryNav();
    setLoading("Creating weekly plan...");
    try {
      const created = await api("/api/builder/plans", {
        method: "POST",
        body: JSON.stringify({
          planType: "weekly",
          athleteIds: athleteId ? [athleteId] : [],
          weekStart,
        }),
      });
      state.builder = emptyBuilderState({ planType: "weekly", entryType: "weekly", weekStart, draft: created });
      await loadBuilder();
    } catch (error) {
      state.builder = emptyBuilderState({ planType: "weekly", entryType: "weekly", weekStart });
      renderBuilder();
      // The week already holds a plan: offer to open it when the weekly-plans read returns one the caller may open.
      const existing = error?.status === 409 && athleteId ? await findExistingWeeklyPlan(athleteId, weekStart) : null;
      if (existing && state.activeTab === "builder" && state.builder?.weekStart === weekStart) {
        weeklyExistingPlan = { ...existing, message: error?.message };
        els.content.insertAdjacentHTML("afterbegin", renderWeeklyExistingHtml(error?.message, existing));
      } else {
        renderBuilderError(error);
      }
    }
    return;
  }
  if (type === "weekly-open-existing") {
    const existing = weeklyExistingPlan;
    if (!existing || String(action.dataset.planId) !== existing.planId || action.disabled) return;
    action.disabled = true;
    setLoading("Opening weekly plan...");
    try {
      const draft = await openExistingWeeklyPlan(existing);
      state.builder = emptyBuilderState({ planType: "weekly", entryType: "weekly", weekStart: existing.weekStart, draft });
      weeklyExistingPlan = null;
      await loadBuilder();
    } catch (error) {
      // setLoading replaced the screen: draw it again, then the original message with its button (a retry), then why.
      state.builder = emptyBuilderState({ planType: "weekly", entryType: "weekly", weekStart: existing.weekStart });
      renderBuilder();
      els.content.insertAdjacentHTML("afterbegin", renderWeeklyExistingHtml(existing.message, existing));
      renderBuilderError(error);
    }
    return;
  }
  if (type === "program-library-requests") {
    state.activeTab = "templates";
    state.programLibrarySection = "requests";
    state.templatePreview = emptyTemplatePreview();
    await loadTemplates();
    return;
  }
  if (type === "exercise-back") {
    state.exerciseDetail.currentId = null;
    if (state.appHistoryDepth > 0) window.history.back();
    else handleAppBack();
    return;
  }
  if (type === "node") {
    const node = getNodeById(action.dataset.nodeId);
    if (!node) return;
    pushAppHistory();
    state.navStack.push(node);
    renderCurrentNode();
    return;
  }
  if (type === "node-prev" || type === "node-next") {
    moveNodeSibling(type === "node-next" ? 1 : -1);
    return;
  }
  if (type === "open-exercise" && state.activeTab === "exercises") {
    const item = getItemById(action.dataset.itemId);
    if (!item?.id) return;
    try { await api(`/api/exercises/${encodeURIComponent(item.id)}`); }
    catch { await refreshExerciseLibraryAccess(); return; }
  }
  if (handleExerciseDetailAction(action, {
    getItemById,
    moveExerciseDetail,
    pushAppHistory,
    renderCurrentNode,
    renderExerciseDetail,
  })) return;
  if (await handleExerciseLibraryAction(action, { renderExercises, setLoading })) return;
  if (type === "exercise-blocks-open") {
    const { openExerciseBlocks } = await import("./exercise-blocks.js");
    await openExerciseBlocks({ renderExercises, setLoading });
    return;
  }
  if (type === "exercise-collections-open") {
    // After a save the Blocks view it was opened from is read again.
    await openExerciseCollections(async () => {
      invalidateExercisesCache();
      if (state.activeTab === "exercises") await reloadExerciseLibrarySurface({ renderExercises, setLoading });
    }, action.dataset.collectionId || "");
    return;
  }
  if (type === "exercise-classification") {
    await openExerciseClassification(action.dataset.exerciseId, state.exerciseSearch.options, async () => {
      state.exerciseSearch.options = {};
      await exerciseEditorHandlers.refreshAfterSave();
    }, { canManageBlocks: state.exerciseSearch.canManageCollections === true });
    return;
  }
  if (type === "exercise-edit-open" || type === "exercise-copy-open") {
    detached(openExerciseEditor(state, exerciseEditorHandlers, action.dataset.exerciseId || "", { copy: type === "exercise-copy-open" }), type);
    return;
  }
  if (type === "exercise-add-open") {
    detached(openExerciseEditor(state, exerciseEditorHandlers, ""), type);
    return;
  }
  if (await handleExerciseEditorAction(state, exerciseEditorHandlers, action)) return;
  if (type === "coach-message") {
    const coachUserId = action.dataset.coachUserId || "";
    if (!coachUserId || action.disabled) return;
    action.disabled = true;
    try {
      const result = await api("/api/messages/direct", { method: "POST", body: JSON.stringify({ coachUserId }) });
      await openMessageConversation(result.conversationId);
    } catch (error) {
      state.coaches = { ...state.coaches, error: error.message || "Could not open conversation." };
      renderCoachContext();
    } finally {
      action.disabled = false;
    }
    return;
  }
  if (handleCoachProfileAction(action, { renderCoachContext, renderCurrentNode })) return;
  if (handleTemplateLibraryAction(action, { loadTemplates, renderCoachContext, renderTemplateLibrary })) return;
  if (action.dataset.action === "retry-organization") return renderOrganizationPanel();
  if (await handleDataSourcesAction(action, { render: renderDataSourcesSurface, refresh: checkGpsOrganization })) return;
  if (await handleAppHealthAction(action, { render: renderDataSourcesSurface })) return;
  if (await handleSessionTypesAction(action, { render: renderSessionTypesSurface })) return;
  // The team <select> of "Approve pair" acts on its change event only: a click that opens the native list
  // must not repaint the control it is opening.
  if (action.dataset.action === "source-connections-pair-team") return;
  if (await handleSourceConnectionsAction(action, { render: renderDataSourcesSurface, openDataSources: openDataSourcesFromSourceConnections })) return;
  if (await handleCalendarSettingsAction(action, { render: renderCalendarSettingsSurface, event })) return;
  if (await handleRolesAction(action, { render: renderRolesSurface, renderUsers: renderRolesUsersSurface, refreshOrganization: () => renderOrganizationPanel() })) return;
  if (await handleStorageAdminAction(action, { render: renderDataSourcesSurface })) return;
  if (await handleDriveImportAction(action, { render: renderDataSourcesSurface })) return;
  if (await handleOrganizationAction(action, {
    loadAthletes,
    refreshOrganizationData,
    renderAfterOrganizationAccessChange,
    renderOrganizationPanel,
  })) return;
  if (await handleTaxonomyAction(action, { renderOrganizationPanel })) return;
  if (await handlePositionAction(action, { renderOrganizationPanel })) return;
  if (await handleIconGalleryAction(action)) return;
  if (handleWeeklyAction(action, { moveWeek, renderWeeklyRoot })) return;
  if (await handleTestsAction(action, { renderTests: renderActiveTestsSurface })) return;
  if (await handleVariablesAction(action, { render: renderActiveTrainingLoadSurface })) return;
  if (await handleSourceFieldsAction(action, { render: renderActiveTrainingLoadSurface })) return;
  if (await handleMappingsAction(action, { render: renderActiveTrainingLoadSurface })) return;
  if (await handleBoardAction(action, { render: renderActiveTrainingLoadSurface })) return;
  if (await handleTrainingLoadAction(action, {
    renderTrainingLoad: renderActiveTrainingLoadSurface, openWeeklyPlanForAthleteOnDate,
    refreshRpeInbox: () => void loadNotifications({ silent: true }),
  })) return;
  handleMediaAction(action);
}

// Both the normal in-app Tests tab and the public /tests/check-in/:token
// page (see check-in-actions.js) render WELLNESS form markup into the same
// #content element through the same delegated click/input/submit listeners
// - this picks the right re-render for whichever one is actually on screen,
// so tests-actions.js's shared WELLNESS handlers never need to know which
// context they were called from.
function renderActiveTestsSurface() {
  if (state.checkIn.token) return renderCheckInContent();
  return renderTests();
}

function renderCurrentNode() {
  if (state.navStack.length) return renderNode(state.navStack[state.navStack.length - 1]);
  if (state.activeTab === "weekly") return renderWeeklyRoot(state.lastWeeklyData);
  if (state.activeTab === "programs") {
    const programs = state.lastProgramBundle?.programs || [];
    return renderProgramRoot(programs.find((program) => program.id === state.selectedProgramId));
  }
  if (state.activeTab === "templates") return loadTemplates();
  if (state.activeTab === "coaches") return loadCoaches();
  if (state.activeTab === "builder") return renderBuilder();
  if (state.activeTab === "exercises") return renderExercises(state.lastExerciseResults);
  if (state.activeTab === "athlete-settings") return renderAthleteSettings();
  if (state.activeTab === "coach-account") return renderCoachAccount();
  if (state.activeTab === "athlete-library") return renderAthleteLibrary();
  if (state.activeTab === "tests") return renderTests();
  if (state.activeTab === "athlete-calendar") return renderAthleteCalendar();
}

function moveWeek(delta) {
  const weeks = state.lastWeeklyData?.weeks || [];
  const currentStart = state.viewedWeekStart || weeks[Math.max(0, Math.min(weeks.length - 1, state.selectedWeekIndex))]?.weekStart || weekMondayIso(localDateIso());
  state.viewedWeekStart = addDaysIso(currentStart, delta * 7);
  state.navStack = [];
  renderWeeklyRoot(state.lastWeeklyData);
}

function renderTabs() {
  if (state.activeTab !== "athlete-calendar") releaseCalendar();
  const isLibraryTab = ["organization", "templates", "exercises", "builder", "coaches"].includes(state.activeTab);
  const tabs = document.querySelectorAll(".tab");
  const tabsContainer = tabs[0]?.closest(".tabs");
  if (tabsContainer) tabsContainer.hidden = isLibraryTab;
  tabs.forEach((tab) => {
    const active = tab.dataset.tab === state.activeTab;
    tab.classList.toggle("is-active", active);
    // A shared .om-tabs row (the coach's athlete header) also says which tab is current.
    markCurrentTab(tab, active);
  });
  // ...and on a phone brings the current tab into view and marks the faded edge (the row lives in
  // the toolbar, outside #content, so the content's own call never reaches it).
  revealActiveTab(els.toolbar);
  // Every navigation path away from the Programs tab (every tab/library-tab/
  // athlete-tab click handler, roughly a dozen call sites) already calls
  // renderTabs() right after resetting state.selectedProgramId - this is
  // the one choke point all of them share, so it's the safe place to also
  // force-close a still-open Specific Program overlay rather than editing
  // every one of those call sites (and risking missing one, which would
  // leave document.body's scroll-lock class stuck on forever). Only a
  // state/class reset - never renderProgramRoot(), since loadActiveTab()
  // is about to replace els.content with the new tab's own content anyway.
  if (state.activeTab !== "programs" && state.specificProgramOverlayOpen) {
    state.specificProgramOverlayOpen = false;
    document.body.classList.remove("specific-program-open");
  }
  // The same choke point puts the Exercise Library's pinned header back in
  // its place once another screen opens.
  exerciseHeaderReveal?.sync();
  // K6: the Weekly plan's athlete switcher belongs to the calendar's flow; any other tab ends it (the flow is set and
  // the tab becomes weekly in the same tick when a plan is opened from the calendar, before renderTabs runs).
  if (state.activeTab !== "weekly" && state.centralCalendar) state.centralCalendar.weeklyFlow = null;
}

function renderAthleteListState() {
  els.athleteList.classList.toggle("is-expanded", state.athletesExpanded);
  els.athletesToggle?.setAttribute("aria-expanded", String(state.athletesExpanded));
  document.body.classList.toggle("athletes-drawer-open", state.athletesExpanded);
}

const ORGANIZATION_CACHE_NAMESPACE = "organization";

function forgetOrganization() {
  resetGpsTeam();
  state.organization.data = null;
  state.organization.error = "";
  state.organizationEditor = { open: false, type: "", row: null };
  state.organizationUserManage = { open: false, userId: "", pending: false, error: "" };
  state.organizationInvite = { open: false, athleteId: "", pending: false, error: "", inviteUrl: "", mailtoUrl: "", copied: false };
  state.athleteAccountManage = { open: false, athleteId: "", userId: "", loading: false, data: null, error: "", message: "", pending: false };
  state.organizationJoinLinks = { pending: false, error: "", justCreatedId: "", justCreatedUrl: "", copiedId: "", reviewPendingId: "" };
  state.organization.selectedClubId = "";
  state.organization.selectedTeamId = "";
  state.organization.addFormOpen = false;
  delete state.organization.teamDirectoryClubId;
  state.organizationUserSelection = { active: false, ids: new Map(), note: "" };
  if (state.organization.section === "dataSources") state.organization.section = "sourceConnections";
}

observeWorkspaceChanges(reason => {
  if (state.activeTab === "training-load" && state.trainingLoad.section === "imports") renderTrainingLoad();
  clearAllViewCache();
  forgetOrganization();
  disposeGpsSources();
  state.sourceConnections.generation++;
  state.sourceConnections.connections = null;
  // Never reload automatically: the user might have unsaved work.
  const dialog = document.createElement("dialog");
  dialog.className = "workspace-conflict";
  dialog.setAttribute("aria-labelledby", "workspace-conflict-heading");
  dialog.innerHTML = `<h2 id="workspace-conflict-heading">${reason === "unverified" ? "Could not verify this workspace" : "Workspace changed"}</h2>
    <p>This tab is out of date. Reload to see the current workspace and its teams.</p>
    <p>Check any pending changes before trying again.</p>
    <button class="plain-button" type="button">Reload workspace</button>`;
  dialog.addEventListener("cancel", event => event.preventDefault());
  dialog.querySelector("button").onclick = () => window.location.reload();
  if (state.activeTab === "organization" || (state.activeTab === "builder" && state.builder.draft?.plan?.templateKind === "weekly")) els.content.replaceChildren();
  document.body.append(dialog);
  dialog.showModal();
});

// Before a GPS role or right changes, read the current actor and staff
// without joining a potentially older cached read. Also used after a PUT.
async function checkGpsOrganization() {
  const key = organizationContextKey();
  const generation = workspaceRosterGeneration;
  await verifyWorkspace();
  const data = await readOrganization();
  if (key !== organizationContextKey() || generation !== workspaceRosterGeneration || state.workspaceConflict) {
    throw new Error("Workspace changed.");
  }
  invalidateCacheEntry(ORGANIZATION_CACHE_NAMESPACE, key);
  setCacheData(ORGANIZATION_CACHE_NAMESPACE, key, data);
  state.organization.data = data;
  state.organization.error = "";
}

// The /api/organization payload differs per account and per active
// workspace only - never per Settings sub-tab (Overview/Users/Clubs/Teams/
// Athletes/Tags & Presets/Join links all read the exact same payload, just
// render different slices of it - see renderOrganizationPanelHtml). That's
// the whole reason Settings sub-tab switches can safely reuse this cache
// entry instead of refetching.
function organizationContextKey() {
  return buildContextKey(currentUserWorkspaceContextParts());
}

// Settings -> Data sources and Source connections repaint through the
// Settings panel they live in - only while Settings is the active tab: a
// Connect or Test can take many seconds, and its late answer must never paint
// the Settings panel over another screen (the slice keeps the outcome; the
// tab's re-entry shows it).
function renderDataSourcesSurface() {
  if (state.activeTab !== "organization") return;
  void renderOrganizationPanel({ refresh: false });
}

// Settings -> Tags & Presets -> Session types (ST-5) repaints only its own panel (the presets above it may hold typed
// values); before its panel is on screen it is the Settings repaint.
function renderSessionTypesSurface() {
  if (state.activeTab !== "organization" || state.organization.section !== "presets") return;
  const panel = els.content.querySelector(".session-types-settings");
  const html = renderSessionTypesPanelHtml();
  if (!panel || !html) {
    void renderOrganizationPanel({ refresh: false });
    return;
  }
  panel.outerHTML = html;
}

// Settings -> Calendar (K2b-1c) repaints only its own panel, at once: the
// focus it moves lands on the new markup, and no change of a form reads
// /api/organization again (a stale Settings cache would repaint the whole
// screen a moment later and take the focus away). On another Settings
// section it paints nothing (that section may hold typed values); before its
// panel is on screen it is the Settings repaint.
function renderCalendarSettingsSurface() {
  if (state.activeTab !== "organization" || state.organization.section !== "calendar") return;
  const panel = els.content.querySelector(".calendar-settings");
  if (!panel) {
    void renderOrganizationPanel({ refresh: false });
    return;
  }
  const previous = panel.querySelector("[data-calendar-defaults]");
  panel.outerHTML = renderCalendarSettingsPanelHtml();
  syncCalendarDefaults(els.content, previous);
}

// Settings -> Roles (R3) repaints only its own panel; before it is on screen it is the Settings repaint.
function renderRolesSurface() {
  if (state.activeTab !== "organization" || state.organization.section !== "roles") return;
  const panel = els.content.querySelector(".roles-panel");
  if (!panel) {
    void renderOrganizationPanel({ refresh: false });
    return;
  }
  panel.outerHTML = renderRolesPanelHtml();
  syncRolesLayers(els.content, { renderRoles: renderRolesSurface, renderUsers: renderRolesUsersSurface });
}

// Users (R3): the assignment form and "who holds what" repaint on their own, so what is typed elsewhere stays.
function renderRolesUsersSurface() {
  if (state.activeTab !== "organization" || state.organization.section !== "users") return;
  const data = state.organization.data;
  if (!data) return;
  const assign = els.content.querySelector("[data-roles-assign]");
  if (assign && !assign.dataset.rolesAssignUserId && !rolesUsersAvailable(data)) {
    void renderOrganizationPanel({ refresh: false });
    return;
  }
  if (assign) {
    const userId = assign.dataset.rolesAssignUserId;
    const field = userId && assign.contains(document.activeElement) ? document.activeElement.dataset.rolesAssignField : "";
    assign.outerHTML = renderRolesAssignHtml(data, { userId, scoped: !userId || canGiveRoleFromAccount(data) });
    if (field === "scope" || field === "roleId") {
      els.content.querySelector(`[data-roles-assign-user-id] [data-roles-assign-field="${field}"]`)?.focus({ preventScroll: true });
    }
  }
  const who = els.content.querySelector("[data-roles-who]");
  if (who) {
    const html = renderRolesWhoHtml(data);
    if (html) who.outerHTML = html;
    else void renderOrganizationPanel({ refresh: false });
  }
}

// From Source connections to the approved pair: the existing Data sources
// tab (platform admin only), where the GPEXE Team ID of a team is set.
function openDataSourcesFromSourceConnections(clubId, teamId) {
  resetGpsTeam(teamId, clubId, true);
  state.organization.section = "dataSources";
  enterDataSourcesSection();
  void renderOrganizationPanel({ refresh: false });
}

async function renderOrganizationPanel({ refresh = true } = {}) {
  if (state.workspaceConflict || state.workspaceSwitcher.pending) return;
  const context = organizationContextKey();
  const stillHere = () => !state.workspaceConflict && !state.workspaceSwitcher.pending
    && context === organizationContextKey() && state.activeTab === "organization";
  state.athletesExpanded = false;
  state.weekSelectorOpen = false;
  state.navStack = [];
  renderAthleteListState();
  renderLibraryNav();
  if (!importSourceEntry()) {
    els.title.textContent = "Settings";
    els.context.textContent = "Workspace settings";
  } else {
    els.title.textContent = "GPS connection";
    els.context.textContent = "Training load · imports";
  }
  els.toolbar.innerHTML = "";

  const paintOrganizationPanel = async () => {
    if (!stillHere()) return;
    if (state.organization.error && !state.organization.data) {
      disposeGpsSources();
      els.content.innerHTML = `<section class="panel" role="alert"><h3>Could not load this workspace</h3>
        <p>Users and teams are unavailable right now.</p>
        <button class="plain-button" type="button" data-action="retry-organization">Try again</button></section>`;
      return;
    }
    if (state.organization.section === "presets" && !state.taxonomy.loaded) {
      await loadTaxonomyData();
    }
    // ST-5: the session types under the presets, read once per workspace.
    if (state.organization.section === "presets" && !state.sessionTypes.loaded && !state.sessionTypes.loading && !state.sessionTypes.error) {
      void loadSessionTypesSettings(renderSessionTypesSurface);
    }
    // v87: positions for Tags & Presets and for an athlete's Edit window; read once, then after every write.
    // (Not in a view workspace: positions are the Athletes module's, closed there; the panel shows none.)
    // Roles V-2: a view workspace with athletes.view reads them for its read-only athlete list (its club's positions).
    if (((state.organization.section === "presets" && !taxonomyReadOnly()) || (state.organizationEditor.open && state.organizationEditor.type === "athlete")
        || ((state.organization.section === "athletes" || state.currentUser?.activeWorkspace?.type === "team") && ["team","club"].includes(state.currentUser?.activeWorkspace?.type))
        || (["athletes", "clubs", "teams"].includes(state.organization.section) && isViewWorkspace() && viewModuleOpen("athletes")))
        && !state.positions.loaded && !state.positions.loading && !state.positions.error) {
      void loadPositions().then(() => renderOrganizationPanel({ refresh: false }));
    }
    // A team is chosen but its data is not loaded yet (the tab was opened
    // again after a workspace or Settings reload): read it once. Every write
    // on the screen reloads the team itself, so this never repeats.
    const dataSources = state.dataSources;
    if (state.organization.section === "dataSources" && state.organization.data?.isPlatformAdmin && dataSources.teamId && !dataSources.status && !dataSources.loading && !dataSources.error) {
      void loadDataSources(renderDataSourcesSurface);
    }
    // Source connections (F3c3): the same one-shot read of the club on
    // screen - also after a workspace switch left a previous club loaded;
    // without a chosen club (platform workspace) nothing is sent.
    if (state.organization.section === "sourceConnections" && sourceConnectionsNeedLoad()) {
      void loadSourceConnections(renderDataSourcesSurface);
    }
    // Calendar (K2b-1c): the club's catalog, read once on entry and after a write.
    if (state.organization.section === "calendar" && calendarSettingsNeedLoad()) {
      void loadCalendarSettings(renderCalendarSettingsSurface);
    }
    // Roles (R3): the catalog and every role of the club (or the system), read once on entry and after a write.
    if (state.organization.section === "roles" && rolesNeedLoad()) {
      void loadRoles(renderRolesSurface);
    }
    // Users (R3): who holds what; its answer also tells whether the Roles API knows this account at all.
    if (state.organization.section === "users" && whoNeedsLoad()) {
      const roleCtx = rolesContext(state.organization.data);
      if (!state.roles.who.clubId && roleCtx?.clubId) state.roles.who.clubId = roleCtx.clubId;
      void loadWho({}, renderRolesUsersSurface);
    }
    // Storage (PR 5): the same one-shot read of the defaults and the accounts.
    if (state.organization.section === "storage" && storageAdminContext(state.organization.data) && storageAdminNeedsLoad()) {
      void loadStorageAdmin(renderDataSourcesSurface);
    }
    // Import from Google Drive: what is already copied, read once.
    if (state.organization.section === "storage") ensureDriveImportStatus(renderDataSourcesSurface);
    const data = state.organization.data || { clubs: [], teams: [], athletes: [], users: [], canCreateClub: false, canCreateTeam: false, canCreateAthlete: true, canCreateUser: true };
    normalizeOrganizationSelection(data);
    const role = roleLabel();
    const scope = accessScopeLabel();
    // S4: a Settings dialog that is drawn again (a pending or settled action) keeps where it was scrolled to, so an
    // action near its end (Account status) shows its result in place.
    const openDialog = els.content.querySelector?.('[role="dialog"][aria-modal="true"]');
    const dialogScroll = openDialog ? { label: openDialog.getAttribute("aria-label"), top: openDialog.scrollTop } : null;
    const focusedHeading = document.activeElement?.matches(".manage-user-group > h4[tabindex='-1']")
      ? document.activeElement : null;
    const focusedAccount = focusedHeading?.closest("[data-manage-user-id]")?.dataset.manageUserId;
    // F1: what the person typed in an open form survives the repaint (form-keep.js); only for this one repaint.
    const keptFields = captureChangedFields(els.content);
    const previousCalendarDefaults = els.content.querySelector("[data-calendar-defaults]");
    const previousFitness = els.content.querySelector("[data-fitness-host]");
    const previousNewAccountScope = els.content.querySelector("[data-new-account-scope]");
    if (!stillHere()) return;
    disposeGpsSources();
    els.content.innerHTML = renderOrganizationPanelHtml({
      currentUser: state.currentUser,
      data,
      error: state.organization.error,
      role,
      scope,
    });
    openTaxonomyDialog(els.content, renderOrganizationPanel);
    restoreChangedFields(els.content, keptFields);
    void restoreNewAccountScope(els.content.querySelector("[data-new-account-scope]"), previousNewAccountScope);
    syncCalendarDefaults(els.content, previousCalendarDefaults);
    syncFitnessRoster(els.content, previousFitness, data, async () => {
      if (!stillHere()) return;
      const generation = workspaceRosterGeneration;
      const fresh = await readOrganization();
      if (context !== organizationContextKey() || generation !== workspaceRosterGeneration || state.workspaceConflict) return;
      invalidateCacheEntry(ORGANIZATION_CACHE_NAMESPACE, context);
      setCacheData(ORGANIZATION_CACHE_NAMESPACE, context, fresh);
      state.organization.data = fresh;
      invalidateCoachHomeCache();
      invalidateCentralCalendarCache();
      if (stillHere()) await renderOrganizationPanel({ refresh: false });
      const roster = await api("/api/admin/athletes");
      if (context !== organizationContextKey() || generation !== workspaceRosterGeneration || state.workspaceConflict) return;
      state.athletes = roster.adminRows || [];
      renderAthleteList();
    });
    const clubAllocationHosts = [...els.content.querySelectorAll("[data-club-storage-allocations]")];
    if (clubAllocationHosts.length) {
      void import("./react-build/islands.js").then(({ mountIsland, ClubStorageAllocations }) => {
        for (const host of clubAllocationHosts) {
          if (!host.isConnected) continue;
          const accountId = host.dataset.clubStorageAllocations;
          mountIsland(host, ClubStorageAllocations, {
            accountId,
            onSaved(revision) {
              const account = state.storageAdmin.accounts.find(row => row.storageAccountId === accountId);
              if (account) account.revision = revision;
            },
          }, { name: "club-storage-allocations" });
        }
      });
    }
    const accountNavigation = els.content.querySelector("[data-manage-account-navigation]");
    if (accountNavigation) {
      void import("./react-build/islands.js").then(({ mountIsland, ManageAccountNavigation }) => {
        if (accountNavigation.isConnected) mountIsland(accountNavigation, ManageAccountNavigation, {}, { name: "manage-account-navigation" });
      });
    }
    if (dialogScroll?.top) {
      const again = [...els.content.querySelectorAll('[role="dialog"][aria-modal="true"]')].find((dialog) => dialog.getAttribute("aria-label") === dialogScroll.label);
      if (again) again.scrollTop = dialogScroll.top;
    }
    const liveAccount = els.content.querySelector("[data-manage-user-id]");
    if (focusedAccount && liveAccount?.dataset.manageUserId === focusedAccount) {
      liveAccount.querySelector(`#${focusedHeading.id}`)?.focus({ preventScroll: true });
    }
    // The Settings tab row scrolls sideways when it does not fit: keep the active tab in view.
    revealActiveTab(els.content);
    void syncSettingsNavigation(els.content);
    if (["sourceConnections", "dataSources"].includes(state.organization.section)) detached(mountGpsSources(els.content), "gps_source");
    // Roles R4-4: the Club licence island of a chosen club (a platform administrator), mounted after the paint, and
    // the role-layer islands (Club roles in Roles, Access in this club in Users).
    void syncClubLicence(els.content);
    syncRolesLayers(els.content, { renderRoles: renderRolesSurface, renderUsers: renderRolesUsersSurface });
  };

  const result = await loadCachedView({
    namespace: ORGANIZATION_CACHE_NAMESPACE,
    contextKey: organizationContextKey(),
    forceRefresh: refresh,
    fetcher: readOrganization,
    showLoading: () => setLoading("Loading organization..."),
    applyData: (data) => {
      state.organization.data = data;
      state.organization.error = "";
      return paintOrganizationPanel();
    },
    applyError: (error) => {
      state.organization.error = error.message || "Could not load organization.";
      state.organization.data = null;
      return paintOrganizationPanel();
    },
    getCurrentContextKey: organizationContextKey,
  });
  if (result.outcome === "background-refresh-failed" && stillHere()) {
    state.organization.error = "Could not refresh this workspace. The list below may be out of date.";
    await paintOrganizationPanel();
  }
}

// A switch between two non-athlete workspaces (e.g. club A -> club B) never
// needs a full page reload - just a re-fetch of whatever workspace-scoped
// data is currently on screen. Coaches, Organization, Program Library, and
// Exercise Library are all workspace-scoped (their view-cache context key
// includes currentUserWorkspaceContextParts - see access.js), so the new
// workspace's context key is already different from the old one on its
// own; this is never at risk of showing the old workspace's cached data
// even for an instant. forceRefresh:true is still passed explicitly so a
// workspace this account happened to already visit earlier in the session
// is re-verified against the server rather than trusted purely from cache.
async function onWorkspaceChanged() {
  forgetOrganization();
  invalidateCacheEntry(ORGANIZATION_CACHE_NAMESPACE, organizationContextKey());
  resetExercisesForWorkspaceChange();
  clearTimeout(builderSearchTimer);
  resetBuilderExercisesForWorkspaceChange();
  resetDriveImportForWorkspaceChange();
  clearAthleteFilters();
  const generation = ++workspaceRosterGeneration;
  state.selectedTemplateId = null;
  state.templatePreview = emptyTemplatePreview();
  const contextKey = buildContextKey(currentUserWorkspaceContextParts());
  coachHomeRows = [];
  coachHomePicker = { mode: "", query: "" };
  resetCoachHomeForWorkspaceChange();
  // The central calendar reads the new workspace's own scope (K1a, one
  // resolveActiveWorkspace per request): the old one's range, filters and
  // open panel never carry over, nor its cached answers.
  resetCentralCalendarForWorkspaceChange();
  invalidateCentralCalendarCache();
  // Back never returns into another workspace (app-history.js).
  clearAppHistoryEntries();
  // Settings -> Calendar reads the new club's catalog (the switch asked first).
  resetCalendarSettingsForWorkspaceChange();
  resetSessionTypesForWorkspaceChange();
  // Roles V-1: the tags and presets a view workspace reads are its club's only, so the list is read again for the new one.
  state.taxonomy = emptyTaxonomyState();
  // v87: the positions list and the athletes' positions are the workspace's own.
  resetPositions();
  resetRolesForWorkspaceChange();
  delete state.organization.personAccessTarget;
  delete state.organization.usersView;
  // Roles R4-4: a club's licence on screen belongs to the old workspace (the switch already asked about an open write).
  resetClubLicence();
  resetTestsScheduleFormForWorkspaceChange();
  // The Builder's Make an event panel and badges belong to the old workspace;
  // a create not confirmed stays in the calendar's memory under it.
  builderEventsResetForWorkspaceChange();
  // K3: an event's band and its session memory belong to the old workspace.
  clearK3Memory();
  if (state.builder) state.builder.k3 = null;
  if (resetTemplateCopyForWorkspaceChange() && state.activeTab === "builder") {
    renderBuilder();
    ensureBuilderExercisesQuietly();
  }
  state.athletes = [];
  state.selectedAthleteId = null;
  // The new workspace's roster is on its way: the list stays blank, never "No athletes here".
  athleteRosterPending = true;
  renderAthleteList();
  if (state.activeTab === "weekly" || state.activeTab === "programs") state.activeTab = "coach-home";
  // Correction: a workspace switch changes WHICH athletes' data Training
  // load's coach scope resolves to (see backend/src/routes/trainingLoad.js's
  // coachWorkspaceScopeSql) - the OLD workspace's filter selection, org-
  // picker roster, and cached weekly payload must never silently carry
  // over into the new one, even for a tab that isn't currently open (so a
  // later re-entry into it never renders a stale cross-workspace flash
  // before its own fresh fetch lands).
  resetTrainingLoadForWorkspaceChange();
  if (state.activeTab === 'athlete-system-template') state.activeTab = isAthleteMode() ? 'athlete-home' : 'coach-home';
  ++reportEntryGeneration;
  state.athleteReportAvailable = false;
  // So are Home's Upcoming events (K2b-1e): the list and an answer on its way are dropped.
  resetAthleteHomeEvents();
  // And her Calendar (K4a): the week shown and an answer on its way.
  resetAthleteCalendar();
  resetHomeWeek();
  // And her open questions (K2b-2a-3): the prompt closes, the list and the app session's prompt memory are dropped.
  closeAthleteQuestionsPrompt();
  resetAthleteQuestions();
  if (state.activeTab === "athlete-training-report" || state.activeTab === "athlete-calendar") state.activeTab = isAthleteMode() ? "athlete-home" : "coach-home";
  renderTabs();
  renderLibraryNav();
  if (["organization", "coach-home", "central-calendar", "coaches", "templates", "exercises", "tests", "training-load"].includes(state.activeTab)) setLoading("Loading workspace...");
  try {
    const roster = await api("/api/admin/athletes");
    if (generation !== workspaceRosterGeneration || contextKey !== buildContextKey(currentUserWorkspaceContextParts())) return;
    state.athletes = roster.adminRows || [];
    athleteRosterPending = false;
    renderAthleteList();
  } catch (error) {
    if (generation !== workspaceRosterGeneration || contextKey !== buildContextKey(currentUserWorkspaceContextParts())) return;
    renderError(error);
    return;
  }
  // Source connections (F3c3): the new workspace may be another club; the
  // loaded list is dropped (unless a write is in flight) and read again.
  if (state.organization.section === "sourceConnections") enterSourceConnectionsSection();
  if (state.activeTab === "organization") return renderOrganizationPanel();
  if (state.activeTab === "coach-home") return loadCoachHome({ forceRefresh: true });
  if (state.activeTab === "central-calendar") return loadCentralCalendar({ forceRefresh: true });
  if (state.activeTab === "coaches") return loadCoaches({ forceRefresh: true });
  if (state.activeTab === "templates") return loadTemplates({ forceRefresh: true });
  if (state.activeTab === "exercises") return loadExercises({ renderExercises, setLoading }, { forceRefresh: true });
  if (state.activeTab === "tests") return loadTests({ setLoading, renderTests });
  if (state.activeTab === "training-load") return loadTrainingLoad();
}

// The shared post-mutation refresh every organization-actions.js handler
// already calls by name (grant/revoke roles, login-status, archive/restore,
// invite/join-link actions, club/team/athlete/user CRUD - see
// handleOrganizationAction's many `refreshOrganizationData?.()` call sites).
// Left with the exact same name/signature/behavior (always a real forced
// fetch, updates state.organization.data/error, `silent` swallows vs.
// rethrows) so none of those call sites need to change - the only addition
// is that the fresh result is also written into the cache, so the very next
// navigation into Settings (or Program Library's accessRequests badge) sees
// it immediately instead of triggering yet another fetch.
async function refreshOrganizationData({ silent = false } = {}) {
  const contextKey = organizationContextKey();
  const revision = getCacheRevision(ORGANIZATION_CACHE_NAMESPACE, contextKey);
  const outdated = () => state.workspaceConflict || organizationContextKey() !== contextKey
    || revision !== getCacheRevision(ORGANIZATION_CACHE_NAMESPACE, contextKey);
  try {
    const data = await dedupeRequest(ORGANIZATION_CACHE_NAMESPACE, contextKey, readOrganization);
    if (outdated()) return;
    setCacheData(ORGANIZATION_CACHE_NAMESPACE, contextKey, data);
    // The cache write above is always correct (it's keyed by the context this
    // request was actually issued for), but this function also writes
    // directly into the live render state below - unlike renderOrganizationPanel,
    // which goes through loadCachedView's own race guard. The caller that
    // fires this in the background without awaiting it (loadTemplates()'s
    // `void refreshOrganizationData({ silent: true })`) means a workspace or
    // account switch can complete before this resolves; without this check a
    // late response for the OLD context would silently overwrite
    // state.organization.data with another workspace's data.
    if (organizationContextKey() !== contextKey) return;
    state.organization.data = data;
    state.organization.error = "";
  } catch (error) {
    if (outdated()) return;
    setCacheError(ORGANIZATION_CACHE_NAMESPACE, contextKey, error);
    if (organizationContextKey() !== contextKey) return;
    state.organization.error = error.message || "Could not load organization.";
    if (!silent) throw error;
  }
}

async function renderAfterOrganizationAccessChange({ refresh = false } = {}) {
  if (refresh) await refreshOrganizationData({ silent: true });
  if (state.activeTab === "organization") return renderOrganizationPanel({ refresh: false });
  if (state.activeTab === "templates") return renderTemplateLibrary(state.lastTemplates || []);
  if (state.activeTab === "athlete-library") return renderTemplateLibrary(state.lastTemplates || []);
  return renderCurrentNode();
}

function renderAthleteList() {
  const search = els.athleteSearch.value.trim().toLowerCase();
  const filteredAthletes = state.athletes.filter((athlete) => athleteMatches(athlete, search));
  const athletes = filteredAthletes;

  // Roles V-2: a view workspace's list is read only (no plans to open there), with no plan counts. Roles V-7: with Programs
  // open (programs.view) an athlete opens its Weekly plans and Specific programs, read only.
  els.athleteList.innerHTML = renderAthleteListHtml(athletes, state.selectedAthleteId, { searching: Boolean(search), pending: athleteRosterPending, readOnly: isViewWorkspace() && !viewModuleOpen("programs"), noCounts: isViewWorkspace() });

  const canEditRoster = () => permissionTabAllowed("athletes") && !isViewWorkspace() && ["club","team","platform"].includes(state.currentUser?.activeWorkspace?.type);
  if (canEditRoster()) {
    const roster=document.createElement("button");
    roster.type="button";
    roster.className="af-sidebar";
    roster.textContent="Edit roster";
    roster.setAttribute("aria-label","Edit roster");
    roster.addEventListener("click",()=> {
      if (!canEditRoster()) return;
      state.organization.rosterEntry=true;
      detached(openLibraryTab({ libraryTab:"organization", organizationSection:"athletes" }),"open-tab");
    });
    els.athleteList.prepend(roster);
  }

  renderAthleteListState();

  els.athleteList.querySelectorAll(".athlete-button").forEach((button) => {
    button.addEventListener("click", () => {
      if (!confirmLeaveTrainingLoad("weekly")) return;
      state.selectedAthleteId = button.dataset.athleteId;
      state.athletesExpanded = false;
      state.activeTab = "weekly";
      state.selectedProgramId = null;
      state.selectedTemplateId = null;
      state.navStack = [];
      state.openWeekCalendarOnLoad = false;
      collapseRailAfterNav();
      renderAthleteList();
      renderTabs();
      renderLibraryNav();
      detached(loadActiveTab(), "open-tab");
    });
  });
}

function renderAthleteHeader(data) {
  const athlete = state.athletes.find((entry) => entry.athlete_id === state.selectedAthleteId);
  const isAthleteMode = document.body.classList.contains("athlete-mode");
  const homeAthlete = data?.homeAthlete && data.homeAthlete.id === state.selectedAthleteId ? data.homeAthlete : null;
  els.context.textContent = athlete || homeAthlete ? (isAthleteMode ? "Athlete" : "Selected athlete") : "Program view";
  els.title.textContent = athlete?.athlete || homeAthlete?.name || "Plans";
  els.toolbar.innerHTML = "";

  if (!athlete) return;
  els.toolbar.innerHTML = renderAthleteHeaderToolbarHtml(athlete, { isAthleteMode });
  renderTabs();
}

// hotfix/athlete-mobile-navigation: labeled "Account" (not "Settings")
// throughout the athlete shell - an athlete doesn't configure anything the
// way a coach does on the coach shell's own, separate Settings/organization
// panel (renderOrganizationPanel, untouched), they only ever edit their own
// personal data/login/password here. state.activeTab's internal value
// ("athlete-settings") and every data-athlete-tab/data-target-tab wired to
// it are deliberately left unrenamed - this is a user-facing label change
// only, not a route/id rename.
async function renderAthleteSettings() {
  const athlete = state.athletes.find((entry) => entry.athlete_id === state.selectedAthleteId);
  // hotfix/athlete-mobile-navigation: no longer renderAthleteHeader({}) -
  // that hero+Weekly/Specific-tabs toolbar exists to switch between those
  // two views, which doesn't apply once already on Account, and duplicated
  // the athlete's name/photo the compact sticky identity row below already
  // shows (renderAthleteSettingsIdentityHtml in athlete-view.js).
  els.toolbar.innerHTML = "";
  els.context.textContent = "Athlete account";
  els.title.textContent = "Account";
  els.content.innerHTML = renderAthleteSettingsHtml(athlete, state.currentUser, null, null);
  const [emailChangeStatus, profile] = await Promise.all([
    api("/api/auth/account/email-change/status").catch(() => null),
    api("/api/athlete-profile").catch(() => ({ error: true })),
  ]);
  // Guard against a slow fetch resolving after the user has already
  // navigated off Settings (or switched workspace) - see the same pattern
  // at every other state.activeTab === "..." check in this file.
  if (state.activeTab !== "athlete-settings") return;
  els.content.innerHTML = renderAthleteSettingsHtml(athlete, state.currentUser, emailChangeStatus, profile);
}

// Coach-mode counterpart of renderAthleteSettings() above - same two-pass
// (render immediately, then patch in emailChangeStatus once it loads)
// pattern, just without the athlete-only personal-data/photo fetch since a
// coach has no athlete profile row of their own.
async function renderCoachAccount() {
  els.toolbar.innerHTML = "";
  els.context.textContent = "Account";
  els.title.textContent = "Account";
  els.content.innerHTML = renderCoachAccountHtml(state.currentUser, null);
  const emailChangeStatus = await api("/api/auth/account/email-change/status").catch(() => null);
  if (state.activeTab !== "coach-account") return;
  els.content.innerHTML = renderCoachAccountHtml(state.currentUser, emailChangeStatus);
}

// security/verified-email-change: the email-change endpoints return short
// machine codes (see backend/src/routes/auth.js), not display text, since
// the same codes are reused by the platform-admin-initiated endpoints in
// organization.js. Map the ones a self-service athlete can actually trigger
// to plain language here; anything unrecognized (eg. "Unauthorized" from an
// expired session) falls back to the raw message, which is already
// human-readable for every other error this app surfaces.
const EMAIL_CHANGE_ERROR_MESSAGES = {
  INVALID_CURRENT_PASSWORD: "Current password is incorrect.",
  INVALID_EMAIL: "Enter a valid email address.",
  EMAIL_UNCHANGED: "That's already your current login email.",
  EMAIL_ALREADY_IN_USE: "That email is already in use by another account.",
  EMAIL_SEND_FAILED: "Could not send the verification email. Please try again.",
  RESEND_TOO_SOON: "Please wait a bit before requesting another link.",
  NO_PENDING_EMAIL_CHANGE: "There is no pending email change to update.",
};

function emailChangeErrorMessage(error) {
  return EMAIL_CHANGE_ERROR_MESSAGES[error?.message] || error?.message || "Something went wrong.";
}

// The email-change-request/resend/cancel forms are shared verbatim between
// the athlete Account page and the coach Account page (both render through
// renderAccountEmailPasswordSectionsHtml, athlete-view.js) - re-render
// whichever one is actually on screen after a successful call, instead of
// hardcoding the athlete-only renderAthleteSettings().
async function refreshAccountSettingsView() {
  if (state.activeTab === "coach-account") return renderCoachAccount();
  return renderAthleteSettings();
}

async function submitEmailChangeAction(type, action) {
  if (action.disabled) return;
  const container = action.closest(".account-email-pending");
  const error = container?.querySelector("[data-role='email-change-pending-error']");
  if (error) error.textContent = "";
  action.disabled = true;
  try {
    const endpoint = type === "email-change-resend" ? "/api/auth/account/email-change/resend" : "/api/auth/account/email-change/cancel";
    await api(endpoint, { method: "POST" });
    await refreshAccountSettingsView();
  } catch (submitError) {
    if (error) error.textContent = emailChangeErrorMessage(submitError);
    action.disabled = false;
  }
}

async function renderAthleteLibrary() {
  renderAthleteHeader({});
  state.templateScope = state.templateScope === "workspace" || state.templateScope === "all" ? "my_programs" : state.templateScope;
  await loadTemplates();
}

function buildBlankWeek(weekStart) {
  const days = [];
  for (let offset = 0; offset < 7; offset += 1) {
    days.push({ date: addDaysIso(weekStart, offset), slots: {}, dayNote: "" });
  }
  return { weekStart, weekEnd: addDaysIso(weekStart, 6), days, planId: null };
}

function renderWeeklyRoot(data) {
  unmountWeeklyLayout();
  const userId = state.currentUser?.id;
  const layout = readWeeklyLayout(userId);
  renderLibraryNav();
  const weeks = data?.weeks || [];
  const fallbackStart = weeks[Math.max(0, Math.min(weeks.length - 1, state.selectedWeekIndex))]?.weekStart || weekMondayIso(localDateIso());
  const viewedStart = state.viewedWeekStart || fallbackStart;
  const matchedIndex = weeks.findIndex((week) => week.weekStart === viewedStart);
  if (matchedIndex >= 0) state.selectedWeekIndex = matchedIndex;
  state.viewedWeekStart = viewedStart;
  const activeWeek = matchedIndex >= 0 ? weeks[matchedIndex] : buildBlankWeek(viewedStart);
  const weekSelectorMarkup = state.weekSelectorOpen ? renderWeekCalendarPicker(weeks, activeWeek) : "";

  // K4a: Back to calendar, only on the step Open training pushed (athlete-calendar-data.js).
  const calendarBack = isAthleteMode() ? renderAthleteCalendarBackBarHtml(athleteCalendarReturnFor(appHistoryTopEntry()), activeWeek.weekStart) : "";
  // K6-2: the athlete switcher of a plan opened from the calendar (weekly-k6-actions.js).
  els.content.innerHTML = renderWeeklyK6Html({ noPlan: !activeWeek.planId }) + calendarBack + renderWeeklyRootHtml({
    activeWeek,
    copyPlanModal: renderCopyPlanModal(state),
    makeNode,
    renderPlanMoreMenu,
    weekSelectorMarkup,
    layout,
  });
  const remaining = state.builder.remainingWeek;
  if (remaining && remaining.fromWeek === viewedStart && remaining.athleteId === String(state.selectedAthleteId)
      && !isAthleteMode() && !isViewWorkspace()) {
    els.content.insertAdjacentHTML("afterbegin", `<div class="builder-copy-hint weekly-copy-weeks">
      <span>One copied week left to save</span>
      <button type="button" class="plain-button" data-action="weekly-continue-copy" data-plan-id="${escapeAttr(remaining.planId)}">Open draft · ${escapeHtml(remaining.label)}</button>
    </div>`);
  }
  mountWeeklyLayout(els.content, userId, layout);
  // K6 follow-up: a repaint redraws the pills at scroll 0, so the chosen pill is brought into view again.
  athleteSwitcherScrollIntoView(els.content);
  if (state.pendingScrollDate) {
    const date = state.pendingScrollDate;
    state.pendingScrollDate = "";
    requestAnimationFrame(() => scrollCalendarToDate(date));
  }
}
function renderWeekCalendarPicker(weeks, activeWeek) {
  const availableMonths = weeklyCalendarMonthRange(weeks);
  if (!availableMonths.length) return "";
  const firstMonth = availableMonths[0];
  const lastMonth = availableMonths[availableMonths.length - 1];
  const selectedMonth = clampMonth(state.weekCalendarMonth || monthStartIso(activeWeek.weekStart), firstMonth, lastMonth);
  state.weekCalendarMonth = selectedMonth;
  const month = buildWeeklyCalendarMonth(selectedMonth, weeklyCalendarDayMap(weeks));
  return `
    <section class="week-calendar-picker" aria-label="Weekly plan calendar">
      <article class="week-calendar-month">
        <div class="week-calendar-head">
          <button class="plain-button icon-button" data-action="week-calendar-prev" ${selectedMonth <= firstMonth ? "disabled" : ""} aria-label="Previous month"><span class="button-icon">‹</span></button>
          <h4>${escapeHtml(month.label)}</h4>
          <button class="plain-button icon-button" data-action="week-calendar-next" ${selectedMonth >= lastMonth ? "disabled" : ""} aria-label="Next month"><span class="button-icon">›</span></button>
        </div>
        <button class="plain-button week-calendar-close" data-action="week-calendar-close">Close calendar</button>
        <div class="week-calendar-weekdays">
          ${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => `<span>${day}</span>`).join("")}
        </div>
        <div class="week-calendar-days">
          ${month.days.map((day) => renderWeekCalendarDay(day, activeWeek, selectedWeeklyDay(activeWeek, state.selectedWeekDay))).join("")}
        </div>
      </article>
    </section>
  `;
}

function renderWeekCalendarDay(day, activeWeek, selectedDate) {
  return renderWeekCalendarDayHtml(day, selectedDate);
}

function scrollCalendarToDate(date) {
  scrollWeekToDay(els.content.querySelector(".calendar-grid"), date);
}

function renderProgramToolbar(programs) {
  els.toolbar.querySelector(".program-toolbar")?.remove();
  els.toolbar.querySelector(".athlete-programs-panel")?.remove();

  // feature/athlete-programs-profile: athlete mode gets visual template
  // cards; the coach side of this same tab (managing a specific athlete's
  // programs) keeps the original chip toolbar below, completely
  // unchanged - this only branches the athlete's OWN view.
  if (isAthleteMode()) {
    if (!programs.length) return;
    els.toolbar.insertAdjacentHTML("beforeend", renderAthleteProgramsPanelHtml(programs, state.selectedProgramId, state.athleteProgramsSearchQuery));
    wireAthleteProgramsPanel(programs);
    return;
  }

  els.toolbar.insertAdjacentHTML("beforeend", renderProgramToolbarHtml(programs, state.selectedProgramId, renderPlanMoreMenu));
  els.toolbar.querySelectorAll(".program-toolbar .chip").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedProgramId = button.dataset.programId;
      state.navStack = [];
      openSpecificProgramOverlay();
      renderProgramToolbar(programs);
      renderProgramRoot(programs.find((program) => program.id === state.selectedProgramId));
    });
  });
}

function wireAthleteProgramsPanel(programs) {
  const panel = els.toolbar.querySelector(".athlete-programs-panel");
  if (!panel) return;
  const railContainer = panel.querySelector(".athlete-program-cards-rail-container");

  function renderRail() {
    if (!railContainer) return;
    railContainer.innerHTML = renderAthleteProgramCardsRailHtml(programs, state.selectedProgramId, state.athleteProgramsSearchQuery);
    railContainer.querySelectorAll("[data-action='athlete-program-open']").forEach((button) => {
      button.addEventListener("click", () => {
        state.selectedProgramId = button.dataset.programId;
        state.navStack = [];
        openSpecificProgramOverlay();
        renderProgramToolbar(programs);
        renderProgramRoot(programs.find((program) => program.id === state.selectedProgramId));
      });
    });
  }

  // The search input is rendered once by renderAthleteProgramsPanelHtml and
  // deliberately never replaced here - only railContainer's innerHTML is
  // touched on each keystroke, so the input never loses keyboard focus
  // mid-search. No API call is made for any of this; it filters the
  // already-loaded `programs` array in memory.
  const searchInput = panel.querySelector("[data-action='athlete-programs-search']");
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      state.athleteProgramsSearchQuery = searchInput.value;
      renderRail();
    });
  }

  // hotfix/athlete-mobile-navigation: renderRail() is where the card-open
  // click listeners actually get attached, but until now it was only ever
  // invoked from the search input's own "input" handler above - never once
  // on initial mount. The cards from renderAthleteProgramsPanelHtml() (the
  // caller's insertAdjacentHTML, before this function ever runs) were
  // already in the DOM with correct markup, just with no click listener at
  // all, so every tap silently did nothing. That's invisible for athletes
  // with >ATHLETE_PROGRAMS_SEARCH_THRESHOLD programs (the search box exists
  // and typing into it happens to wire the buttons as a side effect) but
  // permanently broken for the common case of 3 or fewer programs, where no
  // search box is rendered and renderRail() would otherwise never run.
  renderRail();
}
function renderProgramRoot(program) {
  if (!program) return renderEmpty(isAthleteMode() ? "You have no specific programs yet." : "This athlete has no specific programs.");
  // The overlay only ever opens from an explicit click (see the chip/card
  // click handlers below) - a program can be "selected" (highlighted in
  // the still-visible list, targeted by the more-menu) without its overlay
  // being open, e.g. right after Back/Escape closed it, or on a fresh tab
  // entry. Every other call site here (background refreshes, renderCopyPlanSource,
  // exitBuilderToPlanContext) just re-supplies whichever program is
  // currently selected/refreshed - none of them should force the overlay
  // open on their own.
  if (!state.specificProgramOverlayOpen) {
    els.content.innerHTML = `<div class="empty-state">Select a program to view its details.</div>`;
    return;
  }
  const data = program.data || {};
  const isMicrocycle = data.mode === "microcycle";
  const groups = isMicrocycle
    ? (data.microcycles || []).map((microcycle) => makeNode("microcycle", microcycle.name, flattenDayGroups(microcycle.dayGroups), {
        subtitle: `${(microcycle.dayGroups || []).length} ${(microcycle.dayGroups || []).length === 1 ? "block" : "blocks"}`,
      }))
    : programDayGroupNodes(data.dayGroups || []);

  els.content.innerHTML = renderProgramRootHtml({
    copyPlanModal: renderCopyPlanModal(state),
    data,
    groups,
    isMicrocycle,
    program,
    renderNodeButton,
    renderPlanMoreMenu,
    renderProgramDayCard,
  });
}

function openSpecificProgramOverlay() {
  state.specificProgramOverlayOpen = true;
  document.body.classList.add("specific-program-open");
}

// Closes the Specific Program overlay without touching els.toolbar (the
// still-visible chip toolbar or athlete card rail) at all - whatever
// filter/search/scroll state was there survives simply because nothing
// here ever re-renders it. Returns false (no-op) when nothing was open, so
// callers in the Back/Escape cascades can tell whether they handled
// anything. selectedProgramId is deliberately left untouched (same
// contract the old athlete-program-back scroll-restore already had) - it
// still highlights the last-opened program and targets the more-menu.
function closeSpecificProgramOverlay() {
  if (!state.specificProgramOverlayOpen) return false;
  state.specificProgramOverlayOpen = false;
  document.body.classList.remove("specific-program-open");
  const programs = state.lastProgramBundle?.programs || [];
  renderProgramRoot(programs.find((program) => program.id === state.selectedProgramId) || null);
  return true;
}

function programDayGroupNodes(dayGroups) {
  return (dayGroups || []).map((group, index) => makeNode("dayGroup", group.dayNote || `Block ${index + 1}`, groupItems(group), {
    subtitle: countLabel(groupItems(group)),
    blockIndex: index + 1,
  }));
}

function renderProgramDayCard(node) {
  return renderProgramDayCardHtml(node, makeNode);
}

function renderNode(node) {
  unmountWeeklyLayout();
  const next = nextNodes(node);
  const crumbs = state.navStack.flatMap(entry => [...(entry.templatePath || []), entry.label]);
  const siblingState = nodeSiblingState();
  // K6-2: the athlete switcher stays drawn at every level of a plan opened from the calendar.
  const detailHtml = renderWeeklyK6Html() + renderNodeDetailHtml({
    crumbs,
    next,
    node,
    renderNodeButton,
    siblingState,
    terminalHtml: next.length ? "" : renderTerminalNode(node),
  });

  // Drilling into a domain/category/section from inside the Specific
  // Program overlay must stay inside the overlay's own chrome (backdrop,
  // header, scrollable .program-preview-body) - plainly swapping els.content
  // for the bare node-detail markup (the old behavior, still correct for
  // Weekly/Templates which are full-page, not modal) dropped the overlay
  // wrapper entirely while body.specific-program-open kept page scroll
  // locked, making anything below the fold unreachable. See
  // renderProgramNodeOverlayHtml's own comment in program-view.js.
  const program = state.specificProgramOverlayOpen
    ? (state.lastProgramBundle?.programs || []).find((entry) => entry.id === state.selectedProgramId)
    : null;
  if (program) {
    els.content.innerHTML = renderProgramNodeOverlayHtml({ nodeDetailHtml: detailHtml, program, renderPlanMoreMenu });
    return;
  }
  els.content.innerHTML = detailHtml;
  athleteSwitcherScrollIntoView(els.content);
}
function renderTerminalNode(node) {
  if (!(node.items || []).some(isExerciseItem)) return renderOrganizationSummary(node);
  return renderExerciseList(node.items);
}

function nextNodes(node) {
  return buildNextNodes(node, makeNode);
}

function btaNodes(items) {
  return buildBtaNodes(items, makeNode);
}

function sessionNodes(items) {
  return buildSessionNodes(items, makeNode);
}

function structureNodes(items) {
  return buildStructureNodes(items, makeNode);
}

function categoryOrSectionNodes(items) {
  return buildCategoryOrSectionNodes(items, makeNode);
}

function sectionOrExerciseNodes(items) {
  return buildSectionOrExerciseNodes(items, makeNode);
}

function dayGroupNodesFromItems(items) {
  return buildDayGroupNodesFromItems(items, makeNode);
}

function groupNodes(items, type) {
  return buildGroupNodes(items, type, makeNode);
}

function renderNodeButton(node) {
  return renderNodeButtonHtml(node);
}

function renderTemplateToolbar(templates) {
  const scope = templateScopeMeta();
  els.context.textContent = "Program library";
  els.title.textContent = scope.label;
  els.toolbar.innerHTML = renderTemplateToolbarHtml(templates, state.selectedTemplateId);
  els.toolbar.querySelectorAll("[data-template-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      state.selectedTemplateId = button.dataset.templateId;
      state.navStack = [];
      await loadTemplates();
    });
  });
}

function renderTemplateList(templates, selected, detail) {
  const scope = templateScopeMeta();
  els.context.textContent = "Program library";
  els.title.textContent = scope.label;
  const data = detail || {};
  const isMicrocycle = data.mode === "microcycle";
  const groups = isMicrocycle
    ? (data.microcycles || []).map((microcycle) => makeNode("microcycle", microcycle.name, flattenDayGroups(microcycle.dayGroups), {
        subtitle: `${(microcycle.dayGroups || []).length} ${(microcycle.dayGroups || []).length === 1 ? "block" : "blocks"}`,
      }))
    : programDayGroupNodes(data.dayGroups || []);

  els.content.innerHTML = renderTemplateDetailHtml({
    groups,
    isMicrocycle,
    renderNodeButton,
    renderProgramDayCard,
    selected,
    state,
  });
}
function renderTemplateLibrary(templates) {
  const scope = templateScopeMeta();
  const visibleTemplates = visibleTemplateLibraryRows(templates);
  els.context.textContent = "Program library";
  els.title.textContent = scope.label;
  els.toolbar.innerHTML = "";

  const keptScroll = capturePreviewScroll(document);
  const keptEntry = document.activeElement?.dataset?.templateEntry;
  const keptDraft = captureMetadataFormDraft(document);

  els.content.innerHTML = renderTemplateLibraryPageHtml({
    coaches: state.coaches,
    currentUser: state.currentUser,
    programInfo: state.programInfo,
    selectedTemplateId: state.selectedTemplateId,
    state,
    templates: visibleTemplates,
    templateFiltersHtml: renderTemplateFilters(),
    templatePreviewHtml: renderTemplatePreviewModal(),
  });

  restoreMetadataFormDraft(keptDraft, document);
  mountPreviewDays({ scroll: keptScroll, key: keptEntry });
  restorePreviewScroll(keptScroll, document);
  // The scope tabs scroll sideways on a phone: keep the active one in view.
  revealActiveTab(els.content);
}

function renderTemplateLibraryResults() {
  const visibleTemplates = visibleTemplateLibraryRows(state.lastTemplates || []);
  const count = document.querySelector("[data-template-count]");
  if (count) count.textContent = isAthleteMode() && !visibleTemplates.length ? "" : `${visibleTemplates.length} ${visibleTemplates.length === 1 ? "program" : "programs"}`;
  // A late filter-options response must not close an open preview.
  if (!state.templatePreview.open) document.querySelector(".program-preview-overlay")?.remove();
  const target = document.querySelector("[data-template-results]");
  if (target) target.innerHTML = renderTemplateLibraryResultsOnlyHtml(visibleTemplates, state.selectedTemplateId, state.currentUser, state.templateFilters);
}

function visibleTemplateLibraryRows(templates) {
  const base = state.templateScope === "my_programs"
    ? state.templateFilters
    : { ...state.templateFilters, lifecycle: "all" };
  const filters = isAthleteMode() ? athleteLibraryFilters(base, state.templateScope) : base;
  const filtered = applyTemplateClientFilters(templates, filters);
  return applyTemplateAccessScope(filtered, state.templateScope, state.currentUser);
}

function canUseProgramAdminFilters() {
  return ["platform", "club"].includes(String(state.currentUser?.accessScope || "").toLowerCase());
}

function renderTemplateFilters() {
  const filters = state.templateFilters;
  const options = state.templateOptions || {};
  return renderTemplateFiltersViewHtml({
    activeScope: state.templateScope,
    activeSection: state.programLibrarySection || "programs",
    filters,
    lastTemplates: state.lastTemplates,
    options,
    requestCount: (state.organization?.data?.accessRequests || []).filter((row) => row.status === "requested").length,
    scopes: visibleTemplateScopes(),
    scopeLabel: (scope) => templateScopeMeta(scope).label,
    showAdminFilters: canUseProgramAdminFilters(),
    showRequests: !isAthleteMode() && !isViewWorkspace(),
    athlete: isAthleteMode(),
  });
}

function renderTemplatePreviewModal() {
  if (!state.templatePreview.open) return "";
  const selected = state.lastTemplates.find((template) => String(template.plan_id) === String(state.selectedTemplateId));
  if (!selected || String(selected.plan_id) !== String(state.templatePreview.planId)) return "";
  return renderTemplatePreviewModalViewHtml({
    currentUserRole: state.currentUser?.accessScope || state.currentUser?.role,
    preview: state.templatePreview,
    athletes: state.athletes,
    programTagEditor: state.programTagEditor,
    selected,
    templateOptions: state.templateOptions,
  });
}
// perf/main-navigation-cache Builder decision: a draft's structural/content
// edits (add/move/delete node/session/item/exercise, rename, dose changes -
// see builder-actions.js's queuedBuilderApi/setBuilderDraft) already
// autosave to the server on every single action; there is no separate
// "unsaved draft" state to protect on the happy path. The real risk this
// function used to carry was re-entering this tab (e.g. after a quick trip
// to Coaches) unconditionally re-GETting and OVERWRITING state.builder.draft
// - besides being a wasted request every time, that GET can race an
// in-flight autosave PATCH (whichever resolves last wins, silently
// reverting a just-made edit), and it wipes the whole view (scroll
// position, open exercise search, expanded sections) for no reason. Rather
// than folding the draft itself into the generic view-cache (its local copy
// IS the freshest known-good state between edits, so there's nothing useful
// a TTL-based cache would add), this simply stops re-fetching it on mere
// re-entry: an already-open draft is just re-rendered from what's already
// in memory. A real refetch stays available, unchanged, via the existing
// explicit refreshBuilderDraft() (see builder-data.js), still called by the
// small number of actions that already call it deliberately.
async function loadBuilder() {
  pruneSessionNames(state.builder.draft);
  state.navStack = [];
  els.context.textContent = "Program builder";
  els.title.textContent = "Build a program";
  els.toolbar.innerHTML = "";
  void loadBuilderNodePresets().catch(() => {});
  if (!state.builder.draft) {
    renderBuilder();
    void loadBuilderDrafts().catch(renderBuilderError);
    return;
  }
  renderBuilder();
  await loadBuilderExercises();
}

function renderCopyPlanSource() {
  if (state.activeTab === "weekly") return renderWeeklyRoot(state.lastWeeklyData);
  if (state.activeTab === "programs") return renderProgramRoot((state.lastProgramBundle?.programs || []).find((program) => program.id === state.selectedProgramId));
  // "Assign to athlete" (see builder-view.js) opens this same copy modal
  // from INSIDE the open Builder - re-rendering the Builder itself (not the
  // Templates list) is the only way the modal actually appears on that path.
  if (state.activeTab === "builder") return renderBuilder();
  return loadTemplates();
}

async function handleBuilderAction(action) {
  if (state.builder.leaving || state.builder.batchSwitchPending || state.builder.openingDraftId) return;
  const leaving = ["builder-submit-plan", "builder-cancel", "builder-discard-current-draft", "builder-k3-save-link", "builder-batch-edit-all", "builder-batch-edit-only", "builder-batch-edit-others", "builder-batch-edit-done"].includes(action.dataset.action);
  if (leaving && !["builder-cancel", "builder-discard-current-draft"].includes(action.dataset.action)) requireValidSessionNames();
  if (action.dataset.action.startsWith("builder-tw-") && hasSessionNameEdits()) await flushSessionNames();
  const builder = state.builder;
  if (leaving) {
    builder.leaving = true;
    document.querySelector(".builder-workspace")?.setAttribute("inert", "");
  }
  try {
    const draftHandlers = { renderBuilder, renderBuilderDiscardProgress, renderBuilderError, renderTabs, renderLibraryNav, loadWeekly, loadPrograms, loadTemplates, refreshBuilderDraft, flushBuilderAutosaves, cancelBuilderAutosaves };
    // Capture the clicked plan before any unrelated async dispatch can yield.
    if (["builder-submit-plan", "builder-batch-edit-all", "builder-batch-edit-only", "builder-batch-edit-others",
      "builder-rpe-review-confirm", "builder-check-submit", "builder-review-submit", "builder-open-plans",
      "builder-batch-edit-check"].includes(action.dataset.action)) {
      await handleBuilderDraftAction(action, draftHandlers);
      return;
    }
    // K3: the event's band, its sessions and Save and link (central-calendar-k3-actions.js).
    if (await handleBuilderK3Action(action)) return;
    // K2c-3: the events row, Event: [▾], Create event → (builder-events-row.js).
    if (await handleBuilderEventsAction(action)) return;
    if (await handleWeeklyTemplateAction(action, { renderBuilder, flushBuilderAutosaves })) return;
    if (await handleWeeklyAssignAction(action, { renderBuilder, flushBuilderAutosaves, renderLibrary: () => renderTemplateLibrary(state.lastTemplates) })) return;
    if (await handleSaveWeeksAction(action, { renderBuilder, flushBuilderAutosaves })) return;
    if (await handleBuilderPlanAction(action, { renderBuilder, renderBuilderBatchSwitchProgress, renderBuilderDraftOpenProgress, flushBuilderAutosaves, renderCopyPlanSource, renderTabs, renderLibraryNav, loadBuilderExercises, loadBuilderDrafts })) return;
    if (await handleBuilderWorkspaceAction(action, { renderBuilder, renderBuilderExerciseViewChange, renderBuilderFiltersChange, renderBuilderSectionItems, renderBuilderError, showPasteResult, loadBuilderExercises, ensureBuilderExercises: ensureBuilderExercisesQuietly })) return;
    if (await handleBuilderDraftAction(action, draftHandlers)) return;
    if (await handleBuilderItemAction(action, { renderBuilder, renderBuilderSectionItems, renderBuilderAddFeedback, renderBuilderError, refreshBuilderDraft, cancelBuilderItemAutosave })) return;
  } finally {
    if (leaving) {
      builder.leaving = false;
      if (state.builder === builder) document.querySelector(".builder-workspace")?.removeAttribute("inert");
    }
  }
}

// K3 (docs/ai/central-calendar-k3-plan.md 2.3 - 2.6): the Builder opened
// from an event's panel. One history step is pushed first, so Back (the
// band's and the browser's) returns to the calendar on the event's day with
// its panel open.
// A band restored after a reload repaints the Builder when it is on screen.
setK3BuilderRender(() => {
  if (state.activeTab === "builder") renderBuilder();
});

async function openBuilderForK3(draft, context) {
  // A new draft may have been made for the event: the drafts list is read again.
  invalidateBuilderDraftsCache();
  pushAppHistory();
  state.builder = emptyBuilderState({ planType: "weekly", entryType: "weekly", weekStart: String(draft?.plan?.weekStart || "").slice(0, 10), draft });
  state.builder.k3 = context;
  state.activeTab = "builder";
  state.navStack = [];
  state.selectedProgramId = null;
  state.selectedTemplateId = null;
  renderTabs();
  renderLibraryNav();
  // loadBuilder() draws the week before it waits for the exercises: the
  // event's day is brought into view (2.3), its column whole, as soon as it
  // is drawn (a later render keeps the strip's scroll). Only when it was not
  // drawn yet is it brought into view once the load ends - never over a
  // scroll the coach made meanwhile (code review LOW).
  const loading = loadBuilder();
  const shown = showK3Day();
  await loading;
  if (!shown) showK3Day();
}

function showK3Day() {
  const day = document.querySelector(".builder-block.is-k3-day");
  if (!day) return false;
  const grid = day.closest?.(".builder-block-grid");
  if (grid) grid.scrollLeft = Math.max(0, grid.scrollLeft + day.getBoundingClientRect().left - grid.getBoundingClientRect().left - 8);
  day.scrollIntoView?.({ block: "start" });
  return true;
}

// Back to calendar (2.6): the app's Back when the step before was the
// calendar, else the calendar opened on the event's day with its panel.
function k3BackToCalendar() {
  const context = k3Context();
  if (!context || (context.saving && !context.saved)) return;
  invalidateCentralCalendarCache();
  if (state.appHistoryDepth > 0 && appHistoryTopEntry()?.tab === "central-calendar") {
    window.history.back();
    return;
  }
  openCentralCalendarFromBuilder({ date: context.date, key: context.eventKey });
}

async function handleBuilderK3Action(action) {
  const type = action.dataset.action || "";
  if (!type.startsWith("builder-k3-")) return false;
  const context = k3Context();
  if (!context) return true;
  if (type === "builder-k3-back") {
    k3BackToCalendar();
    return true;
  }
  if (type === "builder-k3-toggle-session") {
    k3ToggleSession(action.dataset.k3Key || "");
    renderBuilder();
    return true;
  }
  if (type === "builder-k3-dismiss-blocker") {
    context.blocker = null;
    renderBuilder();
    return true;
  }
  if (type === "builder-k3-use-event-time") {
    const sessionId = action.dataset.sessionId || "";
    try {
      await clearBuilderSessionTime(sessionId);
      if (context.blocker?.sessionId === sessionId) context.blocker = null;
      if (context.timeMessage?.sessionId === sessionId) context.timeMessage = null;
      renderBuilder();
    } catch (error) {
      renderBuilder();
      renderBuilderError(error);
    }
    return true;
  }
  if (type === "builder-k3-save-link") {
    // A save not confirmed is not sent again by itself: Try again starts over.
    if (context.saved) return true;
    context.outcome = null;
    await k3SaveAndLink({ submit: (calendarSelection, calendarGroupSessionIds) => submitBuilderPlanForK3({ flushBuilderAutosaves, calendarSelection, calendarGroupSessionIds }), render: renderBuilder });
    document.querySelector(".k3-outcome")?.focus?.({ preventScroll: false });
    return true;
  }
  if (type === "builder-k3-check-result") {
    await k3CheckResult({ render: renderBuilder });
    return true;
  }
  if (type === "builder-k3-try-linking") {
    await k3TryLinking({ render: renderBuilder });
    return true;
  }
  if (type === "builder-k3-keep-editing") {
    await k3KeepEditing({
      adopt: (draft) => {
        state.builder.draft = draft;
        state.builder.selectedSessionId = "";
        state.builder.selectedNodeId = "";
      },
      render: renderBuilder,
    });
    return true;
  }
  return true;
}

// K2c-3 (docs/ai/central-calendar-k3-plan.md 6.2 - 6.4).
setBuilderEventsRender(() => {
  if (state.activeTab === "builder") renderBuilder();
});

async function handleBuilderEventsChange(target) {
  if (state.activeTab !== "builder") return;
  if (target?.matches?.("[data-builder-event-select]")) {
    await chooseSessionEvent(target.dataset.date || "", target.dataset.sessionId || "", target.value);
    renderBuilder();
    return;
  }
  if (target?.matches?.("[data-builder-events-day]")) {
    const value = target.value;
    if (value) await chooseWholeDay(target.dataset.builderEventsDay || "", value);
    renderBuilder();
  }
}

// Q10: Save and continue stays in the Builder, on the saved plan opened again.
async function reopenSavedPlanInBuilder(planId) {
  const draft = await api(`/api/builder/plans/${encodeURIComponent(planId)}/edit`, { method: "POST" });
  state.builder.draft = draft;
  state.builder.selectedSessionId = "";
  state.builder.selectedNodeId = "";
  renderBuilder();
}

// Create event → (6.3): the calendar's own form, prefilled, with its band.
async function openCalendarCreateFromBuilder(day) {
  if (!day) return;
  // Prefilled from the day (mockup 03): the first own time of its sessions, and
  // the name of its session when it has only one, as the title only. The event
  // is made alone (D6): the band never promises it is chosen for a session.
  const sessions = (state.builder.draft?.blocks || []).find((block) => block.date === day)?.sessions || [];
  const startTime = sessions.map((session) => String(session.time || "").slice(0, 5)).filter(Boolean).sort()[0] || "";
  const only = sessions.length === 1 ? String(sessions[0].name || "").trim() : "";
  const opened = await openCentralCalendarCreateForBuilder({ day, targets: builderEventTargets(), startTime, title: only }, null);
  if (!opened) {
    // A create left unconfirmed waits in the calendar: the calendar on that day shows its Check result.
    openCentralCalendarFromBuilder({ date: day });
    return;
  }
  openCentralCalendarFromRail();
}

// After the form made the event (or Back to the Builder): back where the
// coach was, the Builder's week read again.
setCentralCalendarBuilderReturn(({ created }) => {
  if (created) builderEventMade(created);
  if (state.builder.events) state.builder.events.key = "";
  if (state.appHistoryDepth > 0 && appHistoryTopEntry()?.tab === "builder") {
    window.history.back();
    return;
  }
  if (!confirmLeaveTrainingLoad("builder")) return;
  pushAppHistory();
  state.activeTab = "builder";
  state.navStack = [];
  renderTabs();
  renderLibraryNav();
  detached(loadActiveTab(), "open-tab");
});

async function handleBuilderEventsAction(action) {
  const type = action.dataset.action || "";
  if (!type.startsWith("builder-events-")) return false;
  if (type === "builder-events-open") {
    openCentralCalendarFromBuilder({ date: action.dataset.date || "", key: action.dataset.key || "" });
    return true;
  }
  if (type === "builder-events-create") {
    await openCalendarCreateFromBuilder(action.dataset.date || "");
    return true;
  }
  if (type === "builder-events-retry") {
    await loadBuilderEvents();
    return true;
  }
  if (type === "builder-events-check") {
    await checkBuilderEventsResult();
    return true;
  }
  if (type === "builder-events-retry-move") {
    await chooseSessionEvent(action.dataset.date || "", action.dataset.sessionId || "", action.dataset.eventId || "");
    return true;
  }
  if (type === "builder-events-use-event-time") {
    try {
      await clearBuilderSessionTime(action.dataset.sessionId || "");
      if (state.builder.events) state.builder.events.message = null;
      renderBuilder();
    } catch (error) {
      renderBuilder();
      renderBuilderError(error);
    }
    return true;
  }
  if (type === "builder-events-save-first") {
    await answerSaveFirst(action.dataset.answer === "yes", {
      submit: (calendarSelection, calendarGroupSessionIds) => submitBuilderPlanForK3({ flushBuilderAutosaves, calendarSelection, calendarGroupSessionIds }),
      reopen: reopenSavedPlanInBuilder,
    });
    return true;
  }
  return true;
}

// K5-5 (docs/ai/central-calendar-k5-plan.md, K5-5): the central calendar on a module's day - the week with that day
// selected, or its Day view. The place is set first and the rail's opener follows (Training Load's leave check, the
// Back entry of the module, the tab), the Builder's pattern below; a check that keeps the coach where they are puts
// the calendar's place back as it was. Coach screens only: the athlete has her own calendar (K4a).
function openCentralCalendarOnDay({ date, view = "week" } = {}) {
  if (isAthleteMode() || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) return;
  const cal = state.centralCalendar;
  // Everything the place change may clear (restoreCentralCalendarPlace, and resetPanelReads with an open panel).
  const before = cal ? {
    view: cal.view, anchor: cal.anchor, selectedDate: cal.selectedDate, panel: cal.panel, panelEvent: cal.panelEvent,
    k3: cal.k3, linkMessage: cal.linkMessage, alignStep: cal.alignStep, questionStep: cal.questionStep, panelQuestions: cal.panelQuestions,
  } : null;
  restoreCentralCalendarPlace({ view: view === "day" ? "day" : "week", anchor: date, selectedDate: date });
  openCentralCalendarFromRail();
  if (state.activeTab !== "central-calendar" && cal && before) Object.assign(cal, before);
}

// K2c-2-F: "Open in calendar" from the Builder - the calendar on that day,
// with the event's panel when the Builder knows it.
// The calendar moves to the day; if the leave guard keeps the coach where
// they are, its day, selection and panel go back as they were (code review LOW).
function openCentralCalendarFromBuilder(target) {
  const cal = state.centralCalendar;
  const before = cal ? { anchor: cal.anchor, selectedDate: cal.selectedDate, panel: cal.panel, panelEvent: cal.panelEvent } : null;
  openCentralCalendarAt(target);
  openCentralCalendarFromRail();
  if (state.activeTab !== "central-calendar" && cal && before) Object.assign(cal, before);
}

function showPasteResult(dayId, error) {
  const result = els.content.querySelector(`[data-builder-paste-result="${CSS.escape(dayId)}"]`);
  if (!result) return false;
  result.className = error ? "builder-error" : "muted";
  result.setAttribute("role", error ? "alert" : "status");
  result.hidden = false;
  result.textContent = !error ? "Pasted." : error.status === 404
    ? "Could not paste. Check your workspace and reopen the template."
    : error.message || "Could not paste. Try again.";
  return true;
}

function renderBuilderError(error) {
  const message = error?.message || "Could not save this change.";
  els.content.insertAdjacentHTML("afterbegin", `<p class="builder-error builder-page-error" role="alert">${escapeHtml(message)}</p>`);
}

// keepShown: a further page after "Load more" (exercise-actions.js,
// showMoreExercises) - the exercises already shown keep their cards and item
// ids, and an exercise opened over the list stays open.
function renderExercises(exercises, { keepShown = false } = {}) {
  const shownCount = keepShown ? (state.lastExerciseResults || []).length : 0;
  const { kept, itemIds } = keepShown
    ? keptExerciseItemIds(state.lastExerciseResults || [], exercises, state.exerciseDetail.ids || [], { register: registerItems, refresh: (id, item) => itemRegistry.set(id, item) })
    : { kept: 0, itemIds: registerItems(exercises) };
  state.lastExerciseResults = exercises;
  els.context.textContent = "Exercise library";
  els.title.textContent = "Exercise Library";
  state.exerciseDetail = { ids: itemIds, currentId: kept ? state.exerciseDetail.currentId : null };
  const html = renderExerciseLibraryHtml({
    exercises,
    itemIds,
    markedExerciseIds: state.markedExerciseIds,
    search: state.exerciseSearch,
    selection: state.exerciseSelection,
    tagEditor: state.tagEditor,
  });
  if (keepShown) showMoreExercises(els.content, html, { kept, shownCount });
  else els.content.innerHTML = html;
}

function renderExerciseList(items) {
  const itemIds = items.map((item) => (isExerciseItem(item) ? registerItem(item) : ""));
  const exerciseIds = itemIds.filter(Boolean);
  state.exerciseDetail = { ids: exerciseIds, currentId: null };
  const layout = state.exerciseLayout === "vertical" ? "vertical" : "horizontal";
  return renderExerciseListHtml(items, itemIds, layout);
}

function renderOrganizationSummary(node) {
  return renderOrganizationSummaryHtml(node);
}

async function renderExerciseDetail(item, itemId = state.exerciseDetail.currentId) {
  if (itemId) state.exerciseDetail.currentId = itemId;
  const exerciseId = item.exercise_id || item.id;
  if (exerciseId) {
    try {
      const detail = await api(`/api/exercises/${encodeURIComponent(exerciseId)}?archived=true`);
      item = { ...item, id: exerciseId, can_edit: detail.canEdit, can_copy: detail.canCopy,
        image_url: item.owner_scope ? detail.effectiveImageUrl || "" : item.image_url || detail.effectiveImageUrl || "",
        video_url: item.owner_scope ? detail.effectiveVideoUrl || "" : item.video_url || detail.effectiveVideoUrl || "",
        // The media descriptor (R2, FE-1): the detail's, else the item's own.
        media: detail.media && typeof detail.media === "object" ? detail.media : item.media || null };
    } catch {
      if (item.owner_scope) return;
      item = { ...item, can_edit: false, can_copy: false };
    }
  }
  if (state.exerciseDetail.currentId !== itemId) return;
  const ids = state.exerciseDetail.ids || [];
  const markup = renderExerciseDetailHtml({ item, itemId: state.exerciseDetail.currentId, ids, getItemById });
  els.content.querySelector(".exercise-detail-overlay")?.remove();
  els.content.insertAdjacentHTML("beforeend", markup);
  setExerciseOverlayBackgroundInert(true);
}

function renderExerciseEditorOverlay() {
  els.content.querySelector(".exercise-editor-overlay")?.remove();
  if (!state.exerciseEditor.open) return;
  els.content.insertAdjacentHTML("beforeend", renderExerciseEditorHtml(state.exerciseEditor, state.exerciseSearch.options));
}

async function refreshExerciseLibraryAccess() {
  document.querySelector(".exercise-classification-overlay")?.remove();
  invalidateExercisesCache();
  state.exerciseSearch.options = {};
  if (state.activeTab !== "exercises" && state.activeTab !== "builder") return;
  const editor = state.exerciseEditor;
  let keepEditor = editor.open && editor.isNew;
  if (editor.open && editor.exerciseId) {
    try { await api(`/api/exercises/${encodeURIComponent(editor.exerciseId)}`); keepEditor = true; }
    catch { keepEditor = false; }
  }
  state.exerciseEditor.open = false;
  state.tagEditor.open = false;
  for (const [id, item] of itemRegistry) if (item.owner_scope) itemRegistry.delete(id);
  state.exerciseDetail = { ids: [], currentId: null };
  if (state.activeTab === "exercises") {
    state.navStack = [];
    await reloadExerciseLibrarySurface({ renderExercises, setLoading });
  } else if (state.activeTab === "builder") {
    document.querySelector(".exercise-detail-overlay")?.remove();
    document.querySelector(".exercise-editor-overlay:not(.exercise-collections-overlay)")?.remove();
    await loadBuilderExercises();
  }
  if (keepEditor && state.exerciseEditor === editor) {
    editor.open = true;
    renderExerciseEditorOverlay();
  }
}

const exerciseEditorHandlers = {
  rerender: renderExerciseEditorOverlay,
  refreshAfterSave: async () => {
    // A new/edited exercise can appear in (or change within) any previously
    // cached search/filter combination, not just whatever's on screen right
    // now - clearing the whole namespace here is simpler and safer than
    // trying to guess which of many cached filter combinations are affected.
    invalidateExercisesCache();
    if (state.activeTab === "exercises") await loadExercises({ renderExercises, setLoading });
    else if (state.activeTab === "builder" && state.builder.selectedNodeId) await loadBuilderExercises();
  },
};

function makeNode(type, label, items, options = {}) {
  return createNode(type, label, items, options);
}

function getNodeById(id) {
  return nodeRegistry.get(id) || null;
}

function getItemById(id) {
  return itemRegistry.get(id) || null;
}

const nodeRegistry = new Map();
const itemRegistry = new Map();
const originalMakeNode = makeNode;
makeNode = function registeredNode(type, label, items, options = {}) {
  const node = originalMakeNode(type, label, items, options);
  nodeRegistry.set(node.id, node);
  return node;
};

function registerItem(item) {
  const id = crypto.randomUUID();
  itemRegistry.set(id, item);
  return id;
}

function registerItems(items) {
  return (items || []).map((item) => registerItem(item));
}

function moveExerciseDetail(delta) {
  const ids = state.exerciseDetail.ids || [];
  const currentIndex = ids.indexOf(state.exerciseDetail.currentId);
  if (currentIndex < 0) return;
  const nextIndex = currentIndex + delta;
  if (nextIndex < 0) return;
  if (nextIndex >= ids.length) {
    returnToNodeParent();
    return;
  }
  const nextId = ids[nextIndex];
  const item = getItemById(nextId);
  if (!item) return;
  renderExerciseDetail(item, nextId);
}

// Escape and phone Back close only the topmost exercise layer: the editor
// (Edit / Copy, opened over the detail), else the detail. The Specific
// Program a section opened them from stays open behind (the overlay ladder
// in styles.css, above .media-modal). The editor opens without a history
// entry of its own and may ask first (an upload in flight): when it stays
// open, BACK_STAYED puts back the entry Back consumed. Escape (`escape`, the
// key event) first only leaves a text field of the editor, so one key never
// drops what was typed; and it closes the detail the way exercise-back does,
// spending the entry open-exercise pushed (the popstate comes back here).
const EDITOR_TEXT_FIELD = 'textarea, select, input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="button"]):not([type="submit"])';
function closeTopExerciseLayer(escape = null) {
  if (state.exerciseEditor.open) {
    const field = escape?.target;
    if (field?.closest?.(".exercise-editor-overlay") && field.matches?.(EDITOR_TEXT_FIELD)) {
      field.blur();
      return true;
    }
    return closeExerciseEditor(state, exerciseEditorHandlers) ? true : BACK_STAYED;
  }
  if (!els.content.querySelector(".exercise-detail")) return false;
  // A detail answer still in flight (Next) must not open it again.
  state.exerciseDetail.currentId = null;
  if (escape) {
    if (state.appHistoryDepth > 0) {
      window.history.back();
      return true;
    }
  }
  returnToNodeParent();
  return true;
}

function returnToNodeParent() {
  const overlay = els.content.querySelector(".exercise-detail-overlay");
  if (overlay) {
    overlay.remove();
    setExerciseOverlayBackgroundInert(false);
    return;
  }
  if (state.navStack.length > 1) {
    state.navStack.pop();
    renderCurrentNode();
    return;
  }
  renderCurrentNode();
}

function setExerciseOverlayBackgroundInert(isInert) {
  [...els.content.children].forEach((child) => {
    if (child.classList.contains("exercise-detail-overlay")) return;
    if (isInert) {
      child.setAttribute("inert", "");
      child.setAttribute("aria-hidden", "true");
      return;
    }
    child.removeAttribute("inert");
    child.removeAttribute("aria-hidden");
  });
}

function nodeSiblingState() {
  if (state.navStack.length < 2) {
    return { hasSiblings: false, index: -1, total: 0, canGoPrevious: false, canGoNext: false };
  }
  const current = state.navStack[state.navStack.length - 1];
  const siblings = siblingNodes();
  const index = siblings.findIndex((node) => sameNodePosition(node, current));
  const total = siblings.length;
  return {
    hasSiblings: total > 1 && index >= 0,
    index,
    total,
    canGoPrevious: index > 0,
    canGoNext: index >= 0 && index < total - 1,
  };
}

function moveNodeSibling(delta) {
  if (state.navStack.length < 2) return;
  const current = state.navStack[state.navStack.length - 1];
  const siblings = siblingNodes();
  const index = siblings.findIndex((node) => sameNodePosition(node, current));
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= siblings.length) return;
  state.navStack[state.navStack.length - 1] = siblings[nextIndex];
  renderCurrentNode();
}

function siblingNodes() {
  const parent = state.navStack[state.navStack.length - 2];
  return parent ? nextNodes(parent) : [];
}

function sameNodePosition(left, right) {
  if (left.type !== right.type) return false;
  if (["domain", "category", "section"].includes(left.type)) {
    const key = left.type + "_node_id";
    const a = left.items?.[0]?.[key];
    const b = right.items?.[0]?.[key];
    if (a && b) return a === b;
  }
  return clean(left.label) === clean(right.label);
}

function setStatus(text) {
  els.status.textContent = text;
  els.status.dataset.state = statusState(text);
  els.status.setAttribute("aria-label", `Status: ${text}`);
  els.status.title = `Status: ${text}`;
}

// hotfix/athlete-home-mobile-layout: els.connectionIndicator only exists on
// the athlete shell (athlete.html) - null on the coach shell, so this is a
// no-op there. Reflects the real EventSource connection state reported by
// realtime.js's onConnectionChange callback - never shown unless a real
// disconnect was actually observed.
function renderConnectionIndicator() {
  if (!els.connectionIndicator) return;
  els.connectionIndicator.hidden = !state.realtimeOffline;
}

function setLoading(text) {
  els.content.innerHTML = `<div class="empty">${escapeHtml(text)}</div>`;
}

function renderEmpty(message) {
  els.content.innerHTML = `<div class="empty">${escapeHtml(message)}</div>`;
}


function renderError(error) {
  els.content.innerHTML = `<div class="error">${escapeHtml(error.message || String(error))}</div>`;
}

// React dashboard disclosures share the existing action delegation.
document.addEventListener("pointerdown", closeDashboardControlPanel);
document.addEventListener("keydown", closeDashboardControlPanel, true);
