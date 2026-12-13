// perf/calendar-and-menu-cache-policy: single, explicit source of truth for
// how every top-level content state (state.activeTab) handles its own data,
// so a future addition can never quietly slip through without anyone
// deciding how it should behave.
//
// tests/menu-cache-policy-coverage.test.mjs reads loadActiveTab()'s own
// dispatch chain in app.js - the actual, authoritative list of every
// activeTab this app currently knows how to render - and fails if any of
// those ids is missing an entry below. Adding a new `state.activeTab ===`
// branch in loadActiveTab() without also adding a policy entry here breaks
// the frontend test suite, on purpose - the goal is a loud failure in
// development, not a runtime crash in production.
//
// Adding a new data-driven main menu item? You must:
//   1. Pick a policy:
//        "cached"         - goes through view-cache.js's loadCachedView
//                            (see coach-profile-actions.js,
//                            program-library-data.js, exercise-actions.js,
//                            or app.js's own loadWeekly/renderOrganizationPanel
//                            for real examples to copy).
//        "always-refresh" - always a real fetch, no caching. Only for cases
//                            where staleness is genuinely unacceptable
//                            (e.g. "today's" data) or the view hasn't been
//                            wired into the cache system yet - never the
//                            default just because it's easier.
//        "local-draft"    - Builder's model: autosaved local state, no
//                            cache/refetch concept applies to the draft
//                            itself.
//        "static"         - renders purely from state/props already loaded
//                            elsewhere; makes no API call of its own at all.
//   2. If "cached": define its context/cache key. It must include
//      currentUserWorkspaceContextParts() (access.js) plus whatever
//      view-specific filter/selection actually reaches the server - never
//      a permission-sensitive view without a correct context key. Anything
//      that's purely client-side (never sent to the server) should NOT be
//      folded into the key - document that decision inline, the way
//      loadWeekly's own comment in app.js does for week/day/month selection.
//   3. Decide its TTL - reuse VIEW_CACHE_FRESHNESS_MS (view-cache.js) unless
//      you have a specific reason not to; note it here if you deviate.
//   4. Find every mutation that can change what this view shows, and force
//      a refresh (`{ forceRefresh: true }`) or invalidate its cache entry
//      after each one succeeds - never before, and never guess at "just
//      invalidate everything" when the specific context is cheap to target
//      precisely (only fall back to a whole-namespace invalidation when
//      precise targeting is genuinely unsafe, and say why in a comment).
//   5. Add tests: first entry fetches, repeat entry with fresh data doesn't,
//      repeat entry renders the cache instantly, a race (selection or
//      workspace changing mid-request) never lets a stale response win, and
//      logout/login clears it.
//
// No separate document beyond this file and its test is required or
// expected - keep both short.

