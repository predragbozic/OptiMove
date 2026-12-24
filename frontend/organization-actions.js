import { api } from "./api.js";
import { captureChangedFields, resetLiveForm } from "./form-keep.js";
import { CALENDAR_SETTINGS_ICON_HOST } from "./calendar-settings-actions.js";
import { enterCalendarSettingsSection } from "./calendar-settings-data.js";
import { enterRolesSection, loadRolesOfClub, markRolesUsersStale, rolesContext } from "./roles-data.js";
import { person, writeOpen } from "./roles-layers-data.js";
import { gpsBusy } from "./gps-coach-actions.js";
import { enterDataSourcesSection, resetGpsTeam } from "./data-sources-data.js";
import { enterAppHealthSection } from "./app-health-data.js";
import { closeIconPicker, iconPickerOpenFor } from "./icon-picker.js";
import { enterIconGallery } from "./icon-gallery.js";
import { openExerciseBlockGrants, USER_SELECTION_LIMIT } from "./exercise-block-grants.js";
import { emptyAccountStorage, enterStorageAdminSection, loadManageAccountStorage, storageAdminContext } from "./media-storage-admin-data.js";
import { accountAccessClubs, athleteEditorResults, canGiveRoleFromAccount, userCanReceiveBlocks, viewerManagesBlocks, visibleOrganizationUsers } from "./organization-view.js";
import { confirmLeaveSourceConnections } from "./source-connections-actions.js";
import { enterSourceConnectionsSection } from "./source-connections-data.js";
import { filterOrganizationSelect, syncOrganizationTeamSelect, validateFilterableSelects } from "./organization-select.js";
import { state } from "./state.js";
import { assignScopeOptions, assignableRoles, assignmentRoleLabel } from "./roles-view.js";

const scopedAccountRequests = new WeakMap();

export async function changeNewAccountScope(field, selectedRoleId = "") {
  const form = field.form;
  const role = form.elements.roleId;
  const scope = assignScopeOptions(state.organization.data || {}).find((item) => item.value === field.value);
  form.querySelector("[data-new-account-basic]").hidden = Boolean(scope);
  form.querySelector("[data-new-account-scoped]").hidden = !scope;
  form.elements.roleHint.disabled = Boolean(scope);
  role.required = Boolean(scope);
  role.disabled = true;
  role.replaceChildren(new Option("Loading roles…", ""));
  const error = form.querySelector(".builder-error");
  if (error) error.textContent = "";
  if (!scope) return;
  if (!state.roles.assign.byClub[scope.clubId]?.roles) await loadRolesOfClub(scope.clubId);
  if (!form.isConnected || field.value !== scope.value) return;
  const list = state.roles.assign.byClub[scope.clubId];
  const roles = assignableRoles(list?.roles, scope.type);
  role.replaceChildren(
    new Option(roles.length ? "Choose a role" : "No role can be given here", ""),
    ...roles.map((item) => {
      const option = new Option(assignmentRoleLabel(item, roles), item.id);
      if (item.isBasic) option.dataset.basicRole = item.basicKey;
      return option;
    }),
  );
  if (roles.some((item) => item.id === selectedRoleId)) role.value = selectedRoleId;
  role.disabled = roles.length === 0;
  if (list?.error && error) error.textContent = list.error;
}

// Settings can repaint an open form while its catalog is loading.
export function restoreNewAccountScope(field, previous) {
  if (!field?.value || field.value !== previous?.value) return;
  const request = scopedAccountRequests.get(previous.form);
  if (request) scopedAccountRequests.set(field.form, request);
  return changeNewAccountScope(field, previous.form.elements.roleId.value);
}

export async function submitOrganizationForm(form, { loadAthletes, renderOrganizationPanel }) {
  if (!validateFilterableSelects(form)) return;
  const type = form.dataset.organizationForm;
  const editor = state.organizationEditor;
  const athleteEditorForm = editor?.open && editor.type === "athlete" &&
    ((type === "edit-athlete" && form.dataset.organizationEditId === String(editor.row?.id)) ||
      (type === "athleteLibraryAccess" && form.dataset.athleteId === String(editor.row?.id)));
  if (athleteEditorForm && (editor.saving || state.positions.busy)) return;
  const button = form.querySelector("button[type='submit']");
  const error = form.querySelector(".builder-error");
  if (error) error.textContent = "";
  if (button) button.disabled = true;
  const formData = new FormData(form);
  const payload = Object.fromEntries(formData.entries());
  const editId = form.dataset.organizationEditId;
  if (type === "edit-athlete") {
    // Compare the snapshot originally shown, including when another tab has since edited the roster.
    payload.expectedProfile = Object.fromEntries(["fullName","athleteId","imageUrl"].map(key=>[key,form.elements.namedItem(key).defaultValue]));
  }
  // An athlete's exercise language is sent only when it was changed here
  // (organization-view.js, renderAthleteContentLanguageField).
  const language = form.querySelector("select[name='contentLanguage']");
  if (type === "edit-athlete" && language?.value === language?.dataset.contentLanguageInitial) delete payload.contentLanguage;
  const athleteId = form.dataset.athleteId;
  const teamId = form.dataset.teamId;
  let endpoint = {
    club: "/api/organization/clubs",
    team: "/api/organization/teams",
    athlete: "/api/organization/athletes",
    user: "/api/organization/users",
    clubRole: "/api/organization/club-roles",
    teamRole: "/api/organization/team-roles",
    athleteLogin: "/api/organization/athlete-logins",
    athleteInvite: "/api/organization/athlete-invites",
    joinLink: "/api/organization/athlete-join-links",
    assignTeamAthlete: `/api/organization/teams/${encodeURIComponent(teamId || "")}/athletes`,
    athleteLibraryAccess: `/api/organization/athletes/${encodeURIComponent(athleteId || "")}/library-access`,
    "edit-club": `/api/organization/clubs/${encodeURIComponent(editId)}`,
    "edit-team": `/api/organization/teams/${encodeURIComponent(editId)}`,
    "edit-athlete": `/api/organization/athletes/${encodeURIComponent(editId)}`,
  }[type];
  if (type === "user" && payload.accountScope) {
    const [scopeType, scopeId] = payload.accountScope.split(":");
    if (!payload.roleId) {
      if (error) error.textContent = "Choose a role for this club or team.";
      if (button) button.disabled = false;
      return;
    }
    Object.assign(payload, { scopeType, scopeId });
    const basicRole = form.elements.roleId.selectedOptions[0]?.dataset.basicRole;
    if (basicRole) {
      payload.roleHint = basicRole;
      delete payload.roleId;
    } else {
      const identity = JSON.stringify([payload.email, payload.fullName, payload.roleId, scopeType, scopeId]);
      const earlier = scopedAccountRequests.get(form);
      const requestKey = earlier?.identity === identity ? earlier.requestKey : crypto.randomUUID();
      scopedAccountRequests.set(form, { identity, requestKey });
      payload.requestKey = requestKey;
      endpoint = "/api/organization/roles/accounts";
    }
  }
  delete payload.accountScope;
  const method = type.startsWith("edit-") || type === "athleteLibraryAccess" ? "PUT" : "POST";
  if (type === "athleteLibraryAccess") {
    payload.canViewCoachLibrary = formData.has("canViewCoachLibrary");
    payload.canViewClubLibrary = formData.has("canViewClubLibrary");
    payload.canViewOptimoveLibrary = formData.has("canViewOptimoveLibrary");
    payload.canViewMarketplace = formData.has("canViewMarketplace");
    payload.canViewCoachProfiles = formData.has("canViewCoachProfiles");
    payload.canViewClubCoachProfiles = formData.has("canViewClubCoachProfiles");
    payload.canViewPublicCoachProfiles = formData.has("canViewPublicCoachProfiles");
    payload.canContactVisibleCoaches = formData.has("canContactVisibleCoaches");
    payload.canViewAssignedExercises = formData.has("canViewAssignedExercises");
    payload.canViewCoachExerciseLibrary = formData.has("canViewCoachExerciseLibrary");
    payload.canViewClubExerciseLibrary = formData.has("canViewClubExerciseLibrary");
    payload.canViewOptimoveExerciseLibrary = formData.has("canViewOptimoveExerciseLibrary");
    payload.canViewExerciseGroups = formData.has("canViewExerciseGroups");
    payload.freeOnly = formData.has("freeOnly");
    payload.requireApproval = formData.has("requireApproval");
  }
  if (type === "athleteInvite") {
    // The invite always carries the account's CURRENT active workspace as
    // its presentation context - the backend independently re-derives and
    // re-checks permission from req.authz regardless of what's sent here.
    const workspace = state.currentUser?.activeWorkspace;
    payload.contextType = workspace?.type || "";
    payload.contextId = workspace?.scopeId || null;
  }
  if (type === "joinLink") {
    // Same principle as athleteInvite above - the backend independently
    // re-derives and re-checks permission from req.authz regardless of what
    // is sent here.
    const workspace = state.currentUser?.activeWorkspace;
    payload.contextType = workspace?.type || "";
    payload.contextId = workspace?.scopeId || null;
    payload.expiresInDays = Number(payload.expiresInDays) || 7;
    payload.maxUses = payload.maxUses ? Number(payload.maxUses) : null;
  }
  if (athleteEditorForm) editor.saving = true;
  try {
    const result = await api(endpoint, { method, body: JSON.stringify(payload) });
    if (type === "joinLink") {
      state.organizationJoinLinks.justCreatedId = result.link?.id || "";
      state.organizationJoinLinks.justCreatedUrl = result.joinUrl || "";
      state.organizationJoinLinks.copiedId = "";
      state.organizationJoinLinks.error = "";
      state.organization.addFormOpen = false;
      resetLiveForm(form);
      await renderOrganizationPanel({ refresh: true });
      return;
    }
    if (type === "athleteInvite") {
      state.organizationInvite = {
        open: true,
        athleteId: payload.athleteId || state.organizationInvite.athleteId,
        pending: false,
        error: "",
        inviteUrl: result.inviteUrl || "",
        mailtoUrl: result.mailtoUrl || "",
        copied: false,
      };
      await renderOrganizationPanel({ refresh: true });
      return;
    }
    // The form on screen now, which a repaint during the request may have replaced (form-keep.js).
    resetLiveForm(form);
    if (!athleteEditorForm || state.organizationEditor === editor) {
      state.organizationEditor = { open: false, type: "", row: null };
    }
    if (["club", "team", "athlete", "user"].includes(type)) state.organization.addFormOpen = false;
    await loadAthletes();
    if (state.activeTab === "organization") await renderOrganizationPanel();
  } catch (submitError) {
    if (type === "athleteInvite") {
      state.organizationInvite.error = describeInviteError(submitError);
      void renderOrganizationPanel({ refresh: false });
    } else if (type === "joinLink") {
      if (error) error.textContent = submitError.message || "Could not create the join link.";
    } else if (error && submitError.data?.error === "team_name_taken" && (type === "team" || type === "edit-team")) {
      // D44: a name already used in the club. On create, an archived team of
      // that name is offered for restoring instead.
      error.textContent = submitError.data.message || "A team with this name already exists in this club.";
      if (type === "team" && submitError.data.archived && submitError.data.teamId && typeof document !== "undefined") {
        const restore = document.createElement("button");
        restore.type = "button";
        restore.className = "plain-button compact-button";
        restore.dataset.action = "organization-restore-team";
        restore.dataset.teamId = submitError.data.teamId;
        restore.dataset.closeAddForm = "1";
        restore.textContent = "Restore";
        error.append(" ", restore);
      }
    } else if (error) {
      // A coded refusal carries its sentence (MULTI_ROLE_ACCOUNT: the athlete's
      // login also has coach or administrator access).
      error.textContent = ((endpoint === "/api/organization/roles/accounts" || submitError.data?.error === "MULTI_ROLE_ACCOUNT") && submitError.data?.message) || submitError.message || "Could not save.";
    }
  } finally {
    if (athleteEditorForm) editor.saving = false;
    if (button) button.disabled = false;
  }
}

