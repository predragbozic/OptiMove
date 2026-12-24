import { isViewWorkspace } from "./access.js";
import { calendarSettingsContext } from "./calendar-settings-data.js";
import { platformCalendarDefaultsAvailable } from "./calendar-defaults.js";
import { renderCalendarSettingsPanelHtml } from "./calendar-settings-view.js";
import { canManageCoaches } from "./data-sources-data.js";
import { renderDataSourcesPanelHtml } from "./data-sources-view.js";
import { renderAppHealthPanelHtml } from "./app-health-view.js";
import { storageAdminContext } from "./media-storage-admin-data.js";
import { renderManageAccountStorageSection, renderStorageAdminPanelHtml } from "./media-storage-admin-view.js";
import { importSourceEntry, sourceConnectionsAdminContext } from "./source-connections-data.js";
import { rolesContext, rolesUsersAvailable } from "./roles-data.js";
import { assignScopeOptions, renderRolesAssignHtml, renderRolesPanelHtml, renderRolesWhoHtml } from "./roles-view.js";
import { renderSourceConnectionsPanelHtml } from "./source-connections-view.js";
import { renderImage } from "./media.js";
import { renderContentLanguageOptions } from "./account-language.js";

// "1 team", "12 athletes": the count with its noun in the right number.
const countLabel = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;
import { athleteFilterAttrs, matchesListFilter, renderAthleteFilter, sortAthletes } from "./athlete-list-tools.js";
import { isCoachSettings, renderSettingsNavHtml } from "./navigation.js";
import { coachSettingsSections, holdsPermission, permissionTabAllowed } from "./permission-nav.js";
import { renderIconGalleryHtml } from "./icon-gallery.js";
import { renderFilterableSelect } from "./organization-select.js";
import { renderTaxonomyPanelHtml } from "./taxonomy-view.js";
import { renderAthletePositionFormHtml } from "./positions-view.js";
import { viewModuleOpen } from "./view-modules.js";
import { state } from "./state.js";
import { escapeAttr, escapeHtml, programInitials } from "./utils.js";

// Same figure as the sidebar's "Athletes" nav icon, with a plus badge added
// (matching the document+plus "New" icon used for weekly plans) instead of
// a generic stock "add person" icon.
export const ICON_ADD_ATHLETE = `
  <svg viewBox="0 0 24 24" class="rail-icon" aria-hidden="true">
    <path d="M14 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-3A3.5 3.5 0 0 0 4 17.5V19"></path>
    <circle cx="9" cy="7" r="3"></circle>
    <circle cx="18" cy="18" r="4.5" fill="currentColor"></circle>
    <path d="M18 15.8v4.4M15.8 18h4.4" stroke="var(--surface, #fff)" stroke-width="1.4" stroke-linecap="round"></path>
  </svg>
`;
const ICON_PENCIL = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M4 20l1-4.5L15.5 5 19 8.5 8.5 19 4 20z"></path><path d="M13 7l4 4"></path></svg>`;
const ICON_CLOSE = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>`;

// S4: one frame for Settings dialogs. The head stays put while the body scrolls: an eyebrow, the title, an optional
// subtitle and a 44 px close icon.
function renderDialogHead({ eyebrow = "", title, subtitle = "", badge = "", closeAction }) {
  return `
        <div class="builder-modal-head organization-dialog-head">
          <div>${eyebrow ? `<p class="eyebrow">${escapeHtml(eyebrow)}</p>` : ""}<h3>${escapeHtml(title)}</h3>${subtitle && subtitle !== title ? `<p class="muted">${escapeHtml(subtitle)}</p>` : ""}${badge}</div>
          <button class="plain-button icon-button organization-dialog-close" type="button" data-action="${closeAction}" aria-label="Close">${ICON_CLOSE}</button>
        </div>`;
}

// A saving dialog's footer: what went wrong, then Cancel (closes the dialog) and the one primary action. It stays at
// the bottom of the dialog while the fields scroll.
function dialogFormFooter(submitLabel, closeAction) {
  return `
      <div class="organization-form-footer organization-dialog-footer">
        <p class="builder-error" aria-live="polite"></p>
        <button class="plain-button" type="button" data-action="${closeAction}">Cancel</button>
        <button class="plain-button data-sources-primary" type="submit">${escapeHtml(submitLabel)}</button>
      </div>`;
}

const ICON_TRASH = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"></path></svg>`;
const ICON_ARCHIVE = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><rect x="3.5" y="4" width="17" height="4.5" rx="1"></rect><path d="M4.5 8.5v9a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-9"></path><path d="M10 13h4"></path></svg>`;

// Club badge/shield with a small ball at its center, matching the reference
// "SPORT CLUB" ribbon-badge image, plus the same white-on-fill plus badge
// used elsewhere for "add" triggers.
const ICON_ADD_CLUB = `
  <svg viewBox="0 0 24 24" class="rail-icon" aria-hidden="true">
    <path d="M9 3h6v3.2l3 1.4v4.4c0 4-2.8 7-6 8.3-3.2-1.3-6-4.3-6-8.3V7.6l3-1.4V3z"></path>
    <circle cx="12" cy="10.5" r="2"></circle>
    <circle cx="18" cy="18" r="4.5" fill="currentColor"></circle>
    <path d="M18 15.8v4.4M15.8 18h4.4" stroke="var(--surface, #fff)" stroke-width="1.4" stroke-linecap="round"></path>
  </svg>
`;

// Three overlapping figures (team roster), plus the same plus badge.
const ICON_ADD_TEAM = `
  <svg viewBox="0 0 24 24" class="rail-icon" aria-hidden="true">
    <circle cx="4.5" cy="7.5" r="1.8"></circle>
    <path d="M4.5 10.3c-1.6 0-2.9 1.2-2.9 2.7v1.3h5.8v-1.3c0-1.5-1.3-2.7-2.9-2.7z"></path>
    <circle cx="12.5" cy="6" r="2.1"></circle>
    <path d="M12.5 9c-2 0-3.7 1.5-3.7 3.4v2.1h7.4v-2.1c0-1.9-1.7-3.4-3.7-3.4z"></path>
    <circle cx="4.5" cy="7.5" r="1.8" fill="none"></circle>
    <circle cx="18" cy="18" r="4.5" fill="currentColor"></circle>
    <path d="M18 15.8v4.4M15.8 18h4.4" stroke="var(--surface, #fff)" stroke-width="1.4" stroke-linecap="round"></path>
  </svg>
`;

// Person figure combined with two small badges: a plus (add) and a pencil
// (edit) - this section hides both "add user" and "assign role" forms
// behind one trigger, so the icon needs to read as "add and edit".
const ICON_MANAGE_USERS = `
  <svg viewBox="0 0 24 24" class="rail-icon" aria-hidden="true">
    <path d="M11.5 18v-1.2a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3V18"></path>
    <circle cx="7.2" cy="6.8" r="2.6"></circle>
    <circle cx="17.5" cy="7.5" r="3.8" fill="currentColor"></circle>
    <path d="M17.5 5.6v3.8M15.6 7.5h3.8" stroke="var(--surface, #fff)" stroke-width="1.3" stroke-linecap="round"></path>
    <circle cx="17.5" cy="18" r="3.8" fill="currentColor"></circle>
    <path d="M15.7 19.3l3.1-3.1M15.4 19.6l.3-1.6 1-1 1.6-.3-1 1.6z" fill="var(--surface, #fff)" stroke="var(--surface, #fff)" stroke-width="0.4" stroke-linejoin="round"></path>
  </svg>