export const MENU_CACHE_POLICIES = {
  weekly: {
    label: "Weekly plan (Athletes -> athlete; the athlete shell's Weekly plan)",
    policy: "cached",
    namespace: "weekly",
    rationale:
      "Wired into view-cache.js in perf/calendar-and-menu-cache-policy. Context key is [...workspace parts, athleteId] - GET /api/athletes/:id/program-data?program=__weekly__ never takes a date/week/month/day parameter (the backend always returns every week for that athlete), so period/view selection is deliberately NOT part of the key - see loadWeekly's own comment in app.js. Since K1b the rail's Calendar item opens the central calendar instead (below); this view stays reachable from Athletes -> athlete, Coach Home and the central calendar's own drill-in (D5).",
  },
  "central-calendar": {
    label: "Calendar (the central calendar, K1b)",
    policy: "cached",
    namespace: "central-calendar",
    rationale:
      "Wired into view-cache.js in K1b (docs/ai/central-calendar-k1b-plan.md). One GET /api/calendar per visible range; the context key is [...workspace parts, from, to, today] (central-calendar-data.js's centralCalendarContextKey) - the range is what reaches the server, and `today` is in the key because the server derives every status from it (a tab left open past midnight reads again). The Groups and Types chips, the view (month/week/day) and the week mode are client-side only and deliberately NOT in the key (decision A: the chips hide whole cards of the one unfiltered answer, a toggle never sends; their counts are over the displayed days of that unfiltered answer - the month's grid, the week, or the one day of the Day view). The item panel's athlete names are a separate single-day read with include=athletes under the sibling namespace central-calendar-day, keyed [...workspace parts, date, today]. Default TTL; invalidated by invalidateCentralCalendarCache() at the Builder's two weekly-plan exits (builder-actions.js, the same sites that invalidate weekly and Coach Home), by app.js loadAthletes (the roster reload after every Settings mutation of athletes and memberships, as for Coach Home) and on a workspace switch (app.js onWorkspaceChanged). Writers this browser can also run but that do not invalidate it - a roster decision or an external-schedule change in Training Load, a Tests schedule - and writers of other browsers (an athlete's RPE, a GPEXE import) are covered by the 30 s TTL only: a re-entry inside it shows the previous counts, the background refresh after it corrects them.",
  },
  coaches: {
    label: "Coaches",
    policy: "cached",
    namespace: "coaches",
    rationale:
      "Wired in perf/main-navigation-cache. Context key is account+workspace only - the coach directory has no other server-side filter.",
  },
  templates: {
    label: "Program Library",
    policy: "cached",
    namespace: "templates",
    rationale:
      "Wired in perf/main-navigation-cache. Context key is account+workspace+scope; every other filter (search/category/tag/creator/...) is applied client-side against the already-cached list.",
  },
  "athlete-library": {
    label: "Programs (athlete shell)",
    policy: "cached",
    namespace: "templates",
    rationale:
      "The athlete shell's Program-Library equivalent - renderAthleteLibrary() calls the exact same loadTemplates(), so it shares the templates cache namespace/context key rather than having its own.",
  },
  exercises: {
    label: "Exercise Library",
    policy: "cached",
    namespace: "exercises",
    rationale:
      "Wired in perf/main-navigation-cache. Context key includes account+workspace plus every server-relevant search/filter/limit param; `marked` (a client-only filter never sent to the server) is deliberately excluded.",
  },
  organization: {
    label: "Settings",
    policy: "cached",
    namespace: "organization",
    rationale:
      "Wired in perf/main-navigation-cache. Context key is account+workspace only - every Settings sub-tab (Overview/Users/Clubs/Teams/Athletes/Tags & Presets/Join links) reads the same /api/organization payload.",
  },
  builder: {
    label: "Builder",
    policy: "local-draft",
    namespace: "builderDrafts",
    rationale:
      "An open draft is never cached/refetched - every structural edit already autosaves per-action (see queuedBuilderApi in builder-actions.js), so loadBuilder() just re-renders whatever's already in memory on re-entry instead of re-GETing and risking a race against an in-flight autosave. Only the read-only empty-state drafts LIST (shown when no draft is open) uses view-cache.js, under the builderDrafts namespace, keyed by user id only (drafts are not workspace-scoped server-side).",
  },
  "coach-home": {
    label: "Home",
    policy: "cached",
    namespace: "coach-home",
    rationale:
      "Wired into view-cache.js in perf/home-specific-programs-cache. GET /api/athletes/today is filtered per-viewer/workspace only (athleteListAccessFilter) - the backend always computes \"today\" itself, so account+workspace is the whole context key (coach-home-data.js's coachHomeContextKey). The 30s TTL/background-refresh already used everywhere else in this file is exactly the right fit here too: a coach re-opening Home mid-session sees the same roster instantly instead of a repeat empty Loading screen, and any real change (a session added/removed/deleted for today, an athlete archived/restored/created) invalidates the whole (single-entry) namespace rather than waiting out the TTL - see invalidateCoachHomeCache()'s call sites in builder-actions.js (weekly-plan submit/delete exits) and app.js's loadAthletes() (reused by organization-actions.js as its post-mutation athlete-roster reload). A midnight rollover during a long-lived open tab is bounded by the same 30s TTL, not a permanent staleness risk. Since the 2026-10 Home redesign Home also reads, each with the same TTL and the context key's account+workspace prefix: another day of its calendar (coach-home-day, key + the date, GET /api/athletes/today?date=) and the calendar's dots (coach-home-days, key + from + to, GET /api/athletes/training-days) - both cleared by the same invalidateCoachHomeCache(); the exercise strip in the Exercise Library's own exercises namespace under a key of its own (cleared by invalidateExercisesCache()); and the program strip as the very \"templates\" entry of the Program Library's My Programs (cleared by invalidateTemplatesCache()), deliberately shared so the two never disagree.",
  },
  programs: {
    label: "Specific programs",
    policy: "cached",
    namespace: "programs",
    rationale:
      "Wired into view-cache.js in perf/home-specific-programs-cache. Same loader shape and same athleteId-scoped endpoint family as Calendar (GET /api/athletes/:id/program-data?program=<name>) - context key is [...workspace parts, athleteId] (programs-data.js's programsContextKey), the exact same shape as weekly's. state.selectedProgramId (which of the athlete's already-fetched programs is on screen) never reaches the server and is deliberately excluded from the key, same reasoning as weekly's week/day/month selection. Invalidated via forceRefresh at the same two exit points weekly already uses (exitBuilderToPlanContext, builder-delete-source-plan in builder-actions.js) - a program's own Builder edit/duplicate/delete always routes through one of those. The athlete shell's own \"Specific programs\" tab (data-athlete-tab=\"programs\") sets this exact same state.activeTab and shares this exact same cache.",
  },
  "athlete-home": {
    label: "Home (athlete shell)",
    policy: "cached",
    namespace: "athlete-home",
    rationale:
      "Wired into view-cache.js in feature/athlete-home-mvp. GET /api/athlete-home is filtered exclusively by the caller's own req.authz.athleteId (never a client-supplied id) - the backend always computes \"today\"/\"this week\" itself from the server clock, so account+workspace is the whole context key (athlete-home-data.js's athleteHomeContextKey), the exact same shape as coach-home's. Invalidated at the same two builder-actions.js exit points weekly/programs already use (exitBuilderToPlanContext, builder-delete-source-plan) - both the weekly AND the programs branches now call invalidateAthleteHomeCache(), since this one view aggregates both today/this-week training AND active specific programs in a single payload, unlike coach-home (today/this-week only) or programs (specific programs only) individually. Since K2b-1e (docs/ai/central-calendar-k2b-plan.md section 22) Home also reads her Upcoming events: her own GET /api/calendar for today and the 13 days after it with kinds=event, under the sibling namespace athlete-home-events, keyed [...workspace parts, her local date] (athlete-home-events-data.js's athleteHomeEventsContextKey - the range follows from the date, and a tab left open past midnight reads again), default TTL. No write of hers changes an event; a coach's change (in another browser) is covered by the TTL. Cleared on a workspace switch (resetAthleteHomeEvents in app.js onWorkspaceChanged, which also drops an answer on its way) and on sign-out (clearAllViewCache). Show N more / Show fewer never sends.",
  },
  "athlete-calendar": {
    label: "Calendar (athlete shell)",
    policy: "always-refresh",
    namespace: "athlete-calendar",
    rationale:
      "K4a (docs/ai/central-calendar-k4a-contract.md section 2): her week by days, one GET /api/calendar per shown week with include=athletes (athlete-calendar-data.js), keyed [...workspace parts, the week's Monday, her local date]. Read again on every entry of the tab (enterAthleteCalendar's forceRefresh), so an answer given on Home or a coach's change shows at once; moving between weeks inside the tab reads each week once within the default TTL. After a confirmed RPE answer from the tab the week is read again. Cleared on a workspace switch (resetAthleteCalendar in app.js onWorkspaceChanged, which also drops an answer on its way) and on sign-out (clearAllViewCache).",
  },
  "athlete-training-report": {
    label: "Training Load (athlete shell)",
    policy: "always-refresh",
    namespace: null,
    rationale:
      "Check the athlete's assigned reports on Home and again when opening Training Load. Home and the menus share the same visibility decision. Never cache report data across workspaces.",
  },
  "athlete-report-manager": {
    label: "Athlete dashboards",
    policy: "always-refresh",
    namespace: null,
    rationale: "Read current team assignments and reference choices when opening the manager.",
  },
  "athlete-system-template": {
    label: "Athlete dashboard editor",
    policy: "always-refresh",
    namespace: null,
    rationale: "Load the current system template or private draft for the active administrator on entry.",
  },
  "athlete-settings": {
    label: "Account (athlete shell)",
    policy: "static",
    namespace: null,
    rationale:
      "renderAthleteSettings() makes no API call of its own - it renders purely from state.athletes/state.currentUser, already loaded elsewhere.",
  },
  "coach-account": {
    label: "Account (coach shell)",
    policy: "static",
    namespace: null,
    rationale:
      "renderCoachAccount() mirrors renderAthleteSettings() exactly (same two-pass render pattern, same GET /api/auth/account/email-change/status patch-in) - same 'static' classification for the same reason: it renders purely from state.currentUser, already loaded elsewhere, with no caching layer of its own to wire in.",
  },
  tests: {
    label: "Tests",
    policy: "always-refresh",
    namespace: null,
    rationale:
      "feature/tests-wellness-phase2: deliberately NOT wired into view-cache.js. Every one of Tests' sections (coach Today/Schedule/Results, athlete Today/Upcoming/History) reflects state that changes on nearly every visit - a coach checking in mid-day, an athlete who just answered, an assignment/occurrence window opening or closing - so a 30s-fresh cache would routinely show a stale completion count or a check-in the athlete can no longer act on. loadTests() (tests-data.js) always issues a real fetch on entry; onWorkspaceChanged() (app.js) also calls it plainly, matching the other workspace-scoped tabs' re-fetch-on-switch behavior without going through the cache layer. The nav badge (pending assignment count) follows notifications.js's own on-demand convention instead: fetched once at session bootstrap and after a successful submit, never polled.",
  },
  "training-load": {
    label: "Training load",
    policy: "cached",
    namespace: "training-load-weekly",
    rationale:
      "fix/training-load-perf-nav-results: DEVIATES from this file's own prior 'always-refresh' policy for this tab (see tests' own entry above for the original reasoning that used to apply here too). Wired into view-cache.js in this branch specifically because GET /weekly's own response is IDENTICAL across Today/Schedule/Results for the same (workspace, weekStart, filter) - the always-refresh policy meant switching those three tabs re-fetched the exact same payload three times in a row, which is the redundant-request pattern this branch was asked to fix. Context key is [...workspace parts, weekStart, filterQueryString] (trainingLoadWeeklyContextKey in training-load-data.js) - the athlete's own weekly overlay shares the SAME namespace/key shape (its own 'athlete' request-generation slot only) so it also benefits when it happens to match a coach tab already viewing the same week. TTL: reuses the default VIEW_CACHE_FRESHNESS_MS (30s) per this file's own guidance, not a bespoke number - short enough that the original staleness concern (an athlete submitting RPE, a coach checking in mid-day) only ever shows a stale view for up to 30s on a passive re-entry, and every mutation that actually changes this view explicitly invalidates BEFORE reloading (captureTrainingLoadWeeklyMutationContext/invalidateTrainingLoadWeeklyContext for a mutation confined to one week - but EVERY cached filter variant of it, since the same session can appear under several at once - RPE submit, RPE-enabled toggle; invalidateAllTrainingLoadWeeklyGenerations for one that can affect several cached weeks/filters at once - the master toggle, ownership resolution, an external schedule's status change, or a recurring/multi-date create/edit/schedule-again - all in training-load-data.js/training-load-actions.js), so mutation-driven freshness is exact regardless of the TTL. Every capture helper snapshots the account/workspace identity too, not just the week/filter, and every invalidate+reload is gated on that identity still being current - a workspace switch mid-flight is left entirely to resetTrainingLoadForWorkspaceChange, never re-targeted at whatever workspace happens to be active once the mutation resolves. loadTrainingLoad() (app.js) and the section-switch/week-nav/filter handlers (training-load-actions.js) still keep their own per-section request-generation-token guard (mirroring tests-data.js's loadTestsWeekly) alongside the cache layer's own race guard, belt-and-suspenders. The schedule-only planned-RPE master-toggle setting (loadPlannedRpeSetting) is a separate, cheap, deliberately UNcached single value - unaffected by this change, still always-refresh.",
  },
};