export async function submitOrganizationAccessForm(form, { refreshOrganizationData, renderOrganizationPanel }) {
  const button = form.querySelector("button[type='submit']");
  const athleteIds = (form.dataset.athleteIds || "").split(",").map((id) => id.trim()).filter(Boolean);
  const patch = {};
  form.querySelectorAll("[data-athlete-access-key]").forEach((input) => {
    patch[input.dataset.athleteAccessKey] = input.checked;
  });
  if (!athleteIds.length || !Object.keys(patch).length) return;
  if (button) button.disabled = true;
  state.organization.accessError = "";
  state.organization.accessMessage = "";
  try {
    const result = await api("/api/organization/athlete-library-access/bulk", {
      method: "PUT",
      body: JSON.stringify({ athleteIds, patch }),
    });
    state.organization.accessMessage = `Updated ${result?.updated?.length || 0} shown athletes.`;
    await refreshOrganizationData?.();
    await renderOrganizationPanel({ refresh: false });
  } catch (error) {
    state.organization.accessError = error?.message || "Unable to update athlete access.";
    await renderOrganizationPanel({ refresh: false });
  } finally {
    if (button) button.disabled = false;
  }
}

// Platform-admin "Start email change" form inside the athlete Account
// modal (security/verified-email-change). Deliberately not routed through
// the generic submitOrganizationForm above - that dispatcher maps form
// types straight to REST resources 1:1, while this posts to a
// user-id-scoped action endpoint and needs its own error vocabulary
// (describeAthleteAccountError) and its own success handling (drop into the
// modal's pending-request view instead of closing/resetting a plain form).
export async function submitAthleteAccountEmailChangeForm(form, { renderOrganizationPanel }) {
  const manage = state.athleteAccountManage;
  if (!manage.userId || manage.pending) return;
  const newEmail = String(new FormData(form).get("newEmail") || "").trim();
  manage.pending = true;
  manage.error = "";
  manage.message = "";
  void renderOrganizationPanel({ refresh: false });
  try {
    const result = await api(`/api/organization/users/${encodeURIComponent(manage.userId)}/email-change/request`, {
      method: "POST",
      body: JSON.stringify({ newEmail }),
    });
    manage.pending = false;
    if (manage.data) manage.data.pendingEmailChange = { newEmail: result.newEmail, expiresAt: result.expiresAt, requestSource: "platform_admin" };
    manage.message = "Verification link sent. The login email has not changed yet.";
  } catch (submitError) {
    manage.pending = false;
    manage.error = describeAthleteAccountError(submitError);
  }
  void renderOrganizationPanel({ refresh: false });
}

export function handleOrganizationFilterInput(input) {
  return filterOrganizationSelect(input);
}

export function handleOrganizationSelectChange(select) {
  syncOrganizationTeamSelect(select);
}

// Manage account -> Application blocks: Grant block waits for a chosen block.
export function syncGrantBlockButton(select) {
  const button = select.closest('[data-manage-account-add="block"]')?.querySelector('[data-action="organization-block-grant-add"]');
  if (button) button.disabled = !select.value || Boolean(state.organizationUserManage.blocks?.pending);
}

export function syncOrganizationAccessGroupMaster(input) {
  const form = input?.closest?.("[data-organization-access-form]");
  const group = input?.dataset?.athleteAccessGroup || "";
  if (!form || !group) return;
  syncAccessGroupMaster(form, group);
}

export function findOrganizationRow(type, id) {
  const data = state.organization.data || {};
  const rows = type === "club" ? data.clubs : type === "team" ? data.teams : type === "athlete" ? data.athletes : [];
  return (rows || []).find((row) => String(row.id) === String(id)) || null;
}

// Athlete rows no longer go through this generic delete - archiving an
// athlete always means archiving ONE specific relationship (coach/team/club)
// or, for a platform admin only, the whole profile, each with its own
// dedicated action below. This remains for club/team/user, which are
// simple single-resource soft-deletes.
export async function deleteOrganizationRow(type, id, { loadAthletes, renderOrganizationPanel }) {
  // "user" is deliberately absent - a user account is never hard- or soft-
  // deleted from here. Its login is enabled/disabled via the Manage account
  // modal (PUT /organization/users/:userId/login-status), which never
  // touches roles, athlete profile, or membership history.
  const labels = { club: "club", team: "team" };
  if (!id || !labels[type]) return;
  const confirmMessage = type === "team"
    ? TEAM_ARCHIVE_CONFIRM
    : `Delete this ${labels[type]}? Existing plans are preserved, but it will be hidden from active lists.`;
  if (!window.confirm(confirmMessage)) return;
  await api(`/api/organization/${type}s/${encodeURIComponent(id)}`, { method: "DELETE" });
  await loadAthletes();
  if (state.activeTab === "organization") await renderOrganizationPanel();
}

async function archiveAthleteRelationship(endpoint, confirmMessage, { loadAthletes, renderOrganizationPanel }) {
  if (!window.confirm(confirmMessage)) return;
  await api(endpoint, { method: "DELETE" });
  await loadAthletes();
  if (state.activeTab === "organization") await renderOrganizationPanel();
}

// D45: an archive ends the team's memberships; a restore brings the team back without athletes.
export const TEAM_ARCHIVE_CONFIRM = "Archive this team? Its athletes leave the team; their history stays. You can restore the team later — it comes back without athletes.";
export const TEAM_RESTORE_CONFIRM = "Restore this team? It comes back without athletes; their history stays. Add this season's athletes after restoring.";

async function restoreAthleteRelationship(endpoint, { loadAthletes, renderOrganizationPanel }) {
  await api(endpoint, { method: "PUT" });
  await loadAthletes();
  if (state.activeTab === "organization") await renderOrganizationPanel();
}

