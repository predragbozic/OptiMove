import test from "node:test";
import assert from "node:assert/strict";

globalThis.document = { querySelector: () => null, querySelectorAll: () => [], body: { classList: { contains: () => false } } };
globalThis.window = { matchMedia: () => ({ matches: false }), addEventListener() {} };
const { state } = await import("../state.js");
const { resetGpsTeam, coachUsers } = await import("../data-sources-data.js");
const { handleDataSourcesAction, submitDataSourcesForm } = await import("../data-sources-actions.js");
const { renderDataSourcesPanelHtml: html } = await import("../data-sources-view.js");
const { renderSettingsNavHtml } = await import("../navigation.js");
const { readOrganization, observeWorkspaceChanges } = await import("../workspace-sync.js");
const { api } = await import("../api.js");

const role = teamId => ({ teamId, role: "team_coach", isActive: true });
const account = (id, team) => ({ id, name: id, loginActive: true, teamRoles: team ? [role(team)] : [] });
const ws = scopeId => ({ type: "club", scopeId });
async function setup({ platform = true, mode = "pilot", lost = false, denied = false, enabled = true, previous = false } = {}) {
  resetGpsTeam();
  state.activeTab = "organization";
  state.currentUser = { id: "owner", activeWorkspace: ws("club") };
  const org = {
    activeWorkspace: ws("club"), isPlatformAdmin: platform, canCreateUser: true,
    manageableClubIds: ["club"], manageableTeamIds: ["one", "two"], clubs: [{ id: "club", name: "Orion" }],
    teams: ["one", "two"].map(id => ({ id, club_id: "club", club_name: "Orion", name: id })),
    users: [account("Ana", "one"), account("Mia", "two"), { ...account("old"), loginActive: false }],
  };
  Object.assign(state.organization, { data: org, section: "sourceConnections" });
  Object.assign(state.sourceConnections, { clubId: "club", connections: [], otherGpsTeams: [{ teamId: "two", sourceSystem: "catapult" }] });
  const reads = [], writes = [];
  const server = { status: { teamImportSwitch: { enabled, mode }, importSwitch: { enabled: true } } };
  const grants = [{ id: "a", userId: "Ana", userName: "Ana", active: true }];
  if (previous) grants.push({ id: "b", userId: "Mia", userName: "Mia", active: true });
  const options = { render() {}, async refresh() {} };
  globalThis.fetch = async (url, { method = "GET", body } = {}) => {
    let result, status = 200;
    if (method === "GET") {
      reads.push(url);
      result = url.endsWith("/status") ? structuredClone(server.status)
        : url.includes("/approvers?view=team") ? server.summary ?? {
          approvers: grants.filter(row => row.active).map(row => ({ id: row.id, userId: row.userId, active: row.active })),
          removed: url.includes("checkGrantId=") ? server.removed : undefined,
        }
        : url.endsWith("/approvers") ? { approvers: structuredClone(grants) } : { history: [] };
    } else {
      const payload = JSON.parse(body);
      writes.push({ url, method, payload });
      if (url === "/api/organization/users") {
        org.users.push({ ...account("new", payload.scopeId), email: payload.email });
        result = { user: { id: "new" } };
      } else if (method === "PUT") org.users[1].teamRoles.push(role("one"));
      else if (server.conflict) { status = 409; result = { error: server.conflict }; }
      else if (denied) { status = 403; result = { error: "forbidden" }; }
      else if (url.endsWith("/revoke")) {
        const grant = grants.find(row => url.endsWith("/" + row.id + "/revoke"));
        grant.active = false;
        if (!server.uncertain) server.removed = { id: grant.id, userId: grant.userId };
        if (server.replaced) grants.push({ ...grant, id: "next", active: true });
      } else grants.push({ id: "b", userId: payload.userId, userName: payload.userId, active: true });
      if (lost) throw new Error("Interrupted");
    }
    return { ok: status === 200, status, json: async () => result || {} };
  };
  const act = (action, teamId) => handleDataSourcesAction({ dataset: { action: "data-sources-" + action, teamId } }, options);
  const submit = (dataSourcesForm, values = {}) => submitDataSourcesForm({
    dataset: { dataSourcesForm }, elements: Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value }]))
  }, options);
  const review = async () => {
    await act("coach-open");
    await submit("coach", { userId: "Mia" });
  };
  const approve = async () => {
    await submit("grant", { userId: "Mia", reason: "Training" });
    await Promise.all([act("grant-save"), act("grant-save")]);
  };
  return { org, writes, reads, options, act, submit, review, approve, server, grants };
}

