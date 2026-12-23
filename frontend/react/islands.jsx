// The entry of the compiled islands (vite.islands.config.js -> react-build/islands.js). Plain modules import this file
// lazily (import("./react-build/islands.js")), so a page that never shows an island never downloads React.
export { mountIsland, unmountIsland, isIslandMounted } from "./mount.jsx";
export { ConfiguredTable, readConfiguredTable, TableChecks } from "./dashboard-table.jsx";
export { GpsSourceIdentity, GpsTeamList } from "./gps-source.jsx";
export { BottomNav } from "./bottom-nav.jsx";
export { WeeklyLayoutControls } from "./weekly-layout-controls.jsx";
export { SettingsNavigation } from "./settings-navigation.jsx";
export { FitnessRoster } from "./athlete-fitness.jsx";
export { ManageAccountNavigation } from "./manage-account-navigation.jsx";
export { CalendarDefaults } from "./calendar-defaults.jsx";
export { PresetIconChoice } from "./preset-icon-choice.jsx";
export { BuilderRpeReview } from "./builder-rpe-review.jsx";
export { ReferenceTables, ReferenceValues } from "./reference-tables.jsx";
export { ClubLicence } from "./club-licence.jsx";
export { ClubRoles } from "./club-roles.jsx";
export { PersonAccess } from "./person-access.jsx";
export { DashboardOrganizationButton, DashboardOrganizationFilter, DashboardPeriodButton, DashboardPeriodFields, DashboardPageStrip, DashboardTemplateDestination, ExistingClubMetricReview, DashboardTableScroll } from "./dashboard-controls.jsx";
export { ReferenceWorkspace, ReferenceEntry, ReferenceBindingEditor, ReferenceChart } from "./dashboard-references.jsx";
export { TrainingLoadViewSchedules } from "./training-load-view-schedules.jsx";
export { ScopedMessagesPanel, ScopedMessageStart } from "./scoped-messages-panel.jsx";
export { InstallHomeReminder, ProgramPushInvite } from "./program-push-invite.jsx";
export { DataConfigSearch } from "./data-config-search.jsx";
export { ActivityAttendanceControl, ActivityMetricsControls, ActivityMetricChoices, ActivityCalendarNavigation } from "./activity-metrics-controls.jsx";
export { ClubStorageAllocations } from "./club-storage-allocations.jsx";
export { ActivitySwitchCalendar } from "./activity-switch-calendar.jsx";
export { CoachHomeCalendar } from "./coach-home-calendar.jsx";
export { AthleteCalendar } from "./athlete-calendar.jsx";
export { AthleteReportEntry, AthleteTrainingReport, AthleteReportManager, AthleteSystemTemplate } from "./athlete-training-report.jsx";
export { WeatherHydration } from "./weather-hydration.jsx";
export { HomeWeather } from "./home-weather.jsx";

export { GpsCoach } from "./gps-coach.jsx";
export { TemplateSchedule } from "./template-schedule.jsx";