export async function handleOrganizationAction(action, { loadAthletes, renderOrganizationPanel, refreshOrganizationData, renderAfterOrganizationAccessChange }) {
  const type = action.dataset.action;
  if (!type?.startsWith("organization-")) return false;
  const renderAccessState = async (options = {}) => {
    if (renderAfterOrganizationAccessChange) await renderAfterOrganizationAccessChange(options);
    else await renderOrganizationPanel(options);
  };
  if (type === "organization-edit") {
    const row = findOrganizationRow(action.dataset.orgType, action.dataset.orgId);
    if (!row) return true;
    const roster = action.dataset.orgType === "athlete" ? action.closest?.("[data-athlete-filter-scope]") : null;
    const athleteIds = roster ? [...new Set([...roster.querySelectorAll('[data-action="organization-edit"][data-org-type="athlete"]')]
      .filter((button) => !button.closest("[hidden], .is-archived"))
      .map((button) => button.dataset.orgId))] : [];
    state.organizationEditor = { open: true, type: action.dataset.orgType, row, athleteIds };
    void renderOrganizationPanel();
    return true;
  }
  if (type === "organization-edit-athlete-step") {
    const editor = state.organizationEditor;
    const dialog = action.closest(".organization-edit-modal");
    if (!editor.open || editor.type !== "athlete" || !dialog || editor.saving || state.positions.busy || dialog.querySelector('button[type="submit"]:disabled')) return true;
    const ids = athleteEditorResults(state.organization.data, editor);
    const current = ids.indexOf(String(editor.row.id));
    const direction = action.dataset.direction === "previous" ? -1 : 1;
    const row = current < 0 ? null : findOrganizationRow("athlete", ids[current + direction]);
    if (!row?.has_active_access || row.is_active === false) return true;
    if (captureChangedFields(dialog).length && !window.confirm("Discard unsaved changes and open another athlete?")) return true;
    editor.row = row;
    await renderOrganizationPanel({ refresh: false });
    document.querySelector('.organization-edit-modal .organization-dialog-close')?.focus();
    return true;
  }
  if (type === "organization-select-club") {
    state.organization.selectedClubId = action.dataset.clubId || "";
    state.organization.selectedTeamId = "";
    delete state.organization.teamDirectoryClubId;
    state.organization.assignOpen = false;
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-select-team") {
    if (!state.organization.selectedTeamId || state.organization.section === "clubs") {
      state.organization.teamDirectoryClubId = state.organization.selectedClubId || "";
    }
    state.organization.selectedTeamId = action.dataset.teamId || "";
    const team = findOrganizationRow("team", state.organization.selectedTeamId);
    if (team?.club_id) state.organization.selectedClubId = team.club_id;
    state.organization.assignOpen = false;
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-clear-selection") {
    state.organization.selectedClubId = "";
    state.organization.selectedTeamId = "";
    delete state.organization.teamDirectoryClubId;
    state.organization.assignOpen = false;
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-role-access-club") {
    const ctx = rolesContext();
    if (state.organization.section !== "roles" || !ctx?.platform || ctx.clubId || writeOpen(person)) return true;
    const clubId = action.parentElement?.querySelector("[data-person-access-club-picker]")?.value || "";
    if (clubId && !state.organization.data?.clubs?.some((club) => String(club.id) === clubId)) return true;
    state.organization.personAccessClubId = clubId;
    await renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-account-customize-access") {
    const manage = state.organizationUserManage;
    const data = state.organization.data;
    const row = data?.users?.find(user => String(user.id) === String(manage.userId));
    const clubId = action.dataset.clubId;
    if (state.organization.section !== "users" || !data || !manage.open || manage.pending || state.roles.assign.command
        || state.roles.who.command || writeOpen(person) || !accountAccessClubs(row, data).some(club => String(club.id) === clubId)) return true;
    if (manage.roleAssignmentPrevious) Object.assign(state.roles.assign, manage.roleAssignmentPrevious);
    state.organizationUserManage = { open: false, userId: "", pending: false, error: "" };
    state.organization.personAccessClubId = clubId;
    state.organization.personAccessTarget = { clubId, userId: String(row.id) };
    state.organization.section = "roles";
    enterRolesSection();
    await renderOrganizationPanel({ refresh: false });
    document.querySelector("[data-person-access-host]")?.scrollIntoView?.({ block: "nearest" });
    return true;
  }
  if (type === "organization-users-view") {
    const next = action.dataset.view;
    const revoke = state.roles.who.command;
    if (state.organization.section !== "users" || !["people", "assignments"].includes(next)
        || next === (state.organization.usersView || "people")) return true;
    if (revoke?.busy || revoke?.unconfirmed) {
      window.alert(revoke.unconfirmed ? "Check the result of the role removal before leaving Role assignments." : "Wait for the role removal to finish.");
      return true;
    }
    state.organization.usersView = next;
    await renderOrganizationPanel({ refresh: false });
    document.querySelector(`[data-action="organization-users-view"][data-view="${next}"]`)?.focus();
    return true;
  }
  if (type === "organization-section") {
    const next = action.dataset.section || "overview";
    const fromPicker = action.closest?.(".settings-section-picker");
    const revoke = state.roles.who.command;
    if (state.organization.section === "users" && next !== "users" && (revoke?.busy || revoke?.unconfirmed)) {
      window.alert(revoke.unconfirmed ? "Check the result of the role removal before leaving Role assignments." : "Wait for the role removal to finish.");
      return true;
    }
    // Leaving Source connections while a write runs or its answer is not
    // confirmed asks first; declined changes nothing.
    if (state.organization.section === "sourceConnections" && next !== "sourceConnections" && !confirmLeaveSourceConnections()) return true;
    if (state.organization.section === "dataSources" && state.dataSources.gpsClubId && next !== "dataSources") {
      if (gpsBusy(state.dataSources)) return true;
      resetGpsTeam();
    }
    const directoryScope = action.dataset.directoryScope;
    if (directoryScope === "all") state.organization.selectedClubId = "";
    if (directoryScope === "all" || directoryScope === "club") {
      state.organization.selectedTeamId = "";
      delete state.organization.teamDirectoryClubId;
    }
    if (next === "athletes" && state.organization.section === "teams") state.organization.rosterEntry = true;
    state.organization.section = next;
    state.organization.addFormOpen = false;
    // Opening Data sources reads the chosen team again: another admin may
    // have changed its connection or a grant since it was last read. Source
    // connections reads its club again for the same reason.
    if (state.organization.section === "dataSources") enterDataSourcesSection();
    // App health reads the recorded errors again on every entry.
    if (state.organization.section === "appHealth") void enterAppHealthSection(() => { if (state.activeTab === "organization" && state.organization.section === "appHealth") void renderOrganizationPanel({ refresh: false }); });
    if (state.organization.section === "sourceConnections") enterSourceConnectionsSection();
    // Storage (PR 5) reads everything again on entry for the same reason.
    if (state.organization.section === "storage") enterStorageAdminSection();
    // Icons shows no earlier Copy key result as if it had just happened.
    if (state.organization.section === "icons") enterIconGallery();
    // Calendar (K2b-1c) reads its catalog again - unless its form or a write
    // is still open, which the switch keeps as it was.
    if (state.organization.section === "calendar") enterCalendarSettingsSection();
    if (state.organization.section === "roles") enterRolesSection();
    if (state.organization.section === "users") markRolesUsersStale();
    // The icon picker belongs to the section it was opened from.
    if (next !== "calendar" && iconPickerOpenFor(CALENDAR_SETTINGS_ICON_HOST)) closeIconPicker();
    const rendered = renderOrganizationPanel({ refresh: false });
    if (fromPicker) {
      await rendered;
      const picker = document.querySelector(".settings-section-picker");
      (picker?.open ? picker.querySelector('[aria-current="page"]') : picker?.querySelector("summary"))?.focus({ preventScroll: true });
    }
    return true;
  }
  // S3: the Users add panel's tabs (New account, Give access, Athlete login).
  if (type === "organization-user-form-tab") {
    const tab = action.dataset.userFormTab || "";
    state.organization.userFormTab = tab;
    // Switch in place (no repaint), so what was typed in another tab is kept.
    const forms = typeof action.closest === "function" ? action.closest(".organization-user-forms") : null;
    if (forms) {
      for (const button of forms.querySelectorAll("[data-user-form-tab]")) {
        const on = button.dataset.userFormTab === tab;
        button.classList.toggle("is-active", on);
        button.setAttribute("aria-selected", String(on));
      }
      for (const panel of forms.querySelectorAll("[data-user-form-panel]")) panel.hidden = panel.dataset.userFormPanel !== tab;
    } else {
      void renderOrganizationPanel({ refresh: false });
    }
    return true;
  }
  if (type === "organization-toggle-add-form") {
    state.organization.addFormOpen = !state.organization.addFormOpen;
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-request-filter") {
    state.organization.requestStatus = action.dataset.requestStatus || "all";
    state.organization.requestError = "";
    state.organization.requestMessage = "";
    void renderAccessState({ refresh: false });
    return true;
  }
  if (type === "organization-request-athlete-filter") {
    state.organization.requestAthleteId = action.dataset.requestAthleteId || "all";
    state.organization.requestError = "";
    state.organization.requestMessage = "";
    void renderAccessState({ refresh: false });
    return true;
  }
  if (type === "organization-roster-profile") {
    const editor = state.organizationEditor;
    const dialog = action.closest(".organization-edit-modal");
    if (!editor.open || editor.type !== "athlete" || !dialog || editor.saving || state.positions.busy || dialog.querySelector('button[type="submit"]:disabled')) return true;
    if (captureChangedFields(dialog).length && !window.confirm("Discard unsaved changes and open the athlete profile?")) return true;
    state.organization.rosterPlayer = editor.row.id;
    state.organization.rosterEntry = true;
    state.organization.section = "athletes";
    state.organizationEditor = { open: false, type: "", row: null };
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-edit-close") {
    state.organizationEditor = { open: false, type: "", row: null };
    void renderOrganizationPanel();
    return true;
  }
  if (type === "organization-toggle-assign-athlete") {
    state.organization.assignOpen = !state.organization.assignOpen;
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-toggle-archived-athletes") {
    state.organization.showArchivedAthletes = !state.organization.showArchivedAthletes;
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-toggle-archived-teams") {
    state.organization.showArchivedTeams = !state.organization.showArchivedTeams;
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-restore-team") {
    const teamId = action.dataset.teamId;
    if (!teamId) return true;
    if (!window.confirm(TEAM_RESTORE_CONFIRM)) return true;
    action.disabled = true;
    try {
      await api(`/api/organization/teams/${encodeURIComponent(teamId)}/restore`, { method: "PUT" });
      // Restore from the create form's message closes that form in the same
      // repaint; Restore from the archived list leaves the add form as it is.
      if (action.dataset.closeAddForm) state.organization.addFormOpen = false;
      await loadAthletes();
      if (state.activeTab === "organization") await renderOrganizationPanel();
    } catch (error) {
      window.alert(error?.data?.message || error?.message || "Could not restore this team.");
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-toggle-archived-team-members") {
    state.organization.showArchivedTeamMembers = !state.organization.showArchivedTeamMembers;
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-toggle-archived-club-members") {
    state.organization.showArchivedClubMembers = !state.organization.showArchivedClubMembers;
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-toggle-disabled-users") {
    state.organization.showDisabledUsers = !state.organization.showDisabledUsers;
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-manage-account-open") {
    const userId = action.dataset.userId;
    if (!userId) return true;
    const blocks = viewerManagesBlocks(state.organization.data) ? { loading: true, data: null, error: "", unavailable: false, pending: false, note: "" } : null;
    // Storage (PR 5): the account's own storage, the same administrator.
    const storage = storageAdminContext(state.organization.data) ? { ...emptyAccountStorage(), loading: true } : null;
    state.organizationUserManage = { open: true, userId, pending: false, error: "", blocks, storage };
    void renderOrganizationPanel({ refresh: false });
    if (blocks) void loadManageAccountBlocks(userId, renderOrganizationPanel);
    if (storage) void loadManageAccountStorage(userId, () => renderOrganizationPanel({ refresh: false }));
    return true;
  }
  if (type === "organization-manage-account-give-role") {
    const { open, pending, userId } = state.organizationUserManage;
    const data = state.organization.data;
    const assign = state.roles.assign;
    if (state.organization.section !== "users" || !open || pending || !userId || assign.command
      || !data || !(canGiveRoleFromAccount(data) || data.isPlatformAdmin || data.manageableClubIds?.length || data.manageableTeamIds?.length)
      || !data.users?.some((user) => String(user.id) === String(userId))) return true;
    state.organizationUserManage.roleAssignmentPrevious = {
      draft: assign.draft, error: assign.error, notice: assign.notice,
    };
    assign.draft = { userId, scope: "", roleId: "", displayTitle: "", expiresAt: "", reason: "" };
    assign.error = "";
    assign.notice = "";
    state.organizationUserManage.roleAssignmentOpen = true;
    await renderOrganizationPanel({ refresh: false });
    const dialog = document.querySelector(".manage-user-account");
    const field = dialog?.querySelector("[data-roles-assign-field='scope']")
      || dialog?.querySelector("[data-manage-account-add='club'] select, [data-manage-account-add='team'] select");
    field?.focus();
    return true;
  }
  if (type === "organization-block-grants-reload") {
    await loadManageAccountBlocks(action.dataset.userId || "", renderOrganizationPanel);
    return true;
  }
  if (type === "organization-block-grant-add") {
    const userId = action.dataset.userId || "";
    const container = action.closest('[data-manage-account-add="block"]');
    const collectionId = container?.querySelector('select[name="collectionId"]')?.value || "";
    const blockName = (state.organizationUserManage.blocks?.data?.blocks || []).find((block) => block.id === collectionId)?.name || "this block";
    if (!userId || !collectionId) return true;
    // Granting adds, as the modal's other Add / Grant actions, without a
    // confirmation; the chosen block is named in the note.
    await changeManageAccountBlocks(action, { userId, body: { userIds: [userId], add: [collectionId] }, renderOrganizationPanel,
      saved: `“${blockName}” granted. The account can use its exercises now.`, unchanged: `Nothing changed: this account already had “${blockName}”.` });
    return true;
  }
  if (type === "organization-block-grant-remove") {
    const userId = action.dataset.userId || "";
    const collectionId = action.dataset.collectionId || "";
    if (!userId || !collectionId) return true;
    const blockName = action.dataset.blockName || "this block";
    await changeManageAccountBlocks(action, { userId, body: { userIds: [userId], remove: [collectionId] }, renderOrganizationPanel,
      confirmMessage: `Remove the block “${blockName}” from ${action.dataset.userName || "this user"}? They can no longer use its exercises, unless the block is open to all users.`,
      saved: `“${blockName}” removed. The account can no longer use its exercises, unless the block is open to all users.`, unchanged: `Nothing changed: this account did not have “${blockName}”.` });
    return true;
  }
  if (await handleOrganizationUserSelectionAction(action, { renderOrganizationPanel })) return true;
  if (type === "organization-manage-account-close") {
    closeManageAccountModal(renderOrganizationPanel);
    return true;
  }
  if (type === "organization-athlete-account-open") {
    const athleteId = action.dataset.athleteId || "";
    const userId = action.dataset.userId || "";
    if (!userId) return true;
    state.athleteAccountManage = { open: true, athleteId, userId, scope: "full", loading: true, data: null, error: "", message: "", pending: false };
    void renderOrganizationPanel({ refresh: false });
    void loadAthleteAccount(userId, { renderOrganizationPanel });
    return true;
  }
  // S5: the login switch alone, for a club admin or a coach. Drawn from the athlete row: no request.
  if (type === "organization-athlete-login-open") {
    const athleteId = action.dataset.athleteId || "";
    if (!athleteId) return true;
    state.athleteAccountManage = { open: true, athleteId, userId: "", scope: "login", loading: false, data: null, error: "", message: "", pending: false };
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-athlete-account-close") {
    closeAthleteAccountModal(renderOrganizationPanel);
    return true;
  }
  if (type === "organization-athlete-account-resend") {
    void performAthleteAccountAction(action, {
      endpoint: `/api/organization/users/${encodeURIComponent(state.athleteAccountManage.userId)}/email-change/resend`,
      method: "POST",
      renderOrganizationPanel,
      applyResult: (manage, result) => {
        if (manage.data?.pendingEmailChange) manage.data.pendingEmailChange = { ...manage.data.pendingEmailChange, newEmail: result.newEmail, expiresAt: result.expiresAt };
        manage.message = "A new verification link was sent.";
      },
    });
    return true;
  }
  if (type === "organization-athlete-account-cancel") {
    void performAthleteAccountAction(action, {
      endpoint: `/api/organization/users/${encodeURIComponent(state.athleteAccountManage.userId)}/email-change/cancel`,
      method: "POST",
      renderOrganizationPanel,
      applyResult: (manage) => {
        if (manage.data) manage.data.pendingEmailChange = null;
        manage.message = "The pending email change was cancelled.";
      },
    });
    return true;
  }
  if (type === "organization-athlete-account-password-reset") {
    void performAthleteAccountAction(action, {
      endpoint: `/api/organization/users/${encodeURIComponent(state.athleteAccountManage.userId)}/password-reset/send`,
      method: "POST",
      renderOrganizationPanel,
      applyResult: (manage) => {
        manage.message = "A password reset link was sent.";
      },
    });
    return true;
  }
  if (type === "organization-global-role-toggle") {
    const userId = action.dataset.userId || "";
    const role = action.dataset.role || "";
    const nextActive = action.dataset.nextActive === "true";
    if (!userId || !role || state.organizationUserManage.pending || (nextActive && state.roles.assign.command)) return true;
    if (role === "platform_admin" && !nextActive) {
      if (!window.confirm("Remove platform administrator access from this account? Other roles and login access will remain unchanged.")) return true;
    }
    action.disabled = true;
    state.organizationUserManage.pending = true;
    state.organizationUserManage.error = "";
    void renderOrganizationPanel({ refresh: false });
    try {
      await api(`/api/organization/users/${encodeURIComponent(userId)}/global-roles/${encodeURIComponent(role)}`, {
        method: nextActive ? "PUT" : "DELETE",
      });
      if (nextActive && state.organizationUserManage.roleAssignmentOpen && String(state.organizationUserManage.userId) === String(userId)) {
        state.roles.assign.draft.scope = "";
        state.roles.assign.draft.roleId = "";
        state.roles.assign.notice = role === "platform_admin" ? "Platform administrator assigned." : "Independent coach assigned.";
      }
      state.organizationUserManage.pending = false;
      await refreshOrganizationData?.();
      await renderOrganizationPanel({ refresh: false });
      if (nextActive) document.querySelector(".manage-user-account [data-roles-assign-notice]")?.focus();
    } catch (error) {
      state.organizationUserManage.pending = false;
      state.organizationUserManage.error = describeOrganizationAccountError(error);
      void renderOrganizationPanel({ refresh: false });
    }
    return true;
  }
  if (type === "organization-user-login-toggle") {
    const userId = action.dataset.userId || "";
    const nextActive = action.dataset.nextActive === "true";
    if (!userId || state.organizationUserManage.pending) return true;
    if (!nextActive) {
      if (!window.confirm("Disable sign-in for this account? All current sessions will end. Roles, athlete profile, memberships, plans and history will remain unchanged.")) return true;
    }
    action.disabled = true;
    state.organizationUserManage.pending = true;
    state.organizationUserManage.error = "";
    void renderOrganizationPanel({ refresh: false });
    try {
      // Strictly a JSON boolean, never a coerced value - matches what
      // PUT /organization/users/:userId/login-status requires.
      await api(`/api/organization/users/${encodeURIComponent(userId)}/login-status`, {
        method: "PUT",
        body: JSON.stringify({ active: nextActive }),
      });
      state.organizationUserManage.pending = false;
      await refreshOrganizationData?.();
      await renderOrganizationPanel({ refresh: false });
    } catch (error) {
      state.organizationUserManage.pending = false;
      state.organizationUserManage.error = describeOrganizationAccountError(error);
      void renderOrganizationPanel({ refresh: false });
    }
    return true;
  }
  if (type === "organization-club-role-add") {
    const userId = action.dataset.userId || "";
    const container = action.closest('[data-manage-account-add="club"]');
    const clubId = container?.querySelector('select[name="clubId"]')?.value || "";
    if (!userId || !clubId || state.organizationUserManage.pending) return true;
    await performScopedRoleChange(action, {
      endpoint: `/api/organization/users/${encodeURIComponent(userId)}/club-roles/${encodeURIComponent(clubId)}/club_admin`,
      method: "PUT",
      renderOrganizationPanel,
      refreshOrganizationData,
    });
    return true;
  }
  if (type === "organization-club-role-remove") {
    const userId = action.dataset.userId || "";
    const clubId = action.dataset.clubId || "";
    if (!userId || !clubId || state.organizationUserManage.pending) return true;
    const userName = action.dataset.userName || "this user";
    const clubName = action.dataset.clubName || "this club";
    await performScopedRoleChange(action, {
      endpoint: `/api/organization/users/${encodeURIComponent(userId)}/club-roles/${encodeURIComponent(clubId)}/club_admin`,
      method: "DELETE",
      confirmMessage: `Remove club administrator access for ${userName} in ${clubName}?`,
      renderOrganizationPanel,
      refreshOrganizationData,
    });
    return true;
  }
  if (type === "organization-team-role-add") {
    const userId = action.dataset.userId || "";
    const container = action.closest('[data-manage-account-add="team"]');
    const teamId = container?.querySelector('select[name="teamId"]')?.value || "";
    if (!userId || !teamId || state.organizationUserManage.pending) return true;
    await performScopedRoleChange(action, {
      endpoint: `/api/organization/users/${encodeURIComponent(userId)}/team-roles/${encodeURIComponent(teamId)}/team_coach`,
      method: "PUT",
      renderOrganizationPanel,
      refreshOrganizationData,
    });
    return true;
  }
  if (type === "organization-team-role-remove") {
    const userId = action.dataset.userId || "";
    const teamId = action.dataset.teamId || "";
    if (!userId || !teamId || state.organizationUserManage.pending) return true;
    const userName = action.dataset.userName || "this user";
    const teamName = action.dataset.teamName || "this team";
    await performScopedRoleChange(action, {
      endpoint: `/api/organization/users/${encodeURIComponent(userId)}/team-roles/${encodeURIComponent(teamId)}/team_coach`,
      method: "DELETE",
      confirmMessage: `Remove team coach access for ${userName} in ${teamName}?`,
      renderOrganizationPanel,
      refreshOrganizationData,
    });
    return true;
  }
  if (type === "organization-archive-coach-relationship") {
    const athleteId = action.dataset.athleteId;
    if (!athleteId) return true;
    action.disabled = true;
    try {
      await archiveAthleteRelationship(
        `/api/organization/athletes/${encodeURIComponent(athleteId)}/coach-relationship`,
        "Archive this athlete from your own athletes list? This only ends YOUR private-coach relationship - their login, history, and any other coach/team/club relationships stay exactly as they are. You can restore it later from Show archived.",
        { loadAthletes, renderOrganizationPanel },
      );
    } catch (error) {
      window.alert(error?.message || "Could not archive this relationship.");
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-restore-coach-relationship") {
    const athleteId = action.dataset.athleteId;
    if (!athleteId) return true;
    action.disabled = true;
    try {
      await restoreAthleteRelationship(`/api/organization/athletes/${encodeURIComponent(athleteId)}/coach-relationship/restore`, { loadAthletes, renderOrganizationPanel });
    } catch (error) {
      window.alert(error?.message || "Could not restore this relationship.");
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-archive-team-membership") {
    const athleteId = action.dataset.athleteId;
    const teamId = action.dataset.teamId;
    if (!athleteId || !teamId) return true;
    action.disabled = true;
    try {
      await archiveAthleteRelationship(
        `/api/organization/teams/${encodeURIComponent(teamId)}/athletes/${encodeURIComponent(athleteId)}`,
        "Remove this athlete from the team? This only ends their membership in THIS team - their login, history, and any other teams/clubs/coaches stay exactly as they are. You can restore it later from Show archived.",
        { loadAthletes, renderOrganizationPanel },
      );
    } catch (error) {
      window.alert(error?.message || "Could not remove this athlete from the team.");
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-restore-team-membership") {
    const athleteId = action.dataset.athleteId;
    const teamId = action.dataset.teamId;
    if (!athleteId || !teamId) return true;
    action.disabled = true;
    try {
      await restoreAthleteRelationship(`/api/organization/teams/${encodeURIComponent(teamId)}/athletes/${encodeURIComponent(athleteId)}/restore`, { loadAthletes, renderOrganizationPanel });
    } catch (error) {
      window.alert(error?.message || "Could not restore this team membership.");
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-archive-club-membership") {
    const athleteId = action.dataset.athleteId;
    const clubId = action.dataset.clubId;
    if (!athleteId || !clubId) return true;
    action.disabled = true;
    try {
      await archiveAthleteRelationship(
        `/api/organization/clubs/${encodeURIComponent(clubId)}/athletes/${encodeURIComponent(athleteId)}`,
        "Archive this athlete from the club? This ends their membership in THIS club (and any active team memberships within it) - their login, history, other clubs, and any private coaches stay exactly as they are. You can restore the club membership later from Show archived.",
        { loadAthletes, renderOrganizationPanel },
      );
    } catch (error) {
      window.alert(error?.message || "Could not archive this club membership.");
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-restore-club-membership") {
    const athleteId = action.dataset.athleteId;
    const clubId = action.dataset.clubId;
    if (!athleteId || !clubId) return true;
    action.disabled = true;
    try {
      await restoreAthleteRelationship(`/api/organization/clubs/${encodeURIComponent(clubId)}/athletes/${encodeURIComponent(athleteId)}/restore`, { loadAthletes, renderOrganizationPanel });
    } catch (error) {
      window.alert(error?.message || "Could not restore this club membership.");
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-archive-profile") {
    const athleteId = action.dataset.athleteId;
    if (!athleteId) return true;
    action.disabled = true;
    try {
      await archiveAthleteRelationship(
        `/api/organization/athletes/${encodeURIComponent(athleteId)}/archive-profile`,
        "Archive this athlete's WHOLE sporting profile? This hides it from active lists platform-wide. It does NOT disable their login, delete sessions, or end any coach/team/club relationship - use the specific relationship actions for that. This can be restored later.",
        { loadAthletes, renderOrganizationPanel },
      );
    } catch (error) {
      window.alert(error?.message || "Could not archive this profile.");
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-restore-profile") {
    const athleteId = action.dataset.athleteId;
    if (!athleteId) return true;
    action.disabled = true;
    try {
      await restoreAthleteRelationship(`/api/organization/athletes/${encodeURIComponent(athleteId)}/restore-profile`, { loadAthletes, renderOrganizationPanel });
    } catch (error) {
      window.alert(error?.message || "Could not restore this profile.");
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-toggle-athlete-access") {
    state.organization.accessOpen = !state.organization.accessOpen;
    state.organization.accessError = "";
    state.organization.accessMessage = "";
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-access-group-set") {
    const group = action.dataset.accessGroup || "";
    const form = action.closest("[data-organization-access-form]");
    if (!group || !form) return true;
    const inputs = accessGroupInputs(form, group);
    const allChecked = inputs.length > 0 && inputs.every((input) => input.checked);
    const checked = !allChecked;
    inputs.forEach((input) => {
      input.checked = checked;
    });
    syncAccessGroupMaster(form, group);
    return true;
  }
  if (type === "organization-invite-athlete") {
    const row = findOrganizationRow("athlete", action.dataset.athleteId);
    if (!row) return true;
    state.organizationInvite = { open: true, athleteId: row.id, pending: false, error: "", inviteUrl: "", mailtoUrl: "", copied: false };
    state.organizationEditor = { open: false, type: "", row: null };
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-invite-close") {
    closeAthleteInviteModal(renderOrganizationPanel);
    return true;
  }
  if (type === "organization-copy-invite") {
    const inviteUrl = state.organizationInvite.inviteUrl || "";
    if (!inviteUrl) return true;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(inviteUrl);
        state.organizationInvite.copied = true;
      }
    } catch {
      state.organizationInvite.copied = false;
    }
    // If the clipboard API isn't available or the write failed, the link
    // stays visible in its readonly input either way - the user can select
    // and copy it manually - so no error is surfaced here, just no "Link
    // copied" confirmation.
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-invite-regenerate") {
    const athleteId = state.organizationInvite.athleteId;
    const row = findOrganizationRow("athlete", athleteId);
    const currentInvite = row?.invite;
    if (!athleteId || !currentInvite || state.organizationInvite.pending) return true;
    if (!window.confirm("Generate a new invite link? The current link will stop working immediately.")) return true;
    const workspace = state.currentUser?.activeWorkspace;
    state.organizationInvite.pending = true;
    state.organizationInvite.error = "";
    void renderOrganizationPanel({ refresh: false });
    try {
      const result = await api("/api/organization/athlete-invites", {
        method: "POST",
        body: JSON.stringify({ athleteId, email: currentInvite.email, contextType: workspace?.type || "", contextId: workspace?.scopeId || null }),
      });
      state.organizationInvite.pending = false;
      state.organizationInvite.inviteUrl = result.inviteUrl || "";
      state.organizationInvite.mailtoUrl = result.mailtoUrl || "";
      state.organizationInvite.copied = false;
      await renderOrganizationPanel({ refresh: true });
    } catch (error) {
      state.organizationInvite.pending = false;
      state.organizationInvite.error = describeInviteError(error);
      void renderOrganizationPanel({ refresh: false });
    }
    return true;
  }
  if (type === "organization-invite-revoke") {
    const inviteId = action.dataset.inviteId;
    if (!inviteId || state.organizationInvite.pending) return true;
    if (!window.confirm("Revoke this invite? The link will stop working immediately.")) return true;
    state.organizationInvite.pending = true;
    state.organizationInvite.error = "";
    void renderOrganizationPanel({ refresh: false });
    try {
      await api(`/api/organization/athlete-invites/${encodeURIComponent(inviteId)}`, { method: "DELETE" });
      state.organizationInvite.pending = false;
      await renderOrganizationPanel({ refresh: true });
    } catch (error) {
      state.organizationInvite.pending = false;
      state.organizationInvite.error = describeInviteError(error);
      void renderOrganizationPanel({ refresh: false });
    }
    return true;
  }
  if (type === "organization-join-link-copy") {
    const linkId = action.dataset.linkId;
    const url = linkId === state.organizationJoinLinks.justCreatedId ? state.organizationJoinLinks.justCreatedUrl : "";
    if (!url) return true;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        state.organizationJoinLinks.copiedId = linkId;
      }
    } catch {
      state.organizationJoinLinks.copiedId = "";
    }
    // Same fallback philosophy as organization-copy-invite above: the link
    // stays visible in its readonly input regardless, so a failed/unavailable
    // clipboard write just skips the "Link copied" confirmation, never an error.
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "organization-join-link-regenerate") {
    const linkId = action.dataset.linkId;
    if (!linkId || state.organizationJoinLinks.pending) return true;
    if (!window.confirm("Generate a new join link? The current link will stop working immediately.")) return true;
    state.organizationJoinLinks.pending = true;
    state.organizationJoinLinks.error = "";
    void renderOrganizationPanel({ refresh: false });
    try {
      const result = await api(`/api/organization/athlete-join-links/${encodeURIComponent(linkId)}/regenerate`, { method: "POST" });
      state.organizationJoinLinks.pending = false;
      state.organizationJoinLinks.justCreatedId = result.link?.id || "";
      state.organizationJoinLinks.justCreatedUrl = result.joinUrl || "";
      state.organizationJoinLinks.copiedId = "";
      await renderOrganizationPanel({ refresh: true });
    } catch (error) {
      state.organizationJoinLinks.pending = false;
      state.organizationJoinLinks.error = error?.message || "Could not generate a new link.";
      void renderOrganizationPanel({ refresh: false });
    }
    return true;
  }
  if (type === "organization-join-link-revoke") {
    const linkId = action.dataset.linkId;
    if (!linkId || state.organizationJoinLinks.pending) return true;
    if (!window.confirm("Revoke this join link? It will stop working immediately, and any pending requests against it will be cancelled.")) return true;
    state.organizationJoinLinks.pending = true;
    state.organizationJoinLinks.error = "";
    void renderOrganizationPanel({ refresh: false });
    try {
      await api(`/api/organization/athlete-join-links/${encodeURIComponent(linkId)}`, { method: "DELETE" });
      state.organizationJoinLinks.pending = false;
      await renderOrganizationPanel({ refresh: true });
    } catch (error) {
      state.organizationJoinLinks.pending = false;
      state.organizationJoinLinks.error = error?.message || "Could not revoke this link.";
      void renderOrganizationPanel({ refresh: false });
    }
    return true;
  }
  if (type === "organization-join-application-approve") {
    const applicationId = action.dataset.applicationId;
    if (!applicationId || state.organizationJoinLinks.reviewPendingId) return true;
    if (!window.confirm("Approve this request? This creates the athlete's login and access.")) return true;
    state.organizationJoinLinks.reviewPendingId = applicationId;
    state.organizationJoinLinks.error = "";
    void renderOrganizationPanel({ refresh: false });
    try {
      await api(`/api/organization/athlete-join-applications/${encodeURIComponent(applicationId)}/approve`, { method: "POST" });
      state.organizationJoinLinks.reviewPendingId = "";
      await renderOrganizationPanel({ refresh: true });
    } catch (error) {
      state.organizationJoinLinks.reviewPendingId = "";
      state.organizationJoinLinks.error = describeJoinApplicationError(error);
      void renderOrganizationPanel({ refresh: false });
    }
    return true;
  }
  if (type === "organization-join-application-reject") {
    const applicationId = action.dataset.applicationId;
    if (!applicationId || state.organizationJoinLinks.reviewPendingId) return true;
    const reason = window.prompt("Reject this request? Optionally add a reason (Cancel aborts):", "");
    if (reason === null) return true;
    state.organizationJoinLinks.reviewPendingId = applicationId;
    state.organizationJoinLinks.error = "";
    void renderOrganizationPanel({ refresh: false });
    try {
      await api(`/api/organization/athlete-join-applications/${encodeURIComponent(applicationId)}/reject`, { method: "POST", body: JSON.stringify({ reason }) });
      state.organizationJoinLinks.reviewPendingId = "";
      await renderOrganizationPanel({ refresh: true });
    } catch (error) {
      state.organizationJoinLinks.reviewPendingId = "";
      state.organizationJoinLinks.error = describeJoinApplicationError(error);
      void renderOrganizationPanel({ refresh: false });
    }
    return true;
  }
  if (type === "organization-delete") {
    // A refusal (a busy team, an archived club, a team that changed) is said,
    // not swallowed, as Restore does.
    try {
      await deleteOrganizationRow(action.dataset.orgType, action.dataset.orgId, { loadAthletes, renderOrganizationPanel });
    } catch (error) {
      window.alert(error?.data?.message || error?.message || (action.dataset.orgType === "team" ? "Could not archive this team." : "Could not delete this club."));
    }
    return true;
  }
  // S5: the switch lives in the athlete's Account dialog. Disabling asks first; the result is said in the dialog.
  if (type === "organization-toggle-athlete-login") {
    const athleteId = action.dataset.athleteId;
    const nextActive = action.dataset.currentActive !== "true";
    const manage = state.athleteAccountManage;
    if (!athleteId || manage.pending) return true;
    if (!nextActive) {
      const name = action.dataset.athleteName || "this athlete";
      if (!window.confirm(`Disable ${name}'s login? They can't sign in to the athlete app until it is enabled again. Roles, memberships and history are not changed.`)) return true;
    }
    action.disabled = true;
    manage.pending = true;
    manage.error = "";
    manage.message = "";
    // The dialog's other actions are off while the write is in flight.
    void renderOrganizationPanel({ refresh: false });
    let saved = false;
    try {
      await api(`/api/organization/athletes/${encodeURIComponent(athleteId)}/login-status`, {
        method: "PUT",
        body: JSON.stringify({ active: nextActive }),
      });
      saved = true;
      manage.message = nextActive ? "Login enabled." : "Login disabled.";
    } catch (error) {
      manage.error = error?.message || "Could not update login status.";
    }
    // Read the state again after a write and after a failure alike: a failed answer may still have been applied.
    try {
      await loadAthletes();
      if (manage.open && manage.scope === "full" && manage.userId) await loadAthleteAccount(manage.userId, { renderOrganizationPanel });
    } catch {
      if (saved) manage.message += " The list may be out of date; reload to see it.";
    } finally {
      manage.pending = false;
      action.disabled = false;
      if (state.activeTab === "organization") await renderOrganizationPanel();
    }
    return true;
  }
  if (type === "organization-access-approve" || type === "organization-access-reject") {
    const accessId = action.dataset.accessId || "";
    if (!accessId) return true;
    const actionName = type === "organization-access-approve" ? "approve" : "reject";
    action.disabled = true;
    state.organization.requestError = "";
    state.organization.requestMessage = "";
    try {
      await api(`/api/organization/program-access/${encodeURIComponent(accessId)}/${actionName}`, { method: "POST" });
      state.organization.requestMessage = actionName === "approve" ? "Program request approved." : "Program request rejected.";
      await refreshOrganizationData?.();
      await renderAccessState({ refresh: false });
    } catch (error) {
      state.organization.requestError = error?.message || "Unable to update this request.";
      await renderAccessState({ refresh: false });
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-access-bulk") {
    const actionName = action.dataset.accessAction || "";
    const accessIds = (action.dataset.accessIds || "").split(",").map((id) => id.trim()).filter(Boolean);
    if (!["approve", "reject"].includes(actionName) || !accessIds.length) return true;
    action.disabled = true;
    state.organization.requestError = "";
    state.organization.requestMessage = "";
    try {
      const result = await api("/api/organization/program-access/bulk", {
        method: "POST",
        body: JSON.stringify({ action: actionName, accessIds }),
      });
      if (!result?.updated?.length) state.organization.requestError = "No shown requests were changed.";
      else {
        const changed = result.updated.length;
        state.organization.requestMessage = actionName === "approve"
          ? `Approved ${changed} shown ${changed === 1 ? "request" : "requests"}.`
          : `Rejected ${changed} shown ${changed === 1 ? "request" : "requests"}.`;
        const updates = new Map(result.updated.map((row) => [String(row.id), row]));
        const accessRequests = state.organization?.data?.accessRequests || [];
        state.organization.data = {
          ...state.organization.data,
          accessRequests: accessRequests.map((row) => (
            updates.has(String(row.id)) ? { ...row, ...updates.get(String(row.id)) } : row
          )),
        };
      }
      await refreshOrganizationData?.();
      await renderAccessState({ refresh: false });
    } catch (error) {
      state.organization.requestError = error?.message || "Unable to update shown requests.";
      await renderAccessState({ refresh: false });
    } finally {
      action.disabled = false;
    }
    return true;
  }
  if (type === "organization-athlete-access-bulk") {
    const athleteIds = (action.dataset.athleteIds || "").split(",").map((id) => id.trim()).filter(Boolean);
    let patch = {};
    try {
      patch = JSON.parse(action.dataset.accessPatch || "{}");
    } catch {
      patch = {};
    }
    if (!athleteIds.length || !Object.keys(patch).length) return true;
    action.disabled = true;
    state.organization.accessError = "";
    state.organization.accessMessage = "";
    try {
      const result = await api("/api/organization/athlete-library-access/bulk", {
        method: "PUT",
        body: JSON.stringify({ athleteIds, patch }),
      });
      state.organization.accessMessage = `Updated ${result?.updated?.length || 0} shown athletes.`;
      await refreshOrganizationData?.();
      await renderOrganizationPanel({ refresh: false });
    } catch (error) {
      state.organization.accessError = error?.message || "Unable to update athlete access.";
      await renderOrganizationPanel({ refresh: false });
    } finally {
      action.disabled = false;
    }
    return true;
  }
  return false;
}

// Shared by the modal's own close button/backdrop click (via
// handleOrganizationAction above) and the global Escape handler in app.js,
// so both paths reset exactly the same state - never an API request, just
// closing the view.
// Reads which blocks the account of the open Manage account modal is
// granted; a late answer for another account, or after the modal closed,
// is dropped. `note` is what the last change said, shown with the fresh list.
async function loadManageAccountBlocks(userId, renderOrganizationPanel, note = "") {
  const manage = state.organizationUserManage;
  const current = () => state.organizationUserManage === manage && manage.open && manage.userId === userId && manage.blocks;
  if (!current()) return;
  manage.blocks = { ...manage.blocks, loading: !manage.blocks.data, error: "" };
  void renderOrganizationPanel({ refresh: false });
  try {
    const data = await api(`/api/exercise-collections/user-grants?userIds=${encodeURIComponent(userId)}`);
    if (!current()) return;
    manage.blocks = { ...manage.blocks, loading: false, data, error: "", unavailable: false, note };
  } catch (error) {
    if (!current()) return;
    const unavailable = error?.message === "notFound";
    // A change's note is kept: an unconfirmed change must not be forgotten
    // because the read after it failed too.
    manage.blocks = { ...manage.blocks, loading: false, unavailable, error: unavailable ? "" : "The blocks could not be read.",
      note: note && !unavailable ? `${note} The blocks could not be read; read again before you repeat it.` : "" };
  }
  void renderOrganizationPanel({ refresh: false });
}

// What a refused or unconfirmed grant change says. The server changes all
// or nothing, so a coded refusal is a whole refusal; a lost answer is not.
function describeGrantChangeError(error) {
  const messages = {
    blockNotAvailable: "Nothing changed: that block no longer exists.",
    invalidSelection: "Nothing changed: this account can't be granted blocks any more.",
    tryAgain: "Nothing changed: the blocks are being changed right now. Try again in a moment.",
    notFound: "Nothing changed: you no longer have permission to manage application blocks.",
    invalidBody: "Nothing changed: the request could not be sent. Close and reopen.",
  };
  return messages[error?.message] || "The change was not confirmed. The list shows what is saved.";
}

// Grants or removes one block for the account of the open Manage account
// modal, then reads its blocks again - the list always shows what is saved,
// a lost answer included (the change is the same whether repeated or not).
async function changeManageAccountBlocks(action, { userId, body, confirmMessage, saved, unchanged, renderOrganizationPanel }) {
  const manage = state.organizationUserManage;
  if (!manage.blocks || manage.blocks.pending || manage.pending) return;
  if (confirmMessage && !window.confirm(confirmMessage)) return;
  action.disabled = true;
  manage.blocks = { ...manage.blocks, pending: true, note: "", error: "" };
  void renderOrganizationPanel({ refresh: false });
  let note;
  try {
    const answer = await api("/api/exercise-collections/user-grants", { method: "PUT", body: JSON.stringify(body) });
    note = answer.changed ? saved : unchanged;
  } catch (error) {
    note = describeGrantChangeError(error);
  }
  if (state.organizationUserManage !== manage) return;
  manage.blocks = { ...manage.blocks, pending: false };
  await loadManageAccountBlocks(userId, renderOrganizationPanel, note);
}

// The block administrator's selection of accounts in the Users list:
// Select / Done, a mark per account, Select all shown, Clear and Grant
// blocks…. Returns true when handled.
async function handleOrganizationUserSelectionAction(action, { renderOrganizationPanel }) {
  const type = action.dataset.action;
  if (!type?.startsWith("organization-user-")) return false;
  const selection = state.organizationUserSelection;
  const limitNote = `At most ${USER_SELECTION_LIMIT} accounts can be granted blocks at once.`;
  // The panel is drawn again whole: the Users list's own scroll position
  // (a scroll box on a desktop) comes back with it.
  const redraw = async () => {
    const scrolled = document.querySelector?.(".organization-list")?.scrollTop || 0;
    await renderOrganizationPanel({ refresh: false });
    const list = document.querySelector?.(".organization-list");
    if (list && scrolled) list.scrollTop = scrolled;
  };
  if (type === "organization-user-select-mode") {
    // Done leaves the selection behind; Select starts an empty one.
    state.organizationUserSelection = { active: !selection.active, ids: new Map(), note: "" };
    await redraw();
    document.querySelector?.(".organization-user-select-button")?.focus?.({ preventScroll: true });
    return true;
  }
  if (type === "organization-user-select-toggle") {
    const id = action.dataset.userId;
    selection.note = "";
    if (!action.checked) selection.ids.delete(id);
    else if (selection.ids.size >= USER_SELECTION_LIMIT) selection.note = limitNote;
    else selection.ids.set(id, action.dataset.userName || "");
    await redraw();
    document.querySelector?.(`[data-action="organization-user-select-toggle"][data-user-id="${id}"]`)?.focus?.({ preventScroll: true });
    return true;
  }
  if (type === "organization-user-select-all-shown") {
    selection.note = "";
    for (const row of visibleOrganizationUsers(state.organization.data).filter(userCanReceiveBlocks)) {
      if (selection.ids.has(row.id)) continue;
      if (selection.ids.size >= USER_SELECTION_LIMIT) { selection.note = limitNote; break; }
      selection.ids.set(row.id, row.name || row.email || "");
    }
    await redraw();
    document.querySelector?.("[data-user-selection-count]")?.focus?.({ preventScroll: true });
    return true;
  }
  if (type === "organization-user-select-clear") {
    selection.ids.clear();
    selection.note = "";
    await redraw();
    document.querySelector?.("[data-user-selection-count]")?.focus?.({ preventScroll: true });
    return true;
  }
  if (type === "organization-user-grant-blocks-open") {
    if (!selection.ids.size) return true;
    openExerciseBlockGrants([...selection.ids.keys()], {
      // Saved: the selection is done with; the list is drawn again.
      onSaved: async () => {
        state.organizationUserSelection = { active: true, ids: new Map(), note: "" };
        await renderOrganizationPanel({ refresh: false });
      },
    });
    return true;
  }
  return false;
}

export function closeManageAccountModal(renderOrganizationPanel) {
  const previous = state.organizationUserManage.roleAssignmentPrevious;
  if (previous) {
    if (state.roles.assign.command) return;
    Object.assign(state.roles.assign, previous);
  }
  state.organizationUserManage = { open: false, userId: "", pending: false, error: "" };
  return renderOrganizationPanel({ refresh: false });
}

// Shared by the invite modal's own close button/backdrop click (via
// handleOrganizationAction above) and the global Escape handler in app.js -
// never an API call, just closing the view.
export function closeAthleteInviteModal(renderOrganizationPanel) {
  state.organizationInvite = { open: false, athleteId: "", pending: false, error: "", inviteUrl: "", mailtoUrl: "", copied: false };
  void renderOrganizationPanel({ refresh: false });
}

// Shared by the athlete Account modal's own close button/backdrop click (via
// handleOrganizationAction above) and the global Escape handler in app.js.
export function closeAthleteAccountModal(renderOrganizationPanel) {
  state.athleteAccountManage = { open: false, athleteId: "", userId: "", loading: false, data: null, error: "", message: "", pending: false };
  void renderOrganizationPanel({ refresh: false });
}

// Fetches the platform-admin-only account detail (security/verified-email-
// change) after organization-athlete-account-open sets loading state and
// renders once already - a network call must never block that first paint.
// Guards against a slow response landing after the modal was closed or
// reopened for a different account, same pattern as every other stale-
// response guard in this file/app.js.
async function loadAthleteAccount(userId, { renderOrganizationPanel }) {
  try {
    const data = await api(`/api/organization/users/${encodeURIComponent(userId)}/account`);
    const manage = state.athleteAccountManage;
    if (!manage.open || manage.userId !== userId) return;
    manage.loading = false;
    manage.data = data;
    manage.error = "";
    void renderOrganizationPanel({ refresh: false });
  } catch (error) {
    const manage = state.athleteAccountManage;
    if (!manage.open || manage.userId !== userId) return;
    manage.loading = false;
    manage.error = describeAthleteAccountError(error);
    void renderOrganizationPanel({ refresh: false });
  }
}

// Shared executor for the Resend/Cancel/Send password reset buttons in the
// athlete Account modal - blocks a repeat click while in flight, and on
// success lets the caller patch state.athleteAccountManage.data directly
// from the response (applyResult) rather than re-fetching the whole account
// on every click.
async function performAthleteAccountAction(action, { endpoint, method, renderOrganizationPanel, applyResult }) {
  const manage = state.athleteAccountManage;
  if (!manage.userId || manage.pending) return;
  action.disabled = true;
  manage.pending = true;
  manage.error = "";
  manage.message = "";
  void renderOrganizationPanel({ refresh: false });
  try {
    const result = await api(endpoint, { method });
    manage.pending = false;
    applyResult?.(manage, result);
    void renderOrganizationPanel({ refresh: false });
  } catch (error) {
    manage.pending = false;
    manage.error = describeAthleteAccountError(error);
    void renderOrganizationPanel({ refresh: false });
  }
}

// Mirrors emailChangeErrorMessage in app.js (self-service flow) for the
// admin-initiated codes returned by backend/src/routes/organization.js -
// kept as a separate local copy rather than shared, matching this
// codebase's existing convention of not cross-importing error-message
// helpers between files.
function describeAthleteAccountError(error) {
  const messages = {
    INVALID_EMAIL: "Enter a valid email address.",
    EMAIL_UNCHANGED: "That's already this account's login email.",
    EMAIL_ALREADY_IN_USE: "That email is already in use by another account.",
    EMAIL_SEND_FAILED: "Could not send the verification email. Please try again.",
    RESEND_TOO_SOON: "Please wait a bit before requesting another link.",
    NO_PENDING_EMAIL_CHANGE: "There is no pending email change to update.",
    NO_LOGIN: "This account's login is disabled - enable it before sending a password reset.",
  };
  return messages[error?.message] || error?.message || "Something went wrong. Please try again.";
}

// LAST_PLATFORM_ADMIN/LAST_CLUB_ADMIN are machine-readable error codes from
// the backend (api.js surfaces them verbatim as error.message from
// {error: "..."}) - never shown to the user as-is. Any other error (403,
// network failure, 500) just passes the backend's own message through, or
// a generic fallback for a network error with no JSON body.
function describeOrganizationAccountError(error) {
  if (error?.message === "LAST_PLATFORM_ADMIN") return "At least one active platform administrator must remain.";
  if (error?.message === "LAST_CLUB_ADMIN") return "At least one active club administrator must remain.";
  return error?.message || "Something went wrong. Please try again.";
}

// ATHLETE_ALREADY_HAS_LOGIN/UNSUPPORTED_INVITE_CONTEXT are machine-readable
// codes from the backend - never shown to the user as-is.
function describeInviteError(error) {
  if (error?.message === "ATHLETE_ALREADY_HAS_LOGIN") return "This athlete already has a login and cannot receive a new invite.";
  if (error?.message === "UNSUPPORTED_INVITE_CONTEXT") return "This workspace cannot send invites.";
  return error?.message || "Could not save the invite. Please try again.";
}

// JOIN_LINK_FULL/EMAIL_NOW_EXISTS_REQUIRES_LOGIN are machine-readable codes
// from the backend - never shown to the user as-is.
function describeJoinApplicationError(error) {
  if (error?.message === "JOIN_LINK_FULL") return "This join link has already reached its maximum number of approved members.";
  if (error?.message === "EMAIL_NOW_EXISTS_REQUIRES_LOGIN") return "This request's email now belongs to a real account - the applicant must log in and resubmit before this can be approved.";
  if (error?.message === "EMAIL_NOT_VERIFIED") return "The applicant has not verified their email yet - this request cannot be approved until they do.";
  return error?.message || "Could not review this request. Please try again.";
}

// Shared executor for every Manage account modal action that hits a
// PUT/DELETE scoped-role or login-status endpoint: blocks a repeat click
// while a request is in flight, shows the confirmation (if any) before
// doing anything, and on failure leaves state exactly as it was (no
// optimistic change) with the error surfaced in the modal - it never closes
// the modal on failure.
async function performScopedRoleChange(action, { endpoint, method, confirmMessage, renderOrganizationPanel, refreshOrganizationData }) {
  if (confirmMessage && !window.confirm(confirmMessage)) return;
  action.disabled = true;
  state.organizationUserManage.pending = true;
  state.organizationUserManage.error = "";
  void renderOrganizationPanel({ refresh: false });
  try {
    await api(endpoint, { method });
    state.organizationUserManage.pending = false;
    await refreshOrganizationData?.();
    await renderOrganizationPanel({ refresh: false });
  } catch (error) {
    state.organizationUserManage.pending = false;
    state.organizationUserManage.error = describeOrganizationAccountError(error);
    void renderOrganizationPanel({ refresh: false });
  }
}

function accessGroupInputs(form, group) {
  return Array.from(form.querySelectorAll(`[data-athlete-access-group="${selectorEscape(group)}"]`));
}

function syncAccessGroupMaster(form, group) {
  const inputs = accessGroupInputs(form, group);
  const master = form.querySelector(`[data-action="organization-access-group-set"][data-access-group="${selectorEscape(group)}"]`);
  if (!master) return;
  const checkedCount = inputs.filter((input) => input.checked).length;
  const allChecked = inputs.length > 0 && checkedCount === inputs.length;
  const mixedChecked = checkedCount > 0 && !allChecked;
  master.dataset.accessChecked = allChecked ? "false" : "true";
  master.classList.toggle("is-checked", allChecked);
  master.classList.toggle("is-mixed", mixedChecked);
  master.setAttribute("aria-pressed", allChecked ? "true" : "false");
  master.setAttribute("aria-label", allChecked ? "Uncheck all" : "Check all");
  const mark = master.querySelector("span");
  if (mark) mark.innerHTML = allChecked ? "&#10003;" : mixedChecked ? "&minus;" : "";
}

function selectorEscape(value) {
  return globalThis.CSS?.escape ? globalThis.CSS.escape(value) : String(value).replace(/["\\]/g, "\\$&");
}
