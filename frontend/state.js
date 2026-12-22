import { emptyExerciseEditor } from "./exercise-editor.js";
import { readExerciseViewPreference } from "./exercise-view-modes.js";

export const EXERCISE_FILTERS = [
  { key: "purpose", label: "Purpose", optionsKey: "purposes" },
  { key: "quality", label: "Quality / modality", optionsKey: "qualities" },
  { key: "group", label: "Exercise group", optionsKey: "groups" },
  { key: "bodyPart", label: "Body part", optionsKey: "bodyParts" },
  { key: "movementPattern", label: "Movement pattern", optionsKey: "movementPatterns" },
  { key: "startingPosition", label: "Starting position", optionsKey: "startingPositions" },
  { key: "place", label: "Place", optionsKey: "places" },
  { key: "complexity", label: "Complexity", optionsKey: "complexities" },
  { key: "attractor", label: "Attractor", optionsKey: "attractors" },
  { key: "tag", label: "Tag", optionsKey: "tags" },
];

export const emptyExerciseFilters = () => ({
  purpose: "",
  quality: "",
  group: "",
  bodyPart: "",
  movementPattern: "",
  startingPosition: "",
  place: "",
  complexity: "",
  attractor: "",
  tag: "",
  favorite: false,
  marked: false,
});

// Coach Home beyond its roster (coach-home-data.js): the calendar's chosen
// day and visible month, that day's athletes, the month's dots, and the
// exercise and program strips. `selected` and `cursor` are ISO dates, ""
// meaning today, so a Home left open overnight moves to the new today.
// v87 positions (positions-data.js). keys: the request key of a write whose answer was lost, by its operation, so a
// resend can never write twice.
export const emptyPositionsState = () => ({
  loaded: false,
  loading: false,
  error: "",
  list: [],
  canAdd: null,
  assignmentsLoaded: false,
  canSet: false,
  assignments: {},
  addOpen: false,
  renameId: null,
  busy: false,
  message: "",
  messageFor: null,
  messageOk: false,
  keys: {},
});

export const emptyCoachHomeState = () => ({
  calendar: { selected: "", cursor: "", expanded: false },
  day: { date: "", rows: [], loading: false, error: "" },
  days: { from: "", to: "", counts: {}, error: "" },
  exercises: { items: [], hasMore: false, loaded: false, loading: false, loadingMore: false, error: "", moreError: "" },
  programs: { items: [], loaded: false, loading: false, error: "" },
  // The Athletes card's switch (PR5): "plan" or "load", kept for the session.
  athletesMode: "plan",
});

// Settings -> Calendar (K2b-1c, docs/ai/central-calendar-k2b-plan.md
// sections 8 and 20): the active club's catalog of GET /api/calendar/settings
// (types, details, places, teams), the section on screen, the one open form
// and the one write in flight or not confirmed. Reset on a workspace change
// (calendar-settings-data.js); a section or menu switch keeps it, so a draft
// or an unconfirmed write is never lost by moving around.
export const emptyCalendarSettingsState = () => ({
  clubId: "",
  data: null,
  loading: false,
  error: "",
  stale: false,
  section: "types",
  showArchived: { types: false, details: false, places: false },
  // One line: what the last write did ("ok") or why nothing was saved ("error").
  notice: "",
  noticeTone: "",
  form: null,
  command: null,
  // K2b-2a-2b: the club's Ask athletes switch form of a platform admin
  // ({ reason, confirming, error }); null while closed.
  questionsForm: null,
});

// Settings > Roles and the role assignment in Settings > Users (roles plan R3): the club's (or the system's) roles
// and the catalog the Roles API gives, one open form, one write at a time, and the Users screen's own slices -
// the assignment form's roles per club and "who holds what" (P8). Reset by a workspace change.
export const emptyRolesState = () => ({
  ctxKey: "",
  catalog: null,
  roles: null,
  loading: false,
  error: "",
  stale: false,
  showArchived: false,
  notice: "",
  noticeTone: "",
  // { mode: "create" | "edit" | "view" | "copy" | "archive", roleId, draft, base, detail, error } or null.
  form: null,
  command: null,
  assign: { byClub: {}, unavailable: false, known: null, draft: { scope: "", roleId: "", displayTitle: "", expiresAt: "", reason: "", userId: "" }, error: "", command: null, notice: "" },
  who: { clubId: "", roleId: "", rows: [], nextCursor: "", loaded: false, loading: false, error: "", unavailable: false, queryKey: "", revoke: null, command: null, notice: "", showEnded: false, pendingKey: "" },
});

// The central calendar (K1b, docs/ai/central-calendar-k1b-plan.md): one
// read of GET /api/calendar per visible range, shown as a month, a week
// (a slot-ordered list, or a time grid on a wide screen) or a day. The
// filters are applied here, never sent (decision A); the panel's athletes
// come from one extra read of the item's day with include=athletes. Reset
// on a workspace change (central-calendar-data.js).
export const emptyCentralCalendarState = () => ({
  view: "week",
  // "" until the first load reads the device preference ("list" | "grid").
  weekMode: "",
  // K7: the time grid's "+N more" opened the Day view as its list, until the next view, day or mode change.
  dayList: false,
  // The day the views are built around ("" = today at the first open) and
  // the day a phone's strip or the month grid points at.
  anchor: "",
  selectedDate: "",
  // K2a-2: `eventKinds` narrows the events by their kind (a card passes when
  // its kind is chosen, or it is an event whose kind is chosen); the Filters
  // panel starts collapsed.
  filters: { teamIds: [], kinds: [], eventKinds: [], showCancelled: false },
  filtersOpen: false,
  range: { from: "", to: "" },
  data: null,
  loading: false,
  error: "",
  errorCode: "",
  errorDetail: "",
  // A failed refresh over a shown calendar (with Try again) and a plain
  // notice (the open item is no longer in the answer), each one line.
  refreshError: "",
  notice: "",
  // The open item: its key and day, and the athletes of the day read
  // ("changed" when the key is no longer in that answer, "failed" when the
  // read failed).
  panel: { open: false, key: "", date: "", athletes: null, loading: false, error: "" },
  // K2a-2 (docs/ai/central-calendar-k2a-2-plan.md): the workspace's event
  // types (GET /api/calendar/events/types, read once per workspace; null =
  // not read yet) and the open event form - create, edit or the cancel
  // confirmation (central-calendar-event-form.js), null when none is open.
  // `eventTypesStale`: Settings -> Calendar changed the catalog while a form
  // was open; the next form reads the types again (K2b-1c).
  eventTypes: null,
  eventTypesStale: false,
  // K2b-1d: the rest of GET /events/types ({ fields, locations, teamDefaults },
  // null with the types), and the open event panel's manager read (GET /:id:
  // { key, loading, error, event }) for its details and their values.
  eventCatalog: null,
  panelEvent: null,
  // The event panel's memory of its opened sections and its one open "⋯" menu ({ key, sections, menu }).
  panelView: null,
  form: null,
  // K2c-1 (docs/ai/central-calendar-k2c-plan.md 1.1): the link command in
  // flight ({ act, eventId, panelKey, requestKey, … }, null when none; a
  // command whose result is not confirmed waits in the actions module's
  // memory instead), the last refusal's sentence under the panel's links
  // ({ panelKey, text }), and the links the server refused for a reason the
  // read cannot see (central-calendar-links.js centralCalendarRefusedPairKey ->
  // the code). `alignStep`: the Align row's second step ({ eventKey, stage:
  // "confirm" | "results", resultCount }); `alignBlocked`: an Align that could
  // change nothing here ({ eventId, revision }), not offered again until the
  // event's revision moves.
  linkWrite: null,
  linkMessage: null,
  linkRefused: new Map(),
  // K5-3: the lone cards whose "Add to the event?" the coach answered with Leave (their keys; in memory only).
  addToEventLeft: new Set(),
  // v93: the open Delete step of an event panel ({ eventKey, revision }), null when none.
  deleteStep: null,
  alignStep: null,
  alignBlocked: null,
  // K2b-2a-2b: the open panel's questions ({ key, eventId, revision, loading,
  // error, retry, hidden, stale, read }), the open inline step of Ask / Move
  // time / Remove ({ act, kind, questionId, window, eventKey, revision,
  // error }), and the panel open whose catalog read failed (that open only).
  panelQuestions: null,
  questionStep: null,
  questionsCatalogFailedFor: null,
  questionsCatalogRead: null,
  // The event panel package: a manager's panel's values ({ panel, key,
  // loading, error, weekly }), read on every open, never cached.
  panelAnswers: null,
  // K6 (docs/ai/central-calendar-k6-contract.md): the team and athlete switcher. `athleteKey` is the chosen athlete's
  // roster UUID ("" = Everyone; the team is `filters.teamIds[0]`), kept in memory for the session of this workspace
  // (this whole slice is replaced on a workspace change); `org` holds only the reduced { athleteUuid, teamId } pairs
  // of a club workspace; `answer` is the athlete's own read of the range ({ athleteId, kinds, data }); `status` is
  // "idle" | "loading" | "error" for that read.
  switcher: { athleteKey: "", query: "", activeIndex: 0, open: false, org: { status: "idle", pairs: [], contextKey: "" }, answer: null, status: "idle" },
  // K6-2/K6-3: the Weekly plan's switcher flow ({ keys, teamId, eventKey, slot, ... }), null when the plan was not
  // opened from the calendar.
  weeklyFlow: null,
});