`;

// U1b: the card beside "Signed in as" says, in plain words, which workspace the
// settings below belong to and in which role, from the active workspace (never role_hint).
const WORKSPACE_ROLE_TEXT = { platform: "Platform administrator", club: "Club administrator", team: "Team coach", private_coach: "Private coach", club_view: "a role holder (view)", team_view: "a role holder (view)" };
export function renderWorkspaceScopeCard(workspace, { scope = "" } = {}) {
  const place = workspace?.type === "platform" ? "All clubs and teams" : workspace?.type === "private_coach" ? "Private coaching" : (workspace?.label || scope || "Workspace");
  const as = WORKSPACE_ROLE_TEXT[workspace?.type] || "";
  return `<div class="organization-scope-card">
          <span>Working in</span>
          <strong>${escapeHtml(place)}</strong>
          ${as ? `<small>as ${escapeHtml(as)}</small>` : ""}
        </div>`;
}

export function renderOrganizationPanelHtml({ currentUser, data, error, role, scope }) {
  const pendingRequests = (data.accessRequests || []).filter((request) => request.status === "requested").length;
  if (state.organization.section === "requests") state.organization.section = "overview";
  // An account that is no longer a platform admin (or a workspace that never
  // showed the tab) must not be left on a section it cannot see.
  if (state.organization.section === "dataSources" && !data.isPlatformAdmin && !canManageCoaches()) state.organization.section = "overview";
  if (state.organization.section === "appHealth" && !data.isPlatformAdmin) state.organization.section = "overview";
  if (state.organization.section === "sourceConnections" && !sourceConnectionsAdminContext()) state.organization.section = "overview";
  if (state.organization.section === "storage" && !storageAdminContext(data)) state.organization.section = "overview";
  if (state.organization.section === "calendar" && !calendarSettingsContext() && !platformCalendarDefaultsAvailable(data)) state.organization.section = "overview";
  if (state.organization.section === "roles" && !rolesContext(data)) state.organization.section = "overview";
  // A coach's Settings is "My team": a section outside its few tabs falls back to Athletes.
  const coach = isCoachSettings();
  if (coach && !coachSettingsSections().includes(state.organization.section)) state.organization.section = "athletes";
  // A section the held permissions do not give (Settings tabs by word) falls back to the first one that stays.
  if (!coach && !permissionTabAllowed(state.organization.section)) state.organization.section = permissionTabAllowed("overview") ? "overview" : "athletes";
  if (state.organization.section === "sourceConnections" && importSourceEntry() && !error) {
    return `<section class="content-section organization-view gps-setup-from-imports">${renderSourceConnectionsPanelHtml()}</section>`;
  }
  const privateCoach = state.currentUser?.activeWorkspace?.type === "private_coach";
  const hero = coach ? `
      <section class="panel organization-hero organization-hero-coach">
        <div>
          <p class="eyebrow">${privateCoach ? "My athletes" : "My team"}</p>
          <h3>${escapeHtml(privateCoach ? "Private coaching" : (state.currentUser?.activeWorkspace?.label || scope || "My team"))}</h3>
          <p class="muted">${escapeHtml(currentUser?.name || currentUser?.email || "")}</p>
        </div>
      </section>` : `
      <section class="panel organization-hero">
        <div>
          <p class="eyebrow">Signed in as</p>
          <h3>${escapeHtml(currentUser?.name || currentUser?.email || "User")}</h3>
          <p class="muted">${escapeHtml(currentUser?.email || "")}</p>
        </div>
        ${renderWorkspaceScopeCard(state.currentUser?.activeWorkspace, { scope })}
        ${pendingRequests ? `
          <button class="organization-request-summary" type="button" data-action="program-library-requests">
            <span>${pendingRequests}</span>
            <strong>${pendingRequests === 1 ? "program request" : "program requests"}</strong>
            <small>Review now</small>
          </button>
        ` : ""}
      </section>`;
  return `
    <section class="content-section organization-view">
      ${hero}
      ${error ? `<p class="builder-error">${escapeHtml(error)}</p>` : ""}
      ${renderSettingsNavHtml(data)}
      <div class="settings-section-content">
      ${state.organization.section === "appHealth" ? renderAppHealthPanelHtml() : state.organization.section === "dataSources" ? renderDataSourcesPanelHtml() : state.organization.section === "sourceConnections" ? renderSourceConnectionsPanelHtml() : state.organization.section === "roles" ? `${renderRolesPanelHtml()}${renderPersonAccessHost(data)}` : state.organization.section === "calendar" ? renderCalendarSettingsPanelHtml() : state.organization.section === "storage" ? renderStorageAdminPanelHtml(data) : state.organization.section === "presets" ? renderTaxonomyPanelHtml(data) : state.organization.section === "icons" ? renderIconGalleryHtml() : state.organization.section === "joinLinks" ? `
        ${renderJoinLinksSection(data)}
      ` : `
        ${renderOrganizationBrowser(data)}
        ${state.organizationEditor.open ? renderOrganizationEditModal(data) : ""}
      `}
      </div>
    </section>
  `;
}

const organizationAddFormConfig = {
  clubs: (data) => (data.canCreateClub ? { icon: ICON_ADD_CLUB, label: "Add club", render: () => renderOrganizationClubForm() } : null),
  teams: (data) => (data.canCreateTeam ? { icon: ICON_ADD_TEAM, label: "Add team", render: () => renderOrganizationTeamForm(data.clubs) } : null),
  athletes: (data) => (data.canCreateAthlete ? { icon: ICON_ADD_ATHLETE, label: "Add athlete", render: () => renderOrganizationAthleteForm(data.clubs, data.teams) } : null),
  // "Give access" follows staff.assign when /me carries permissions; without them it is today's rule.
  users: (data) => (holdsPermission("staff.assign", true) && (data.canCreateUser || (data.users || []).length)
    ? { icon: ICON_MANAGE_USERS, label: data.canCreateUser ? "Add user" : "Give access", render: () => renderOrganizationUserForms(data) }
    : null),
  // A join link's context comes from the account's own CURRENT active
  // workspace (private_coach/club/team) - there is no platform-wide join
  // link (see backend/src/joinLinkContext.js), so a platform (or athlete)
  // workspace never offers this trigger at all, matching the backend, which
  // would reject the create call regardless.
  joinLinks: () => (["private_coach", "club", "team"].includes(state.currentUser?.activeWorkspace?.type)
    ? { icon: ICON_ADD_ATHLETE, label: "Create join link", render: () => renderJoinLinkCreateFormHtml() }
    : null),
};

// S3: a section's add action is a labelled button on its heading's row; the form opens under the heading, in one
// column, with Cancel and the filled primary in its footer.
export function renderOrganizationAddToggle(data) {
  const section = state.organization.section || "overview";
  const config = organizationAddFormConfig[section]?.(data);
  if (!config) return "";
  const isOpen = state.organization.addFormOpen;
  return `<button class="plain-button organization-add-toggle ${isOpen ? "is-open" : "data-sources-primary"}" type="button" data-action="organization-toggle-add-form" aria-expanded="${isOpen}">${config.icon}<span>${escapeHtml(config.label)}</span></button>`;
}

export function renderOrganizationAddForm(data) {
  const section = state.organization.section || "overview";
  const config = organizationAddFormConfig[section]?.(data);
  if (!config || !state.organization.addFormOpen || state.organizationUserManage.roleAssignmentOpen) return "";
  return `<section class="organization-actions organization-add-panel" aria-label="${escapeAttr(config.label)}">${config.render()}</section>`;
}

// The toggle and its open form together (the pieces each section heading places).
export function renderOrganizationActions(data) {
  const toggle = renderOrganizationAddToggle(data);
  if (!toggle) return "";
  return `
    <section class="organization-actions">
      ${toggle}
      ${state.organization.addFormOpen ? organizationAddFormConfig[state.organization.section || "overview"](data).render() : ""}
    </section>
  `;
}

// A form's footer: what went wrong, then Cancel and the form's one primary action.
function organizationFormFooter(submitLabel, disabled = false, { cancel = true } = {}) {
  return `
      <p class="builder-error" aria-live="polite"></p>
      <div class="organization-form-footer">
        ${cancel ? `<button class="plain-button" type="button" data-action="organization-toggle-add-form">Cancel</button>` : ""}
        <button class="plain-button data-sources-primary" type="submit"${disabled ? " disabled" : ""}>${escapeHtml(submitLabel)}</button>
      </div>`;
}

// Users: one panel with a tab per kind of form (a new account, access for an existing user, an athlete's login)
// instead of four floating cards.
function renderOrganizationUserForms(data) {
  const tabs = [
    ...(data.canCreateUser ? [["account", "New account"]] : []),
    ...((data.users || []).length ? [["access", "Give access"], ["athleteLogin", "Athlete login"]] : []),
  ];
  if (!tabs.length) return "";
  const current = tabs.some(([value]) => value === state.organization.userFormTab) ? state.organization.userFormTab : tabs[0][0];
  // Every tab's forms are drawn, the others hidden: switching tabs keeps what was typed in another one.
  const bodyOf = (value) => (value === "account" ? renderOrganizationUserForm(data) : renderOrganizationRoleForms(data, value));
  return `
    <div class="panel organization-user-forms">
      ${tabs.length > 1 ? `<div class="organization-user-form-tabs om-tabs" role="tablist" aria-label="Add or give access">
        ${tabs.map(([value, label]) => `<button class="om-tab ${value === current ? "is-active" : ""}" type="button" role="tab" id="organization-user-form-tab-${value}" aria-controls="organization-user-form-panel-${value}" aria-selected="${value === current}" data-action="organization-user-form-tab" data-user-form-tab="${value}">${label}</button>`).join("")}
      </div>` : ""}
      ${tabs.map(([value]) => `<div id="organization-user-form-panel-${value}" role="${tabs.length > 1 ? "tabpanel" : "group"}" data-user-form-panel="${value}"${tabs.length > 1 ? ` aria-labelledby="organization-user-form-tab-${value}"` : ""}${value === current ? "" : " hidden"}>${bodyOf(value)}</div>`).join("")}
    </div>`;
}

function renderOrganizationUserForm(data) {
  const scopes = assignScopeOptions(data);
  const roles = [
    ["coach", "Independent coach"],
    ["athlete", "No role yet"],
    ...(data.isPlatformAdmin ? [["platform_admin", "Platform admin"]] : []),
  ];
  return `
    <form class="panel organization-form" data-organization-form="user">
      <h3>New account</h3>
      <label class="search-field"><span>Full name</span><input name="fullName" placeholder="Name"></label>
      <label class="search-field"><span>Email</span><input name="email" type="email" required placeholder="example@example.com" autocomplete="off"></label>
      <label class="search-field"><span>Password</span><input name="password" type="password" required placeholder="At least 8 characters" autocomplete="new-password"></label>
      ${scopes.length ? `<label class="search-field"><span>Where</span><select name="accountScope" data-new-account-scope>
        <option value="">No club or team</option>
        ${scopes.map((scope) => `<option value="${escapeAttr(scope.value)}">${escapeHtml(scope.label)}</option>`).join("")}
      </select></label>` : ""}
      <label class="search-field" data-new-account-basic><span>Role</span><select name="roleHint">${roles.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></label>
      <label class="search-field" data-new-account-scoped hidden><span>Role</span><select name="roleId" disabled></select></label>
${organizationFormFooter("Add user")}
    </form>
  `;
}

export function normalizeOrganizationSelection(data) {
  const clubs = data.clubs || [];
  const teams = data.teams || [];
  const selectedClubExists = clubs.some((club) => String(club.id) === String(state.organization.selectedClubId));
  if (state.organization.selectedClubId && !selectedClubExists) state.organization.selectedClubId = "";
  const selectedTeam = teams.find((team) => String(team.id) === String(state.organization.selectedTeamId));
  if (state.organization.selectedTeamId && !selectedTeam) state.organization.selectedTeamId = "";
  if (selectedTeam?.club_id && !state.organization.selectedClubId) state.organization.selectedClubId = selectedTeam.club_id;
}

// bare: the section's own list, whose heading (title and count) is the section's; the card then has no head of its own.
function renderOrganizationSelectableList(title, rows, type, selectedId, options = {}) {
  const filterKey = type === "team" ? `settings-directory-team-${options.clubId || "all"}` : "settings-directory-club";
  const filterRow = (row) => ({ name: [row.name, row.short_name, row.club_name, row.city, row.country].filter(Boolean).join(" ") });
  return `
    <section class="panel organization-list-card organization-directory" data-athlete-filter-scope>
      ${options.bare ? "" : `<div class="organization-list-head"><p class="eyebrow">${escapeHtml(title)}</p><strong>${rows.length}</strong></div>`}
      ${rows.length ? renderAthleteFilter(filterKey, rows.map(filterRow), { noun: `${type}s`, placeholder: "Search by name" }) : ""}
      <div class="organization-list">
        ${rows.length ? rows.map((row) => renderOrganizationSelectableRow(row, type, selectedId, { ...options, filterAttrs: athleteFilterAttrs(filterRow(row), filterKey) })).join("") : `<p class="muted">No ${escapeHtml(type)}s yet.</p>`}
      </div>
    </section>
  `;
}

// D45: only the club archives a team (its admin or a platform admin), the
// right the server's manageableTeamIds already carries; a team's coach gets no
// archive control, and neither does a team of an archived club (the server
// refuses it, as it refuses to restore one).
function canArchiveTeam(data, team) {
  return team.club_active !== false && (data?.manageableTeamIds || []).some((id) => String(id) === String(team.id));
}

function renderOrganizationSelectableRow(row, type, selectedId, { canArchive = null, filterAttrs = "" } = {}) {
  const isSelected = String(row.id) === String(selectedId);
  const isTeam = type === "team";
  // A view workspace (roles R4) only reads: no Edit or Delete that the server would always refuse.
  if (isViewWorkspace()) {
    return `
    <article class="organization-row ${isSelected ? "is-selected" : ""}" ${filterAttrs}>
      <button class="organization-row-main" type="button" data-action="organization-select-${escapeAttr(type)}" data-${escapeAttr(type)}-id="${escapeAttr(row.id)}">
        ${renderOrganizationRowContent(row, type)}
      </button>
    </article>
  `;
  }
  const deleteControl = isTeam
    ? (canArchive?.(row) ? `<button class="plain-button icon-button danger-action" type="button" data-action="organization-delete" data-org-type="team" data-org-id="${escapeAttr(row.id)}" aria-label="Archive team" title="Archive team">${ICON_TRASH}</button>` : "")
    : `<button class="plain-button icon-button danger-action" type="button" data-action="organization-delete" data-org-type="${escapeAttr(type)}" data-org-id="${escapeAttr(row.id)}" aria-label="Delete" title="Delete">${ICON_TRASH}</button>`;
  return `
    <article class="organization-row ${isSelected ? "is-selected" : ""}" ${filterAttrs}>
      <button class="organization-row-main" type="button" data-action="organization-select-${escapeAttr(type)}" data-${escapeAttr(type)}-id="${escapeAttr(row.id)}">
        ${renderOrganizationRowContent(row, type)}
      </button>
      <span class="organization-row-actions"><button class="plain-button icon-button" type="button" data-action="organization-edit" data-org-type="${escapeAttr(type)}" data-org-id="${escapeAttr(row.id)}" aria-label="Edit" title="Edit">${ICON_PENCIL}</button>${deleteControl}</span>
    </article>
  `;
}

// True when the athlete has a currently ACTIVE membership matching the given
// filters. An athlete can hold several active club/team memberships at
// once, so this is always an existence check over the memberships array
// returned by the backend (never the legacy single club_id/team_id).
function hasActiveMembership(athlete, { clubId, teamId } = {}) {
  return (athlete.memberships || []).some((m) => (
    m.status === "active"
    && (clubId === undefined || String(m.clubId) === String(clubId))
    && (teamId === undefined || String(m.teamId) === String(teamId))
  ));
}

function archivedMembershipsFor(athletes, { clubId, teamId } = {}) {
  return athletes.filter((athlete) => (athlete.memberships || []).some((m) => (
    m.status === "archived"
    && (clubId === undefined || String(m.clubId) === String(clubId))
    && (teamId === undefined || String(m.teamId) === String(teamId))
  )));
}

// A Settings section's heading (S2): its title, its count and its actions on one row.
function renderSectionHead(title, count, actions = "", eyebrow = "") {
  return `
      <div class="organization-browser-head">
        <div>
          ${eyebrow ? `<p class="eyebrow">${escapeHtml(eyebrow)}</p>` : ""}
          <h2 class="organization-section-title">${escapeHtml(title)}</h2>
          <p class="muted">${escapeHtml(count)}</p>
        </div>
        ${actions.trim() ? `<div class="organization-browser-actions">${actions}</div>` : ""}
      </div>`;
}

// Roles R4-4 (docs/ai/roles-r4-4-screens-contract.md 5.1): the empty host of the Club licence island, for a platform
// administrator on a chosen club. club-licence-actions.js mounts the island after the paint; the server decides again.
// Access in this club uses the same club-scoped island and server checks as before.
function renderPersonAccessHost(data) {
  const ctx = rolesContext(data);
  if (!ctx || !(ctx.platform || holdsPermission("staff.assign", true))) return "";
  const clubs = data.clubs || [];
  const platformPicker = !ctx.clubId && ctx.platform && state.organization.section === "roles";
  const clubId = ctx.clubId || (platformPicker ? state.organization.personAccessClubId : "");
  const club = clubs.find((c) => String(c.id) === String(clubId));
  const picker = platformPicker && clubs.length ? `
    <section class="panel settings-club-access-picker" aria-label="Club access">
      <label>Club for individual access
        <select data-person-access-club-picker>
          <option value="">Choose a club</option>
          ${clubs.map((c) => `<option value="${escapeAttr(c.id)}"${String(c.id) === clubId ? " selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}
        </select>
      </label>
      <button class="plain-button" type="button" data-action="organization-role-access-club">Open club access</button>
    </section>` : "";
  const target = state.organization.personAccessTarget;
  const userId = target && target.clubId === clubId ? target.userId : "";
  const host = ctx.clubId || club ? `<div class="person-access-host" data-person-access-host data-club-id="${escapeAttr(clubId)}" data-club-name="${escapeAttr(club?.name || "")}"${userId ? ` data-user-id="${escapeAttr(userId)}"` : ""}></div>` : "";
  return picker + host;
}

function renderClubLicenceHost(club) {
  return `<div class="club-licence-host" data-club-licence-host data-club-id="${escapeAttr(club.id)}" data-club-name="${escapeAttr(club.name || "")}"></div>`;
}

export function renderOrganizationBrowser(data) {
  const clubs = data.clubs || [];
  const teams = data.teams || [];
  const isPlatformAdmin = Boolean(data.isPlatformAdmin);
  // Every athlete row the backend allowed this viewer to see at all - this
  // INCLUDES archived-only rows (returned purely so Show archived/Restore
  // have something to work with). Team/club archived lists and the two
  // "archived because of me" lists below must all be computed from this,
  // never from the active-only list - otherwise an athlete whose only tie
  // to a specific team/club is archived would vanish from that team/club's
  // "Show archived" the moment it stopped being active.
  const allReturnedAthletes = sortAthletes(data.athletes || []);
  // is_active alone is the PROFILE flag - it says nothing about whether this
  // viewer's own tie to the athlete is still active. has_active_access is
  // the flag computed server-side for that decision. Only THIS list may
  // feed the active roster, the team/club "currently on this roster" rows,
  // Access control, and Invite - never allReturnedAthletes directly.
  const activeAthletes = allReturnedAthletes.filter((athlete) => athlete.is_active !== false && athlete.has_active_access);
  const myArchivedCoachRelationships = allReturnedAthletes.filter((athlete) => athlete.has_my_archived_coach_relationship);
  const archivedProfiles = isPlatformAdmin ? allReturnedAthletes.filter((athlete) => athlete.is_active === false) : [];
  const section = state.organization.section || "overview";
  const selectedClub = clubs.find((club) => String(club.id) === String(state.organization.selectedClubId));
  const selectedTeam = teams.find((team) => String(team.id) === String(state.organization.selectedTeamId));
  const visibleTeams = state.organization.selectedClubId
    ? teams.filter((team) => String(team.club_id) === String(state.organization.selectedClubId))
    : teams;
  const teamDirectoryClubId = (selectedTeam ? state.organization.teamDirectoryClubId : undefined) ?? state.organization.selectedClubId;
  const teamDirectoryRows = teamDirectoryClubId ? teams.filter((team) => String(team.club_id) === String(teamDirectoryClubId)) : teams;
  const visibleAthletes = state.organization.selectedTeamId
    ? activeAthletes.filter((athlete) => hasActiveMembership(athlete, { teamId: state.organization.selectedTeamId }))
    : state.organization.selectedClubId
      ? activeAthletes.filter((athlete) => hasActiveMembership(athlete, { clubId: state.organization.selectedClubId }))
      : activeAthletes;
  // S2 (the Settings plan): one section, one list. Each section draws its own list under one heading with its count;
  // Overview is the summary that links to them. A selected club or team still opens its detail (its teams, its roster).
  const coach = isCoachSettings();
  // A view workspace (roles R4): athletes open only with the Athletes VIEW step (V-2, athletes.view), so without it a
  // chosen club or team shows no roster here (the server sends none; "No athletes" would be untrue). With it the
  // roster is the read-only list (renderViewAthleteListHtml): no add, edit, archive, invite, login or access control.
  const viewOnly = isViewWorkspace();
  const viewAthletes = viewOnly && viewModuleOpen("athletes");
  const showAll = state.organization.selectedClubId || state.organization.selectedTeamId ? `<button class="text-action" type="button" data-action="organization-clear-selection">Show all</button>` : "";
  const sectionLink = (target, label, clubOnly = false) => permissionTabAllowed(target)
    ? `<button class="plain-button" type="button" data-action="organization-section" data-section="${target}"${clubOnly ? ' data-directory-scope="club"' : ""}>${label}</button>`
    : "";
  const addToggle = renderOrganizationAddToggle(data);
  const addForm = renderOrganizationAddForm(data);
  const head = (title, count, actions = "", eyebrow = "") => `${renderSectionHead(title, count, `${actions}${addToggle}`, eyebrow)}${addForm}`;
  const athletesBlock = () => (viewOnly
    ? renderViewAthleteListHtml(visibleAthletes)
    : selectedTeam
    ? renderTeamAthleteTable(selectedTeam, visibleAthletes, allReturnedAthletes, isPlatformAdmin)
    : selectedClub
      ? renderClubAthleteList(selectedClub, visibleAthletes, allReturnedAthletes, isPlatformAdmin)
      : renderOrganizationList("Athletes", visibleAthletes, "athlete", { isPlatformAdmin, bare: true }));
  const activeUserCount = (data.users || []).filter((row) => row.loginActive !== false).length;
  let body;
  if (section === "overview" && !coach) {
    const tiles = [
      ["users", "user", activeUserCount],
      ["clubs", "club", clubs.length],
      ["teams", "team", teams.length],
      ["athletes", "athlete", activeAthletes.length],
    ].filter(([value]) => permissionTabAllowed(value));
    body = `${head("All accessible organization", `${countLabel(clubs.length, "club")} - ${countLabel(teams.length, "team")} - ${countLabel(activeAthletes.length, "athlete")}`, "", "Organization browser")}
      <nav class="organization-section-summary" aria-label="Organization summary">
        ${tiles.map(([value, noun, count]) => `<button class="organization-section-summary-tile" type="button" data-action="organization-section" data-section="${value}" data-directory-scope="all" aria-label="${escapeAttr(countLabel(count, noun))}"><strong>${count}</strong><span>${escapeHtml(countLabel(count, noun).replace(/^\d+ /, "").replace(/^./, (c) => c.toUpperCase()))}</span></button>`).join("")}
      </nav>`;
  } else if (section === "users") {
    const assignments = renderRolesWhoHtml(data);
    const showAssignments = Boolean(assignments) && state.organization.usersView === "assignments";
    const views = assignments ? `<nav class="organization-users-views" aria-label="Users views">
      <button class="plain-button" type="button" data-action="organization-users-view" data-view="people" aria-pressed="${!showAssignments}">User directory</button>
      <button class="plain-button" type="button" data-action="organization-users-view" data-view="assignments" aria-pressed="${showAssignments}">Role assignments</button>
    </nav>` : "";
    body = `${head("Users", countLabel(activeUserCount, "active user"))}
      ${views}
      <section class="organization-lists organization-lists-browser organization-users-view"${showAssignments ? " hidden" : ""}>${renderOrganizationUsersSection(data, { bare: true })}</section>
      ${assignments ? `<div class="organization-users-view"${showAssignments ? "" : " hidden"}>
        ${rolesContext(data) && permissionTabAllowed("roles") ? `<button class="plain-button" type="button" data-action="organization-section" data-section="roles">Manage role permissions in Roles</button>` : ""}
        ${assignments}
      </div>` : ""}`;
  } else if (section === "clubs") {
    body = `${head(selectedTeam?.name || selectedClub?.name || "Clubs", selectedTeam ? `${countLabel(visibleAthletes.length, "athlete")} in team` : selectedClub ? `${countLabel(visibleTeams.length, "team")} - ${countLabel(visibleAthletes.length, "athlete")}` : countLabel(clubs.length, "club"), `${showAll}${selectedClub ? sectionLink("teams", "View teams", true) : ""}`)}
      <section class="organization-lists organization-lists-browser">
        ${renderOrganizationSelectableList("Clubs", clubs, "club", state.organization.selectedClubId, { bare: true })}
        ${selectedClub && !selectedTeam && isPlatformAdmin ? renderClubLicenceHost(selectedClub) : ""}
        ${selectedClub ? renderOrganizationSelectableList(`Teams - ${selectedClub.name}`, visibleTeams, "team", state.organization.selectedTeamId, { clubId: selectedClub.id, canArchive: (team) => canArchiveTeam(data, team) }) : ""}
        ${selectedClub && (!viewOnly || viewAthletes) ? athletesBlock() : ""}
      </section>`;
  } else if (section === "teams") {
    const archived = archivedTeamsOffered(data, isPlatformAdmin) ? `<button class="plain-button compact-button" type="button" data-action="organization-toggle-archived-teams">${state.organization.showArchivedTeams ? "Hide archived" : `Show archived (${data.archivedTeams.length})`}</button>` : "";
    body = `${head(selectedTeam?.name || (selectedClub ? `Teams - ${selectedClub.name}` : "Teams"), selectedTeam ? `${countLabel(visibleAthletes.length, "athlete")} in team` : countLabel(visibleTeams.length, "team"), `${archived}${showAll}${selectedClub ? sectionLink("clubs", "Back to club", true) : ""}${selectedTeam ? sectionLink("athletes", viewOnly ? "View athletes" : "Edit roster") : ""}`)}
      <section class="organization-lists organization-lists-browser">
        ${renderOrganizationSelectableList(teamDirectoryClubId && selectedClub ? `Teams - ${selectedClub.name}` : "Teams", teamDirectoryRows, "team", state.organization.selectedTeamId, { clubId: teamDirectoryClubId, canArchive: (team) => canArchiveTeam(data, team), bare: !selectedTeam })}
        ${selectedTeam && (!viewOnly || viewAthletes) ? athletesBlock() : ""}
      </section>`;
  } else {
    // Athletes (the coach's only list): the whole list, or the selected club's or team's roster.
    const access = section === "athletes" && visibleAthletes.length && !viewOnly ? `<button class="plain-button compact-button" type="button" data-action="organization-toggle-athlete-access">Access control</button>` : "";
    const archived = section === "athletes" && !selectedClub && !selectedTeam && !viewOnly ? `<button class="plain-button compact-button" type="button" data-action="organization-toggle-archived-athletes">${state.organization.showArchivedAthletes ? "Hide archived" : `Show archived (${myArchivedCoachRelationships.length + archivedProfiles.length})`}</button>` : "";
    body = `${head(coach ? "Athletes" : selectedTeam ? `Athletes - ${selectedTeam.name}` : selectedClub ? `Athletes - ${selectedClub.name}` : "Athletes", coach ? countLabel(visibleAthletes.length, "athlete") : selectedTeam ? `${countLabel(visibleAthletes.length, "athlete")} in team` : selectedClub ? `${countLabel(visibleTeams.length, "team")} - ${countLabel(visibleAthletes.length, "athlete")}` : countLabel(activeAthletes.length, "athlete"), `${access}${archived}${coach ? "" : `${showAll}${selectedTeam ? sectionLink("teams", "Back to team") : ""}`}`)}
      ${section === "athletes" && !viewOnly && ["team","club","platform"].includes(state.currentUser?.activeWorkspace?.type)
        ? '<div data-fitness-host></div>' : ""}
      <section class="organization-lists organization-lists-browser">${athletesBlock()}</section>`;
  }
  return `
    <section class="organization-browser">
      ${body}
      ${section === "teams" && state.organization.showArchivedTeams && archivedTeamsOffered(data, isPlatformAdmin) ? renderArchivedTeamsList(data.archivedTeams) : ""}
      ${section === "athletes" && !selectedClub && !selectedTeam && state.organization.showArchivedAthletes ? renderArchivedAthletesList(myArchivedCoachRelationships, archivedProfiles, isPlatformAdmin) : ""}
      ${section === "athletes" && state.organization.accessOpen ? renderAthleteAccessModal(visibleAthletes, selectedTeam?.name || selectedClub?.name || state.currentUser?.activeWorkspace?.label || "Current workspace") : ""}
      ${state.organizationInvite.open ? renderAthleteInviteModal(activeAthletes) : ""}
      ${state.organizationUserManage.open ? renderManageAccountModal(data) : ""}
      ${state.athleteAccountManage.open ? renderAthleteAccountModal(data) : ""}
    </section>
  `;
}

// Two clearly separate reasons an athlete can show up here - ending YOUR
// private-coach relationship (restorable by you) is a completely different
// action from archiving the whole sporting profile (platform admin only;
// login, sessions, and every individual relationship are left untouched).
// Never merged into one ambiguous "archived" row.
function renderArchivedAthletesList(myArchivedCoachRelationships, archivedProfiles, isPlatformAdmin) {
  return `
    <section class="panel organization-list-card organization-archived-athletes" data-athlete-filter-scope>
      <div class="organization-list-head"><p class="eyebrow">Archived from my athletes</p><strong>${myArchivedCoachRelationships.length}</strong></div>
      ${renderAthleteFilter("settings-archived-private", myArchivedCoachRelationships)}
      <div class="organization-list">
        ${myArchivedCoachRelationships.length ? myArchivedCoachRelationships.map(renderArchivedCoachRelationshipRow).join("") : `<p class="muted">No archived private-coach relationships.</p>`}
      </div>
    </section>
    ${isPlatformAdmin ? `
    <section class="panel organization-list-card organization-archived-athletes" data-athlete-filter-scope>
      <div class="organization-list-head"><p class="eyebrow">Archived sporting profiles (platform admin)</p><strong>${archivedProfiles.length}</strong></div>
      ${renderAthleteFilter("settings-archived-profiles", archivedProfiles)}
      <div class="organization-list">
        ${archivedProfiles.length ? archivedProfiles.map(renderArchivedProfileRow).join("") : `<p class="muted">No archived profiles.</p>`}
      </div>
    </section>` : ""}
  `;
}

// D44: the archived teams the server lists (only to whoever may restore
// them: a platform admin, a club's admin). Restoring brings the team back,
// never its athletes' memberships; a team of an archived club waits for its
// club.
function renderArchivedTeamsList(teams) {
  return `
    <section class="panel organization-list-card organization-archived-teams">
      <div class="organization-list-head"><p class="eyebrow">Archived teams</p><strong>${teams.length}</strong></div>
      <p class="muted organization-archived-teams-note">A restored team comes back without athletes; their history stays. Add this season's athletes after restoring.</p>
      <div class="organization-list">
        ${teams.length ? teams.map(renderArchivedTeamRow).join("") : `<p class="muted">No archived teams.</p>`}
      </div>
    </section>
  `;
}

// D44: the archived teams are a club manager's list. The server sends them to a
// platform admin and a club's admin, narrowed to the workspace, so only the
// platform and a club workspace offer them (a team workspace's empty list is no
// "Show archived (0)").
function archivedTeamsOffered(data, isPlatformAdmin) {
  return Array.isArray(data.archivedTeams) && Boolean(isPlatformAdmin || data.canCreateTeam)
    && ["platform", "club"].includes(state.currentUser?.activeWorkspace?.type);
}

function renderArchivedTeamRow(team) {
  const title = team.name || "Untitled team";
  // The server restores a team only into an active club: none for a team without one.
  const restorable = Boolean(team.club_id) && team.club_active !== false;
  const note = !team.club_id ? "No club" : team.club_active === false ? " - the club is archived" : "";
  return `
    <article class="organization-row is-archived">
      <span class="organization-avatar" aria-hidden="true">${escapeHtml(programInitials(title))}</span>
      <span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(team.club_id ? team.club_name || "" : "")}${note}</small></span>
      <span class="organization-row-actions">
        ${restorable ? `<button class="plain-button compact-button" type="button" data-action="organization-restore-team" data-team-id="${escapeAttr(team.id)}" aria-label="Restore ${escapeAttr(title)}">Restore</button>` : ""}
      </span>
    </article>
  `;
}

function renderArchivedCoachRelationshipRow(row) {
  const title = row.name || row.full_name || row.display_name || row.athlete_id || "Untitled";
  return `
    <article class="organization-row is-archived" ${athleteFilterAttrs(row, "settings-archived-private")}>
      <span class="organization-avatar" aria-hidden="true">${escapeHtml(programInitials(title))}</span>
      <span><strong>${escapeHtml(title)}</strong><small>Archived from your athletes - login and history are kept</small></span>
      <span class="organization-row-actions">
        <button class="plain-button compact-button" type="button" data-action="organization-restore-coach-relationship" data-athlete-id="${escapeAttr(row.id)}">Restore</button>
      </span>
    </article>
  `;
}

function renderArchivedProfileRow(row) {
  const title = row.name || row.full_name || row.display_name || row.athlete_id || "Untitled";
  return `
    <article class="organization-row is-archived" ${athleteFilterAttrs(row, "settings-archived-profiles")}>
      <span class="organization-avatar" aria-hidden="true">${escapeHtml(programInitials(title))}</span>
      <span><strong>${escapeHtml(title)}</strong><small>Whole sporting profile archived - login and relationships are untouched</small></span>
      <span class="organization-row-actions">
        <button class="plain-button compact-button" type="button" data-action="organization-restore-profile" data-athlete-id="${escapeAttr(row.id)}">Restore profile</button>
      </span>
    </article>
  `;
}

const accessControlGroups = [
  {
    id: "program",
    title: "Program access",
    icon: "PL",
    note: "Choose which program libraries these athletes can browse.",
    actions: [
      ["Coach library", "canViewCoachLibrary", "can_view_coach_library", true],
      ["Team library", "canViewTeamLibrary", "can_view_team_library", false],
      ["Club library", "canViewClubLibrary", "can_view_club_library", false],
      ["OptiMove", "canViewOptimoveLibrary", "can_view_optimove_library", false],
      ["Marketplace", "canViewMarketplace", "can_view_marketplace", false],
      ["Free programs only", "freeOnly", "free_only", true],
      ["Require approval", "requireApproval", "require_approval", true],
    ],
  },
  {
    id: "coach",
    title: "Coach visibility",
    icon: "CO",
    note: "Control which coach profiles can be discovered or contacted.",
    actions: [
      ["Own coach profile", "canViewCoachProfiles", "can_view_coach_profiles", true],
      ["Club coaches", "canViewClubCoachProfiles", "can_view_club_coach_profiles", false],
      ["Public coaches", "canViewPublicCoachProfiles", "can_view_public_coach_profiles", false],
      ["Contact visible coaches", "canContactVisibleCoaches", "can_contact_visible_coaches", false],
    ],
  },
  {
    id: "exercise",
    title: "Exercise access",
    icon: "EX",
    note: "Set exercise browsing outside assigned plans.",
    actions: [
      ["Assigned exercises", "canViewAssignedExercises", "can_view_assigned_exercises", true],
      ["Coach exercise library", "canViewCoachExerciseLibrary", "can_view_coach_exercise_library", false],
      ["Team exercise library", "canViewTeamExerciseLibrary", "can_view_team_exercise_library", false],
      ["Club exercise library", "canViewClubExerciseLibrary", "can_view_club_exercise_library", false],
      ["OptiMove exercise library", "canViewOptimoveExerciseLibrary", "can_view_optimove_exercise_library", false],
      ["Selected exercise groups", "canViewExerciseGroups", "can_view_exercise_groups", false],
    ],
  },
];

function renderAthleteAccessModal(athletes, scope) {
  const ids = athletes.map((athlete) => athlete.id).filter(Boolean).join(",");
  if (!athletes.length) return "";
  return `
    <div class="athlete-access-modal-overlay" role="presentation">
      <button class="athlete-access-modal-backdrop" type="button" data-action="organization-toggle-athlete-access" aria-label="Close access control"></button>
      <section class="panel athlete-access-modal" role="dialog" aria-modal="true" aria-label="Athlete access control">
        <div class="athlete-access-modal-head">
          <div>
            <p class="eyebrow">Athlete access</p>
            <h3>Access control</h3>
              <p class="muted">Applies to all ${athletes.length} athletes in ${escapeHtml(scope)}. Search filters do not limit this change.</p>
          </div>
          <button class="icon-button" type="button" data-action="organization-toggle-athlete-access" aria-label="Close">X</button>
        </div>
        <div class="athlete-access-count-strip">
          ${renderAthleteAccessClosedSummary(athletes)}
        </div>
        ${state.organization.accessMessage ? `<p class="builder-success">${escapeHtml(state.organization.accessMessage)}</p>` : ""}
        ${state.organization.accessError ? `<p class="builder-error">${escapeHtml(state.organization.accessError)}</p>` : ""}
        <form class="athlete-access-modal-form" data-organization-access-form data-athlete-ids="${escapeAttr(ids)}">
          <div class="athlete-access-control-grid">
            ${accessControlGroups.map((group) => renderAccessControlGroup(athletes, group)).join("")}
          </div>
          <div class="athlete-access-modal-actions">
            <button class="plain-button" type="button" data-action="organization-toggle-athlete-access">Cancel</button>
            <button class="primary-button" type="submit">Save access changes</button>
          </div>
        </form>
        <div class="athlete-access-summary-list">
          ${athletes.map(renderAthleteAccessSummaryRow).join("")}
        </div>
      </section>
    </div>
  `;
}

function renderAccessControlGroup(athletes, { id, title, icon, note, actions }) {
  const checkedCount = accessGroupCheckedCount(athletes, actions);
  const allChecked = actions.length > 0 && checkedCount === actions.length;
  const mixedChecked = checkedCount > 0 && !allChecked;
  return `
    <article class="athlete-access-control-card">
      <div class="athlete-access-control-card-head">
        <span>${escapeHtml(icon)}</span>
        <div>
          <strong>${escapeHtml(title)}</strong>
          <p>${escapeHtml(note)}</p>
        </div>
      </div>
      <div class="athlete-access-control-bulk">
        <button class="checkbox-toggle-all ${allChecked ? "is-checked" : ""} ${mixedChecked ? "is-mixed" : ""}" type="button" data-action="organization-access-group-set" data-access-group="${escapeAttr(id)}" data-access-checked="${allChecked ? "false" : "true"}" aria-pressed="${allChecked ? "true" : "false"}" aria-label="${escapeAttr(allChecked ? `Uncheck all ${title}` : `Check all ${title}`)}">
          <span aria-hidden="true">${allChecked ? "&#10003;" : mixedChecked ? "&minus;" : ""}</span>
        </button>
      </div>
      <div class="athlete-access-control-actions">
        ${actions.map(([label, patchKey, rowKey, defaultValue]) => renderAccessToggleRow(athletes, id, label, patchKey, rowKey, defaultValue)).join("")}
      </div>
    </article>
  `;
}

function accessGroupCheckedCount(athletes, actions) {
  if (!athletes.length || !actions.length) return 0;
  return actions.filter(([, , rowKey, defaultValue]) => athletes.every((athlete) => readAthleteAccess(athlete, rowKey, defaultValue))).length;
}

function renderAccessToggleRow(athletes, groupId, label, patchKey, rowKey, defaultValue = false) {
  const enabled = athletes.filter((athlete) => readAthleteAccess(athlete, rowKey, defaultValue)).length;
  const checked = enabled === athletes.length;
  const stateText = enabled === athletes.length ? "All on" : enabled === 0 ? "Off" : `${enabled}/${athletes.length}`;
  return `
    <label class="athlete-access-toggle-row">
      <input type="checkbox" data-athlete-access-key="${escapeAttr(patchKey)}" data-athlete-access-group="${escapeAttr(groupId)}" ${checked ? "checked" : ""}>
      <span>
        <strong>${escapeHtml(label)}</strong>
        <small>${escapeHtml(stateText)}</small>
      </span>
    </label>
  `;
}

function readAthleteAccess(athlete, rowKey, defaultValue = false) {
  if (Object.prototype.hasOwnProperty.call(athlete, rowKey)) {
    return defaultValue === true ? athlete[rowKey] !== false : athlete[rowKey] === true;
  }
  return defaultValue === true;
}

function renderAthleteAccessClosedSummary(athletes) {
  const withMarketplace = athletes.filter((athlete) => athlete.can_view_marketplace === true).length;
  const withTeamLibrary = athletes.filter((athlete) => athlete.can_view_team_library === true).length;
  const withPublicCoaches = athletes.filter((athlete) => athlete.can_view_public_coach_profiles === true).length;
  const withCoachExercises = athletes.filter((athlete) => athlete.can_view_coach_exercise_library === true).length;
  return `
    <div class="athlete-access-closed-summary">
      <span><strong>${athletes.length}</strong> athletes in view</span>
      <span><strong>${withTeamLibrary}</strong> team programs</span>
      <span><strong>${withMarketplace}</strong> marketplace</span>
      <span><strong>${withPublicCoaches}</strong> public coaches</span>
      <span><strong>${withCoachExercises}</strong> coach exercises</span>
    </div>
  `;
}

function renderAthleteAccessSummaryRow(athlete) {
  const enabled = [
    athlete.can_view_coach_library !== false ? "Coach programs" : "",
    athlete.can_view_team_library === true ? "Team programs" : "",
    athlete.can_view_club_library === true ? "Club programs" : "",
    athlete.can_view_optimove_library === true ? "OptiMove" : "",
    athlete.can_view_marketplace === true ? "Marketplace" : "",
    athlete.can_view_coach_profiles !== false ? "Coach profiles" : "",
    athlete.can_view_public_coach_profiles === true ? "Public coaches" : "",
    athlete.can_view_coach_exercise_library === true ? "Coach exercises" : "",
    athlete.can_view_team_exercise_library === true ? "Team exercises" : "",
  ].filter(Boolean);
  return `
    <article class="athlete-access-summary-row">
      <div>
        <strong>${escapeHtml(athlete.name || "Athlete")}</strong>
        <span>${escapeHtml(athlete.athlete_id || athlete.source_external_id || "")}</span>
      </div>
      <p>${enabled.length ? enabled.map((label) => `<span>${escapeHtml(label)}</span>`).join("") : `<span>No browsing access</span>`}</p>
      <button class="plain-button icon-button" type="button" data-action="organization-edit" data-org-type="athlete" data-org-id="${escapeAttr(athlete.id)}" aria-label="Edit" title="Edit">${ICON_PENCIL}</button>
    </article>
  `;
}

function renderProgramAccessHelp() {
  return `
    <section class="panel organization-list-card organization-access-help">
      <div class="organization-list-head">
        <div><p class="eyebrow">How approval works</p><h3>Who should approve?</h3></div>
      </div>
      <p class="muted">A program request is approved by the coach, team coach, club admin, or platform admin who can manage that athlete. After approval, the athlete can open and use the program from their Program Library.</p>
    </section>
  `;
}

export function renderProgramAccessRequests(rows, { compact = false } = {}) {
  const statusFilter = state.organization.requestStatus || "all";
  const athleteFilter = state.organization.requestAthleteId || "all";
  const athleteRows = rows.filter((row) => programAccessAthleteMatches(row, athleteFilter));
  const visibleRows = athleteRows.filter((row) => programAccessFilterMatches(row, statusFilter));
  const pendingVisibleRows = visibleRows.filter((row) => row.status === "requested");
  const pendingRows = rows.filter((row) => row.status === "requested");
  return `
    <section class="panel organization-list-card organization-access-requests ${compact ? "is-compact" : ""}">
      <div class="organization-list-head">
        <div><p class="eyebrow">Program access inbox</p><h3>Requests and access</h3><p class="muted">Approve requested programs and review recent access decisions.</p></div>
        <strong>${pendingRows.length} pending</strong>
      </div>
      ${renderProgramAccessFilters(statusFilter, {
        all: athleteRows.length,
        requested: athleteRows.filter((row) => row.status === "requested").length,
        approved: athleteRows.filter((row) => row.status === "accessed").length,
        used: athleteRows.filter((row) => row.status === "used" || row.status === "completed").length,
        rejected: athleteRows.filter((row) => row.status === "rejected").length,
      })}
      ${state.organization.requestMessage ? `<p class="builder-success">${escapeHtml(state.organization.requestMessage)}</p>` : ""}
      ${state.organization.requestError ? `<p class="builder-error">${escapeHtml(state.organization.requestError)}</p>` : ""}
      ${renderProgramAccessActiveAthleteFilter(rows, athleteFilter)}
      ${pendingVisibleRows.length ? renderProgramAccessBulkActions(pendingVisibleRows) : ""}
      <div class="organization-list">
        ${visibleRows.length ? visibleRows.map(renderProgramAccessRequestRow).join("") : `<p class="muted">${rows.length ? "No requests match this filter." : "No program access activity yet."}</p>`}
      </div>
    </section>
  `;
}

function renderProgramAccessActiveAthleteFilter(rows, activeAthleteId) {
  if (!activeAthleteId || activeAthleteId === "all") return "";
  const activeRow = rows.find((row) => String(row.athlete_id || row.user_id || "") === String(activeAthleteId));
  const label = activeRow?.athlete_name || "Selected athlete";
  return `
    <div class="organization-request-active-filter">
      <span>Showing ${escapeHtml(label)}</span>
      <button class="text-action" type="button" data-action="organization-request-athlete-filter" data-request-athlete-id="all">Clear</button>
    </div>
  `;
}

function renderProgramAccessBulkActions(pendingRows) {
  const ids = pendingRows.map((row) => row.id).filter(Boolean).join(",");
  const count = pendingRows.length;
  return `
    <div class="organization-request-bulk-actions">
      <span>${count} ${count === 1 ? "visible request" : "visible requests"}</span>
      <button class="plain-button compact-button" type="button" data-action="organization-access-bulk" data-access-action="approve" data-access-ids="${escapeAttr(ids)}">Approve all shown</button>
      <button class="plain-button compact-button danger-button" type="button" data-action="organization-access-bulk" data-access-action="reject" data-access-ids="${escapeAttr(ids)}">Reject all shown</button>
    </div>
  `;
}

function renderProgramAccessFilters(activeFilter, counts) {
  const filters = [
    ["all", "All", counts.all],
    ["requested", "Pending", counts.requested],
    ["approved", "Approved", counts.approved],
    ["used", "Used", counts.used],
    ["rejected", "Rejected", counts.rejected],
  ];
  return `
    <div class="organization-request-filters" role="group" aria-label="Program access filters">
      ${filters.map(([value, label, count]) => `
        <button class="${value === activeFilter ? "is-active" : ""}" type="button" data-action="organization-request-filter" data-request-status="${escapeAttr(value)}">
          <span>${escapeHtml(label)}</span>
          <strong>${count}</strong>
        </button>
      `).join("")}
    </div>
  `;
}

function programAccessAthleteMatches(row, athleteId) {
  if (!athleteId || athleteId === "all") return true;
  return String(row.athlete_id || row.user_id || "") === String(athleteId);
}

function programAccessFilterMatches(row, filter) {
  const status = row.status || "";
  if (filter === "requested") return status === "requested";
  if (filter === "approved") return status === "accessed";
  if (filter === "used") return status === "used" || status === "completed";
  if (filter === "rejected") return status === "rejected";
  return true;
}

function programAccessStatusLabel(status) {
  return {
    requested: "Requested",
    accessed: "Approved",
    used: "Used",
    completed: "Completed",
    rejected: "Rejected",
  }[status] || "Access";
}

function renderProgramAccessRequestRow(row) {
  const image = row.athlete_image_url || "";
  const date = row.created_at ? new Date(row.created_at).toLocaleDateString("en-GB") : "";
  const updated = row.updated_at ? new Date(row.updated_at).toLocaleDateString("en-GB") : "";
  const status = row.status || "";
  const isPending = status === "requested";
  return `
    <article class="organization-row organization-request-row is-${escapeAttr(status)}">
      <button class="organization-table-athlete organization-request-athlete organization-request-athlete-button" type="button" data-action="organization-request-athlete-filter" data-request-athlete-id="${escapeAttr(row.athlete_id || row.user_id || "")}">
        ${image ? renderImage(image, "organization-avatar") : `<span class="organization-avatar" aria-hidden="true">${escapeHtml(programInitials(row.athlete_name || "Athlete"))}</span>`}
        <span>
          <strong>${escapeHtml(row.athlete_name || "Athlete")}</strong>
          <small>${escapeHtml([row.athlete_code ? `ID ${row.athlete_code}` : "", date].filter(Boolean).join(" - "))}</small>
        </span>
      </button>
      <span class="organization-request-program">
        <small>${escapeHtml(programAccessStatusLabel(status))}${updated && updated !== date ? ` - ${escapeHtml(updated)}` : ""}</small>
        <strong>${escapeHtml(row.program_name || "Program")}</strong>
        <em>${escapeHtml(row.library_category || "General")}</em>
      </span>
      <span class="organization-row-actions">
        <span class="program-access-badge is-${escapeAttr(status)}">${escapeHtml(programAccessStatusLabel(status))}</span>
        ${isPending ? `
          <button class="text-action" type="button" data-action="organization-access-approve" data-access-id="${escapeAttr(row.id)}">Approve</button>
          <button class="text-action danger-action" type="button" data-action="organization-access-reject" data-access-id="${escapeAttr(row.id)}">Reject</button>
        ` : ""}
      </span>
    </article>
  `;
}

function renderAssignAthleteToTeamForm(team, visibleAthletes, allAthletes) {
  // An athlete may already belong to other teams (or this club) at once -
  // this form only excludes athletes already ACTIVE on THIS specific team.
  const assignedIds = new Set(visibleAthletes.map((athlete) => String(athlete.id)));
  const options = allAthletes
    .filter((athlete) => !assignedIds.has(String(athlete.id)))
    .map((athlete) => ({ value: athlete.id, label: [athlete.name, athlete.athlete_id ? `ID ${athlete.athlete_id}` : "", athlete.club_name || "No club"].filter(Boolean).join(" - ") }));
  return `
    <form class="organization-form organization-assign-panel" data-organization-form="assignTeamAthlete" data-team-id="${escapeAttr(team.id)}">
      <div><p class="eyebrow">Existing athletes</p><h3>Add athlete to ${escapeHtml(team.name)}</h3><p class="muted">Adds an active membership in this team (and this team's club, if they don't already have one) - it does not remove them from any other team or club.</p></div>
      ${renderFilterableSelect({ name: "athleteId", label: "Athlete", options, required: true, placeholder: "Type athlete name or ID" })}
      <p class="builder-error" aria-live="polite"></p>
      <button class="plain-button" type="submit" ${options.length ? "" : "disabled"}>Assign athlete</button>
    </form>
  `;
}

function renderTeamAthleteTable(team, teamAthletes, allAthletes, isPlatformAdmin = false) {
  const archivedInTeam = archivedMembershipsFor(allAthletes, { teamId: team.id });
  return `
    <section class="panel organization-list-card organization-team-detail" data-athlete-filter-scope>
      <div class="organization-list-head organization-team-head">
        <div>
          <p class="eyebrow">Team roster</p>
          <h3>${escapeHtml(team.name)}</h3>
          <p class="muted">${escapeHtml(team.club_name || "No club")} - ${teamAthletes.length} athletes</p>
        </div>
        <div class="organization-browser-actions">
          <button class="plain-button compact-button" type="button" data-action="organization-toggle-archived-team-members">${state.organization.showArchivedTeamMembers ? "Hide archived" : `Show archived (${archivedInTeam.length})`}</button>
          <button class="plain-button compact-button" type="button" data-action="organization-toggle-assign-athlete">${state.organization.assignOpen ? "Close add" : "Add athlete"}</button>
        </div>
      </div>
      ${state.organization.assignOpen ? renderAssignAthleteToTeamForm(team, teamAthletes, allAthletes) : ""}
      ${renderAthleteFilter("settings-athletes", [...teamAthletes, ...(state.organization.showArchivedTeamMembers ? archivedInTeam : [])])}
      <div class="organization-table" role="table" aria-label="${escapeAttr(team.name)} athletes">
        <div class="organization-table-row organization-table-head" role="row">
          <span>Athlete</span><span>ID</span><span>Login</span><span></span>
        </div>
        ${teamAthletes.length ? teamAthletes.map((athlete) => renderTeamAthleteRow(athlete, team, isPlatformAdmin)).join("") : `<p class="muted organization-empty-row">No athletes assigned to this team yet.</p>`}
      </div>
      ${state.organization.showArchivedTeamMembers ? `
        <div class="organization-table organization-archived-athletes" role="table" aria-label="${escapeAttr(team.name)} archived athletes">
          ${archivedInTeam.length ? archivedInTeam.map((athlete) => renderArchivedTeamAthleteRow(athlete, team)).join("") : `<p class="muted organization-empty-row">No archived team memberships.</p>`}
        </div>
      ` : ""}
    </section>
  `;
}

// The athlete's login state, as a plain badge (S5). Switching the login is in the Account dialog, behind a clear
// "Disable login" / "Enable login" button and, to disable, a confirmation: a badge that changed an account on a tap
// was too easy to press by mistake.
function renderAthleteLoginStatus(athlete) {
  if (!athlete.user_id) return `<span class="athlete-login-status is-none" title="No login yet">No login</span>`;
  // This account also holds real coach/admin capability - it can't be disabled from an athlete row (the backend
  // independently refuses it regardless of what's rendered here).
  if (athlete.login_is_multi_role) {
    return `<span class="athlete-login-status is-multi-role" title="This login also has coach or administrator access - it can't be disabled from here.">Multi-role account</span>`;
  }
  const active = athlete.login_active === true;
  return `<span class="athlete-login-status ${active ? "is-active" : "is-disabled"}">${active ? "Login active" : "Login disabled"}</span>`;
}

// Where an athlete's login is switched (S5). A platform admin keeps the Account button and its full dialog (email,
// password reset, and now the switch); the Account dialog stays the platform admin's only (its routes are). Everyone
// else who could switch the login from the row before S5 gets a "Login" button and a dialog with the switch alone,
// so nobody loses the action.
function athleteAccountButtonHtml(athlete, isPlatformAdmin) {
  if (!athlete.user_id) return "";
  if (isPlatformAdmin) {
    return `<button class="plain-button compact-button" type="button" data-action="organization-athlete-account-open" data-athlete-id="${escapeAttr(athlete.id)}" data-user-id="${escapeAttr(athlete.user_id)}">Account</button>`;
  }
  if (athlete.login_is_multi_role) return "";
  return `<button class="plain-button compact-button" type="button" data-action="organization-athlete-login-open" data-athlete-id="${escapeAttr(athlete.id)}">Manage login</button>`;
}

// The Invite trigger is only ever offered when the CURRENT active workspace
// is one that can actually send an invite (platform/private_coach/club/
// team - never athlete, and never when there's no resolved workspace at
// all), and only for an athlete who doesn't already have a login. This is
// presentation only - the backend independently re-derives and re-checks
// the exact same context from req.authz regardless of what this renders.
function inviteTriggerHtml(athlete) {
  const workspace = state.currentUser?.activeWorkspace;
  if (!workspace || workspace.type === "athlete") return "";
  if (athlete.user_id) return "";
  return `<button class="text-action" type="button" data-action="organization-invite-athlete" data-athlete-id="${escapeAttr(athlete.id)}">${athlete.inviteStatus === "pending" ? "Invite pending" : "Invite"}</button>`;
}

function renderTeamAthleteRow(athlete, team, isPlatformAdmin = false) {
  const image = athlete.image_url || "";
  return `
    <div class="organization-table-row" role="row" ${athleteFilterAttrs(athlete, "settings-athletes")}>
      <span class="organization-table-athlete">${image ? renderImage(image, "organization-avatar") : `<span class="organization-avatar" aria-hidden="true">${escapeHtml(programInitials(athlete.name || "Athlete"))}</span>`}<strong>${escapeHtml(athlete.name || "Athlete")}</strong></span>
      <span>${escapeHtml(athlete.athlete_id || athlete.source_external_id || "-")}</span>
      <span>${renderAthleteLoginStatus(athlete)}</span>
      <span class="organization-row-actions">
        ${inviteTriggerHtml(athlete)}
        ${athleteAccountButtonHtml(athlete, isPlatformAdmin)}
        <button class="plain-button icon-button" type="button" data-action="organization-edit" data-org-type="athlete" data-org-id="${escapeAttr(athlete.id)}" aria-label="Edit" title="Edit">${ICON_PENCIL}</button>
        <button class="plain-button icon-button" type="button" data-action="organization-archive-team-membership" data-team-id="${escapeAttr(team.id)}" data-athlete-id="${escapeAttr(athlete.id)}" aria-label="Remove from team" title="Remove from team - ends only this team membership. Login, history, and any other teams/clubs/coaches are kept, and it can be restored later.">${ICON_ARCHIVE}</button>
      </span>
    </div>
  `;
}

function renderArchivedTeamAthleteRow(athlete, team) {
  return `
    <div class="organization-table-row is-archived" role="row" ${athleteFilterAttrs(athlete, "settings-athletes")}>
      <span class="organization-table-athlete"><span class="organization-avatar" aria-hidden="true">${escapeHtml(programInitials(athlete.name || "Athlete"))}</span><strong>${escapeHtml(athlete.name || "Athlete")}</strong></span>
      <span>${escapeHtml(athlete.athlete_id || athlete.source_external_id || "-")}</span>
      <span class="muted">Removed from team</span>
      <span class="organization-row-actions">
        <button class="plain-button compact-button" type="button" data-action="organization-restore-team-membership" data-team-id="${escapeAttr(team.id)}" data-athlete-id="${escapeAttr(athlete.id)}">Restore</button>
      </span>
    </div>
  `;
}

// A specific club is selected (no team) - "Archive from club" is
// unambiguous here since the context is exactly which club's membership is
// being ended, unlike the flat, unfiltered athlete list.
function renderClubAthleteList(club, clubAthletes, allAthletes, isPlatformAdmin = false) {
  const archivedInClub = archivedMembershipsFor(allAthletes, { clubId: club.id }).filter((athlete) => (
    (athlete.memberships || []).some((m) => m.membershipType === "club" && String(m.clubId) === String(club.id) && m.status === "archived")
  ));
  return `
    <section class="panel organization-list-card organization-team-detail" data-athlete-filter-scope>
      <div class="organization-list-head organization-team-head">
        <div>
          <p class="eyebrow">Club roster</p>
          <h3>${escapeHtml(club.name)}</h3>
          <p class="muted">${clubAthletes.length} athletes</p>
        </div>
        <button class="plain-button compact-button" type="button" data-action="organization-toggle-archived-club-members">${state.organization.showArchivedClubMembers ? "Hide archived" : `Show archived (${archivedInClub.length})`}</button>
      </div>
      ${renderAthleteFilter("settings-athletes", [...clubAthletes, ...(state.organization.showArchivedClubMembers ? archivedInClub : [])])}
      <div class="organization-list">
        ${clubAthletes.length ? clubAthletes.map((athlete) => renderClubAthleteRow(athlete, club, isPlatformAdmin)).join("") : `<p class="muted organization-empty-row">No athletes in this club yet.</p>`}
      </div>
      ${state.organization.showArchivedClubMembers ? `
        <div class="organization-list organization-archived-athletes">
          ${archivedInClub.length ? archivedInClub.map((athlete) => renderArchivedClubMemberRow(athlete, club)).join("") : `<p class="muted">No archived club memberships.</p>`}
        </div>
      ` : ""}
    </section>
  `;
}

function renderClubAthleteRow(athlete, club, isPlatformAdmin = false) {
  return `
    <article class="organization-row" ${athleteFilterAttrs(athlete, "settings-athletes")}>
      ${renderOrganizationRowContent(athlete, "athlete")}
      <span class="organization-row-actions">
        ${renderAthleteLoginStatus(athlete)}
        ${inviteTriggerHtml(athlete)}
        ${athleteAccountButtonHtml(athlete, isPlatformAdmin)}
        <button class="plain-button icon-button" type="button" data-action="organization-edit" data-org-type="athlete" data-org-id="${escapeAttr(athlete.id)}" aria-label="Edit" title="Edit">${ICON_PENCIL}</button>
        <button class="plain-button icon-button" type="button" data-action="organization-archive-club-membership" data-club-id="${escapeAttr(club.id)}" data-athlete-id="${escapeAttr(athlete.id)}" aria-label="Archive from club" title="Archive from club - ends this club membership, and any active team memberships within it. Login, history, and other clubs/teams/coaches are kept, and it can be restored later.">${ICON_ARCHIVE}</button>
      </span>
    </article>
  `;
}

function renderArchivedClubMemberRow(athlete, club) {
  return `
    <article class="organization-row is-archived" ${athleteFilterAttrs(athlete, "settings-athletes")}>
      ${renderOrganizationRowContent(athlete, "athlete")}
      <span class="organization-row-actions">
        <button class="plain-button compact-button" type="button" data-action="organization-restore-club-membership" data-club-id="${escapeAttr(club.id)}" data-athlete-id="${escapeAttr(athlete.id)}">Restore</button>
      </span>
    </article>
  `;
}

// Matches the exact 4 sendable contexts (never "athlete" - that workspace
// never reaches this modal at all, per inviteTriggerHtml above).
function inviteContextLabel(workspace) {
  if (!workspace) return "";
  if (workspace.type === "platform") return "Platform";
  if (workspace.type === "private_coach") return "Private coaching";
  if (workspace.type === "club") return `Club · ${workspace.label || ""}`;
  if (workspace.type === "team") return `Team · ${workspace.label || ""}`;
  return "";
}

function formatInviteDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function renderInviteLinkResultHtml() {
  return `
    <div class="invite-result">
      <p class="muted">Send this activation link to the athlete. They will open it and set their own password. It expires in 7 days.</p>
      <input readonly value="${escapeAttr(state.organizationInvite.inviteUrl)}">
      <div class="invite-actions">
        <button class="plain-button compact-button" type="button" data-action="organization-copy-invite">Copy link</button>
        <a class="plain-button compact-button" href="${escapeAttr(state.organizationInvite.mailtoUrl || "#")}">Open email draft</a>
      </div>
      ${state.organizationInvite.copied ? `<p class="muted invite-copied">Link copied.</p>` : ""}
    </div>
  `;
}

function renderInviteCreateFormHtml(athlete) {
  return `
    <form class="organization-form" data-organization-form="athleteInvite">
      <input type="hidden" name="athleteId" value="${escapeAttr(athlete.id)}">
      <label class="search-field"><span>Email</span><input name="email" type="email" required placeholder="example@example.com" autocomplete="off"></label>
      <button class="plain-button" type="submit" ${state.organizationInvite.pending ? "disabled" : ""}>Create invite link</button>
    </form>
  `;
}

function renderInvitePendingHtml(invite) {
  return `
    <div class="invite-result invite-pending">
      <p><strong>Pending invite</strong></p>
      <p class="muted">${escapeHtml(invite.email)} - expires ${formatInviteDate(invite.expiresAt)}</p>
      <div class="invite-actions">
        <button class="plain-button compact-button" type="button" data-action="organization-invite-regenerate" ${state.organizationInvite.pending ? "disabled" : ""}>Generate new link</button>
        <button class="plain-button compact-button danger-button" type="button" data-action="organization-invite-revoke" data-invite-id="${escapeAttr(invite.id)}" ${state.organizationInvite.pending ? "disabled" : ""}>Revoke invite</button>
      </div>
    </div>
  `;
}

function renderInviteHistoricalHtml(invite, status, canCreateNew, athlete) {
  const labels = { accepted: "Accepted", expired: "Expired", revoked: "Revoked" };
  return `
    <p class="muted invite-historical">${escapeHtml(labels[status] || status)} invite sent to ${escapeHtml(invite.email)}.</p>
    ${canCreateNew ? renderInviteCreateFormHtml(athlete) : ""}
  `;
}

function renderAthleteInviteModal(athletes) {
  const athlete = athletes.find((entry) => String(entry.id) === String(state.organizationInvite.athleteId));
  if (!athlete) return "";
  const workspace = state.currentUser?.activeWorkspace;
  const contextLabel = inviteContextLabel(workspace);
  const justCreatedUrl = state.organizationInvite.inviteUrl;
  const status = athlete.inviteStatus || "none";
  const invite = athlete.invite || null;

  let body;
  if (justCreatedUrl) {
    body = renderInviteLinkResultHtml();
  } else if (status === "pending" && invite) {
    body = renderInvitePendingHtml(invite);
  } else if ((status === "accepted" || status === "expired" || status === "revoked") && invite) {
    // Accepted normally means the athlete now has a login (no trigger would
    // even be shown), but expired/revoked leaves the athlete still
    // login-less, so a fresh invite may still be created from here.
    body = renderInviteHistoricalHtml(invite, status, !athlete.user_id, athlete);
  } else {
    body = renderInviteCreateFormHtml(athlete);
  }

  return `
    <div class="exercise-tag-overlay">
      <button class="exercise-tag-backdrop" type="button" data-action="organization-invite-close" aria-label="Close invite"></button>
      <section class="panel exercise-tag-modal organization-invite-modal" role="dialog" aria-modal="true" aria-label="Athlete invite">
${renderDialogHead({ eyebrow: `Athlete invite${contextLabel ? ` · ${contextLabel}` : ""}`, title: athlete.name || "Athlete", closeAction: "organization-invite-close" })}
        <p class="builder-error" aria-live="polite">${escapeHtml(state.organizationInvite.error || "")}</p>
        ${body}
      </section>
    </div>
  `;
}

// --- Group athlete join links (feature/group-athlete-join-links) ---
// A separate, context-level system from the per-athlete Invite modal above -
// see backend/src/joinLinkContext.js. A link's context (private_coach/club/
// team) always comes from the account's own current active workspace, never
// a client-chosen value.

function renderJoinLinkCreateFormHtml() {
  return `
    <form class="panel organization-form" data-organization-form="joinLink">
      <h3>Create join link</h3>
      <label class="search-field"><span>Label</span><input name="label" placeholder="e.g. Fall tryouts"></label>
      <label class="search-field"><span>Expires in (days)</span><input name="expiresInDays" type="number" min="1" max="30" value="7" required></label>
      <label class="search-field"><span>Max members (optional)</span><input name="maxUses" type="number" min="1" max="500" placeholder="Unlimited"></label>
${organizationFormFooter("Create join link", state.organizationJoinLinks.pending)}
    </form>
  `;
}

function joinLinkStatusLabel(status) {
  return { active: "Active", expired: "Expired", revoked: "Revoked", full: "Full" }[status] || status;
}

function renderJoinLinkRow(link) {
  const justCreated = state.organizationJoinLinks.justCreatedId === link.id && state.organizationJoinLinks.justCreatedUrl;
  const isDead = link.status === "revoked";
  return `
    <article class="organization-row organization-join-link-row">
      <div class="organization-row-main" style="flex:1">
        <strong>${escapeHtml(link.label || "Join link")}</strong>
        <p class="muted">${escapeHtml(joinLinkStatusLabel(link.status))} · ${link.approvedUses}${link.maxUses != null ? `/${escapeHtml(String(link.maxUses))}` : ""} used · ${link.pendingCount} pending · expires ${formatInviteDate(link.expiresAt)}</p>
        ${justCreated ? `
          <div class="invite-result">
            <input readonly value="${escapeAttr(state.organizationJoinLinks.justCreatedUrl)}">
            <div class="invite-actions">
              <button class="plain-button compact-button" type="button" data-action="organization-join-link-copy" data-link-id="${escapeAttr(link.id)}">Copy link</button>
            </div>
            ${state.organizationJoinLinks.copiedId === link.id ? `<p class="muted invite-copied">Link copied.</p>` : ""}
          </div>
        ` : ""}
      </div>
      <span class="organization-row-actions">
        <button class="plain-button compact-button" type="button" data-action="organization-join-link-regenerate" data-link-id="${escapeAttr(link.id)}" ${isDead || state.organizationJoinLinks.pending ? "disabled" : ""}>Generate new link</button>
        <button class="plain-button compact-button danger-button" type="button" data-action="organization-join-link-revoke" data-link-id="${escapeAttr(link.id)}" ${isDead || state.organizationJoinLinks.pending ? "disabled" : ""}>Revoke</button>
      </span>
    </article>
  `;
}

function renderJoinApplicationRow(app) {
  const isPending = app.status === "pending";
  const isBusy = state.organizationJoinLinks.reviewPendingId === app.id;
  // A new-email application's Approve stays disabled until email_verified_at
  // is set (backend/src/routes/organization.js's EMAIL_NOT_VERIFIED gate is
  // the real enforcement - this is purely a UX affordance, never the actual
  // security boundary). An existing-account application is always reported
  // emailVerified=true (see loadJoinApplicationsForWorkspace) since
  // session-proven ownership already covers it.
  const approveDisabled = isBusy || !app.emailVerified;
  return `
    <article class="organization-row">
      <div class="organization-row-main" style="flex:1">
        <strong>${escapeHtml(app.name)}</strong>
        <p class="muted">${escapeHtml(app.email)} · ${app.accountType === "existing" ? "Existing account" : "New account"} · ${formatInviteDate(app.submittedAt)} · ${escapeHtml(joinApplicationStatusLabel(app.status))}${isPending && !app.emailVerified ? " · Email not verified" : ""}</p>
      </div>
      ${isPending ? `
        <span class="organization-row-actions">
          <button class="plain-button compact-button" type="button" data-action="organization-join-application-approve" data-application-id="${escapeAttr(app.id)}" ${approveDisabled ? "disabled" : ""} title="${app.emailVerified ? "" : "The applicant must verify their email before this request can be approved."}">Approve</button>
          <button class="plain-button compact-button danger-button" type="button" data-action="organization-join-application-reject" data-application-id="${escapeAttr(app.id)}" ${isBusy ? "disabled" : ""}>Reject</button>
        </span>
      ` : ""}
    </article>
  `;
}

function joinApplicationStatusLabel(status) {
  return { pending: "Pending", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled", requires_login: "Needs applicant login" }[status] || status;
}

function renderJoinLinksSection(data) {
  const links = data.joinLinks || [];
  const applications = data.joinApplications || [];
  const pendingCount = applications.filter((app) => app.status === "pending").length;
  return `
    <section class="organization-join-links">
    ${renderSectionHead("Join links", `${countLabel(links.length, "join link")} - ${pendingCount} pending ${pendingCount === 1 ? "request" : "requests"}`, renderOrganizationAddToggle(data))}
    ${renderOrganizationAddForm(data)}
    <section class="organization-lists organization-lists-browser">
      <section class="panel organization-list-card" aria-label="Join links">
        <p class="builder-error" aria-live="polite">${escapeHtml(state.organizationJoinLinks.error || "")}</p>
        <div class="organization-list">
          ${links.length ? links.map(renderJoinLinkRow).join("") : `<p class="muted">No join links yet.</p>`}
        </div>
      </section>
      <section class="panel organization-list-card">
        <div class="organization-list-head"><p class="eyebrow">Join requests</p><strong>${pendingCount} pending</strong></div>
        <div class="organization-list">
          ${applications.length ? applications.map(renderJoinApplicationRow).join("") : `<p class="muted">No requests yet.</p>`}
        </div>
      </section>
    </section>
    </section>
  `;
}

function renderOrganizationClubForm() {
  return `
    <form class="panel organization-form" data-organization-form="club">
      <h3>Add club</h3>
      <label class="search-field"><span>Club name</span><input name="name" required placeholder="e.g. FK Borac"></label>
      <label class="search-field"><span>Short name</span><input name="shortName" placeholder="e.g. Borac"></label>
      <label class="search-field"><span>Logo URL</span><input name="logoUrl" type="url" placeholder="https://..."></label>
      <div class="organization-form-row">
        <label class="search-field"><span>City</span><input name="city"></label>
        <label class="search-field"><span>Country</span><input name="country"></label>
      </div>
${organizationFormFooter("Add club")}
    </form>
  `;
}

function renderOrganizationTeamForm(clubs) {
  const clubOptions = clubs.map((club) => ({ value: club.id, label: club.name }));
  return `
    <form class="panel organization-form" data-organization-form="team">
      <h3>Add team</h3>
      ${renderFilterableSelect({ name: "clubId", label: "Club", options: clubOptions, required: true, placeholder: "Type club name" })}
      <label class="search-field"><span>Team name</span><input name="name" required placeholder="e.g. First team"></label>
      <label class="search-field"><span>Short name</span><input name="shortName" placeholder="e.g. U19"></label>
      <label class="search-field"><span>Logo URL</span><input name="logoUrl" type="url" placeholder="https://..."></label>
${organizationFormFooter("Add team", !clubs.length)}
    </form>
  `;
}

function renderOrganizationAthleteForm(clubs, teams) {
  const clubOptions = clubs.map((club) => ({ value: club.id, label: club.name }));
  const teamOptions = teams.map((team) => ({ value: team.id, label: `${team.name}${team.club_name ? ` - ${team.club_name}` : ""}`, clubId: team.club_id }));
  return `
    <form class="panel organization-form" data-organization-form="athlete">
      <h3>Add athlete</h3>
      <label class="search-field"><span>Athlete name</span><input name="fullName" required placeholder="First and last name"></label>
      <label class="search-field"><span>External ID</span><input name="athleteId" placeholder="Optional old ID"></label>
      <label class="search-field"><span>Image URL</span><input name="imageUrl" type="url" placeholder="https://..."></label>
      <div class="organization-form-row">
        ${renderFilterableSelect({ name: "clubId", label: "Club", options: clubOptions, placeholder: "Type club name", includeEmpty: "No club", extraSelectAttrs: "data-organization-club-select" })}
        ${renderFilterableSelect({ name: "teamId", label: "Team", options: teamOptions, placeholder: "Type team name", includeEmpty: "No team", extraSelectAttrs: "data-organization-team-select" })}
      </div>
${organizationFormFooter("Add athlete")}
    </form>
  `;
}

function renderOrganizationRoleForms(data, tab = "") {
  const users = data.users || [];
  if (!users.length) return "";
  const userOptions = users.map((user) => ({ value: user.id, label: `${user.name || user.email}${user.email ? ` - ${user.email}` : ""}` }));
  const clubOptions = (data.clubs || []).map((club) => ({ value: club.id, label: club.name }));
  const teamOptions = (data.teams || []).map((team) => ({ value: team.id, label: `${team.name}${team.club_name ? ` - ${team.club_name}` : ""}`, clubId: team.club_id }));
  const athleteOptions = (data.athletes || []).filter((athlete) => athlete.is_active !== false).map((athlete) => ({ value: athlete.id, label: `${athlete.name}${athlete.athlete_id ? ` - ID ${athlete.athlete_id}` : ""}` }));
  // One role assignment form (R3, owner decision Q3) when the Roles API is available to this account; the two fixed
  // forms below stay for an account the API does not know (it answers the one 404).
  const access = rolesUsersAvailable(data) ? renderRolesAssignHtml(data) : `
    <form class="panel organization-form" data-organization-form="clubRole">
      <div><p class="eyebrow">Club access</p><h3>Assign club admin</h3></div>
      ${renderFilterableSelect({ name: "userId", label: "User", options: userOptions, required: true, placeholder: "Type user name or email" })}
      ${renderFilterableSelect({ name: "clubId", label: "Club", options: clubOptions, required: true, placeholder: "Type club name" })}
${organizationFormFooter("Assign club", !(data.clubs || []).length, { cancel: false })}
    </form>
    <form class="panel organization-form" data-organization-form="teamRole">
      <div><p class="eyebrow">Team access</p><h3>Assign team coach</h3></div>
      ${renderFilterableSelect({ name: "userId", label: "User", options: userOptions, required: true, placeholder: "Type user name or email" })}
      ${renderFilterableSelect({ name: "teamId", label: "Team", options: teamOptions, required: true, placeholder: "Type team name" })}
${organizationFormFooter("Assign team", !(data.teams || []).length)}
    </form>`;
  const athleteLogin = `
    <form class="panel organization-form" data-organization-form="athleteLogin">
      <div><p class="eyebrow">Athlete app</p><h3>Manual athlete login</h3><p class="muted">For normal onboarding, use Invite on the athlete row so the athlete sets their own password.</p></div>
      ${renderFilterableSelect({ name: "athleteId", label: "Athlete", options: athleteOptions, required: true, placeholder: "Type athlete name or ID" })}
      <label class="search-field"><span>Email</span><input name="email" type="email" required placeholder="example@example.com" autocomplete="off"></label>
      <label class="search-field"><span>Password</span><input name="password" type="password" required placeholder="At least 8 characters" autocomplete="new-password"></label>
${organizationFormFooter("Create login", !athleteOptions.length)}
    </form>`;
  return tab === "access" ? access : tab === "athleteLogin" ? athleteLogin : `${access}${athleteLogin}`;
}

// Independent/private coach is intentionally never called "global" in the
// UI - it lives in public.user_global_roles because it isn't tied to one
// specific club or team, but it grants NO platform-wide access (only real
// club/team roles and platform_admin do). Keeping the two visually and
// textually separate here (Platform access vs Private coaching) matches
// that distinction; the backend table name is unrelated to this wording.
function roleLabelText(role) {
  return {
    club_admin: "Club admin",
    club_manager: "Club manager",
    team_admin: "Team admin",
    team_coach: "Team coach",
    team_trainer: "Team trainer",
  }[role] || role || "Role";
}

// Every badge below is derived from the account's REAL rows (globalRoles,
// clubRoles, teamRoles, isAthlete, loginActive) as returned by
// GET /api/organization - never from role_hint/legacyDisplayRole, which is
// display-only legacy text and may not match reality for a multi-role
// account. A multi-role account shows every applicable badge at once.
function renderOrganizationUserBadges(row) {
  const globalRoles = row.globalRoles || [];
  const isPlatformAdminBadge = globalRoles.some((r) => r.role === "platform_admin" && r.isActive);
  const isCoachBadge = globalRoles.some((r) => r.role === "independent_coach" && r.isActive);
  const clubRoles = (row.clubRoles || []).filter((r) => r.isActive);
  const teamRoles = (row.teamRoles || []).filter((r) => r.isActive);
  const loginActive = row.loginActive !== false;
  return `
    <span class="organization-user-badges">
      <span class="user-status-badge ${loginActive ? "is-active" : "is-disabled"}">${loginActive ? "Active login" : "Login disabled"}</span>
      ${row.isAthlete === true ? `<span class="role-badge is-athlete">Athlete</span>` : ""}
      ${isPlatformAdminBadge ? `<span class="role-badge is-platform-admin">Platform administrator</span>` : ""}
      ${isCoachBadge ? `<span class="role-badge is-coach">Independent/private coach</span>` : ""}
      ${clubRoles.map((r) => {
        const label = `${roleLabelText(r.role)} · ${r.clubName || "Club"}`;
        return `<span class="role-badge is-club" title="${escapeAttr(label)}">${escapeHtml(label)}</span>`;
      }).join("")}
      ${teamRoles.map((r) => {
        const label = `${roleLabelText(r.role)} · ${r.teamName || "Team"}`;
        return `<span class="role-badge is-team" title="${escapeAttr(label)}">${escapeHtml(label)}</span>`;
      }).join("")}
    </span>
  `;
}

// Whether an account can be granted application blocks: an active login
// with coach access (a platform or independent-coach role, or a club or
// team role). The server decides again on every request.
export function userCanReceiveBlocks(row) {
  if (row.loginActive === false) return false;
  return (row.globalRoles || []).some((r) => r.isActive && ["platform_admin", "independent_coach"].includes(r.role))
    || (row.clubRoles || []).some((r) => r.isActive) || (row.teamRoles || []).some((r) => r.isActive);
}

// Application blocks are managed by a platform administrator in the
// platform workspace (the Exercise Library's rule); anywhere else the
// server answers 404, so nothing of them is offered.
export function viewerManagesBlocks(data) {
  return Boolean(data?.isPlatformAdmin) && state.currentUser?.activeWorkspace?.type === "platform";
}

// The accounts the Users list shows, and of them the ones a block can be
// granted to - what Select all shown ticks.
function listedOrganizationUsers(data) {
  const allUsers = data?.users || [];
  return state.organization.showDisabledUsers ? allUsers : allUsers.filter((row) => row.loginActive !== false);
}

export const USER_DIRECTORY_FILTER = "settings-directory-users";
const userDirectorySearchRow = row => ({ name: [row.name, row.email].filter(Boolean).join(" ") });

export function visibleOrganizationUsers(data) {
  return listedOrganizationUsers(data).filter(row => matchesListFilter(userDirectorySearchRow(row), USER_DIRECTORY_FILTER));
}

// While selecting, every row keeps the mark's column so the avatars line
// up; an account that cannot be granted a block has an empty one.
function renderOrganizationUserSelectCheck(row, selection) {
  if (!selection) return "";
  if (!userCanReceiveBlocks(row)) return `<span class="organization-user-select is-empty" aria-hidden="true"></span>`;
  const name = row.name || row.email || "User";
  return `<label class="organization-user-select" title="Select"><input type="checkbox" data-action="organization-user-select-toggle" data-user-id="${escapeAttr(row.id)}" data-user-name="${escapeAttr(name)}" ${selection.ids.has(row.id) ? "checked" : ""}><span class="visually-hidden">Select ${escapeHtml(name)}</span></label>`;
}

export function renderOrganizationUserSelectionBar(selection, visibleUsers) {
  const count = selection.ids.size;
  const shown = new Set(visibleUsers.map((row) => row.id));
  const elsewhere = [...selection.ids.keys()].filter((id) => !shown.has(id)).length;
  const selectable = visibleUsers.filter(userCanReceiveBlocks);
  const allShown = selectable.length > 0 && selectable.every((row) => selection.ids.has(row.id));
  return `<div class="exercise-selection-bar organization-user-selection-bar" role="region" aria-label="Selected accounts">
      <span class="exercise-selection-count" data-user-selection-count tabindex="-1" aria-live="polite">${count} selected${elsewhere ? ` · ${elsewhere} not shown here` : ""}</span>
      <p class="exercise-selection-note" aria-live="polite">${escapeHtml(selection.note || (count ? "" : "Tick accounts to grant or remove application blocks. Only accounts with coach access can be ticked."))}</p>
      <div class="exercise-selection-actions">
        <button class="plain-button compact-button" type="button" data-action="organization-user-select-all-shown" ${!selectable.length || allShown ? "disabled" : ""}>Select all shown</button>
        <button class="plain-button compact-button" type="button" data-action="organization-user-select-clear" ${count ? "" : "disabled"}>Clear</button>
        <button class="plain-button compact-button" type="button" data-action="organization-user-grant-blocks-open" ${count ? "" : "disabled"}>Block access…</button>
        <button class="plain-button compact-button" type="button" data-action="organization-user-select-mode">Done</button>
      </div>
    </div>`;
}

function renderOrganizationUserRow(row, selection = null) {
  const loginActive = row.loginActive !== false;
  const check = renderOrganizationUserSelectCheck(row, selection);
  return `
    <article class="organization-row organization-user-row ${loginActive ? "" : "is-disabled-account"}${check ? ` is-selectable${selection.ids.has(row.id) ? " is-selected" : ""}` : ""}"${check ? ` data-user-row="${escapeAttr(row.id)}"` : ""} ${athleteFilterAttrs(userDirectorySearchRow(row), USER_DIRECTORY_FILTER)}>
      ${check}
      <span class="organization-avatar" aria-hidden="true">${escapeHtml(programInitials(row.name || row.email || "User"))}</span>
      <span class="organization-user-summary">
        <strong>${escapeHtml(row.name || row.email || "User")}</strong>
        <small>${escapeHtml(row.email || "")}</small>
        ${renderOrganizationUserBadges(row)}
      </span>
      <span class="organization-row-actions">
        <button class="plain-button compact-button" type="button" data-action="organization-manage-account-open" data-user-id="${escapeAttr(row.id)}">Manage account</button>
      </span>
    </article>
  `;
}

// The Users list's own controls (Show disabled, Select). In the Users section they sit in the section's heading, where
// every control is 44 px on a phone (S2).
function organizationUsersControls(data) {
  const disabledUsers = (data.users || []).filter((row) => row.loginActive === false);
  const showDisabled = state.organization.showDisabledUsers;
  const manages = viewerManagesBlocks(data);
  const selection = manages && state.organizationUserSelection?.active ? state.organizationUserSelection : null;
  return `${disabledUsers.length ? `<button class="text-action" type="button" data-action="organization-toggle-disabled-users">${showDisabled ? "Hide disabled" : `Show disabled (${disabledUsers.length})`}</button>` : ""}
        ${manages ? `<button class="plain-button compact-button organization-user-select-button" type="button" data-action="organization-user-select-mode">${selection ? "Done selecting" : "Select for block grants"}</button>` : ""}`;
}

function renderOrganizationUsersSection(data, { bare = false } = {}) {
  const activeUsers = (data.users || []).filter((row) => row.loginActive !== false);
  const listedUsers = listedOrganizationUsers(data);
  // Selecting accounts, to grant them blocks at once: the block administrator only.
  const manages = viewerManagesBlocks(data);
  const selection = manages && state.organizationUserSelection?.active ? state.organizationUserSelection : null;
  return `
    <section class="panel organization-list-card organization-directory" data-athlete-filter-scope>
      ${bare ? "" : `<div class="organization-list-head">
        <p class="eyebrow">Users</p>
        <strong>${activeUsers.length}</strong>
      </div>`}
      <div class="settings-user-directory-tools">
        ${listedUsers.length ? renderAthleteFilter(USER_DIRECTORY_FILTER, listedUsers.map(userDirectorySearchRow), { noun: "users", placeholder: "Name or email" }) : ""}
        <div class="settings-user-directory-actions">${organizationUsersControls(data)}</div>
      </div>
      <div class="organization-list">
        ${listedUsers.length ? listedUsers.map((row) => renderOrganizationUserRow(row, selection)).join("") : `<p class="muted">No users yet.</p>`}
      </div>
    </section>
    ${selection ? renderOrganizationUserSelectionBar(selection, visibleOrganizationUsers(data)) : ""}
  `;
}

// The application blocks granted to this account (its own grants; a block
// open to all users needs none), with Grant block / Remove: the block
// administrator only. Read when the modal opens and again after every change.
function renderManageAccountBlocksSection(row, data) {
  if (!viewerManagesBlocks(data)) return "";
  const blocks = state.organizationUserManage.blocks || {};
  const pending = Boolean(state.organizationUserManage.pending || blocks.pending);
  let body = "";
  if (blocks.loading) body = `<p class="muted" role="status">Reading application blocks...</p>`;
  else if (blocks.unavailable) body = `<p class="muted">Application blocks can't be managed from this workspace.</p>`;
  else if (blocks.error) {
    body = `<p class="builder-error" role="alert">${escapeHtml(blocks.error)}</p>
      <button class="plain-button compact-button" type="button" data-action="organization-block-grants-reload" data-user-id="${escapeAttr(row.id)}" ${pending ? "disabled" : ""}>Read again</button>`;
  } else if (blocks.data) {
    const user = (blocks.data.users || []).find((item) => String(item.id) === String(row.id));
    if (!user) body = `<p class="muted">This account could not be read. Close and reopen.</p>`;
    else {
      const name = row.name || row.email || "this user";
      const granted = user.grants || [];
      const grantedIds = new Set(granted.map((grant) => grant.id));
      const addable = (blocks.data.blocks || []).filter((block) => !grantedIds.has(block.id));
      body = `
        ${granted.length ? `<div class="manage-account-list">${granted.map((grant) => `
          <div class="manage-account-row">
            <span>${escapeHtml(grant.name)}${grant.accessAll ? ` <small>open to all users</small>` : ""}</span>
            <button class="plain-button compact-button danger-button" type="button" data-action="organization-block-grant-remove" data-user-id="${escapeAttr(row.id)}" data-user-name="${escapeAttr(name)}" data-collection-id="${escapeAttr(grant.id)}" data-block-name="${escapeAttr(grant.name)}" aria-label="Remove block ${escapeAttr(grant.name)}" ${pending ? "disabled" : ""}>Remove block</button>
          </div>`).join("")}</div>` : `<p class="muted">No blocks granted to this account.</p>`}
        <p class="muted">A block open to all users and every exercise outside the blocks are available to every coach without a grant.</p>
        ${user.eligible
          ? addable.length
            ? `<div class="manage-account-add-row" data-manage-account-add="block">
                <select name="collectionId" aria-label="Block to grant"><option value="" selected disabled>Choose a block</option>${addable.map((block) => `<option value="${escapeAttr(block.id)}">${escapeHtml(block.name)} — ${block.accessAll ? "open to all, no grant needed" : "selected users"}</option>`).join("")}</select>
                <button class="plain-button compact-button" type="button" data-action="organization-block-grant-add" data-user-id="${escapeAttr(row.id)}" data-user-name="${escapeAttr(name)}" disabled>Grant block</button>
              </div>`
            : `<p class="muted">Every block is already granted to this account.</p>`
          : `<p class="muted">This account has no coach access, so blocks can't be granted to it.</p>`}
        ${blocks.note ? `<p role="status">${escapeHtml(blocks.note)}</p>` : ""}`;
    }
  }
  return `
    <section class="manage-account-section" data-manage-account-blocks>
      <p class="eyebrow">Application blocks</p>
      ${body}
    </section>
  `;
}

function renderManageAccountRoleSection({ eyebrow, label, active, canManage, userId, role, note, removeLabel = "Remove access" }) {
  return `
    <section class="manage-account-section">
      <p class="eyebrow">${escapeHtml(eyebrow)}</p>
      <div class="manage-account-row">
        <span class="manage-account-state"><strong>${escapeHtml(label)}</strong><span class="user-status-badge ${active ? "is-active" : "is-inactive"}">${active ? "Active" : "Not assigned"}</span></span>
        ${canManage && active ? `
          <button class="plain-button compact-button danger-button" type="button" data-action="organization-global-role-toggle" data-user-id="${escapeAttr(userId)}" data-role="${escapeAttr(role)}" data-next-active="false" ${state.organizationUserManage.pending ? "disabled" : ""}>${removeLabel}</button>
        ` : ""}
      </div>
      ${note ? `<p class="muted">${escapeHtml(note)}</p>` : ""}
    </section>
  `;
}

// Shared by both club and team role rows below - a Remove button only ever
// appears for the ONE role this phase actually manages (club_admin /
// team_coach), and only when the viewer has real assignment rights for
// THIS specific club/team (manageableClubIds/manageableTeamIds, computed
// server-side - never guessed here). Any other role value - including the
// legacy club_manager/team_admin/team_trainer names, which have no defined
// authorization semantics yet - always renders read-only, matching
// existing behavior exactly.
function renderManageAccountScopedRoleRow({ label, sublabel, roleValue, isActive, canManage, removeAction, removeDataAttrs }) {
  const manageableRole = roleValue === "club_admin" || roleValue === "team_coach";
  return `
    <div class="manage-account-row">
      <span class="manage-account-state"><span>${escapeHtml(label)}${sublabel ? ` <small>${escapeHtml(sublabel)}</small>` : ""}</span>
      <span class="muted">${escapeHtml(roleLabelText(roleValue))}</span>
      <span class="user-status-badge ${isActive ? "is-active" : "is-inactive"}">${isActive ? "Active" : "Inactive"}</span></span>
      ${manageableRole && isActive && canManage ? `
        <span class="manage-account-role-actions">
          ${canManage ? `<button class="plain-button compact-button danger-button" type="button" data-action="${removeAction}" ${removeDataAttrs} ${state.organizationUserManage.pending ? "disabled" : ""}>Remove role</button>` : ""}
        </span>
      ` : ""}
    </div>
  `;
}

function renderManageAccountClubRolesSection(row, data, { assignOnly = false } = {}) {
  const clubRoles = row.clubRoles || [];
  const manageableClubIds = data.manageableClubIds || [];
  const isManageableClub = (clubId) => manageableClubIds.some((id) => String(id) === String(clubId));
  const activeClubIds = new Set(clubRoles.filter((r) => r.role === "club_admin" && r.isActive).map((r) => String(r.clubId)));
  const addableClubs = (data.clubs || []).filter((club) => isManageableClub(club.id) && !activeClubIds.has(String(club.id)));
  const pending = state.organizationUserManage.pending;
  if (assignOnly && !addableClubs.length) return "";
  return `
    <section class="manage-account-section">
      <p class="eyebrow">Club roles</p>
      ${assignOnly ? "" : clubRoles.length ? `<div class="manage-account-list">${clubRoles.map((r) => renderManageAccountScopedRoleRow({
        label: r.clubName || "Club",
        roleValue: r.role,
        isActive: r.isActive,
        canManage: isManageableClub(r.clubId),
        removeAction: "organization-club-role-remove",
        removeDataAttrs: `data-user-id="${escapeAttr(row.id)}" data-club-id="${escapeAttr(r.clubId)}" data-user-name="${escapeAttr(row.name || row.email || "this user")}" data-club-name="${escapeAttr(r.clubName || "this club")}"`,
      })).join("")}</div>` : `<p class="muted">No club roles.</p>`}
      ${assignOnly ? `
        <div class="manage-account-add-row" data-manage-account-add="club">
          <select name="clubId" ${addableClubs.length ? "" : "disabled"}>
            ${addableClubs.length ? addableClubs.map((club) => `<option value="${escapeAttr(club.id)}">${escapeHtml(club.name)}</option>`).join("") : `<option value="">No clubs available to add</option>`}
          </select>
          <button class="plain-button compact-button" type="button" data-action="organization-club-role-add" data-user-id="${escapeAttr(row.id)}" ${addableClubs.length && !pending ? "" : "disabled"}>Add club administrator</button>
        </div>
      ` : ""}
    </section>
  `;
}

function renderManageAccountTeamRolesSection(row, data, { assignOnly = false } = {}) {
  const teamRoles = row.teamRoles || [];
  const manageableTeamIds = data.manageableTeamIds || [];
  const isManageableTeam = (teamId) => manageableTeamIds.some((id) => String(id) === String(teamId));
  const activeTeamIds = new Set(teamRoles.filter((r) => r.role === "team_coach" && r.isActive).map((r) => String(r.teamId)));
  const addableTeams = (data.teams || []).filter((team) => isManageableTeam(team.id) && !activeTeamIds.has(String(team.id)));
  const pending = state.organizationUserManage.pending;
  if (assignOnly && !addableTeams.length) return "";
  return `
    <section class="manage-account-section">
      <p class="eyebrow">Team roles</p>
      ${assignOnly ? "" : teamRoles.length ? `<div class="manage-account-list">${teamRoles.map((r) => renderManageAccountScopedRoleRow({
        label: r.teamName || "Team",
        sublabel: r.clubName || "",
        roleValue: r.role,
        isActive: r.isActive,
        canManage: isManageableTeam(r.teamId),
        removeAction: "organization-team-role-remove",
        removeDataAttrs: `data-user-id="${escapeAttr(row.id)}" data-team-id="${escapeAttr(r.teamId)}" data-user-name="${escapeAttr(row.name || row.email || "this user")}" data-team-name="${escapeAttr(r.teamName || "this team")}"`,
      })).join("")}</div>` : `<p class="muted">No team roles.</p>`}
      ${assignOnly ? `
        <div class="manage-account-add-row" data-manage-account-add="team">
          <select name="teamId" ${addableTeams.length ? "" : "disabled"}>
            ${addableTeams.length ? addableTeams.map((team) => `<option value="${escapeAttr(team.id)}">${escapeHtml(team.name)}${team.club_name ? ` - ${escapeHtml(team.club_name)}` : ""}</option>`).join("") : `<option value="">No teams available to add</option>`}
          </select>
          <button class="plain-button compact-button" type="button" data-action="organization-team-role-add" data-user-id="${escapeAttr(row.id)}" ${addableTeams.length && !pending ? "" : "disabled"}>Add team coach</button>
        </div>
      ` : ""}
    </section>
  `;
}

export function canGiveRoleFromAccount(data) {
  return Boolean(organizationAddFormConfig.users(data) && rolesUsersAvailable(data));
}

export function accountAccessClubs(row, data) {
  const ctx = rolesContext(data);
  if (!row || row.loginActive === false || String(row.id) === String(state.currentUser?.id)
      || !ctx || !permissionTabAllowed("roles") || !(ctx.platform || holdsPermission("staff.assign", true))) return [];
  if (ctx.clubId) return [{ id: ctx.clubId, name: (data.clubs || []).find(club => String(club.id) === ctx.clubId)?.name || "This club" }];
  const memberships = new Set((row.clubRoles || []).filter(role => role.isActive).map(role => String(role.clubId)));
  const clubForTeam = teamId => (data.teams || []).find(team => String(team.id) === String(teamId))?.club_id;
  for (const role of row.teamRoles || []) {
    if (!role.isActive) continue;
    const clubId = role.clubId || clubForTeam(role.teamId);
    if (clubId) memberships.add(String(clubId));
  }
  for (const assignment of state.roles.who.rows) {
    if (assignment.state !== "active" || String(assignment.userId) !== String(row.id)) continue;
    const clubId = assignment.scopeType === "club" ? assignment.scopeId : clubForTeam(assignment.scopeId);
    if (clubId) memberships.add(String(clubId));
  }
  return (data.clubs || []).filter(club => memberships.has(String(club.id)));
}

export function renderManageAccountModal(data) {
  const row = (data.users || []).find((user) => String(user.id) === String(state.organizationUserManage.userId));
  if (!row) return "";
  const viewerIsPlatformAdmin = Boolean(data.isPlatformAdmin);
  const viewerId = state.currentUser?.id;
  const isSelf = Boolean(viewerId) && String(viewerId) === String(row.id);
  const loginActive = row.loginActive !== false;
  const globalRoles = row.globalRoles || [];
  const platformAdminActive = globalRoles.some((r) => r.role === "platform_admin" && r.isActive);
  const coachActive = globalRoles.some((r) => r.role === "independent_coach" && r.isActive);
  const pending = state.organizationUserManage.pending;
  const error = state.organizationUserManage.error;
  const accessClubs = accountAccessClubs(row, data);
  const scopedAssignment = canGiveRoleFromAccount(data);
  const fallbackAssignments = scopedAssignment ? "" : renderManageAccountClubRolesSection(row, data, { assignOnly: true })
    + renderManageAccountTeamRolesSection(row, data, { assignOnly: true });
  const globalAssignment = viewerIsPlatformAdmin && (!platformAdminActive || !coachActive);
  return `
    <div class="exercise-tag-overlay" role="presentation">
      <button class="exercise-tag-backdrop" type="button" data-action="organization-manage-account-close" aria-label="Close manage account"></button>
      <section class="panel exercise-tag-modal organization-manage-account-modal manage-user-account" role="dialog" aria-modal="true" aria-label="Manage account" data-manage-user-id="${escapeAttr(row.id)}">
        <div class="manage-user-header">
${renderDialogHead({ eyebrow: "Manage account", title: row.name || row.email || "User", subtitle: row.email || "", badge: `<span class="manage-user-login-label">${loginActive ? "Login active" : "Login disabled"}</span>`, closeAction: "organization-manage-account-close" })}
          <div data-manage-account-navigation></div>
        </div>
        ${error ? `<p class="builder-error" role="alert">${escapeHtml(error)}</p>` : ""}
        <section class="manage-user-group" aria-labelledby="manage-user-access">
        <h4 id="manage-user-access" tabindex="-1">Roles and access</h4>
        <p class="muted">Assign roles and manage this person's access.</p>
        ${state.organizationUserManage.roleAssignmentOpen
          ? `${scopedAssignment || globalAssignment ? renderRolesAssignHtml(data, { userId: row.id, scoped: scopedAssignment })
            : state.roles.assign.notice ? `<p class="muted" role="status" tabindex="-1" data-roles-assign-notice>${escapeHtml(state.roles.assign.notice)}</p>` : ""}${fallbackAssignments}`
          : scopedAssignment || globalAssignment || fallbackAssignments ? `<button class="plain-button organization-account-give-role" type="button" data-action="organization-manage-account-give-role"${pending || state.roles.assign.command ? " disabled" : ""}>Assign a role</button>` : ""}
        ${accessClubs.length ? `<section class="manage-account-section" aria-label="Individual access">
          <p class="eyebrow">Individual access</p>
          <p class="muted">Review inherited permissions and manage exceptions for this person by club.</p>
          ${accessClubs.map(club => `<div class="manage-account-row"><span>${escapeHtml(club.name)}</span>
            <button class="plain-button" type="button" data-action="organization-account-customize-access" data-club-id="${escapeAttr(club.id)}"${pending || state.roles.assign.command ? " disabled" : ""}>Customize access</button>
          </div>`).join("")}
        </section>` : ""}
        ${renderManageAccountClubRolesSection(row, data)}
        ${renderManageAccountTeamRolesSection(row, data)}
        ${renderManageAccountRoleSection({
          eyebrow: "Platform access",
          label: "Platform administrator",
          active: platformAdminActive,
          canManage: viewerIsPlatformAdmin,
          userId: row.id,
          role: "platform_admin",
        })}
        ${renderManageAccountRoleSection({
          eyebrow: "Private coaching",
          label: "Independent/private coach",
          active: coachActive,
          canManage: viewerIsPlatformAdmin,
          userId: row.id,
          role: "independent_coach",
          removeLabel: "Remove private coaching",
          note: "Can only manage athletes linked through an active private coach relationship. No automatic access to clubs or teams.",
        })}
        </section>
        <section class="manage-user-group" aria-labelledby="manage-user-resources">
        <h4 id="manage-user-resources" tabindex="-1">Profile and resources</h4>
        <section class="manage-account-section">
          <p class="eyebrow">Athlete profile</p>
          <p>${row.isAthlete === true ? "Athlete profile linked" : "No athlete profile linked"}</p>
        </section>
        ${renderManageAccountBlocksSection(row, data)}
        ${renderManageAccountStorageSection(row, data)}
        </section>
        <section class="manage-user-group" aria-labelledby="manage-user-login">
        <h4 id="manage-user-login" tabindex="-1">Login settings</h4>
        ${/* S4: the account's one destructive switch, its login, comes last. */ ""}
        <section class="manage-account-section manage-account-danger">
          <p class="eyebrow">Account status</p>
          <div class="manage-account-row">
            <span class="manage-account-state"><strong>Login</strong><span class="user-status-badge ${loginActive ? "is-active" : "is-disabled"}">${loginActive ? "Active login" : "Login disabled"}</span></span>
            ${isSelf
              ? `<span class="muted">You can't disable your own login.</span>`
              : row.canManageLogin === true
                ? `<button class="plain-button compact-button ${loginActive ? "danger-button" : ""}" type="button" data-action="organization-user-login-toggle" data-user-id="${escapeAttr(row.id)}" data-next-active="${loginActive ? "false" : "true"}" ${pending ? "disabled" : ""}>${loginActive ? "Disable login" : "Enable login"}</button>`
                : `<span class="muted">You don't have permission to change this login.</span>`}
          </div>
          <p class="muted">Roles, athlete profile, memberships, and history are not changed by disabling or enabling this login.</p>
        </section>
        </section>
      </section>
    </div>
  `;
}

// Platform-admin-only Account view for an athlete-only account
// (security/verified-email-change) - reachable from Settings -> Athletes via
// the new "Account" button in renderOrganizationRowV2, above. Fetches its
// own narrow GET /api/organization/users/:userId/account payload (see that
// endpoint's own comment in backend/src/routes/organization.js for why it is
// deliberately NOT part of the bulk organization data every viewer reads).
//
// Only "Login email" (public.users.email) is shown here, never a "Contact
// email" - despite section 2 of this feature's spec assuming athletes.email
// exists as a separate contact field, a full-repo schema audit found no such
// column anywhere (athletes only ever gain an email by way of becoming a
// user, at which point it IS users.email). Fabricating a new column/field
// for this PR would be an out-of-scope schema expansion, so this card only
// ever shows the one real email a login-bearing athlete account has, always
// under the explicit "Login email" label the spec requires, and never
// labeled just "Email".
export function renderAthleteAccountModal(data) {
  const manage = state.athleteAccountManage;
  const athlete = (data.athletes || []).find((row) => String(row.id) === String(manage.athleteId));
  const title = athlete?.name || athlete?.full_name || "Athlete account";
  // "login": the login switch alone, drawn from the athlete row (no request); anything else is the platform admin's
  // full account dialog.
  const limited = manage.scope === "login";
  return `
    <div class="exercise-tag-overlay" role="presentation">
      <button class="exercise-tag-backdrop" type="button" data-action="organization-athlete-account-close" aria-label="Close athlete account"></button>
      <section class="panel exercise-tag-modal organization-manage-account-modal" role="dialog" aria-modal="true" aria-label="${limited ? "Athlete login" : "Athlete account"}">
${renderDialogHead({ eyebrow: limited ? "Login" : "Account (platform admin)", title, closeAction: "organization-athlete-account-close" })}
        ${limited
          ? `${manage.error ? `<p class="builder-error">${escapeHtml(manage.error)}</p>` : ""}${manage.message ? `<p class="builder-success" role="status">${escapeHtml(manage.message)}</p>` : ""}${renderAthleteLoginSwitchSection(athlete, manage)}`
          : manage.loading && !manage.data ? `<p class="muted">Loading account...</p>` : manage.data ? renderAthleteAccountModalBody(manage, athlete) : `<p class="builder-error">${escapeHtml(manage.error || "Could not load this account.")}</p>`}
      </section>
    </div>
  `;
}

// The login switch (S5): the state, what switching does, and one clear button. Disabling asks first (in the handler).
// The state is the platform admin's fetched account when there is one, otherwise the athlete row; both are read again
// after the switch.
function renderAthleteLoginSwitchSection(athlete, manage) {
  if (!athlete?.user_id && !manage.data) return `<section class="manage-account-section"><p class="eyebrow">Login</p><p class="muted">This athlete has no login yet.</p></section>`;
  if (athlete?.login_is_multi_role) {
    return `<section class="manage-account-section"><p class="eyebrow">Login</p><p class="muted">This login also has coach or administrator access, so it can't be disabled from an athlete. Use Users &gt; Manage account.</p></section>`;
  }
  const active = manage.data ? manage.data.loginActive === true : athlete.login_active === true;
  const id = athlete?.id || manage.athleteId;
  return `
    <section class="manage-account-section athlete-login-switch">
      <p class="eyebrow">Login</p>
      <div class="manage-account-row">
        <span class="user-status-badge ${active ? "is-active" : "is-disabled"}">${active ? "Active login" : "Login disabled"}</span>
        <button class="plain-button compact-button ${active ? "danger-button" : ""}" type="button" data-action="organization-toggle-athlete-login" data-athlete-id="${escapeAttr(id)}" data-current-active="${active ? "true" : "false"}" data-athlete-name="${escapeAttr(athlete?.name || athlete?.full_name || "this athlete")}" ${manage.pending ? "disabled" : ""}>${active ? "Disable login" : "Enable login"}</button>
      </div>
      <p class="muted">${active ? "Disabling stops this athlete signing in to the athlete app until it is enabled again." : "Enabling lets this athlete sign in again with their existing email and password."} Roles, memberships and history are not changed.</p>
    </section>
  `;
}

function renderAthleteAccountModalBody(manage, athlete) {
  const account = manage.data;
  const pending = manage.pending;
  return `
    ${manage.error ? `<p class="builder-error">${escapeHtml(manage.error)}</p>` : ""}
    ${manage.message ? `<p class="builder-success" role="status">${escapeHtml(manage.message)}</p>` : ""}
    ${renderAthleteLoginSwitchSection(athlete, manage)}
    <section class="manage-account-section">
      <p class="eyebrow">Email and password</p>
      <p class="account-current-email"><span>Login email</span> <strong>${escapeHtml(account.email || "")}</strong></p>
      <div class="manage-account-row">
        <button class="text-action" type="button" data-action="organization-athlete-account-password-reset" ${account.loginActive && !pending ? "" : "disabled"} title="${account.loginActive ? "Email this account a password reset link" : "This login is disabled"}">Send password reset</button>
      </div>
    </section>
    <section class="manage-account-section">
      <p class="eyebrow">Login email change</p>
      ${renderAdminEmailChangeStatusHtml(account.pendingEmailChange, pending)}
    </section>
  `;
}

function renderAdminEmailChangeStatusHtml(pendingChange, actionPending) {
  if (pendingChange) {
    return `
      <div class="account-email-pending" role="status">
        <p class="builder-success">Not changed yet. Waiting for confirmation at <strong>${escapeHtml(pendingChange.newEmail || "")}</strong> - link expires ${escapeHtml(formatExpiryLabel(pendingChange.expiresAt))}.${pendingChange.requestSource === "platform_admin" ? " Started by a platform admin." : " Started by the account holder."}</p>
        <div class="account-email-pending-actions">
          <button class="text-action" type="button" data-action="organization-athlete-account-resend" ${actionPending ? "disabled" : ""}>Resend</button>
          <button class="text-action danger-action" type="button" data-action="organization-athlete-account-cancel" ${actionPending ? "disabled" : ""}>Cancel request</button>
        </div>
      </div>
    `;
  }
  return `
    <form class="organization-form" data-organization-athlete-account-form="email-change-request">
      <label class="search-field"><span>New login email</span><input name="newEmail" type="email" required autocomplete="off"></label>
      <p class="muted">Changes the whole account's login identity. This affects every role the account holds. A confirmation link goes to the new address - nothing changes until they open it. The password is never set or seen here.</p>
      <button class="plain-button" type="submit" ${actionPending ? "disabled" : ""}>Start email change</button>
    </form>
  `;
}

// Same formatting as athlete-view.js's own private formatExpiryLabel - kept
// as a separate local copy rather than exported/shared, matching this
// codebase's existing convention of not cross-importing small view-local
// helpers between files.
function formatExpiryLabel(expiresAt) {
  if (!expiresAt) return "soon";
  try {
    return new Date(expiresAt).toLocaleString(undefined, { hour: "numeric", minute: "2-digit", month: "short", day: "numeric" });
  } catch {
    return "soon";
  }
}

// Roles V-2: the athletes of a view workspace (athletes.view), read only. Name, ID, team and club, and the athlete's
// position when the club's positions were read; no control of any kind (the server refuses every write anyway).
export function renderViewAthleteListHtml(rows) {
  const p = state.positions;
  const positionOf = (athlete) => {
    if (!p?.assignmentsLoaded) return "";
    const id = p.assignments[athlete.id];
    return id ? p.list.find((x) => x.id === id)?.name || "" : "";
  };
  return `
    <section class="panel organization-list-card organization-view-athletes" data-athlete-filter-scope aria-label="Athletes (read only)">
      <p class="muted organization-view-athletes-note">You can look at the athletes here. Changes are made by the club's administrators.</p>
      ${renderAthleteFilter("settings-athletes", rows)}
      <div class="organization-list">
        ${rows.length ? rows.map((athlete) => {
    const position = positionOf(athlete);
    return `
          <article class="organization-row" ${athleteFilterAttrs(athlete, "settings-athletes")}>
            ${renderOrganizationRowContent(athlete, "athlete")}
            ${position ? `<span class="organization-row-actions"><span class="athlete-position-badge">${escapeHtml(position)}</span></span>` : ""}
          </article>`;
  }).join("") : `<p class="muted organization-empty-row">No athletes here yet.</p>`}
      </div>
    </section>
  `;
}

function renderOrganizationList(title, rows, type, { isPlatformAdmin = false, bare = false } = {}) {
  return `
    <section class="panel organization-list-card" data-athlete-filter-scope>
      ${bare ? "" : `<div class="organization-list-head"><p class="eyebrow">${escapeHtml(title)}</p><strong>${rows.length}</strong></div>`}
      ${type === "athlete" ? renderAthleteFilter("settings-athletes", rows) : ""}
      <div class="organization-list">
        ${rows.length ? rows.map((row) => renderOrganizationRowV2(row, type, { isPlatformAdmin })).join("") : `<p class="muted">No ${escapeHtml(title.toLowerCase())} yet.</p>`}
      </div>
    </section>
  `;
}

// This flat list has no single club/team context selected, so it never
// offers a club/team-scoped archive action here (that would be a guess about
// which relationship to end) - only the one unambiguous action available
// without any selection: ending YOUR OWN private-coach relationship. A
// platform admin additionally gets the clearly-separate, clearly-named
// whole-profile archive action.
function renderAthleteArchiveActions(row, isPlatformAdmin) {
  const actions = [];
  if (row.has_my_active_coach_relationship) {
    actions.push(`<button class="plain-button icon-button" type="button" data-action="organization-archive-coach-relationship" data-athlete-id="${escapeAttr(row.id)}" aria-label="Archive from my athletes" title="Archive from my athletes - ends only YOUR private-coach relationship. Login, history, and any other relationships are kept, and you can restore it later.">${ICON_ARCHIVE}</button>`);
  }
  if (isPlatformAdmin) {
    actions.push(`<button class="plain-button icon-button danger-action" type="button" data-action="organization-archive-profile" data-athlete-id="${escapeAttr(row.id)}" aria-label="Archive profile" title="Archive the WHOLE sporting profile (platform admin only) - hides it from active lists platform-wide. This does NOT disable their login, delete sessions, or end any coach/team/club relationship - those are separate actions.">${ICON_TRASH}</button>`);
  }
  return actions.join("");
}

function renderOrganizationRowV2(row, type, { isPlatformAdmin = false } = {}) {
  const canEdit = type !== "user";
  const isAthlete = type === "athlete";
  return `
    <article class="organization-row" ${isAthlete ? athleteFilterAttrs(row, "settings-athletes") : ""}>
      ${renderOrganizationRowContent(row, type)}
      <span class="organization-row-actions">
        ${isAthlete ? renderAthleteLoginStatus(row) : ""}
        ${isAthlete ? inviteTriggerHtml(row) : ""}
        ${isAthlete ? athleteAccountButtonHtml(row, isPlatformAdmin) : ""}
        ${canEdit ? `<button class="plain-button icon-button" type="button" data-action="organization-edit" data-org-type="${escapeAttr(type)}" data-org-id="${escapeAttr(row.id)}" aria-label="Edit" title="Edit">${ICON_PENCIL}</button>` : ""}
        ${isAthlete
          ? renderAthleteArchiveActions(row, isPlatformAdmin)
          : `<button class="plain-button icon-button danger-action" type="button" data-action="organization-delete" data-org-type="${escapeAttr(type)}" data-org-id="${escapeAttr(row.id)}" aria-label="Delete" title="Delete">${ICON_TRASH}</button>`}
      </span>
    </article>
  `;
}

function renderOrganizationRowContent(row, type) {
  const title = row.name || row.full_name || row.display_name || row.athlete_id || "Untitled";
  const subtitle = type === "athlete"
    ? [row.athlete_id || row.source_external_id, row.team_name, row.club_name].filter(Boolean).join(" - ")
    : type === "user"
      ? [row.email, row.role_hint].filter(Boolean).join(" - ")
      : [row.short_name, row.club_name, row.city, row.country].filter(Boolean).join(" - ");
  const image = row.image_url || row.logo_url || "";
  return `
    ${image ? renderImage(image, "organization-avatar") : `<span class="organization-avatar" aria-hidden="true">${escapeHtml(programInitials(title))}</span>`}
    <span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(subtitle || type)}</small></span>
  `;
}

export function athleteEditorResults(data, editor = state.organizationEditor) {
  const current = String(editor.row?.id);
  const accessible = new Set((data?.athletes || [])
    .filter(athlete => athlete.has_active_access && athlete.is_active !== false)
    .map(athlete => String(athlete.id)));
  return (editor.athleteIds || []).filter(id => id === current || accessible.has(id));
}

export function renderOrganizationEditModal(data) {
  const { type, row } = state.organizationEditor;
  if (!row) return "";
  const title = `Edit ${type}`;
  const athleteIds = type === "athlete" ? athleteEditorResults(data) : [];
  const index = athleteIds.indexOf(String(row.id));
  const athleteNavigation = type === "athlete" && index >= 0 && athleteIds.length > 1 ? `
    <nav class="organization-athlete-editor-nav" aria-label="Athlete results">
      <button class="plain-button" type="button" data-action="organization-edit-athlete-step" data-direction="previous"${index === 0 ? " disabled" : ""}>‹ Previous</button>
      <span class="muted">${index + 1} of ${athleteIds.length}</span>
      <button class="plain-button" type="button" data-action="organization-edit-athlete-step" data-direction="next"${index === athleteIds.length - 1 ? " disabled" : ""}>Next ›</button>
    </nav>` : "";
  return `
    <div class="exercise-tag-overlay">
      <button class="exercise-tag-backdrop" type="button" data-action="organization-edit-close" aria-label="Close editor"></button>
      <section class="panel exercise-tag-modal organization-edit-modal" role="dialog" aria-modal="true" aria-label="${escapeAttr(title)}">
${renderDialogHead({ eyebrow: "Organization", title, subtitle: row.name || row.full_name || "", closeAction: "organization-edit-close" })}
        ${athleteNavigation}
        ${type === "athlete" && row.has_active_access && row.is_active !== false && ["team","club","platform"].includes(state.currentUser?.activeWorkspace?.type)
          ? (data.teams || []).some(t=>t.is_active !== false && hasActiveMembership(row,{teamId:t.id}) &&
              (!state.organization.selectedTeamId || t.id===state.organization.selectedTeamId) && (!state.organization.selectedClubId || t.club_id===state.organization.selectedClubId))
            ? '<button class="plain-button" type="button" data-action="organization-roster-profile">Edit profile · Date of birth, matches and fitness</button>'
            : '<p class="muted">Select an active team membership to edit date of birth, matches and fitness.</p>'
          : ""}
        ${type === "club" ? renderOrganizationClubEditForm(row) : type === "team" ? renderOrganizationTeamEditForm(row, data.clubs || []) : `${renderOrganizationAthleteEditForm(row, data.clubs || [], data.teams || [])}${renderAthletePositionFormHtml(row.id)}${renderAthleteLibraryAccessForm(row)}`}
      </section>
    </div>
  `;
}

function renderOrganizationClubEditForm(row) {
  return `
    <form class="organization-form" data-organization-form="edit-club" data-organization-edit-id="${escapeAttr(row.id)}">
      <label class="search-field"><span>Club name</span><input name="name" required value="${escapeAttr(row.name || "")}"></label>
      <label class="search-field"><span>Short name</span><input name="shortName" value="${escapeAttr(row.short_name || "")}"></label>
      <label class="search-field"><span>Logo URL</span><input name="logoUrl" type="url" value="${escapeAttr(row.logo_url || "")}"></label>
      <div class="organization-form-row"><label class="search-field"><span>City</span><input name="city" value="${escapeAttr(row.city || "")}"></label><label class="search-field"><span>Country</span><input name="country" value="${escapeAttr(row.country || "")}"></label></div>
${dialogFormFooter("Save changes", "organization-edit-close")}
    </form>
  `;
}

// D43: a team's club is fixed after creation, so the edit form shows it as
// text and sends no clubId (the server keeps the stored club).
function renderOrganizationTeamEditForm(row, clubs) {
  const clubName = clubs.find((club) => String(club.id) === String(row.club_id))?.name || row.club_name || "";
  return `
    <form class="organization-form" data-organization-form="edit-team" data-organization-edit-id="${escapeAttr(row.id)}">
      <div class="search-field organization-fixed-club"><span>Club</span><p>${escapeHtml(clubName || "—")}</p><small class="muted">A team's club can't be changed.</small></div>
      <label class="search-field"><span>Team name</span><input name="name" required value="${escapeAttr(row.name || "")}"></label>
      <label class="search-field"><span>Short name</span><input name="shortName" value="${escapeAttr(row.short_name || "")}"></label>
      <label class="search-field"><span>Logo URL</span><input name="logoUrl" type="url" value="${escapeAttr(row.logo_url || "")}"></label>
${dialogFormFooter("Save changes", "organization-edit-close")}
    </form>
  `;
}

// The athlete's exercise language (owner, 2026-11-03) belongs to the
// athlete's login, so an athlete without one has no field. The value the form
// opened with is kept: a save that did not change it does not send it, so a
// name change never undoes the athlete's own choice made meanwhile.
function renderAthleteContentLanguageField(row) {
  if (!row.user_id) return "";
  // A login that also holds coach or administrator access: refused like the
  // login switch (the server refuses it as well), with the switch's wording.
  if (row.login_is_multi_role) {
    return `<div class="search-field organization-fixed-club"><span>Exercise language</span><p>Multi-role account</p><small class="muted">This login also has coach or administrator access - its exercise language can't be changed from here.</small></div>`;
  }
  const language = row.content_language === "en" ? "en" : "sr";
  return `<label class="search-field"><span>Exercise language</span><select class="builder-text-input" name="contentLanguage" data-content-language-initial="${language}">${renderContentLanguageOptions(language)}</select></label>`;
}

function renderOrganizationAthleteEditForm(row, clubs, teams) {
  const clubOptions = clubs.map((club) => ({ value: club.id, label: club.name }));
  const teamOptions = teams.map((team) => ({ value: team.id, label: `${team.name}${team.club_name ? ` - ${team.club_name}` : ""}`, clubId: team.club_id }));
  return `
    <form class="organization-form organization-dialog-part" data-organization-form="edit-athlete" data-organization-edit-id="${escapeAttr(row.id)}">
      <div><h4>Profile</h4><p class="muted">Name, external ID, picture, language, club and team. Saved with Save changes below.</p></div>
      <label class="search-field"><span>Athlete name</span><input name="fullName" required value="${escapeAttr(row.name || "")}"></label>
      <label class="search-field"><span>External ID</span><input name="athleteId" value="${escapeAttr(row.source_external_id || row.athlete_id || "")}"></label>
      <label class="search-field"><span>Image URL</span><input name="imageUrl" type="url" value="${escapeAttr(row.image_url || "")}"></label>
      ${renderAthleteContentLanguageField(row)}
      <div class="organization-form-row">
        ${renderFilterableSelect({ name: "clubId", label: "Club", options: clubOptions, value: row.club_id, placeholder: "Type club name", includeEmpty: "No club", extraSelectAttrs: "data-organization-club-select" })}
        ${renderFilterableSelect({ name: "teamId", label: "Team", options: teamOptions, value: row.team_id, placeholder: "Type team name", includeEmpty: "No team", extraSelectAttrs: "data-organization-team-select" })}
      </div>
${dialogFormFooter("Save changes", "organization-edit-close")}
    </form>
  `;
}

function renderAthleteLibraryAccessForm(row) {
  return `
    <form class="organization-form athlete-access-form organization-dialog-part" data-organization-form="athleteLibraryAccess" data-athlete-id="${escapeAttr(row.id)}">
      <div><h4>Library access</h4><p class="muted">What this athlete can browse and who they can contact in the athlete app. Saved separately with Save library access, which closes this window: save profile changes first.</p></div>
      <div>
        <h5>Visible program libraries</h5>
        <p class="muted">Control what this athlete can browse from Program Library. Assigned weekly and specific programs stay visible as before.</p>
      </div>
      <div class="athlete-access-grid">
        ${renderAccessCheckbox("canViewCoachLibrary", "Coach library", row.can_view_coach_library !== false)}
        ${renderAccessCheckbox("canViewTeamLibrary", "Team library", row.can_view_team_library === true)}
        ${renderAccessCheckbox("canViewClubLibrary", "Club library", row.can_view_club_library === true)}
        ${renderAccessCheckbox("canViewOptimoveLibrary", "OptiMove", row.can_view_optimove_library === true)}
        ${renderAccessCheckbox("canViewMarketplace", "Marketplace", row.can_view_marketplace === true)}
      </div>
      <div>
        <h5>Visible coaches and staff</h5>
        <p class="muted">Control which coach profiles this athlete can discover or contact. This also leaves room for future staff types such as medical or physio profiles.</p>
      </div>
      <div class="athlete-access-grid">
        ${renderAccessCheckbox("canViewCoachProfiles", "Own coach profile", row.can_view_coach_profiles !== false)}
        ${renderAccessCheckbox("canViewClubCoachProfiles", "Club coaches", row.can_view_club_coach_profiles === true)}
        ${renderAccessCheckbox("canViewPublicCoachProfiles", "Public coaches", row.can_view_public_coach_profiles === true)}
        ${renderAccessCheckbox("canContactVisibleCoaches", "Can contact visible coaches", row.can_contact_visible_coaches !== false)}
      </div>
      <div>
        <h5>Visible exercise library</h5>
        <p class="muted">Choose whether this athlete can browse exercise content beyond exercises already shown inside assigned plans.</p>
      </div>
      <div class="athlete-access-grid">
        ${renderAccessCheckbox("canViewAssignedExercises", "Assigned exercises", row.can_view_assigned_exercises !== false)}
        ${renderAccessCheckbox("canViewCoachExerciseLibrary", "Coach exercise library", row.can_view_coach_exercise_library === true)}
        ${renderAccessCheckbox("canViewTeamExerciseLibrary", "Team exercise library", row.can_view_team_exercise_library === true)}
        ${renderAccessCheckbox("canViewClubExerciseLibrary", "Club exercise library", row.can_view_club_exercise_library === true)}
        ${renderAccessCheckbox("canViewOptimoveExerciseLibrary", "OptiMove exercise library", row.can_view_optimove_exercise_library === true)}
        ${renderAccessCheckbox("canViewExerciseGroups", "Selected exercise groups", row.can_view_exercise_groups === true)}
      </div>
      <div>
        <h5>Access rules</h5>
      </div>
      <div class="athlete-access-grid">
        ${renderAccessCheckbox("freeOnly", "Free programs only", row.free_only !== false)}
        ${renderAccessCheckbox("requireApproval", "Require approval", row.require_approval !== false)}
      </div>
      <div class="organization-form-footer organization-dialog-footer">
        <p class="builder-error" aria-live="polite"></p>
        <button class="plain-button data-sources-primary" type="submit">Save library access</button>
      </div>
    </form>
  `;
}

function renderAccessCheckbox(name, label, checked) {
  return `
    <label class="program-checkbox">
      <input type="checkbox" name="${escapeAttr(name)}" value="true" ${checked ? "checked" : ""}>
      <span>${escapeHtml(label)}</span>
    </label>
  `;
}