test("one Settings item, no other-provider team, inactive account or implicit role", async () => {
  const { org, act, submit, review, writes } = await setup();
  const nav = renderSettingsNavHtml(org);
  assert.match(nav, /GPS systems/);
  assert.doesNotMatch(nav, /data-section="dataSources"/);
  await act("coaches", "two");
  await act("coaches", "other-club");
  assert.equal(state.dataSources.teamId, "");
  await act("coaches", "one");
  assert.deepEqual(coachUsers(false).map(row => row.value), ["Mia"]);
  assert.match(html(), /Add coach to one/);
  await review();
  await act("cancel");
  await submit("save-coach");
  assert.equal(writes.length, 0);
});

test("one confirmed PUT, one separate approval with a reason, same coach and team", async () => {
  const { act, submit, review, approve, writes } = await setup();
  await act("coaches", "one");
  await review();
  await Promise.all([submit("save-coach"), submit("save-coach")]);
  assert.deepEqual(writes, [{ url: "/api/organization/users/Mia/team-roles/one/team_coach", method: "PUT",
    payload: { teamContext: { actor: "owner", type: "club", clubId: "club", teamId: "one" } } }]);
  assert.equal(state.dataSources.addedCoachId, "Mia");
  await submit("grant", { userId: "Ana", reason: "Wrong" });
  await act("grant-save");
  assert.equal(writes.length, 1);
  await approve();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], { url: "/api/training-load/gpexe/teams/one/approvers", method: "POST", payload: { userId: "Mia", reason: "Training", teamContext: writes[0].payload.teamContext } });
});

test("a new account is scoped only to the current team, with no password in state", async () => {
  const { act, submit, writes } = await setup();
  await act("coaches", "one");
  await act("coach-open");
  await act("new-coach");
  await submit("new-coach", { fullName: "New Coach", email: "new@example.invalid", roleHint: "club_admin" });
  assert.equal(writes.length, 0);
  await submit("save-coach", { password: "test-fixture", teamId: "two" });
  assert.equal(writes.length, 1);
  const { scopeType, scopeId, roleHint } = writes[0].payload;
  assert.deepEqual([scopeType, scopeId, roleHint], ["team", "one", "team_coach"]);
  assert.equal(state.dataSources.addedCoachId, "new");
  assert.doesNotMatch(JSON.stringify(state.dataSources), /test-fixture/);
});

test("club admin adds a coach then confirms one grant without loading admin history or controls", async () => {
  const { act, review, approve, submit, writes, reads } = await setup({ platform: false });
  await act("coaches", "one");
  await review();
  await submit("save-coach");
  assert.equal(writes.length, 1);
  assert.equal(state.dataSources.addedCoachId, "Mia");
  await approve();
  assert.deepEqual(writes.map(w => w.method), ["PUT", "POST"]);
  assert.deepEqual(writes[1].payload, { userId: "Mia", reason: "Training", teamContext: writes[0].payload.teamContext });
  assert.ok(reads.every(url => url.endsWith("/status") || url.endsWith("/approvers?view=team")));
  assert.match(html(), /Individual import right saved for Mia/);
  assert.doesNotMatch(html(), /data-sources-grant-open|data-sources-tz-open|<summary>Details/);
  assert.match(html(), /Remove right/);
  await act("revoke-open");
  await act("tz-open");
  await act("connect-open");
  assert.ok(!state.dataSources.revokeConfirm && !state.dataSources.tzOpen && !state.dataSources.connectOpen);
});