export const emptyExerciseOptions = () => ({
  purposes: [],
  qualities: [],
  groups: [],
  bodyParts: [],
  movementPatterns: [],
  startingPositions: [],
  places: [],
  complexities: [],
  attractors: [],
  tags: [],
});

export const emptyTemplateFilters = () => ({
  search: "",
  category: "",
  tag: "",
  creator: "",
  club: "",
  ownerType: "",
  visibility: "",
  lifecycle: "",
  pricing: "all",
  // "" | "weekly" | "blocks" (docs/ai/weekly-program-template-plan.md).
  kind: "",
});

export const emptyTemplatePreview = (overrides = {}) => ({
  open: false,
  loading: false,
  detail: null,
  error: "",
  settingsOpen: false,
  reviewOpen: false,
  reviewMessage: "",
  reviewError: "",
  reviewsOpen: false,
  reviews: [],
  accessRequests: [],
  accessRequestError: "",
  submittingAccessId: "",
  submittingAccessBulk: false,
  assignOpen: false,
  assigning: false,
  assignError: "",
  assignMessage: "",
  assignedAthleteIds: [],
  usedMarked: false,
  requestSent: false,
  submittingUse: false,
  submittingReview: false,
  ...overrides,
});

export const emptyBlockPicker = (overrides = {}) => ({
  open: false,
  sourceType: "",
  templates: [],
  templatesLoading: false,
  athleteId: "",
  athletePlans: [],
  athletePlansLoading: false,
  planId: "",
  planName: "",
  blocks: [],
  blocksLoading: false,
  // Drill-down steps (Phase F2): picking a block no longer immediately sets
  // the clipboard - it loads that block's sessions instead, so a coach can
  // choose "copy this whole day" OR drill into a session, and from there
  // either "copy this whole session" OR drill into that session's node
  // tree to copy just one domain/category/section.
  blockId: "",
  blockName: "",
  sessions: [],
  sessionsLoading: false,
  sessionId: "",
  sessionName: "",
  nodes: [],
  nodesLoading: false,
  // The one section of the chosen session whose exercise pictures are open.
  thumbSectionId: "",
  error: "",
  ...overrides,
});

export const emptyBuilderState = (overrides = {}) => ({
  draft: null,
  // "" until a coach picks one of the three entry tiles (weekly/program/template) -
  // gates whether renderBuilderInner shows the tile grid or the create form.
  entryType: "",
  planType: "weekly",
  weekStart: "",
  // Mirror of the create form's uncontrolled name/color inputs - without this,
  // opening the athlete picker (which re-renders the whole create-form branch)
  // wipes whatever the coach already typed/picked, since those inputs would
  // otherwise have no value= binding at all.
  createName: "",
  createCoverImageUrl: "",
  createNote: "",
  createColor: "#C2F0E6",
  selectedSessionId: "",
  selectedNodeId: "",
  exerciseQuery: "",
  exerciseFilters: emptyExerciseFilters(),
  // Tile / Big / List of the section editor's library results - the coach's
  // last choice in this browser (exercise-view-modes.js).
  exerciseView: readExerciseViewPreference("builder"),
  // Phones: whether the section editor's filter panel is unfolded
  // (builder-section.js renderBuilderFiltersToggle).
  exerciseFiltersOpen: false,
  exercises: [],
  exerciseHasMore: false,
  exerciseOffset: 0,
  exerciseSearchKey: "",
  exerciseLoading: false,
  // The last library search failed (the section editor offers Try again).
  exerciseLoadFailed: false,
  itemMovePending: null,
  discardingDraftId: "",
  leaving: false,
  athletePickerOpen: false,
  sectionPickerOpen: false,
  createAthleteId: "",
  createAthleteIds: [],
  batchSync: true,
  batchSwitchPending: null,
  // docs/ai/builder-batch-edit-plan.md: Save of a reopened weekly batch member
  // asks who gets the changes. null | { stage: "scope" | "ask" | "unconfirmed" | "done", ... }
  batchEditChoice: null,
  // Task 5 (docs/ai/builder-batch-edit-plan.md 12.3): a Save refused with
  // 409 edit_sessions_locked. null | { sessions: [...] }
  sessionsLocked: null,
  drafts: [],
  draftsLoading: false,
  openingDraftId: "",
  draftsOpen: false,
  selectedDraftKeys: [],
  copyPlanId: "",
  copyPlanName: "",
  copyAthleteId: "",
  copyAthleteIds: [],
  copyPlanType: "program",
  copyWeekStart: "",
  copiedWeeks: [],
  remainingWeek: null,
  // "copy" (existing "Copy" action from a plan's more-menu) vs "assign"
  // (the open-Builder "Assign to athlete" button) - both share this same
  // modal/state and the same /duplicate endpoint; intent only changes the
  // modal's wording, whether "reusable template" is offered, and what
  // happens after a successful confirm (see builder-actions.js).
  copyIntent: "copy",
  // Minted once per Assign attempt (crypto.randomUUID()) and reused across
  // retries of that SAME attempt, so the backend can tell "the coach
  // clicked Assign again after a failed request" apart from "a new assign"
  // (backend/src/routes/builder.js's assignmentRequestId idempotency
  // check). Cleared by resetBuilderCopyState() - i.e. on a successful
  // confirm or on closing the picker - never on a failed attempt, so a
  // retry naturally reuses it.
  copyAssignmentRequestId: "",
  // Set when the plan being copied/assigned is an edit-draft (draft.plan.isEditDraft) -
  // confirming an "assign" for one of these must apply the edit-draft to its
  // original first (same /submit endpoint "Apply changes" already uses), so
  // the assigned copy can never silently contain a stale pre-edit version.
  copyIsEditDraft: false,
  // Set after a successful "assign" confirm - { planId, athleteNames } - shown
  // as a dismissible confirmation banner in the still-open template Builder,
  // with an "Open program" affordance, instead of navigating away into the
  // new copy (which the "copy" intent still does).
  assignResult: null,
  clipboard: null,
  // Set when a day/block paste is refused with 409 (target day already has
  // content) - {targetDayId, sourceDayId} for the confirm dialog to re-issue
  // the same POST with confirmOverwrite: true. Same "just enough to redo the
  // action" shape as messages.js's hideConfirmOpen pattern, not a generic
  // pending-action payload, since day-paste can target any of several days
  // (unlike a single "currently selected conversation").
  overwriteDayConfirm: null,
  // Phase 2: "Copy a block from another plan" picker, opened from a weekly
  // day's header. A small wizard - sourceType ("template"|"program") ->
  // (if "program") pick an athlete -> pick that athlete's/the template
  // library's specific plan -> pick one of that plan's blocks (fetched
  // lightweight via GET /api/builder/plans/:planId/blocks, not the full
  // node/item tree). Picking a block sets state.builder.clipboard to
  // {type: "cross-plan-block", ...} and closes this.
  blockPicker: emptyBlockPicker(),
  showNote: false,
  addNodeOpen: false,
  sessionQuickAdd: { blockId: "", amPm: "", bta: "", time: "" },
  structureModalOpen: false,
  blockAddOpen: false,
  inlineAddOpen: false,
  inlineAddType: "",
  inlineAddSessionId: "",
  inlineAddParentId: "",
  previewSectionId: "",
  editNodeOpen: "",
  infoOpen: "",
  customExerciseOpen: false,
  customExerciseDose: { sets: "", reps: "", load: "" },
  nodePresets: [],
  // feature/mobile-builder-section-workflow: explicit mobile-only UI state
  // for the Exercise section editor - see builder-section.js/builder-
  // exercises.js. Deliberately state-driven, never CSS :focus-within/:has()
  // driven (see the audit note in scrollToLastAddedItem, builder-
  // actions.js) - a real DOM focus/blur race during a tap was the root
  // cause of "first tap only reflows" on mobile. Desktop's parallel
  // library/added layout ignores all of these; they only affect the
  // ≤560px single-column mode (see styles.css).
  mobileMode: "add", // "add" | "added" - which of the two mobile modes is showing.
  lastAddedItemId: "", // drives the sticky bar's "last added" thumbnail emphasis and Edit now.
  addConfirmation: null, // { itemId, title } - transient inline "<title> added" banner + Edit now, cleared on next navigation/add.
  editItemId: "", // set while a single item's Sets/Reps/Load/Instruction is open in Added-exercises mode.
  editItemInstructionOpen: false, // Instruction starts collapsed per item; resets whenever editItemId changes.
  // K2c-3 (docs/ai/central-calendar-k3-plan.md 6.2): the week's events of a
  // weekly plan, each session's event and the one write (builder-events-row.js).
  events: null,
  // K3 (2.3): the event this Builder plans for, with its band
  // (central-calendar-k3-actions.js); null otherwise.
  k3: null,
  ...overrides,
});

