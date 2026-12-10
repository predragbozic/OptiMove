import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

// S3 (the Settings plan, the manager's GO of 2026-11-10): a section's add action is a labelled button on its heading's
// row, not a round icon; the form opens under the heading in one column with Cancel and the filled primary in its
// footer; Users is one panel with a tab per kind of form (New account, Give access, Athlete login). Browser proof:
// e2e/tests/settings-add-forms.test.mjs.
globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
const { renderOrganizationPanelHtml } = await import("../organization-view.js");
const { changeNewAccountScope, closeManageAccountModal, handleOrganizationAction, restoreNewAccountScope } = await import("../organization-actions.js");
const { emptyRolesState, state } = await import("../state.js");

function reset(section, extra = {}) {
  state.organization = { data: null, error: "", selectedClubId: "", selectedTeamId: "", section, addFormOpen: false, assignOpen: false, accessOpen: false, showArchivedAthletes: false, showArchivedTeams: false, userFormTab: "", ...extra };
  state.organizationInvite = { open: false };
  state.organizationUserManage = { open: false };
  state.athleteAccountManage = { open: false };
  state.organizationEditor = { open: false };
  state.organizationJoinLinks = { pending: false, error: "" };
  state.currentUser = { id: "viewer-1", name: "Demo Admin", activeWorkspace: { type: "club", scopeId: "c1", label: "Demo Club" } };
}
const data = { isPlatformAdmin: true, canCreateClub: true, canCreateTeam: true, canCreateAthlete: true, canCreateUser: true, clubs: [{ id: "c1", name: "Demo Club" }], teams: [{ id: "t1", club_id: "c1", name: "Demo Team" }], athletes: [{ id: "a1", name: "Ana Demo", is_active: true, has_active_access: true, memberships: [] }], users: [{ id: "u1", name: "Coach Demo", email: "coach@example.invalid", loginActive: true }], joinLinks: [], joinApplications: [] };
const panel = () => renderOrganizationPanelHtml({ currentUser: state.currentUser, data, error: "", role: "ADMIN", scope: "Demo Club" });
const toggle = (label) => new RegExp(`<button class="plain-button organization-add-toggle data-sources-primary" type="button" data-action="organization-toggle-add-form" aria-expanded="false">[\\s\\S]*?<span>${label}</span></button>`);

test("each section's add action is a labelled primary button in its heading, not an icon alone", () => {
  for (const [section, label] of [["clubs", "Add club"], ["teams", "Add team"], ["athletes", "Add athlete"], ["users", "Add user"], ["joinLinks", "Create join link"]]) {
    reset(section);
    const html = panel();
    assert.match(html, toggle(label), section);
    const head = html.slice(html.indexOf('class="organization-browser-head"'), html.indexOf('class="organization-lists'));
    assert.match(head, /class="organization-browser-actions">[\s\S]*organization-add-toggle/, `${section}: the button is on the heading's row`);
    assert.ok(!html.includes('aria-label="Add or manage users"'), "no icon whose meaning only an aria-label carries");
  }
  reset("users");
  assert.match(renderOrganizationPanelHtml({ currentUser: state.currentUser, data: { ...data, canCreateUser: false }, error: "", role: "ADMIN", scope: "" }), toggle("Give access"));
});

test("the open form is under the heading, with Cancel and the filled primary in its footer", () => {
  for (const [section, form, submit] of [["clubs", "club", "Add club"], ["teams", "team", "Add team"], ["athletes", "athlete", "Add athlete"], ["joinLinks", "joinLink", "Create join link"]]) {
    reset(section, { addFormOpen: true });
    const html = panel();
    const at = html.indexOf(`data-organization-form="${form}"`);
    assert.ok(at > html.indexOf('class="organization-browser-head"'), `${section}: the form comes after the heading`);
    const formHtml = html.slice(at, html.indexOf("</form>", at));
    assert.match(formHtml, /<div class="organization-form-footer">\s*<button class="plain-button" type="button" data-action="organization-toggle-add-form">Cancel<\/button>\s*<button class="plain-button data-sources-primary" type="submit"[^>]*>/, section);
    assert.ok(formHtml.includes(`>${submit}</button>`), section);
    assert.match(html, /organization-add-toggle is-open" type="button" data-action="organization-toggle-add-form" aria-expanded="true"/);
  }
});

test("Users: one panel with New account, Give access and Athlete login; a tab shows only its forms", async () => {
  reset("users", { addFormOpen: true });
  let html = panel();
  const tabs = [...html.matchAll(/data-action="organization-user-form-tab" data-user-form-tab="([^"]+)">([^<]+)</g)].map((m) => `${m[1]}:${m[2]}`);
  assert.deepEqual(tabs, ["account:New account", "access:Give access", "athleteLogin:Athlete login"]);
  // Each tab's forms sit in their own panel; only the current one is shown (the others are hidden, so what was typed
  // in them is kept).
  const shown = (h) => {
    const out = {};
    for (const part of h.split('data-user-form-panel="').slice(1)) {
      const name = part.slice(0, part.indexOf('"'));
      const tag = part.slice(0, part.indexOf(">"));
      out[name] = { hidden: / hidden$/.test(tag), forms: [...part.matchAll(/data-organization-form="([^"]+)"/g)].map((f) => f[1]) };
    }
    return out;
  };
  let p = shown(html);
  assert.deepEqual(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v.forms])), { account: ["user"], access: [], athleteLogin: ["athleteLogin"] });
  assert.deepEqual(Object.entries(p).filter(([, v]) => !v.hidden).map(([k]) => k), ["account"]);
  const render = async () => {};
  for (const tab of ["access", "athleteLogin", "account"]) {
    assert.equal(await handleOrganizationAction({ dataset: { action: "organization-user-form-tab", userFormTab: tab } }, { renderOrganizationPanel: render }), true);
    html = panel();
    p = shown(html);
    assert.deepEqual(Object.entries(p).filter(([, v]) => !v.hidden).map(([k]) => k), [tab], `${tab} is the only panel shown`);
    assert.match(html, new RegExp(`id="organization-user-form-tab-${tab}" aria-controls="organization-user-form-panel-${tab}" aria-selected="true"`));
  }
  // Give access is ONE role assignment form (roles R3, owner decision Q3: the club admin and team coach forms are gone)
  // and has no Cancel of its own: two Cancel buttons in all.
  assert.match(html, /data-roles-form="assign"/);
  assert.equal(html.match(/>Cancel<\/button>/g).length, 2);
  // Without a new-account right, the panel starts on Give access.
  reset("users", { addFormOpen: true });
  html = renderOrganizationPanelHtml({ currentUser: state.currentUser, data: { ...data, canCreateUser: false }, error: "", role: "ADMIN", scope: "" });
  assert.ok(!html.includes('data-user-form-tab="account"') && html.includes('data-roles-form="assign"'));
  assert.ok(!html.includes('data-organization-form="user"'), "no New account form without that right");
});