test("club grant for an existing coach is separate, cannot target self and recovers a lost response", async () => {
  const { act, org, submit, writes, grants } = await setup({ platform: false, lost: true });
  grants.length = 0;
  org.users.push(account("owner", "one"));
  await act("coaches", "one");
  assert.match(html(), /Give import rights/);
  assert.match(html(), /<strong>owner<\/strong>/);
  await act("grant-open");
  assert.doesNotMatch(html(), /value="owner"/);
  assert.match(html(), /id="gps-reason-visibility">Authorized coaches on this team can see this reason\.<\/small>\s*<textarea name="reason"[^>]*aria-describedby="gps-reason-visibility"/);
  await submit("grant", { userId: "owner", reason: "Self" });
  await act("grant-save");
  assert.equal(writes.length, 0);
  await submit("grant", { userId: "Ana", reason: "Match" });
  assert.match(html(), /Undo permission/);
  assert.doesNotMatch(html(), /Only a platform admin can remove/);
  await act("grant-save");
  await act("grant-save");
  assert.match(html(), /Individual import right confirmed for Ana/);
  assert.deepEqual(writes.map(row => [row.method, row.payload.userId]), [["POST", "Ana"]]);
});

test("a new club, missing grant list, lost role, assigned right or other GPS stop a club grant", async () => {
  for (const change of [
    x => x.org.manageableClubIds = [], x => x.org.manageableTeamIds = [],
    x => x.server.summary = {}, x => x.server.summary = { approvers: [{}] },
    x => x.grants.push({ id: "existing", userId: "Ana", active: true }),
    x => x.org.users[0].teamRoles = [], x => x.server.status.gpsBlock = "other_gps",
    () => state.currentUser.activeWorkspace = ws("other"),
  ]) {
    const x = await setup({ platform: false });
    x.grants.length = 0;
    await x.act("coaches", "one");
    await x.act("grant-open");
    await x.submit("grant", { userId: "Ana", reason: "Match" });
    x.options.refresh = async () => change(x);
    await x.act("grant-save");
    assert.equal(x.writes.length, 0);
  }
});

for (const params of [{ mode: "team" }, { previous: true }]) {
  test("do not duplicate an existing basis for approval " + JSON.stringify(params), async () => {
    const { act, review, approve, submit, writes } = await setup(params);
    await act("coaches", "one");
    await review();
    assert.ok(state.dataSources.coachConfirm.teamMode || state.dataSources.coachConfirm.previousRight);
    await submit("save-coach");
    await approve();
    assert.equal(writes.length, 1);
    assert.equal(state.dataSources.grantOpen, false);
  });
}

test("no stale write after a workspace, roster, team or permission change during confirmation", async () => {
  for (const mutate of [org => org.manageableTeamIds = [], org => org.users[1].loginActive = false,
    org => org.teams = [], () => state.currentUser.activeWorkspace = ws("other"), () => resetGpsTeam()]) {
    const { org, act, review, submit, writes, options } = await setup();
    await act("coaches", "one");
    await review();
    options.refresh = async () => mutate(org);
    await submit("save-coach");
    assert.equal(writes.length, 0);
  }
});

test("lost replies are checked by reading only, including when the import switch is off", async () => {
  const { act, review, approve, submit, writes } = await setup({ lost: true, enabled: false });
  await act("coaches", "one");
  await review();
  await submit("save-coach");
  await approve();
  assert.equal(writes.length, 2);
  assert.match(html(), /Imports are off/);
  assert.match(html(), /Individual import right confirmed/);
  await act("grant-save");
  assert.equal(writes.length, 2);
});

test("the role remains after a refused approval and only that confirmation can be retried", async () => {
  const { act, review, approve, submit, writes } = await setup({ denied: true });
  await act("coaches", "one");
  await review();
  await submit("save-coach");
  await approve();
  assert.match(html(), /Coach added. Approval was refused/);
  await act("grant-save");
  assert.deepEqual(writes.map(w => w.method), ["PUT", "POST"]);
  await act("reload");
  await act("grant-open");
  await approve();
  assert.deepEqual(writes.map(w => w.method), ["PUT", "POST", "POST"]);
});

test("updated team mode, missing status and a different GPS prevent stale writes for both roles", async () => {
  for (const platform of [true, false]) {
    for (const change of [s => s.gpsBlock = "other_gps", s => delete s.teamImportSwitch, s => s.teamImportSwitch.enabled = true]) {
      const { act, review, submit, server, writes } = await setup({ platform, mode: "team", enabled: false });
      await act("coaches", "one");
      await review();
      change(server.status);
      await submit("save-coach");
      assert.equal(writes.length, 0);
      assert.match(html(), /Refresh team access/);
    }
  }
});