export const TEMPLATE_SCOPES = ["my_programs", "optimove", "marketplace"];
export const ATHLETE_TEMPLATE_SCOPES = ["my_programs", "optimove", "marketplace"];

// WELLNESS check-in form state - shared shape used both by the normal
// in-app Tests tab (state.tests.form) and the public check-in page
// (state.checkIn.form), since the form itself behaves identically once an
// assignment has been resolved. `answered` is tracked separately from
// `values` so a slider that has genuinely been moved to 0 (or an Injury
// answer of No) is indistinguishable from "still untouched" nowhere in the
// UI - `values[key] === 0` alone can never mean "unanswered".
export const emptyWellnessForm = (overrides = {}) => ({
  assignmentId: "",
  testName: "",
  athleteName: "",
  athleteImageUrl: "",
  opensAt: "",
  closesAt: "",
  canSubmit: false,
  parameters: [],
  values: {},
  answered: {},
  submitting: false,
  error: "",
  result: null, // { wellnessScore } once a submit has succeeded this page load
  latestAssessment: null, // a previously-saved answer, if any (pre-fills values/answered)
  idempotencyKey: "",
  // Item 4 ("Schedule again" from a result-detail view): only ever set by
  // the coach's own openResult (tests-actions.js), never by the athlete's
  // own submit/correction flow - gates the "Schedule again" button on
  // renderWellnessResultHtml.
  scheduleId: "",
  ...overrides,
});

export const emptyScheduleForm = (overrides = {}) => ({
  open: false,
  editingScheduleId: "", // "" = create mode; set = editing this schedule (PATCH, not a parallel route)
  // Both mirror the schedule's own same-named fields (GET /schedules/:id).
  // hasOccurrences alone no longer decides whether full-edit is blocked
  // (Phase 2.5) - a one_time schedule with an occurrence but no real
  // activity is still editable; hasActivity is the one that actually gates
  // it, and is what the UI explains to the coach.
  hasOccurrences: false,
  hasActivity: false,
  // "one_time" | "daily" | "specific_dates". The coach only ever picks
  // between the two top-level pills - "Specific dates" and "Repeat daily" -
  // and BOTH open the exact same calendar component (mobile scheduling
  // redesign - see tests-view.js's renderTestsCalendarSectionHtml). Create
  // mode: "Specific dates" = "specific_dates" (multi-select mode - never
  // sent as scheduleKind to the server: submitting it calls POST /schedules/
  // bulk instead of POST /schedules, creating one independent one_time
  // schedule per date in selectedDates), "Repeat daily" = "daily" (range
  // mode - one recurring schedule with start/end dates from
  // startDate/endDate). Edit mode: "Specific dates" = "one_time" (the
  // existing schedule's own single date - the calendar is used in range
  // mode there too, but the interaction always collapses start===end since
  // a one_time schedule structurally has only one date column), "Repeat
  // daily" = "daily" (range mode, startDate/endDate).
  scheduleKind: "one_time",
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  startDate: "",
  // Only meaningful in "daily" (range) mode - the recurring schedule's own
  // end_date. Empty string means "not chosen yet" (required before submit,
  // unlike the schedule model's own end_date column, which CAN be null/
  // open-ended - this form always asks for a concrete end so a coach can't
  // accidentally create a schedule with no end in sight).
  endDate: "",
  opensTime: "06:00",
  dueTime: "",
  closesTime: "22:00",
  // K2b-2a-2a: "Skip days off" of a daily WELLNESS schedule
  // (docs/ai/central-calendar-k2b2a2-ui-contract.md section 1). Offered only
  // while questionsEnabled is true (the club's Ask athletes switch, read from
  // GET /api/calendar/events/types; null = not read yet, false = off or the
  // read failed). skipDaysOffInitial is an edited schedule's stored value
  // (null on a create); an edit sends skipDaysOff only when it differs.
  // testName: the schedule's test (an edit) or the library's schedulable
  // test (a create); the option is offered for WELLNESS only.
  skipDaysOff: true,
  skipDaysOffInitial: null,
  questionsEnabled: null,
  testName: "",
  // Calendar picker state, shared by BOTH interaction modes (see the
  // scheduleKind comment above). calendarMonth is a "YYYY-MM" string (the
  // month currently displayed). selectedDates (multi-select mode only)
  // holds "YYYY-MM-DD" strings, order-independent (rendered sorted). Range
  // mode (daily/one_time) reads/writes startDate/endDate directly instead -
  // selectedDates stays empty and unused in that mode. calendarOpen now
  // auto-opens the instant a recurrence pill is clicked (mobile redesign:
  // no more separate "open the calendar" step) but can still be manually
  // re-collapsed afterward via the same toggle, to save space once dates
  // are already picked.
  calendarMonth: "",
  calendarOpen: false,
  selectedDates: [],
  // Phase 3A notification rules - each entry is { kind, enabled,
  // reminderOffsetMinutes? }, at most one per kind ("athlete_invitation" |
  // "athlete_reminder" | "coach_digest" | "final_digest"). A kind missing
  // from this array means "unconfigured", not "disabled" - GET /schedules/
  // :id returns [] for a schedule that's never had rules saved, and the
  // form shows that as a visible unconfigured state rather than silently
  // defaulting it to anything. tests-open-schedule-form (create) seeds this
  // with the visible MVP defaults instead; the coach sees and can change
  // them before the first save, they are never a hidden backend default.
  notificationRules: [],
  // Recipients (item 1, Builder-style picker): athletes/teams/clubs are all
  // arrays now - the backend's own targets model (backend/src/routes/
  // tests.js's insertTargets/resolveValidTargets) always supported an
  // arbitrary MIX of any number of athlete/team/club target rows; teamId/
  // clubId being bare single strings here was purely a frontend limitation
  // of the old raw-<select> UI, never a backend one - so widening these to
  // arrays needed no backend change at all. Combinable, never mutually
  // exclusive - an athlete can be targeted directly AND via a team/club
  // they belong to at the same time; the backend's own union-based
  // materialization already de-duplicates that down to one real assignment
  // per athlete regardless.
  athleteIds: [],
  athleteSearch: "",
  teamIds: [],
  clubIds: [],
  // The single, unified "Recipients" bottom-sheet picker (replaces the old
  // raw Club/Team <select> pair + the separate Athletes collapsible - see
  // tests-view.js's renderRecipientPickerHtml, styled with Builder's own
  // .builder-athlete-overlay/-picker/-option/-checkmark classes). recipient
  // PickerTab is which of the 3 tabs is currently showing ("clubs" |
  // "teams" | "athletes"). recipientPickerSnapshot is taken the instant the
  // picker opens ({ athleteIds, teamIds, clubIds }, all arrays) so its own
  // X (cancel) can revert every change made during this one open/close
  // session, mirroring the calendar's own cancel snapshot below - Confirm
  // (check) just closes without restoring anything.
  recipientPickerOpen: false,
  recipientPickerTab: "athletes",
  recipientPickerSnapshot: null,
  // Item 2 (direct calendar open/close): taken the instant the calendar
  // opens (a Dates/Daily pill click - tests-actions.js's tests-schedule-
  // set-recurrence is the ONLY way to open it now, the old separate "Pick
  // dates"/"N dates selected" toggle row is gone) - { selectedDates,
  // startDate, endDate }, whichever of these the CURRENT mode actually
  // uses. The calendar's own header X restores this and closes; its own
  // check just closes, keeping whatever was picked during this session.
  calendarCancelSnapshot: null,
  // Mobile scheduling redesign: Notifications is a collapsible section with
  // a summary line ("Notifications · 2 athlete · 2 coach") on narrow
  // viewports, fully expanded (unchanged from before) on desktop. Default
  // here is the DESKTOP default (always open) - tests-open-schedule-form/
  // openEditSchedule override it to false on a narrow viewport when the
  // form is first opened. Explicit state (not a bare CSS media query)
  // specifically so a later full re-render (e.g. toggling a notification
  // switch) never snaps an already-open section shut out from under
  // whatever the coach was doing inside it.
  notificationsSectionOpen: true,
  // "Advanced settings": the fallback timezone field, tucked away by
  // default on every viewport (not just mobile) - it only matters for an
  // athlete whose own device timezone is still unknown, so it doesn't need
  // the prominence of a top-level field. Starts collapsed both on create
  // and on edit.
  advancedSettingsOpen: false,
  // Item 4 ("Schedule again"): the id of the ORIGINAL schedule this form's
  // settings were copied FROM, purely for the form's own header/labeling -
  // NEVER used as editingScheduleId, so submitting this form always goes
  // through the normal CREATE path (POST /schedules or /schedules/bulk),
  // never a PATCH of the original. "" in every other mode (plain create,
  // real edit).
  scheduleAgainFromId: "",
  submitting: false,
  error: "",
  ...overrides,
});