test("Cancel closes the form", async () => {
  reset("clubs", { addFormOpen: true });
  await handleOrganizationAction({ dataset: { action: "organization-toggle-add-form" } }, { renderOrganizationPanel: async () => {} });
  assert.equal(state.organization.addFormOpen, false);
  assert.ok(!panel().includes('data-organization-form="club"'));
});

test("profile role assignment keeps its own draft and leaves an unconfirmed command open", async () => {
  reset("users", { data, addFormOpen: true, userFormTab: "access" });
  state.roles = emptyRolesState();
  state.organizationUserManage = { open: true, userId: "u1", pending: false, error: "" };
  const previous = { ...state.roles.assign.draft, userId: "previous", scope: "team:t1", reason: "Earlier draft" };
  state.roles.assign.draft = previous;
  const render = async () => {};

  await handleOrganizationAction({ dataset: { action: "organization-manage-account-give-role" } }, { renderOrganizationPanel: render });
  const html = panel();
  assert.equal(state.roles.assign.draft.userId, "u1");
  assert.equal(state.roles.assign.draft.scope, "");
  assert.equal((html.match(/data-roles-form="assign"/g) || []).length, 1);
  assert.match(html, /<input type="hidden" name="userId" value="u1">/);

  const unconfirmed = { busy: false, unconfirmed: true };
  state.roles.assign.command = unconfirmed;
  closeManageAccountModal(render);
  assert.equal(state.organizationUserManage.open, true);
  assert.equal(state.roles.assign.command, unconfirmed);
  assert.match(panel(), /Check result/);

  state.roles.assign.command = null;
  closeManageAccountModal(render);
  assert.equal(state.organizationUserManage.open, false);
  assert.deepEqual(state.roles.assign.draft, previous);
});

test("New account loads the same scoped roles and distinguishes duplicate system and club names", async () => {
  const previousOption = globalThis.Option;
  const previousFetch = globalThis.fetch;
  reset("users", { data, addFormOpen: true });
  state.roles = emptyRolesState();
  const dom = new JSDOM(panel());
  globalThis.Option = dom.window.Option;
  let resolveRoles;
  const request = new Promise((resolve) => { resolveRoles = resolve; });
  globalThis.fetch = () => request;
  try {
    const form = dom.window.document.querySelector('[data-organization-form="user"]');
    const { accountScope, roleHint, roleId, fullName } = form.elements;
    fullName.value = "New Coach";
    accountScope.value = "club:c1";
    const club = changeNewAccountScope(accountScope);
    accountScope.value = "team:t1";
    const team = changeNewAccountScope(accountScope);
    const viewer = { name: "Coach Viewer", scopeTypes: ["club", "team"], actions: { assign: true } };
    resolveRoles(new Response(JSON.stringify({ roles: [
      { id: "system", ...viewer, owner: { scope: "system" } },
      { id: "club", ...viewer, owner: { scope: "club" } },
      { id: "team-coach", name: "Team coach", scopeTypes: ["team"], isBasic: true, basicKey: "team_coach" },
      { id: "club-admin", name: "Club admin", scopeTypes: ["club"], isBasic: true, basicKey: "club_admin" },
    ] })));
    await Promise.all([club, team]);
    assert.deepEqual(Array.from(roleId.options, (option) => option.text), [
      "Choose a role", "Coach Viewer (System)", "Coach Viewer (Club)", "Team coach (basic role)",
    ]);
    assert.equal(roleHint.disabled, true);
    assert.equal(roleId.disabled, false);
    assert.equal(fullName.value, "New Coach");
    roleId.value = "system";
    const wrapper = dom.window.document.createElement("div");
    wrapper.innerHTML = panel();
    const replacement = wrapper.querySelector("[data-new-account-scope]");
    form.replaceWith(replacement.form);
    replacement.value = "team:t1";
    await restoreNewAccountScope(replacement, accountScope);
    assert.equal(replacement.form.elements.roleId.value, "system");
    accountScope.value = "";
    await changeNewAccountScope(accountScope);
    assert.equal(roleHint.disabled, false);
    assert.equal(roleId.disabled, true);
  } finally {
    globalThis.Option = previousOption;
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});