test("a fresh GPS change or missing status stops grant, including after a role has been saved", async () => {
  for (const update of [{ gpsBlock: "other_gps" }, {}]) {
    const { act, review, submit, approve, server, writes } = await setup();
    await act("coaches", "one");
    await review();
    await submit("save-coach");
    server.status = update;
    await approve();
    assert.equal(writes.length, 1);
  }
});

test("namesakes are identified by email, revocation still works with a different GPS", async () => {
  const { act, submit, org, server, grants, writes } = await setup({ previous: true });
  for (const user of org.users) user.name = "Alex";
  for (const row of grants) row.userName = "Alex";
  await act("coaches", "one");
  assert.doesNotMatch(html(), /data-sources-revoke-open/);
  org.users[0].email = "first@example.invalid";
  org.users[1].email = "second@example.invalid";
  assert.match(html(), /first@example.invalid/);
  await handleDataSourcesAction({dataset: {action:"data-sources-revoke-open", grantId:"b", userName:"forged"}}, { render() {} });
  assert.match(html(), /Alex · second@example.invalid/);
  server.status.gpsBlock = "other_gps";
  await submit("revoke", { reason: "End access" });
  assert.equal(writes[0].url, "/api/training-load/gpexe/teams/one/approvers/b/revoke");
  assert.equal(writes[0].payload.teamContext.actor, "owner");
});

test("technical pairing stays with the club and never exposes an unguarded approval", async () => {
  const { org, submit, act, writes } = await setup();
  org.teams.push({ id: "foreign", club_id: "other" });
  state.organization.section = "dataSources";
  resetGpsTeam("", "club", true);
  assert.doesNotMatch(html(), /foreign|Team no longer available/);
  await submit("team", { teamId: "foreign" });
  assert.equal(state.dataSources.teamId, "");
  await submit("team", { teamId: "one" });
  assert.doesNotMatch(html(), /Remove rights|Give import rights|Add coach/);
  await act("grant-open");
  await submit("grant", { userId: "Ana", reason: "Refuse" });
  await act("grant-save");
  assert.deepEqual(writes, []);
});

test("a contradictory grant receipt never confirms a club removal", async () => {
  const x = await setup({ platform:false, lost:true });
  await openRemoval(x);
  x.server.summary = { approvers: [{ id: "a", userId:"Ana", active:true }], removed: { id:"a", userId:"Ana" } };
  await x.submit("revoke", { reason:"Rotation" });
  assert.equal(x.writes.length, 1);
  assert.match(html(), /Change not confirmed/);
});

test("club admin sees the reason for a conflict without replaying a grant", async () => {
  for (const [code, message] of [
    ["already_granted", /already has an individual import right/],
    ["gpexe_change_busy", /team is busy/],
    ["team_access_changed", /GPS or approval settings changed/],
    ["coach_approval_unavailable", /do not allow import approval/],
  ]) {
    const x = await setup({ platform: false });
    await x.act("coaches", "one");
    await x.review();
    await x.submit("save-coach");
    x.server.conflict = code;
    await x.approve();
    assert.match(html(), message);
    assert.match(html(), /Coach added/);
    await x.act("grant-save");
    assert.deepEqual(x.writes.map(row => row.method), ["PUT", "POST"]);
  }
});

test("club admin sees a previous right before restoring the only team role", async () => {
  const x = await setup({ platform: false, previous: true });
  x.org.users[1].teamRoles = [];
  await x.act("coaches", "one");
  await x.review();
  assert.equal(state.dataSources.coachConfirm.previousRight, true);
  await x.submit("save-coach");
  assert.equal(state.dataSources.grantOpen, false);
  assert.match(html(), /already has an individual right/);
  assert.deepEqual(x.writes.map(row => row.method), ["PUT"]);
});

async function openRemoval(x, id = "a") {
  await x.act("coaches", "one");
  await handleDataSourcesAction({ dataset: { action: "data-sources-revoke-open", grantId: id, userName: "forged" } }, x.options);
}