export const emptyTestsState = (overrides = {}) => ({
  section: "today",
  loading: false,
  error: "",
  pendingCount: 0,
  athleteToday: [],
  athleteUpcoming: [],
  athleteHistory: [],
  coachToday: [],
  schedules: [],
  scheduleDetail: null,
  results: [],
  resultsScheduleId: "",
  library: { tests: [], batteries: [] },
  librarySearch: "",
  orgPickerData: null,
  scheduleForm: emptyScheduleForm(),
  showCancelledSchedules: false,
  // Id of the schedule currently mid-delete (double-click guard + "Deleting..."
  // label on that one row's button) - "" when no delete is in flight.
  deletingScheduleId: "",
  // Set right after a successful POST /schedules/bulk (Specific dates),
  // cleared on the next navigation/section change - a one-time confirmation
  // banner: "N dates scheduled: <list>", per the requirement that the coach
  // sees exactly what was created, not just a silently-closed form.
  bulkResult: null,
  form: null,
  // Manual reminder (Coach Today). reminderSelection[scheduleId] is
  // { fingerprint, ids } (item 4 correction) - fingerprint is a stable
  // snapshot of the schedule's own CURRENT full assignment-id set at the
  // moment this choice was made (assignmentSetFingerprint, tests-view.js),
  // ids is the explicit list of checked assignment ids. reminderSelectedSet
  // (tests-view.js) is the only reader: it falls back to "every not-yet-
  // completed athlete" whenever this value is absent OR its fingerprint no
  // longer matches the group's CURRENT assignment set - which is exactly
  // what makes a stale selection (yesterday's daily occurrence, an athlete
  // who completed after the coach already chose) self-correct on the very
  // next render, without needing to eagerly populate/reset this map on
  // every Today load. remindingScheduleId mirrors deletingScheduleId's own
  // double-click-guard shape (one send in flight at a time, "" when none).
  // reminderResult is a one-time confirmation banner ({ scheduleId,
  // message }), reset on every fresh coach Today load (tests-data.js) -
  // same lifecycle intent as bulkResult, just tied to Today instead of the
  // schedule-form flow.
  reminderSelection: {},
  remindingScheduleId: "",
  reminderResult: null,
  // Tests weekly calendar (shared across Today/Schedule/Results - the same
  // reusable weekly navigator inside all three). weekly[section] holds
  // each tab's OWN independent week/date/data ("zasebno sačuvana izabrana
  // nedelja i datum za svaki tab") - weekStart/selectedDate start "" until
  // that tab is first opened (the loader seeds "today", never hardcoded
  // here since this module has no timezone context of its own). `data` is
  // the last GET /api/tests/weekly response for that tab's own week
  // ({ weekStart, weekEnd, days: [...] } or null before the first load);
  // loading/error are per-tab too, so switching tabs never shows a stale
  // spinner/error from a different tab's own fetch.
  weekly: {
    today: { weekStart: "", selectedDate: "", data: null, loading: false, error: "" },
    schedule: { weekStart: "", selectedDate: "", data: null, loading: false, error: "" },
    results: { weekStart: "", selectedDate: "", data: null, loading: false, error: "" },
  },
  // Today tab's own click-through detail ("Klik otvara postojeći pregled
  // sportista, njihove statuse i ručni reminder") - reuses the EXACT
  // existing per-schedule group card/manual-reminder rendering, just
  // sourced from GET /schedules/:id/group for whichever date is selected.
  // null when nothing is open; { scheduleId, date, group } once resolved.
  weeklyGroupDetail: null,
  weeklyGroupDetailLoading: false,
  // Results tab: a day with more than one result opens the EXISTING flat
  // results list, pre-filtered to that one schedule+date ("Klik otvara
  // postojeći Results detail" - a single result instead opens the
  // existing single-result view directly, unchanged). null shows the
  // weekly calendar itself; { scheduleId, date } shows the filtered list.
  resultsListFilter: null,
  ...overrides,
});

// Training load (RPE/sRPE), first complete phase. Deliberately its OWN
// state slice, never reusing/extending state.tests - a Weekly-plan
// training session is not a WELLNESS-style schedule, and this feature
// must not become entangled with Tests' own weekly-nav/reminder/schedule-
// form machinery (see the feature's own instructions: reuse the date math
// and weekly-navigator BEHAVIOR, never the state or CSS).
export const emptyTrainingLoadFilter = () => ({ clubIds: [], teamIds: [], athleteIds: [] });

export const emptyTrainingLoadFilterPicker = (overrides = {}) => ({
  open: false,
  tab: "clubs",
  search: "",
  ...overrides,
});

export const emptyTrainingLoadAnalysisState = (overrides = {}) => ({
  dashboards: [],
  canCreateDashboard: null,
  dashboardCanManage: null,
  activeDashboardId: "",
  selectedDashboardId: "",
  detailUnavailable: false,
  dashboard: null,
  widgets: [],
  queryResult: null,
  listLoading: false,
  detailLoading: false,
  queryLoading: false,
  saving: false,
  listError: "",
  detailError: "",
  queryError: "",
  mutationError: "",
  notice: "",
  editMode: false,
  layoutDraft: null,
  period: { dateFrom: "", dateTo: "" },
  organizationFilter: { clubIds: [], teamIds: [], athleteIds: [] },
  organizationFilterDraft: null,
  homeAthleteFilter: null,
  teamRadarReferences: {},
  runtimeFilter: { athleteIds: [], activityId: "", componentId: "" },
  // 3B3 UX slice: the runtime activity filter is now set via the Calendar
  // handoff (Choose activity -> activity detail -> Open in Analysis), never
  // typed as a raw UUID - selectedActivity/componentOptions are the display
  // name/date and the chosen activity's own components, kept alongside the
  // real runtimeFilter.activityId/componentId ids the query payload sends.
  selectedActivity: null,
  componentOptions: [],
  pickingActivity: false,
  activityCandidateId: "",
  metricPicker: { search: "", definitions: null, loading: false, error: "" },
  // Dashboards UX H3: the advanced widget editor. `draft` holds every staged
  // change (nothing is sent before Save) - see the H3 section of
  // training-load-analysis-data.js (closedAnalysisWidgetEditor has the same shape).
  editor: { open: false, widgetId: "", seriesKey: "", draft: null, saving: false, error: "", serverChanged: false },
  // Dashboards UX H1: the dashboard picker popover (search + grouped list)
  // that replaced the bare <select>, and which single popover menu is open
  // ("dashboard" actions, "period" presets) - one at a time, closed by
  // Escape/backdrop/any pick.
  picker: { open: false, search: "" },
  menu: "",
  // "New dashboard" / "Rename" dialog (replaces window.prompt) - null when
  // closed. `mode` is "create" | "rename".
  dashboardForm: null,
  // The guided "Add metric" panel - null when closed. Everything in here is
  // STAGED client-side (nothing is sent until Save; Cancel discards it) -
  // see emptyAnalysisMetricPanel() in training-load-analysis-data.js for
  // the shape and the header comment there on why a live preview of an
  // unsaved widget is not offered.
  metricPanel: null,
  ...overrides,
});

// One RPE entry form at a time - opened for a specific plan_session (from
// the Athlete Home card or a weekly-view click), populated from whatever
// session summary is already on hand (no extra fetch needed to open it).
// savedFeedback is set on a successful submit so the form can show the
// compact "RPE 7 - 60 min - sRPE 420 AU" confirmation before closing,
// rather than just vanishing.
export const emptyRpeForm = (overrides = {}) => ({
  sessionId: "",
  // A session/assignment scheduled outside any Weekly plan carries its
  // identity here instead of sessionId (mutually exclusive, mirroring the
  // XOR identity on training_load.session_feedback) - `source` decides
  // which submit endpoint the form's own save action calls.
  externalAssignmentId: "",
  source: "planned",
  sessionName: "",
  amPm: "",
  bta: "",
  sessionTime: "",
  date: "",
  rpe: 5,
  durationMinutes: "",
  note: "",
  saving: false,
  error: "",
  savedFeedback: null,
  // K4b: "submit" (the first answer) or "change" (the athlete changes her
  // own external answer while the question is open; rpe-answer-change.js).
  mode: "submit",
  original: null,
  expectedRevision: null,
  closesAt: "",
  requestKey: "",
  unconfirmed: false,
  locked: false,
  // The day as the screen that opened the form names it ("Monday 12.10" on the Calendar); else the date is formatted.
  dateLabel: "",
  ...overrides,
});

// External (outside-plan) RPE schedule create/edit/schedule-again form -
// Training Load's own mirror of tests.scheduleForm's Dates/Daily calendar +
// Builder-style recipient picker shape, deliberately simpler: there is no
// per-schedule notification-rules config on this side (training_load's own
// background worker runs a fixed invitation + 60-min reminder + final-
// digest cycle unconditionally - see trainingLoadNotificationWorker.js), so
// there's no Notifications collapsible to render, just a static note.
export const emptyExternalScheduleForm = (overrides = {}) => ({
  editingScheduleId: "",
  scheduleAgainFromId: "",
  eventName: "",
  eventType: "",
  eventNote: "",
  // "specific_dates" (Dates, multi-select, N one_time schedules created
  // together) | "daily" (recurring, a start/end range) | "one_time"
  // (editing a single already-existing non-recurring schedule - the
  // calendar's own date column can only ever hold one value then).
  scheduleKind: "specific_dates",
  calendarOpen: true,
  calendarMonth: "",
  selectedDates: [],
  startDate: "",
  endDate: "",
  // Editing an existing 'dates'-kind schedule: its own already-picked
  // dates, for READ-ONLY display only (item 10 correction - dates are
  // fixed once created; Schedule again is the only way to pick new
  // ones). Never written to by the calendar - that's what
  // `selectedDates` is for, and the calendar itself isn't even rendered
  // while editingScheduleId is set.
  datesList: [],
  opensTime: "00:00",
  closesTime: "23:59",
  // Fallback only (tucked into Advanced settings, same reasoning as
  // tests.scheduleForm.timezone) - the real semantics are athlete-local via
  // each athlete's own device_timezone, this only matters before that's
  // known for a given athlete.
  timezone: "",
  advancedSettingsOpen: false,
  recipientPickerOpen: false,
  recipientPickerTab: "athletes",
  clubIds: [],
  teamIds: [],
  athleteIds: [],
  athleteSearch: "",
  // "Notify when open" / "Remind incomplete" (+ its own offset) / "Final
  // summary" - the real, per-schedule config the worker itself now reads
  // (see migrations_v2/202609020900_training_load_v7...). Visible MVP
  // defaults for a NEW schedule: all three on, reminder at 60 minutes -
  // the coach sees these checked and can change any of them before
  // saving, never a hidden backend default they never see. Collapsed by
  // default, same compaction convention as Advanced settings.
  notificationsSectionOpen: false,
  notificationRules: [
    { kind: "athlete_invitation", enabled: true, reminderOffsetMinutes: null },
    { kind: "athlete_reminder", enabled: true, reminderOffsetMinutes: 60 },
    { kind: "final_digest", enabled: true, reminderOffsetMinutes: null },
  ],
  submitting: false,
  error: "",
  ...overrides,
});

// Schedule tab: a clicked external row opens this (GET /external-schedules/
// :id) for Edit/Pause/Resume/Cancel/Schedule-again - null when nothing is
// open.
export const emptyExternalScheduleDetail = (overrides = {}) => ({
  scheduleId: "",
  schedule: null,
  targets: [],
  loading: false,
  error: "",
  ...overrides,
});

// Data & Analysis -> "Imports" (section key "imports"; GPEXE is the first source). One
// team at a time; `generation` drops answers for a team no longer shown.
// `detail` is the open candidate; its `outcome` is the approval's answer:
// imported / refused (nothing written) / unknown (COMMIT not confirmed).
// GPEXE athlete identity on the Link athletes screen (administrators only,
// v32): the names and dates of birth read from the server's 14-day snapshot,
// held in memory for the open screen only — never in localStorage,
// sessionStorage, IndexedDB or any cache, and dropped when the screen
// closes, the team or workspace changes, or the user signs out.
//   available  false until GET …/athlete-identities answered 200 (a 404 —
//              no binding, no right — leaves it false and shows nothing);
//   list       { byId: { gpexeAthleteId: { name, birthDate } }, pendingCount,
//              maxPerLoad, retentionDays, conflicts: Set of "gid|athleteId" };
//   confirming the "Load names?" step; sending a load in flight;
//   requestKey the key of the load in flight or not confirmed (reused by
//              Check result, never resent by itself); unconfirmed the lost
//              answer; result the counts of the last load; error the stated
//              outcome of the last load; readError a failed read of the list.
export const emptyGpexeIdentityState = () => ({
  available: false, loading: false, list: null, confirming: false, sending: false,
  requestKey: null, unconfirmed: null, result: null, error: null, readError: null,
});

export const emptyGpexeImportState = () => ({
  teamId: "",
  generation: 0,
  loading: false,
  error: null,
  status: null,
  candidates: null,
  includeSuperseded: false,
  // IMP1: the Imports tab the person picked ("" until then: the default is fixed at the first paint with the list)
  // and whether "Choose sessions" is open (null: open only while sessions are selected).
  tab: "",
  chooseOpen: null,
  links: null,
  linkBusy: false,
  linkError: null,
  check: null,
  checkStarting: false,
  checkError: null,
  polling: "",
  notice: "",
  detail: null,
  // U5b: the undo of the open review's imported session ({ id, step, preview, reason, requestKey, result, error }); in memory only.
  undo: null,
  // PR #587: the team's session time zone form in a mixed-time-zones review ({ teamId, step, current, timezone, reason, ... }).
  tz: null,
  // Approvals whose result is not confirmed yet, by candidate id: the last
  // unknown outcome, shown again when the session is reopened.
  uncertain: {},
  // ST-5: the session types offered in this workspace, for the review's chooser ({ status, types } once read).
  sessionTypes: null,
  // Athlete links: the one waiting for confirmation ({ gpexeAthleteId,
  // athleteId, athleteName }), the one just made ({ linkId, ... }), and which
  // athlete's row stays open while linking.
  linkConfirm: null,
  lastLink: null,
  linkOpen: "",
  // The team athlete picked in a link chooser, by GPEXE athlete id, until "Link..." asks to confirm it. Kept here, not in the
  // select: a repaint (a read answering) redraws the select, and the pick must survive it.
  linkPicks: {},
  // Link changes made here (linkSeq); checkLinkSeq is linkSeq when the
  // running check started; linkCheckStartedAt is the server start time of the
  // first check that succeeded after the last link change. A session's review
  // is current again only if that check saw it (lastSeenAt at or after it).
  linkSeq: 0,
  checkLinkSeq: null,
  linkCheckStartedAt: null,
  // Whole-team linking (Imports phase 3b): the team's source athletes from
  // GET /source-athletes, and the "Link athletes" screen - the athletes
  // chosen so far by GPEXE id (nothing is sent until Confirm), the
  // confirmation step, the sending flag and the per-pair results of the
  // last confirm.
  sourceAthletes: null,
  // Set when only the source-athletes read failed: the inbox stays, the
  // Link athletes screen waits for a successful read.
  sourceAthletesError: null,
  sourceAthletesRetrying: false,
  mapping: { open: false, choices: {}, confirming: false, sending: false, results: null, error: null },
  identity: emptyGpexeIdentityState(),
  // U3: suggested athlete pairs for the open Link athletes screen (in memory only; dropped with the screen).
  suggestions: { status: "idle", data: null },
  // U4: the five-step setup guide (reads and the variables write; in memory only).
  guide: { teamId: null, conn: { status: "idle", connected: false, reconnect: false, bound: false, bindingId: null, hostLabel: "", clubId: null }, vars: { status: "idle", items: [], total: 0, onCount: 0 }, skipped: [], open: null, confirm: false, write: null },
  // U2 (v56): the team's import switch, its conditions and the administrator's panel.
  teamSwitch: { data: null, loading: false, busy: false, error: null, notice: "", draft: "" },
  // In-memory positions of GPEXE athletes the source-athletes list does not
  // hold yet (an administrator's labels; never stored, never the id).
  extraOrdinals: {},
  // Batch import (Imports phase 4b): the Ready sessions chosen for one
  // POST /imports, by candidate id -> the previewHash of the list row that
  // was chosen (an opaque token, never shown); the confirmation step; the
  // request in flight; the last answer (results + summary) until Done; a
  // lost answer (unknown: the ids sent, the error, how many checks); the
  // sentence about choices dropped after a reload; a refusal of the whole
  // request.
  batch: { selected: {}, confirming: false, sending: false, checking: false, results: null, summary: null, unknown: null, dropped: "", error: null, progress: null, stopRequested: false, stopReason: "" },
  // P4: the period chooser (gpexe-period-data.js): the phone's sheet open, the month shown, the first day tapped and the
  // chosen days. Local to Imports; never the shared week.
  period: { open: false, month: "", anchor: "", from: "", to: "", mode: "day", expanded: false },
  // U6a: whether the person opened the folded "Import settings" card (kept across repaints).
  settingsOpen: false,
});