test("club removal identifies coach and team, Cancel and blank reason send nothing, double confirmation sends once", async () => {
  const x = await setup({ platform: false });
  await openRemoval(x);
  assert.match(html(), /Remove approval rights from <strong>Ana<\/strong>/);
  assert.match(html(), /role and imported sessions stay unchanged/);
  assert.match(html(), /id="gps-reason-visibility">Authorized coaches on this team can see this reason\.<\/small>\s*<textarea name="reason"[^>]*aria-describedby="gps-reason-visibility"/);
  await x.submit("revoke", { reason: " " });
  await x.act("cancel");
  await x.submit("revoke", { reason: "ignored" });
  assert.deepEqual(x.writes, []);
  await handleDataSourcesAction({ dataset: { action: "data-sources-revoke-open", grantId: "a" } }, x.options);
  await Promise.all([1,2].map(() => x.submit("revoke", { reason: "Rotation" })));
  assert.deepEqual(x.writes, [{ method: "POST", url: "/api/training-load/gpexe/teams/one/approvers/a/revoke",
    payload: { reason: "Rotation", coachId: "Ana", onTeam: true, teamContext: { actor: "owner", type: "club", clubId: "club", teamId: "one" } } }]);
  assert.match(html(), /Individual import right removed for Ana/);
  assert.match(html(), /Team coach · No individual right/);
  assert.doesNotMatch(html(), /Rights removed earlier|Remove right/);
});

test("club removal warns about team mode, dormant grants and prevents self removal", async () => {
  const x = await setup({ platform: false, mode: "team" });
  await openRemoval(x);
  assert.match(html(), /Team rules may still allow imports and Undo/);
  await x.submit("revoke", {reason:"Test"});
  assert.match(html(), /Team rules may still allow imports/);
  assert.match(html(), /Team coach · By role/);
  const y = await setup({ platform: false, previous: true });
  await openRemoval(y, "b");
  assert.match(html(), /if the coach returns/);
  await y.submit("revoke", {reason:"Test"});
  assert.equal(y.writes[0].payload.onTeam, false);
  const z = await setup({ platform: false });
  z.org.users.push(account("owner","one"));
  z.grants[0].userId = "owner";
  await openRemoval(z);
  assert.equal(state.dataSources.revokeConfirm, null);
  assert.doesNotMatch(html(), /data-sources-revoke-open/);
});

test("team access can remain for a former coach who is also a club admin", async () => {
  const x = await setup({ platform:false, previous:true, mode:"team" });
  x.org.users[1].clubRoles = [{ clubId:"club", role:"club_admin", isActive:true }];
  await openRemoval(x, "b");
  assert.match(html(), /if the coach returns/);
  assert.match(html(), /Team rules may still allow imports and Undo/);
  await x.submit("revoke", { reason: "Rotation" });
  assert.match(html(), /Team rules may still allow imports/);
});

test("a stale club confirmation cannot remove a replacement, a hidden coach or a changed role", async () => {
  for (const mutate of [x => x.grants[0].id = "next", x => x.grants[0].userId = "Mia",
    x => x.org.users[0].teamRoles = [], x => x.org.users[0].loginActive = false,
    x => x.org.manageableClubIds = [], x => x.org.users = [], x => x.server.status.teamImportSwitch.mode = "team",
    x => x.server.summary = {}, () => state.currentUser.id = "second", () => state.currentUser.activeWorkspace = ws("other")]) {
    const x = await setup({ platform:false });
    await openRemoval(x);
    x.options.refresh = async () => mutate(x);
    await x.submit("revoke",{reason:"No"});
    assert.equal(x.writes.length, 0);
  }
});

test("lost club removal checks just that grant and never resends or mistakes a replacement for no access", async () => {
  for (const [key, message] of [["confirmed", /Individual import right removed/], ["uncertain", /Change not confirmed/],
    ["replaced", /A new individual right is active/]]) {
    const x = await setup({ platform: false, lost: true });
    x.server[key] = true;
    await openRemoval(x);
    await x.submit("revoke",{reason:"Rotation"});
    await x.submit("revoke",{reason:"Retry"});
    assert.equal(x.writes.length, 1);
    assert.equal(x.reads.filter(url => url.endsWith("?view=team&checkGrantId=a")).length, 1);
    assert.match(html(), message);
  }
});