export const emptyTrainingLoadState = (overrides = {}) => ({
  // Coach sections (Schedule; Athletes/Overview in Data & Analysis) - same shared weekly navigator
  // shape/behavior as tests.weekly (see frontend/tests-data.js's own
  // loadTestsWeekly for the request-generation-token race guard this
  // mirrors), its own independent instance.
  //
  // IA shell (Phase A): `section` stays the single source of truth for
  // which content renders - "today"/"results"/"analysis" now additionally
  // group under the "Data & Analysis" top-level space (see
  // trainingLoadTopLevelSpace() in training-load-view.js), "schedule" is
  // its own space. `lastDataAnalysisSection` remembers which of the three
  // Data & Analysis sub-views was last active, so switching away to
  // Schedule and back restores it instead of always resetting to
  // "today" - see setTrainingLoadSection() in training-load-actions.js,
  // the one place both fields are ever written together.
  section: "today",
  lastDataAnalysisSection: "today",
  // Phase B (shared weekly temporal context): the ONE Monday-anchored week
  // shared between the Data & Analysis sub-views Activities (`calendar.
  // weekStart`) and Athletes (`weekly.results.weekStart`) - kept in sync
  // with both of those (never the other way around; this field itself is
  // never read directly by Activities/Athletes' own render/data-fetch
  // code, which still read their own nav slot's weekStart exactly as
  // before) by syncDataAnalysisSharedWeek() in training-load-actions.js,
  // the one place this is ever written. Schedule's own week
  // (weekly.schedule) and Dashboards' own From/To (analysis.period) are
  // deliberately untouched by this - see that function's own header.
  // Empty until either side's week-nav is actually used; a not-yet-touched
  // side bootstraps to "today" independently, same as before this phase.
  // Phase E: Overview (`weekly.overview`) is now a third side of this same
  // sync, symmetric with Athletes (`weekly.results`) - see
  // syncDataAnalysisSharedWeek() in training-load-actions.js.
  dataAnalysisWeekStart: "",
  weekly: {
    today: { weekStart: "", selectedDate: "", data: null, loading: false, error: "" },
    schedule: { weekStart: "", selectedDate: "", data: null, loading: false, error: "" },
    results: { weekStart: "", selectedDate: "", data: null, loading: false, error: "" },
    overview: { weekStart: "", selectedDate: "", data: null, loading: false, error: "" },
  },
  // Phase E: Overview's OWN second, independent data block - activity/
  // data COVERAGE for the shared week (activity count, RPE coverage,
  // metric coverage, conflicts, open suggestions), read from GET
  // /api/training-load/calendar (the SAME endpoint Activities already
  // uses) and aggregated client-side, exactly like `weekly.overview`
  // reuses the existing computeWeeklyAggregates() for the RPE/training-
  // load block above it. Deliberately its OWN nav slot, never merged into
  // `weekly.overview` - the two blocks are two different models (RPE
  // feedback vs. data-collection coverage) and must never collapse into
  // one KPI/aggregate or one cache entry.
  overviewCoverage: { weekStart: "", data: null, loading: false, error: "" },
  analysis: emptyTrainingLoadAnalysisState(),
  gpexe: emptyGpexeImportState(),
  filter: emptyTrainingLoadFilter(),
  filterPicker: emptyTrainingLoadFilterPicker(),
  // A snapshot of `filter` taken the instant the picker opens, restored on
  // Cancel - toggling inside the picker mutates `filter` live (so Confirm
  // needs no extra copy step), Cancel needs something to revert to.
  filterSnapshotAtOpen: null,
  orgPickerData: null,
  // "New RPE session" (Schedule tab) - null when closed, a form object
  // while creating/editing/schedule-again is open.
  scheduleForm: null,
  scheduleDetail: null,
  // Athletes (section key "results", item 3 correction): null shows the primary per-athlete
  // summary list; an athleteId drills into that one athlete's own sessions/
  // daily view for the currently-loaded week. A pure UI selection, re-
  // derived live from weekly.results.data on every render (see training-
  // load-view.js's own renderTrainingLoadResultsHtml) - never a second
  // fetch, never folded into `filter` (drilling into one athlete must never
  // touch the server-side club/team/athlete filter - see that file's own
  // comment on why appending to its OR-based athleteIds would widen rather
  // than narrow what's already on screen).
  resultsAthleteId: null,
  // Phase D: canonical activities this athlete had during the shared week,
  // shown as a "raw values live in Activities" deep-link section inside
  // their Athletes detail - one batched GET /calendar?athleteIds= call
  // (existing endpoint/param, see loadResultsAthleteActivities in
  // training-load-calendar-data.js), never a per-activity fetch. Reset
  // whenever a different athlete is opened.
  resultsAthleteActivities: { athleteId: "", weekStart: "", data: null, loading: false, error: "" },
  // Athlete: today's own weekly-plan sessions + rated/not-rated status -
  // fetched on demand (never cached - see loadTrainingLoadAthleteToday's
  // own header comment for why), independent of the coach-side `weekly`
  // slice above.
  athleteToday: { date: "", sessions: [], loading: false, error: "" },
  // Home card with >1 unrated session opens this list instead of a single
  // session's RPE form directly.
  showSessionList: false,
  rpeForm: null,
  // Item 4 correction: the athlete's own "This week" overlay - the Home
  // card only ever shows TODAY's sessions, so a not-yet-rated session from
  // yesterday or earlier had no UI path to reach at all. Its own single
  // weekly nav (not the coach's Schedule / Data & Analysis shape - there's
  // nothing to switch between here), opened from a small, always-visible
  // link on Home regardless of today's own unrated count.
  athleteWeeklyOpen: false,
  athleteWeekly: { weekStart: "", selectedDate: "", data: null, loading: false, error: "" },
  // Athlete Home (owner, 2026-11-16, item 2): the current week as Home's one "This week" row reads it, for the count of
  // sessions waiting for her rating ("Rate your sessions (N)"). Its own slot, always this week, so the overlay's week
  // navigation never changes what Home counts.
  athleteHomeWeek: { weekStart: "", selectedDate: "", data: null, loading: false, error: "" },
  // (v9) Workspace-level master toggle for automatic planned-session RPE
  // (Training Load -> Schedule, top of the tab). `loaded` distinguishes
  // "not fetched yet" from a real, confirmed OFF - the toggle control
  // renders disabled until this is true, so a coach can never click it
  // against a not-yet-known value. `saving` guards one PATCH in flight at
  // a time.
  plannedRpeSetting: { enabled: false, enabledAt: null, loaded: false, loading: false, saving: false, error: "" },
  // (correction round 2) A legacy plan the backfill couldn't
  // deterministically attribute stays owner_scope='unresolved' - never
  // actionable for automatic RPE until a coach explicitly assigns it a
  // real workspace (POST /plans/resolve-rpe-ownership, "Use current
  // workspace for RPE" / a confirmed bulk action, both in Training Load
  // -> Schedule). `resolvingOwnership` guards one such request in flight
  // at a time (single-row or bulk both use it - there's only ever one
  // resolve action visible/clickable at once); `error` surfaces a
  // rejected attempt (e.g. a genuine 409 from a plan someone else just
  // resolved to a different scope) without disturbing the rest of the
  // Schedule view.
  resolvingOwnership: false,
  resolveOwnershipError: "",
  // ------------------------------------------------------------
  // Training Load Frontend 3A — Calendar (the visible tab label; the
  // internal section key stays "today", per this feature's own explicit
  // instruction to keep the existing, already-wired key). A genuinely
  // separate data slice from `weekly.today` above — GET /api/training-load/
  // calendar returns canonical-activity-shaped items (never RPE-session-
  // shaped rows), so conflating the two would mean two very different
  // payload shapes racing to occupy the same nav slot.
  // ------------------------------------------------------------
  calendar: {
    // Week-shaped (7-day) data — always loaded first; drives the summary
    // strip and, when monthMode is false, the agenda below it.
    weekStart: "", selectedDate: "", data: null, loading: false, error: "",
    rpeOnly: false,
    // Expanded state (item 4): month grid replaces the 7-day strip, but
    // the SAME selectedDate/weekStart stay authoritative — collapsing
    // back to week mode never loses or resets the current selection.
    monthMode: false,
    editActivityOpen: false,
    activitySwitchDraft: null,
    // The calendar month currently shown in month mode (YYYY-MM-01) —
    // independent of weekStart, since the selected week does not have to
    // be the first week of the shown month.
    monthCursor: "",
    monthData: null, monthLoading: false, monthError: "",
    // Selection/context (item 6) — always canonical ids, never a name.
    // null selectedActivityId = "whole day" (every activity of
    // selectedDate); a non-null one narrows to that one canonical
    // activity; selectedComponentId (only meaningful alongside a selected
    // activity) further narrows to "Whole session" (null) or one
    // component.
    selectedActivityId: null,
    selectedComponentId: null,
    // Opens the athlete drawer (item 6, "izabran sportista") without
    // losing date/activity/component context — an athleteId while open,
    // null when closed.
    selectedResultsAthleteId: null,
    // Activity Detail (item 7) — cached by activityId so flipping back to
    // an already-open activity this session repaints instantly; a NEW
    // activityId always starts a fresh fetch (never shows a stale OTHER
    // activity's detail while loading).
    activityDetail: { activityId: null, data: null, loading: false, error: "" },
    activityDetailTab: "overview",
    // Phase 5a3a: the team roster of the open session (GET
    // /api/training-activity/:id/roster), read-only. `applicable` is null
    // until the first answer, true for a team session the viewer may see,
    // false otherwise (no Roster tab). `filter` null = the default chip.
    // `openDisclosures` keeps which folded parts the coach opened
    // ("outside", "tech", "row:<athleteId>") across repaints.
    // `userPickedTab` stops the automatic switch to the Roster tab once the
    // coach chose a tab for this session.
    // Phase 5a3b (writes): `selected` = athlete ids ticked for a group
    // decision; `picker` = the one open reason list / state sheet; `confirm`
    // = the one inline confirmation; `changing` = the row whose Change is
    // unfolded; `busy` = athlete ids with a write in flight; `unconfirmed`
    // = the one command whose answer was lost (same requestKey on Check
    // result); `notices` = the outcome texts (top and per row); `writeLock`
    // = 403/404/superseded, every write control off; `previousStates` =
    // each athlete's state from the last successful read, to mark rows that
    // changed under the coach; `retryBulk` = the rest of a refused bulk.
    roster: {
      activityId: null, data: null, loading: false, error: null, applicable: null,
      filter: null, openDisclosures: [], closedDisclosures: [], autoTabFor: null, userPickedTab: false,
      groupAttendance: false, tableAttendanceFilter: "all",
      selected: [], picker: null, confirm: null, changing: null, busy: {}, unconfirmed: null,
      notices: { top: null, rows: {}, selection: [] }, writeLock: null, refreshFailed: false, previousStates: {}, changedRows: [], retryBulk: null, retry: null,
      // ST-5: the session type slice ({ list, busy, unconfirmed, notice }); made by activity-session-type.js.
      types: null,
    },
    // Metric picker (item 8) — pure frontend view-state for THIS visit,
    // never persisted server-side (no dashboard-preferences table in this
    // phase, by explicit instruction). `selectedIds` is null until the
    // coach's first real pick — see the view layer's own "smart default"
    // (RPE/sRPE/duration + a small number of real activity metrics) for
    // what renders before that.
    metricPicker: { open: false, search: "", selectedIds: null, definitions: null, loading: false, error: "" },
    // Sort state for the results table (item 8) — column key + direction,
    // reset per activity/component selection (never carried from one
    // activity's table to an unrelated one).
    resultsSort: { column: "athlete", direction: "asc" },
    // Mobile-only: when the results table itself would overflow, a
    // compact per-athlete summary shows instead, with a "View table"
    // escape hatch — same filter/context, never a second data source.
    mobileTableExpanded: false,
    // A conflict cell's own full value list while its inline detail panel
    // is open (item 8) — null when closed. Never picks a "winner"; this is
    // purely a read-only expansion of what's already in activityDetail.data.
    conflictValues: null,
  },
  ...overrides,
});

export const emptyCheckInState = (overrides = {}) => ({
  token: "",
  loading: true,
  error: "",
  testName: "",
  needsLogin: false,
  loginError: "",
  loginPending: false,
  message: "",
  form: null,
  ...overrides,
});

export const createInitialState = () => ({
  currentUser: null,
  athletes: [],
  selectedAthleteId: null,
  athletesExpanded: false,
  railExpanded: false,
  mobileNavOpen: false,
  sidebarSubmenuOpen: {},
  activeTab: "weekly",
  programLibrarySection: "programs",
  templateScope: "my_programs",
  selectedProgramId: null,
  // Whether the Specific Program detail is showing as the full overlay
  // (see program-view.js's renderProgramRootHtml / handleAppBack in app.js)
  // - decoupled from selectedProgramId itself so a click keeps highlighting/
  // targeting the more-menu exactly as before, while the overlay only ever
  // opens from an explicit click, never automatically on tab entry.
  specificProgramOverlayOpen: false,
  // feature/athlete-programs-profile: client-side-only search text for the
  // athlete's own Specific programs card rail - never sent to the server,
  // reset to "" on every fresh entry into the tab (see programs-data.js's
  // loadPrograms), not on background cache refreshes.
  athleteProgramsSearchQuery: "",
  selectedTemplateId: null,
  selectedWeekIndex: 0,
  selectedWeekDay: "",
  viewedWeekStart: "",
  weekSelectorOpen: false,
  pendingScrollDate: "",
  lastWeeklyData: null,
  // The last GET /api/athlete-home response - see app.js's renderAthleteHome/
  // renderAthleteHomeFromCache for why a training-load athlete action needs
  // this to redraw the whole Home surface without a re-fetch.
  lastAthleteHomeData: null,
  lastAthleteHomeError: "",
  lastProgramBundle: null,
  lastTemplates: [],
  templateAllowedScopes: TEMPLATE_SCOPES,
  templatePreview: emptyTemplatePreview(),
  templateFilters: emptyTemplateFilters(),
  templateOptions: { categories: [], tags: [], creators: [], clubs: [] },
  lastExerciseResults: [],
  builder: emptyBuilderState(),
  exerciseSearch: { term: "", limit: 30, hasMore: false, filters: emptyExerciseFilters(), options: emptyExerciseOptions(), view: readExerciseViewPreference("library") },
  // The block administrator's selection of exercises in the library (id ->
  // name), kept across searches, filters and blocks while selecting; never
  // stored.
  exerciseSelection: { active: false, ids: new Map(), note: "" },
  markedExerciseIds: new Set(),
  markedExercises: new Map(),
  tagEditor: { open: false, exerciseId: "", exerciseName: "", tags: [], options: [], error: "" },
  exerciseEditor: emptyExerciseEditor(),
  programTagEditor: { open: false, planId: "", programName: "", tags: [], options: [], error: "" },
  programInfo: { open: false, program: null },
  organization: { data: null, error: "", selectedClubId: "", selectedTeamId: "", section: "overview", addFormOpen: false, assignOpen: false, accessOpen: false, showArchivedAthletes: false, showArchivedTeamMembers: false, showArchivedClubMembers: false, showArchivedTeams: false, showDisabledUsers: false, requestStatus: "all", requestAthleteId: "all", requestError: "", requestMessage: "" },
  // Settings -> Data sources (F3b), platform admin only: which OptiMove team
  // is being administered, its GPEXE connection, that connection's history
  // and who may approve its imports. The forms are drafts until a
  // confirmation is answered - nothing here is sent while it is being typed.
  // Settings -> App health (A2): the recorded errors, read only.
  appHealth: { days: 7, role: "all", where: "all", loading: false, error: "", groups: null, selected: "", generation: 0 },
  // ST-5: Settings -> Tags & Presets -> Session types (session-types-data.js). `editing` = the row being renamed;
  // `sending` / `unconfirmed` = the one write in flight / whose answer was lost; `unavailable` = the account may not read it.
  sessionTypes: { loaded: false, loading: false, error: "", unavailable: false, types: [], canAdd: null, newLabel: "", editing: null, sending: null, unconfirmed: null, notice: null, generation: 0 },
  dataSources: {
    gpsClubId: "", pairingOnly: false, coachOpen: false, coachConfirm: null, coachBusy: false, addedCoachId: "",
    verifying: false, reviewRequired: false,
    teamId: "", loading: false, error: null, status: null, history: null, approvers: null, generation: 0, notice: "", noticeFor: "",
    connectOpen: false, connectDraft: { gpexeTeamId: "", reason: "" }, connectConfirm: null, connectBusy: false, connectError: null,
    grantOpen: false, grantConfirm: null, grantBusy: false, grantError: null,
    revokeConfirm: null, revokeBusy: false, revokeError: null,
    historyOpen: false,
    // v62: the team's session time zone (null = not read; { error } = the read failed), its form and its write.
    timezone: null, tzOpen: false, tzDraft: { timezone: "", reason: "" }, tzBusy: false, tzError: null,
  },
  // Settings -> Source connections (F3c3): the club's source credential
  // connection. Never a username, a password or a token: states, facts,
  // the forms that are open and the one result whose answer was lost.
  sourceConnections: {
    gpsTeamId: "", otherGpsTeams: [],
    clubId: "", loading: false, error: null, connections: null, generation: 0, notice: "", noticeFor: "", ended: null,
    createOpen: false, createDraft: { hostKey: "server3", accountLabel: "" }, createBusy: false, createError: null,
    credentialOpen: null, credentialBusy: false, credentialError: null,
    testBusy: "", testError: null, lastAttempt: {}, teamsOpen: "",
    bindReview: null, bindBusy: false, bindError: null,
    unbindOpen: null, unbindBusy: false, unbindError: null,
    checkBusy: false, unconfirmed: null, staleAfterWrite: "",
    // Each bound team's session time zone, by team id (source-connections-timezone.js).
    zones: {},
  },
  organizationEditor: { open: false, type: "", row: null },
  // Settings -> Storage (R2 media, PR 5), platform admin only: the defaults
  // for every storage account and the accounts themselves, with their inline
  // edits. Read again on every entry; a write reads again after a refusal or
  // a lost answer (media-storage-admin-data.js).
  storageAdmin: {
    loading: false, error: "", disabled: false, unavailable: false, generation: 0,
    policy: null, revision: 0, accounts: [], nextCursor: null, loadingMore: false,
    policyEdit: null, limitEdit: null, history: {}, busy: false, notice: "",
  },
  // Settings -> Storage -> Import from Google Drive (platform admin only): the
  // prepared folder's plan and the running import (drive-import-data.js). The
  // files stay in memory; only each file's Idempotency-Key is kept in this
  // browser, so a repeat after a reload is the same import.
  driveImport: {
    folderName: "", folder: null, reading: false, readError: "", status: null, statusError: "", loadingStatus: false,
    items: [], report: null, running: false, paused: false, stopCode: "", notice: "", generation: 0,
    open: {}, creating: false, accountNotice: "", accountGeneration: -1, accountError: false, statusGeneration: 0,
  },
  organizationUserManage: { open: false, userId: "", pending: false, error: "" },
  // The block administrator's selection of accounts in Settings -> Users
  // (id -> name), to grant them application blocks at once; never stored.
  organizationUserSelection: { active: false, ids: new Map(), note: "" },
  organizationInvite: { open: false, athleteId: "", pending: false, error: "", inviteUrl: "", mailtoUrl: "", copied: false },
  // security/verified-email-change: platform-admin-only Account view for an
  // athlete-only account (one with no staff role, so it never appears in
  // the Users list above). Deliberately its own state slice fetching its
  // own narrow GET /api/organization/users/:userId/account payload rather
  // than reusing organizationUserManage/the bulk organization data - that
  // payload is read by every viewer who can see the Athletes list (coaches,
  // club/team admins), and it must never carry another account's login
  // email to a non-platform-admin viewer. See renderAthleteAccountModal in
  // organization-view.js and its backend counterpart in
  // backend/src/routes/organization.js.
  athleteAccountManage: { open: false, athleteId: "", userId: "", loading: false, data: null, error: "", message: "", pending: false },
  organizationJoinLinks: { pending: false, error: "", justCreatedId: "", justCreatedUrl: "", copiedId: "", reviewPendingId: "" },
  joinPage: { token: "", loading: true, error: "", link: null, submitted: false, statusToken: "", requiresLogin: false, prefillEmail: "", application: null },
  workspaceSwitcher: { open: false, pending: false, error: "" },
  taxonomy: emptyTaxonomyState(),
  // v87: the list of positions (Tags & Presets) and the athletes' positions of the workspace (Settings -> Athletes).
  positions: emptyPositionsState(),
  coaches: { rows: [], selected: null, detail: null, editOpen: false, contactOpen: false, error: "" },
  coachHome: emptyCoachHomeState(),
  centralCalendar: emptyCentralCalendarState(),
  calendarSettings: emptyCalendarSettingsState(),
  roles: emptyRolesState(),
  notifications: { rows: [], unreadCount: 0, open: false, loading: false, error: "" },
  tests: emptyTestsState(),
  trainingLoad: emptyTrainingLoadState(),
  athleteReportAvailable: false,
  myTraining: emptyMyTrainingState(),
  athleteHomeEvents: emptyAthleteHomeEventsState(),
  athleteQuestions: emptyAthleteQuestionsState(),
  checkIn: emptyCheckInState(),
  // feature/mobile-messages-fullscreen: menuOpen is the mobile thread
  // header's 3-dot overflow menu (Hide/Block live there on mobile instead
  // of always-visible buttons); hideConfirmOpen drives the styled confirm
  // modal that replaced window.confirm for Hide (used on both desktop and
  // mobile); sending guards against a rapid double-submit; draft holds the
  // composer text ONLY across an error re-render (never written on every
  // keystroke - see wireComposer in messages.js) so a failed send never
  // loses what was typed.
  messages: { open: false, scopedStart: false, staffSend: null, rows: [], unreadCount: 0, selectedId: "", detail: null, loading: false, error: "", search: "", menuOpen: false, hideConfirmOpen: false, sending: false, draft: "" },
  navStack: [],
  exerciseDetail: { ids: [], currentId: null },
  exerciseLayout: "horizontal",
  appHistoryDepth: 0,
  backGuardReady: false,
  allowBrowserExit: false,
  weekCalendarMonth: "",
  openWeekCalendarOnLoad: false,
  // hotfix/athlete-home-mobile-layout
  athleteExitConfirmOpen: false,
  realtimeOffline: false,
});