test("a pending account check belongs to the old workspace and cannot stop or unlock the new one", async () => {
  const { verifyWorkspace, signalWorkspaceChange } = await import("../workspace-sync.js");
  const { org } = await setup();
  const checks = [];
  globalThis.fetch = (path, options) => {
    if (path === "/api/auth/me") return new Promise(resolve => checks.push(resolve));
    assert.equal(options.headers["X-OptiMove-Actor"], "owner");
    return Promise.resolve({ ok: true, json: async () => ({ ...org, activeWorkspace: ws("second") }) });
  };
  const first = verifyWorkspace();
  state.currentUser = { ...state.currentUser, activeWorkspace: ws("second") };
  signalWorkspaceChange();
  const second = verifyWorkspace();
  assert.equal(checks.length, 2);
  checks[0]({ ok: true, json: async () => ({ user: { id: "owner", activeWorkspace: ws("club") } }) });
  await assert.rejects(first);
  assert.equal(Boolean(state.workspaceConflict), false);
  await assert.rejects(api("/api/organization/users", { method: "POST" }), /Reload/);
  const current = readOrganization();
  checks[1]({ ok: true, json: async () => ({ user: state.currentUser }) });
  await second;
  assert.equal((await current).activeWorkspace.scopeId, "second");
});

test("hiding Settings cancels old verification and blocks all writes until the fresh same-account response", async () => {
  const { verifyWorkspace } = await import("../workspace-sync.js");
  const { handleOrganizationAction } = await import("../organization-actions.js");
  const { act, submit, review, options, writes } = await setup();
  await act("coaches", "one");
  await review();
  const checks = [], events = {}, sent = [];
  document.addEventListener = window.addEventListener = (name, fn) => { events[name] = fn; };
  window.alert = () => {};
  window.confirm = () => true;
  observeWorkspaceChanges(() => assert.fail("same account must stay active"));
  const fake = globalThis.fetch;
  globalThis.fetch = (url, opts) => {
    if (url === "/api/auth/me") return new Promise(resolve => checks.push(resolve));
    if (opts.method === "PUT" || opts.method === "POST") sent.push(url);
    return fake(url, opts);
  };
  const reply = i => checks[i]({ ok: true, json: async () => ({ user: state.currentUser }) });
  const restore = () => handleOrganizationAction({ dataset: { action: "organization-restore-team", teamId: "one" } },
    { loadAthletes() {}, renderOrganizationPanel() {} });
  const first = verifyWorkspace();
  const observed = assert.rejects(first);
  options.refresh = () => first;
  const continuation = submit("save-coach");
  document.hidden = true;
  events.visibilitychange();
  document.hidden = false;
  events.visibilitychange();
  events.focus();
  const fresh = verifyWorkspace();
  assert.equal(checks.length, 2);
  reply(0);
  await observed;
  await continuation;
  await restore();
  await assert.rejects(api("/api/exercise-collections/user-grants", { method: "POST" }));
  assert.deepEqual(sent, []);
  assert.equal(writes.length, 0);
  reply(1);
  await fresh;
  await restore();
  assert.deepEqual(sent, ["/api/organization/teams/one/restore"]);
  const beforePageHide = assert.rejects(verifyWorkspace());
  events.pagehide();
  events.pageshow({ persisted: true });
  const returned = verifyWorkspace();
  assert.equal(checks.length, 4);
  reply(3);
  await returned;
  reply(2);
  await beforePageHide;
  assert.equal(Boolean(state.workspaceConflict), false);
});

test("an old local response is discarded, a server-side switch fences further writes", async () => {
  const { org } = await setup();
  let conflicts = 0, calls = 0;
  observeWorkspaceChanges(() => conflicts++);
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, json: async () => org };
  };
  const old = readOrganization();
  state.currentUser = { ...state.currentUser, activeWorkspace: ws("other") };
  await assert.rejects(old);
  assert.equal(conflicts, 0);
  await assert.rejects(readOrganization());
  assert.equal(conflicts, 1);
  await assert.rejects(api("/api/organization/users", { method: "POST" }));
  assert.equal(calls, 2);
});