// The athlete's "My training" (owner, 2026-11-16): her own recorded sessions and values, read-only. `available` is the
// server's answer to whether she has any recorded session (GET /api/training-activity/self); null until it is read, and
// the entry (Home and the menu) shows only on true.
export function emptyMyTrainingState() {
  return {
    available: null,
    list: { rows: [], nextCursor: null, loaded: false, loading: false, error: "" },
    openId: "",
    detail: { activityId: "", data: null, loading: false, error: "" },
  };
}

// The athlete's *Upcoming events* on Home (K2b-1e, docs/ai/central-calendar-k2b-plan.md section 22): her own events of
// the next 14 days from GET /api/calendar. `status` is "idle" (not read yet), "loading", "ready", "error" or "hidden"
// (a 403: the section is not shown); `rows` are the explicit pick of athlete-home-events-data.js, one per event;
// `today` is the date the rows were read for; `canRetry` is false after a lost sign-in; `expanded` is Show N more.
export function emptyAthleteHomeEventsState() {
  return { status: "idle", rows: [], today: "", contextKey: "", error: "", canRetry: true, expanded: false };
}

// The athlete's open calendar questions (K2b-2a-3, docs/ai/central-calendar-k2b2a3-ui-contract.md): `status` is "idle",
// "ready" or "hidden" (a failed read: nothing is shown); `rows` the explicit pick of athlete-questions-data.js; `notice`
// one sentence at the top of Home's card slot ("This question isn't open right now.").
export function emptyAthleteQuestionsState() {
  return { status: "idle", rows: [], contextKey: "", notice: "" };
}

export const state = createInitialState();

// Settings -> Tags & Presets: the lists and the open Add form. Roles V-1: read again (reset to this) after a workspace
// switch, because a view workspace reads its own club's rows only.
export function emptyTaxonomyState() {
  return {
    loaded: false,
    error: "",
    nodePresets: [],
    templateTags: [],
    libraryRows: { domain: [], category: [], section: [], tag: [], attractor: [] },
    addOpenKind: "",
    draftColor: "",
    draftIconKey: "",
  };
}
