// The owner's decision of 2026-11-22: in its own club's workspace a club's admin sees in Settings > Users every account
// that holds an ACTIVE role in that club or in one of its teams, with the fields the platform admin sees - but only this
// club's roles, and of global roles only the word and its state. Never another club's member, never a platform admin who
// holds nothing in the club, never a former member (the switch CLUB_MEMBERS_ACTIVE_ROLES_ONLY in
// backend/src/routes/organization.js; test 3 pins it). Nothing of the account actions changes (canManageLogin,
// manageableClubIds / manageableTeamIds). The team, private-coach and platform workspaces are unchanged.
// Real server on a disposable database built from the legacy snapshot and the runner.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { enableTeamImportSwitch } from "./support/team-import-switch.mjs";
import { asActor, buildDatabase, fixtures, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";

const ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
let db, k, F, srv, W;

before(async () => {
  db = await buildDatabase({ label: "club_admin_users", upTo: "all" });
  k = new pg.Client({ connectionString: db.url });
  await k.connect();
  F = fixtures(k);
  srv = await startServer(db.url);
  W = await world();
});
after(async () => {
  await srv?.stop();
  await k?.end().catch(() => {});
  await db?.drop();
  process.env.DATABASE_URL = ORIGINAL_DATABASE_URL;
});

const ok = (res, status = 200) => { assert.equal(res.status, status, res.text); return res.body; };
const setWorkspace = (userId, type, scopeId) => k.query(
  `insert into public.user_workspace_preferences (user_id, workspace_type, scope_id) values ($1,$2,$3)
   on conflict (user_id) do update set workspace_type = excluded.workspace_type, scope_id = excluded.scope_id`,
  [userId, type, scopeId],
);
async function person(label, setup = async () => {}) {
  const id = await F.user(label);
  await setup(id);
  return { id, cookie: await srv.cookieFor(id) };
}
async function org(who, type, scopeId) {
  await setWorkspace(who.id, type, scopeId);
  const body = ok(await srv.api(who.cookie, "/api/organization"));
  if (type) assert.equal(body.activeWorkspace?.type, type, "the workspace the test meant is the active one");
  return body;
}
const ids = (body) => new Set(body.users.map((u) => u.id));
const row = (body, who) => body.users.find((u) => u.id === who.id);

async function world() {
  const w = { A: await F.club("A"), B: await F.club("B") };
  w.TA1 = await F.team(w.A, "TA1");
  w.TA2 = await F.team(w.A, "TA2");
  w.TB = await F.team(w.B, "TB");
  w.adminA = await person("adminA", (id) => F.grantClub(id, w.A));
  w.coAdminA = await person("coAdminA", (id) => F.grantClub(id, w.A));
  w.coachA1 = await person("coachA1", (id) => F.grantTeam(id, w.TA1));
  w.coachA2 = await person("coachA2", (id) => F.grantTeam(id, w.TA2));
  w.formerCoachA = await person("formerCoachA", (id) => F.grantTeam(id, w.TA2, false));
  w.formerAdminA = await person("formerAdminA", (id) => F.grantClub(id, w.A, false));
  // Two clubs: admin of B and coach in A; and admin of A and of B with a global role and an inactive B team role.
  w.dual = await person("dual", async (id) => { await F.grantClub(id, w.B); await F.grantTeam(id, w.TA1); });
  w.dualAdmin = await person("dualAdmin", async (id) => {
    await F.grantClub(id, w.A); await F.grantClub(id, w.B); await F.grantIndependent(id); await F.grantTeam(id, w.TB, false);
  });
  // A coach in A who left one of A's teams: the inactive role is club A's own data and stays on the row.
  w.coachA1FormerA2 = await person("coachA1FormerA2", async (id) => { await F.grantTeam(id, w.TA1); await F.grantTeam(id, w.TA2, false); });
  w.coachB = await person("coachB", (id) => F.grantTeam(id, w.TB));
  // Former members of A who are active in B now: the case the active-only rule exists for (their e-mail and login state
  // must not stay visible to A; the workspace filter alone would keep them, since it matches inactive roles too).
  w.movedCoach = await person("movedCoach", async (id) => { await F.grantTeam(id, w.TA2, false); await F.grantTeam(id, w.TB); });
  w.movedAdmin = await person("movedAdmin", async (id) => { await F.grantClub(id, w.A, false); await F.grantClub(id, w.B); });
  w.adminB = await person("adminB", (id) => F.grantClub(id, w.B));
  w.paOutside = await person("paOutside", (id) => F.grantPlatform(id));
  w.paInA = await person("paInA", async (id) => { await F.grantPlatform(id); await F.grantClub(id, w.A); });
  w.paCoachA = await person("paCoachA", async (id) => { await F.grantPlatform(id); await F.grantTeam(id, w.TA1); });
  w.athleteCoachA = await person("athleteCoachA", async (id) => { await F.makeAthlete(id); await F.grantTeam(id, w.TA1); });
  w.pureAthlete = await person("pureAthlete", (id) => F.makeAthlete(id));
  w.nobody = await person("nobody");
  // Accounts adminA created: one without any role (visible today), one whose only role is in club B (never visible in A).
  w.ownUnassigned = await person("ownUnassigned");
  w.ownInB = await person("ownInB", (id) => F.grantTeam(id, w.TB));
  // adminA's own creation that left A's team and coaches in B now: an older rule (own creation) returns it.
  w.ownMoved = await person("ownMoved", async (id) => { await F.grantTeam(id, w.TA2, false); await F.grantTeam(id, w.TB); });
  await k.query(`update public.users set created_by_user_id = $1 where id = any($2::uuid[])`, [w.adminA.id, [w.ownUnassigned.id, w.ownInB.id, w.ownMoved.id]]);
  w.revokedAdminA = await person("revokedAdminA", (id) => F.grantClub(id, w.A, false));
  return w;
}

test("1. a club's admin in its club's workspace sees every account with an active role in the club or its teams - and nobody else", async () => {
  const w = W;
  const body = await org(w.adminA, "club", w.A);
  const before = [w.adminA, w.coAdminA, w.dualAdmin, w.paInA, w.ownUnassigned]; // what the old rules already showed
  const added = [w.coachA1, w.coachA2, w.dual, w.coachA1FormerA2, w.paCoachA, w.athleteCoachA];
  const never = [w.formerCoachA, w.formerAdminA, w.movedCoach, w.movedAdmin, w.coachB, w.adminB, w.paOutside, w.pureAthlete, w.nobody, w.ownInB, w.ownMoved, w.revokedAdminA];
  assert.deepEqual(ids(body), new Set([...before, ...added].map((p) => p.id)));
  for (const p of never) assert.equal(row(body, p), undefined, "never visible");
});

test("2. the rows of a club's admin carry only this club's roles and of global roles only the word and its state", async () => {
  const w = W;
  const body = await org(w.adminA, "club", w.A);
  const dual = row(body, w.dual);
  assert.deepEqual(dual.clubRoles, [], "dual's admin role in B is not shown in A");
  assert.deepEqual(dual.teamRoles.map((r) => r.teamId), [w.TA1]);
  const dualAdmin = row(body, w.dualAdmin);
  assert.deepEqual(dualAdmin.clubRoles.map((r) => r.clubId), [w.A], "the same for a co-admin already visible today");
  assert.deepEqual(dualAdmin.teamRoles, [], "an inactive role in B's team is not shown either");
  assert.deepEqual(dualAdmin.globalRoles, [{ role: "independent_coach", isActive: true }]);
  const kept = row(body, w.coachA1FormerA2);
  assert.deepEqual(kept.teamRoles.map((r) => [r.teamId, r.isActive]).sort(), [[w.TA1, true], [w.TA2, false]].sort(), "club A's inactive role stays");
  assert.deepEqual(row(body, w.paInA).globalRoles, [{ role: "platform_admin", isActive: true }]);
  for (const u of body.users) {
    for (const g of u.globalRoles) assert.deepEqual(Object.keys(g).sort(), ["isActive", "role"]);
    for (const r of u.clubRoles) assert.equal(r.clubId, w.A);
    for (const r of u.teamRoles) assert.equal(r.clubId, w.A);
  }
  const text = JSON.stringify(body.users);
  for (const leak of [w.B, w.TB]) assert.equal(text.includes(leak), false, "no id of club B or its team in the users");
  // The fields the screen shows are present on a newly visible row.
  const coach = row(body, w.coachA1);
  for (const f of ["email", "name", "loginActive", "isAthlete", "capabilities"]) assert.ok(f in coach, f);
  assert.match(coach.email, /@test\.local$/);
});

test("3. former members (only an inactive role in the club) stay hidden: the switch CLUB_MEMBERS_ACTIVE_ROLES_ONLY is on", async () => {
  const w = W;
  const body = await org(w.adminA, "club", w.A);
  assert.equal(row(body, w.formerCoachA), undefined);
  assert.equal(row(body, w.formerAdminA), undefined);
  assert.equal(row(body, w.movedCoach), undefined, "a former coach of A now coaching in B");
  assert.equal(row(body, w.movedAdmin), undefined, "a former admin of A now administering B");
  // The platform admin's own view of the same club does show them (the switch would make the two equal).
  const pa = await org(w.paInA, "club", w.A);
  assert.ok(row(pa, w.formerCoachA) && row(pa, w.formerAdminA));
});

test("8. a former member stays hidden even when an older rule returns it (own creation, a club the viewer shares)", async () => {
  const w = W;
  const a = await org(w.adminA, "club", w.A);
  assert.equal(row(a, w.ownMoved), undefined, "adminA's own creation, now active only in B, with an inactive role in A");
  const dualInA = await org(w.dualAdmin, "club", w.A);
  assert.equal(row(dualInA, w.movedAdmin), undefined, "a former admin of A, returned by the shared-club rule through B");
  assert.equal(row(dualInA, w.movedCoach), undefined);
  const dualInB = await org(w.dualAdmin, "club", w.B);
  assert.ok(row(dualInB, w.movedAdmin) && row(dualInB, w.movedCoach), "both are B's members");
});

test("4. nothing of the account actions opens: canManageLogin only for the admin's own creations, the manageable scopes unchanged", async () => {
  const w = W;
  const body = await org(w.adminA, "club", w.A);
  for (const u of body.users) {
    const expected = u.id === w.ownUnassigned.id;
    assert.equal(u.canManageLogin, expected, `canManageLogin of ${u.name}`);
  }
  assert.deepEqual(body.manageableClubIds, [w.A]);
  assert.deepEqual(new Set(body.manageableTeamIds), new Set([w.TA1, w.TA2]));
  assert.equal(body.isPlatformAdmin, false);
  // The platform admin's account view stays refused to the club's admin.
  const account = await srv.api(w.adminA.cookie, `/api/organization/users/${w.coachA1.id}/account`);
  assert.equal(account.status, 403);
});

test("5. another club stays closed: B's admin in B's workspace sees B's people, never A's; a two-club admin sees per workspace", async () => {
  const w = W;
  const b = await org(w.adminB, "club", w.B);
  assert.deepEqual(ids(b), new Set([w.adminB, w.dual, w.dualAdmin, w.coachB, w.ownInB, w.ownMoved, w.movedCoach, w.movedAdmin].map((p) => p.id)), "ownInB and ownMoved coach B's team, so they are B's members");
  for (const p of [w.coachA1, w.adminA, w.athleteCoachA]) assert.equal(row(b, p), undefined);
  assert.deepEqual(row(b, w.dual).clubRoles.map((r) => r.clubId), [w.B]);
  assert.deepEqual(row(b, w.dual).teamRoles, [], "dual's team role in A is not shown in B");

  const inA = await org(w.dualAdmin, "club", w.A);
  assert.equal(row(inA, w.coachB), undefined);
  assert.ok(row(inA, w.coachA1));
  const inB = await org(w.dualAdmin, "club", w.B);
  assert.equal(row(inB, w.coachA1), undefined);
  assert.ok(row(inB, w.coachB));
});

test("6. a revoked admin (an inactive club role) gets nothing new; a team coach in the team workspace sees what it saw before", async () => {
  const w = W;
  await setWorkspace(w.revokedAdminA.id, "club", w.A);
  const revoked = await srv.api(w.revokedAdminA.cookie, "/api/organization");
  assert.equal(revoked.status, 403, "an account with no active role is refused the whole route, as before");
  assert.equal(revoked.body.users, undefined);

  const coach = await org(w.coachA1, "team", w.TA1);
  // The old rule: the coach's own team's active coaches (and itself); nobody of the club's other team, no club admin.
  assert.deepEqual(ids(coach), new Set([w.coachA1, w.dual, w.coachA1FormerA2, w.paCoachA, w.athleteCoachA].map((p) => p.id)));
  assert.ok(row(coach, w.paCoachA).globalRoles.some((g) => "grantedByUserId" in g), "the team workspace's rows are not narrowed");
});

test("7. the platform admin is unchanged: the full rows in the platform workspace and in a club's workspace", async () => {
  const w = W;
  const platform = await org(w.paOutside, "platform", null);
  for (const p of [w.coachA1, w.coachB, w.formerCoachA, w.nobody, w.dualAdmin]) assert.ok(row(platform, p), p.id);
  assert.deepEqual(row(platform, w.dualAdmin).clubRoles.map((r) => r.clubId).sort(), [w.A, w.B].sort());
  assert.ok(row(platform, w.dualAdmin).globalRoles.every((g) => "grantedByUserId" in g));
  const inA = await org(w.paInA, "club", w.A);
  assert.ok(row(inA, w.nobody), "the platform admin's club view keeps its unassigned accounts");
  assert.deepEqual(row(inA, w.dual).clubRoles.map((r) => r.clubId), [w.B], "and its full rows");
});

test("A club admin coaching in another club sees just the selected team, then just the admin club again", async () => {
  const team = await org(W.dual, "team", W.TA1);
  assert.deepEqual(team.teams.map(t => t.id), [W.TA1]);
  assert.deepEqual(team.manageableTeamIds, []);
  assert.ok(ids(team).has(W.coachA1.id));
  assert.ok(!ids(team).has(W.coachB.id));
  const club = await org(W.dual, "club", W.B);
  assert.deepEqual(club.teams.map(t => t.id), [W.TB]);
  assert.deepEqual(club.manageableTeamIds, [W.TB]);
  assert.ok(ids(club).has(W.coachB.id));
  assert.ok(!ids(club).has(W.coachA1.id));
});

test("GPS team context rejects stale writes and keeps coaching separate from import approval", async () => {
  const club = await F.club("GPS"), team = await F.team(club, "GPS senior"), other = await F.team(club, "GPS junior");
  const admin = await person("gps-admin", async id => { await F.grantClub(id, club); await F.grantClub(id, W.B); });
  const trainer = await person("gps-coach", id => F.grantTeam(id, other));
  await F.grantTeam(trainer.id, W.TB);
  const teamContext = { actor: admin.id, clubId: club, teamId: team, type: "club" };
  const path = `/api/organization/users/${trainer.id}/team-roles/${team}/team_coach`;
  const accounts = "/api/organization/users";
  const newAccount = {
    fullName: "Demo Coach", email: "demo-creator@example.invalid", password: "local-test-only",
    scopeType: "team", scopeId: team, roleHint: "team_coach", teamContext,
  };
  await org(admin, "club", W.B);
  assert.equal((await srv.api(admin.cookie, path, { method: "PUT", body: { teamContext } })).status, 404);
  assert.equal((await srv.api(admin.cookie, accounts, { method: "POST", body: newAccount })).status, 404);
  const before = await org(admin, "club", club);
  assert.ok(!row(before, trainer).teamRoles.some(r => r.teamId === team));
  assert.ok(!before.users.some(user => user.email === newAccount.email));
  assert.equal((await srv.api(admin.cookie, path, { method: "PUT", body: { teamContext: { ...teamContext, actor: W.adminB.id } } })).status, 404);
  const hidden = await srv.api(admin.cookie, path.replace(trainer.id, W.coachB.id), { method: "PUT", body: { teamContext } });
  assert.equal(hidden.status, 404);
  assert.deepEqual(hidden.body, { error: "User not found." });
  const forged = await srv.api(admin.cookie, path, { method: "PUT", body: { teamContext: { ...teamContext, clubId: W.B } } });
  assert.equal(forged.status, 404);
  assert.deepEqual(ok(await srv.api(admin.cookie, path, { method: "PUT", body: { teamContext } })), { ok: true });
  const created = ok(await srv.api(admin.cookie, accounts, { method: "POST", body: newAccount }), 201).user;
  const after = await org(admin, "club", club);
  assert.equal(row(after, trainer).teamRoles.filter(r => r.teamId === team && r.role === "team_coach" && r.isActive).length, 1);
  assert.deepEqual(row(after, created).teamRoles.map(r => [r.teamId, r.role]), [[team, "team_coach"]]);
  assert.deepEqual(row(after, created).clubRoles, []);
  assert.deepEqual(row(after, created).globalRoles, []);
  const route = `/api/training-load/gpexe/teams/${team}/approvers`;
  const body = { userId: trainer.id, reason: "cover for a colleague" };
  assert.equal((await srv.api(admin.cookie, route, { method: "POST", body })).status, 403);
  await org(W.paOutside, "platform", null);
  assert.deepEqual(ok(await srv.api(W.paOutside.cookie, route)).approvers, []);
  const expected = { actor: W.paOutside.id, type: "platform", clubId: club, teamId: team };
  const wrong = { ...body, teamContext: { ...expected, actor: W.adminA.id } };
  assert.equal((await srv.api(W.paOutside.cookie, route, { method: "POST", body: wrong })).status, 404);
  const granted = await srv.api(W.paOutside.cookie, route, { method: "POST", body: { ...body, teamContext: expected } });
  assert.ok([200, 201].includes(granted.status), granted.text);
  const grants = ok(await srv.api(W.paOutside.cookie, route)).approvers;
  assert.deepEqual(grants.map(row => row.userId), [trainer.id]);
  const removal = route + "/" + grants[0].id + "/revoke";
  assert.equal((await srv.api(W.paOutside.cookie, removal, { method: "POST", body: wrong })).status, 404);
  assert.equal(ok(await srv.api(W.paOutside.cookie, route)).approvers[0].active, true);
  ok(await srv.api(W.paOutside.cookie, removal, { method: "POST", body: { reason: "Test", teamContext: expected } }));
  assert.equal(ok(await srv.api(W.paOutside.cookie, route)).approvers[0].active, false);
  assert.deepEqual(ok(await srv.api(W.paOutside.cookie, `/api/training-load/gpexe/teams/${other}/approvers`)).approvers, []);
});

test("GPS club grant is for one active coach, one team and one confirmed club only", async () => {
  const club = await F.club("Rights"), team = await F.team(club), other = await F.team(club);
  const admin = await person("rights-owner", async id => {
    await F.grantClub(id, club);
    await F.grantClub(id, W.B);
    await F.grantTeam(id, team);
  });
  const coach = await person("coach", id => F.grantTeam(id, team));
  const second = await person("second", id => F.grantTeam(id, other));
  const route = `/api/training-load/gpexe/teams/${team}/approvers`;
  const context = { actor: admin.id, type: "club", clubId: club, teamId: team };
  const grant = (userId = coach.id, extra = {}, who = admin, reason = "Sunday practice") =>
    srv.api(who.cookie, route, { method: "POST", body: { userId, reason, teamContext: { ...context, ...extra } } });
  const summary = async () => ok(await srv.api(admin.cookie, route + "?view=team")).approvers;
  await setWorkspace(admin.id, "club", W.B);
  assert.equal((await grant()).status, 404);
  await setWorkspace(admin.id, "team", team);
  assert.equal((await grant(coach.id, { type: "team" })).status, 403);
  await setWorkspace(admin.id, "club", club);
  for (const change of [{ actor: W.adminA.id }, { type: "team" }, { teamId: other }, { clubId: W.B }]) {
    assert.equal((await grant(coach.id, change)).status, 404);
  }
  for (const id of [admin.id, second.id, W.coachB.id]) {
    assert.deepEqual((await grant(id)).body, { error: "notFound" });
  }
  assert.equal((await grant(coach.id, {}, admin, "   ")).status, 400);
  assert.deepEqual(await summary(), []);
  await setWorkspace(coach.id, "team", team);
  assert.equal((await srv.api(coach.cookie, route + "?view=team")).status, 404);
  const status = async () => ok(await srv.api(coach.cookie, route.replace("/approvers", "/status"))).viewer;
  const before = await status();
  const pair = await Promise.all([grant(), grant()]);
  assert.deepEqual(pair.map(r => r.status).sort(), [201, 409], JSON.stringify(pair.map(r => r.body)));
  const id = pair.find(r => r.status === 201).body.grant.id;
  assert.deepEqual(await summary(), [{ id, userId: coach.id, active: true }]);
  const log = await F.one("select granted_by_user_id, user_id, owner_team_id, grant_reason from training_load.gpexe_import_approvers where id=$1", [id]);
  assert.deepEqual(log, { granted_by_user_id: admin.id, user_id: coach.id, owner_team_id: team, grant_reason: "Sunday practice" });
  assert.equal((await F.one("select count(*)::int as n from training_load.gpexe_team_import_switch where owner_team_id=$1", [team])).n, 0);
  const off = await status();
  assert.equal(off.canApprove, false);
  await enableTeamImportSwitch(k, team, W.paOutside.id);
  const on = await status();
  assert.deepEqual([before.canApprove, !!before.undoImport], [false, false]);
  assert.deepEqual([off.approvalBasis, off.undoImport], ["team_grant", true]);
  assert.deepEqual([on.approvalBasis, on.canApprove, on.undoImport], ["team_grant", true, true]);
  const removal = route + "/" + id + "/revoke";
  assert.equal((await srv.api(admin.cookie, removal, { method: "POST", body: { reason: "Test" } })).status, 403);
  assert.equal((await srv.api(admin.cookie, removal, { method: "POST", body: { reason: "Test", teamContext: context } })).status, 404);
  await setWorkspace(W.paOutside.id, "platform", null);
  ok(await srv.api(W.paOutside.cookie, removal, { method: "POST", body: { reason: "Test" } }));
  assert.deepEqual(await summary(), []);
  assert.equal((await status()).canApprove, false);
  await enableTeamImportSwitch(k, team, W.paOutside.id, { mode: "team" });
  assert.equal((await grant()).status, 409);
  await assert.rejects(directClubGrant(club, team, admin.id, coach.id), { code: "42501" });
  assert.equal((await F.one("select count(*)::int as n from training_load.gpexe_import_approvers where owner_team_id=$1", [team])).n, 1);
});

test("a GPS grant never adds a missing permission to the coach's team role", async () => {
  const club = await F.club(), team = await F.team(club);
  const admin = await person("manager", id => F.grantClub(id, club));
  await setWorkspace(admin.id, "club", club);
  await enableTeamImportSwitch(k, team, W.paOutside.id);
  const root = `/api/training-load/gpexe/teams/${team}`;
  const teamContext = { actor: admin.id, type: "club", clubId: club, teamId: team };
  for (const missing of ["import.undo", "import.approve"]) {
    const coach = await person("limited", id => F.grantTeam(id, team));
    await setWorkspace(coach.id, "team", team);
    const actor = W.paOutside.id;
    await asActor(db.url, actor, async tx => {
      await tx.query("select public.lock_club_ceiling($1::uuid[],'shared')", [[club]]);
      const { rows: [custom] } = await tx.query(`insert into public.permission_custom_roles
        (user_id,base_role_id,scope_type,scope_id,club_id,holding_row_table,holding_row_id,holding_row_version,
         frozen_from,frozen_from_revision,created_by_user_id)
        select $1,$2,'team',$3,$4,'user_team_roles',r.id,r.updated_at,'default',p.revision,$5
          from public.user_team_roles r join public.permission_roles p on p.id=$2
         where r.user_id=$1 and r.team_id=$3 returning id`, [coach.id, ROLE_IDS.team_coach, team, club, actor]);
      await tx.query(`insert into public.permission_custom_role_items
        select $1,permission_word from public.permission_role_items where role_id=$2 and permission_word<>$3`,
        [custom.id, ROLE_IDS.team_coach, missing]);
      await tx.query(`insert into public.permission_custom_role_changes
        (custom_role_id,revision_after,kind,performed_by_user_id,basis,reason,items_added)
        values ($1,1,'create',$2,'platform_admin','Fixture',
          array(select permission_word from public.permission_custom_role_items where custom_role_id=$1))`, [custom.id, actor]);
    });
    const permissions = async () => F.one(`select public.user_has_permission($1,'import.approve','team',$2) as approve,
      public.user_has_permission($1,'import.undo','team',$2) as undo`, [coach.id, team]);
    const before = await permissions();
    assert.deepEqual(before, { approve: missing !== "import.approve", undo: missing !== "import.undo" });
    const grant = await srv.api(admin.cookie, root + "/approvers", { method: "POST",
      body: { userId: coach.id, teamContext, reason: "Match" } });
    assert.equal(grant.status, before.approve ? 201 : 409, grant.text);
    if (!before.approve) {
      assert.equal(grant.body.error, "coach_approval_unavailable");
      await assert.rejects(directClubGrant(club, team, admin.id, coach.id), { code: "42501" });
    }
    const viewer = ok(await srv.api(coach.cookie, root + "/status")).viewer;
    assert.equal(viewer.canApprove, before.approve);
    assert.equal(!!viewer.undoImport, false);
    assert.deepEqual(await permissions(), before);
  }
});

test("GPS database rules require the current admin, club, team and coach and keep grants immutable", async () => {
  const club = await F.club(), team = await F.team(club);
  const admin = await person("owner", async id => { await F.grantClub(id, club); await F.grantTeam(id, team); });
  const coach = await person("trainer", id => F.grantTeam(id, team));
  const missing = await person("former", id => F.grantTeam(id, team, false));
  const insert = (actor, target = coach.id, grantor = admin.id) => asActor(db.url, actor, async tx => {
    await tx.query("select public.lock_club_ceiling($1::uuid[],'exclusive')", [[club]]);
    return tx.query(`insert into training_load.gpexe_import_approvers (owner_team_id,user_id,granted_by_user_id,grant_reason)
     values ($1,$2,$3,'test') returning id`, [team, target, grantor]);
  });
  await setWorkspace(admin.id, "team", team);
  await assert.rejects(insert(admin.id), { code: "42501" });
  await setWorkspace(admin.id, "club", club);
  await assert.rejects(insert(null), { code: "42501" });
  await assert.rejects(insert(coach.id), { code: "42501" });
  await assert.rejects(insert(admin.id, coach.id, W.paOutside.id), { code: "42501" });
  await assert.rejects(insert(admin.id, admin.id), { code: "42501" });
  await assert.rejects(insert(admin.id, missing.id), { code: "P0001" });
  await k.query("update public.users set is_active = false where id=$1", [coach.id]);
  await assert.rejects(insert(admin.id), { code: "P0001" });
  await k.query("update public.users set is_active = true where id=$1", [coach.id]);
  const id = (await insert(admin.id)).rows[0].id;
  await assert.rejects(k.query("delete from training_load.gpexe_import_approvers where id=$1", [id]), { code: "P0001" });
  await assert.rejects(k.query("update training_load.gpexe_import_approvers set grant_reason='edit' where id=$1", [id]), { code: "P0001" });
  await assert.rejects(k.query(`update training_load.gpexe_import_approvers
    set revoked_at=now(),revoked_by_user_id=$1,revoke_reason='test' where id=$2`, [admin.id,id]), { code: "42501" });
  await k.query("update public.user_club_roles set is_active = false where user_id=$1 and club_id=$2", [admin.id,club]);
  await assert.rejects(insert(admin.id), { code: "42501" });
  assert.deepEqual(await F.one("select revoked_at,grant_reason from training_load.gpexe_import_approvers where id=$1", [id]),
    { revoked_at: null, grant_reason: "test" });
});

function directClubGrant(club, team, admin, coach) {
  return asActor(db.url, admin, async tx => {
    await tx.query("select public.lock_club_ceiling($1::uuid[],'exclusive')", [[club]]);
    await tx.query(`insert into training_load.gpexe_import_approvers (owner_team_id,user_id,granted_by_user_id,grant_reason)
      values ($1,$2,$3,'Test')`, [team, coach, admin]);
  });
}

test("a returning coach's prior right is visible only to their directory before the last role is restored", async () => {
  const club = await F.club(), team = await F.team(club);
  const admin = await person("creator", id => F.grantClub(id, club));
  const colleague = await person("colleague", id => F.grantClub(id, club));
  const coach = await person("returning", id => F.grantTeam(id, team));
  await k.query("update public.users set created_by_user_id=$1 where id=$2", [admin.id, coach.id]);
  await setWorkspace(admin.id, "club", club);
  await setWorkspace(colleague.id, "club", club);
  await directClubGrant(club, team, admin.id, coach.id);
  await k.query("update public.user_team_roles set is_active=false where user_id=$1 and team_id=$2", [coach.id, team]);
  const rights = `/api/training-load/gpexe/teams/${team}/approvers?view=team`;
  const grant = await F.one("select id from training_load.gpexe_import_approvers where user_id=$1 and owner_team_id=$2", [coach.id, team]);
  const visible = [{ id: grant.id, userId: coach.id, active: true }];
  assert.ok(row(ok(await srv.api(admin.cookie, "/api/organization")), coach));
  assert.deepEqual(ok(await srv.api(admin.cookie, rights)).approvers, visible);
  assert.deepEqual(ok(await srv.api(colleague.cookie, rights)).approvers, []);
  const path = `/api/organization/users/${coach.id}/team-roles/${team}/team_coach`;
  const teamContext = { actor: admin.id, type: "club", clubId: club, teamId: team };
  ok(await srv.api(admin.cookie, path, { method: "PUT", body: { teamContext } }));
  assert.deepEqual(ok(await srv.api(colleague.cookie, rights)).approvers, visible);
  await setWorkspace(coach.id, "team", team);
  const status = ok(await srv.api(coach.cookie, `/api/training-load/gpexe/teams/${team}/status`));
  assert.deepEqual([status.viewer.approvalBasis, status.viewer.undoImport], ["team_grant", true]);
});

test("GPS grant waits for a first role-based switch and keeps out the first custom writer through commit", async () => {
  const club = await F.club(), team = await F.team(club);
  const admin = await person("grantor", id => F.grantClub(id, club));
  const coach = await person("receiver", id => F.grantTeam(id, team));
  await setWorkspace(admin.id, "club", club);
  const teamContext = { actor: admin.id, type: "club", clubId: club, teamId: team };
  const path = `/api/training-load/gpexe/teams/${team}/approvers`;
  const grant = () => srv.api(admin.cookie, path, { method: "POST", body: { userId: coach.id, teamContext, reason: "Match" } });
  // Hold v56's advisory key in a separate connection with no switch row
  // visible, then let the first change commit while the real HTTP grant waits.
  const blocker = new pg.Client({ connectionString: db.url });
  await blocker.connect();
  let pending;
  try {
    await blocker.query("begin");
    await blocker.query("select pg_advisory_xact_lock(hashtextextended('team_import_switch:' || $1::uuid::text, 0))", [team]);
    pending = grant();
    let waiting = false;
    const deadline = Date.now() + 2000;
    do {
      waiting = (await F.one(`select exists (select 1 from pg_stat_activity where datname=current_database()
        and $1::int = any(pg_blocking_pids(pid))) as waiting`, [blocker.processID])).waiting;
      if (!waiting) await new Promise(resolve => setTimeout(resolve, 15));
    } while (!waiting && Date.now() < deadline);
    assert.ok(waiting, "grant waited on the first switch");
    // Shared is the v92 lock required even for the first custom layer.
    await assert.rejects(asActor(db.url, W.paOutside.id, async tx => {
      await tx.query("set local lock_timeout = '150ms'");
      await tx.query("select public.lock_club_ceiling($1::uuid[],'shared')", [[club]]);
    }), { code: "55P03" });
    await blocker.query("select set_config('optimove.team_import_tx', txid_current()::text, true)");
    await blocker.query(`insert into training_load.gpexe_team_import_switch
      (owner_team_id,enabled,mode,changed_by_user_id,change_reason) values ($1,true,'team',$2,'test')`,
      [team, W.paOutside.id]);
    await blocker.query("commit");
  } finally {
    await blocker.end();
  }
  const response = await pending;
  assert.equal(response.status, 409, response.text);
  assert.equal(response.body.error, "team_access_changed");
  assert.deepEqual(ok(await srv.api(admin.cookie, path + "?view=team")).approvers, []);
});

test("GPS club removal targets only the named grant and retains team roles and settings", async () => {
  const club = await F.club(), team = await F.team(club), other = await F.team(club);
  const admin = await person("manager", async id => {
    await F.grantClub(id, club);
    await F.grantClub(id, W.B);
    await F.grantTeam(id, team);
  });
  const colleague = await person("second-admin", id => F.grantClub(id, club));
  const coach = await person("receiver", async id => { await F.grantTeam(id, team); await F.grantTeam(id, other); });
  const path = id => `/api/training-load/gpexe/teams/${id}/approvers`;
  await setWorkspace(admin.id, "club", club);
  await setWorkspace(colleague.id, "club", club);
  await setWorkspace(coach.id, "team", team);
  await setWorkspace(W.paOutside.id, "platform", null);
  await enableTeamImportSwitch(k, team, W.paOutside.id);
  const viewer = async () => ok(await srv.api(coach.cookie, path(team).replace("/approvers", "/status"))).viewer;
  const grant = async (tid = team, userId = coach.id) => ok(await srv.api(W.paOutside.cookie, path(tid), {
    method: "POST", body: { userId, reason: "Private platform note" },
  }), 201).grant.id;
  const id = await grant(), sibling = await grant(other), self = await grant(team, admin.id);
  const teamContext = { actor: admin.id, type: "club", teamId: team, clubId: club };
  const body = { coachId: coach.id, onTeam: true, reason: "Rotation", teamContext };
  const remove = (grantId = id, patch = {}, who = admin) => srv.api(who.cookie, path(team) + "/" + grantId + "/revoke",
    { method: "POST", body: { ...body, ...patch } });
  const summary = async (who = admin) => ok(await srv.api(who.cookie, path(team) + "?view=team&checkGrantId=" + id));
  assert.equal((await viewer()).canApprove, true);
  for (const change of [{ actor: colleague.id }, { type: "team" }, { clubId: W.B }, { teamId: other }]) {
    assert.equal((await remove(id, { teamContext: { ...teamContext, ...change } })).status, 404);
  }
  assert.equal((await remove(id, {}, colleague)).status, 404);
  assert.equal((await remove(id, {}, coach)).status, 403);
  assert.equal((await remove(sibling)).status, 404);
  assert.equal((await remove(self, { coachId: admin.id })).status, 404);
  assert.equal((await remove(id, { coachId: W.coachB.id })).status, 404);
  assert.equal((await remove(id, { reason: " " })).status, 400);
  await setWorkspace(admin.id, "club", W.B);
  assert.equal((await remove()).status, 404);
  await setWorkspace(admin.id, "team", team);
  assert.equal((await remove()).status, 403);
  await setWorkspace(admin.id, "club", club);
  assert.equal((await summary()).removed, undefined);
  const pair = await Promise.all([remove(), remove()]);
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 404], JSON.stringify(pair.map(r => r.body)));
  const current = await summary();
  assert.deepEqual(current, { approvers: [{ id: self, userId: admin.id, active: true }], removed: { id, userId: coach.id } });
  assert.equal((await summary(colleague)).removed, undefined);
  const after = await viewer();
  assert.deepEqual([after.canApprove, !!after.undoImport], [false, false]);
  assert.deepEqual(await F.one(`select grant_reason,granted_by_user_id,revoked_by_user_id,revoke_reason
    from training_load.gpexe_import_approvers where id=$1`, [id]), {
    grant_reason: "Private platform note", granted_by_user_id: W.paOutside.id, revoked_by_user_id: admin.id, revoke_reason: "Rotation",
  });
  assert.deepEqual(await F.one("select enabled,mode from training_load.gpexe_team_import_switch where owner_team_id=$1", [team]), { enabled: true, mode: "pilot" });
  assert.equal((await F.one("select count(*)::int n from public.user_team_roles where user_id=$1 and is_active", [coach.id])).n, 2);
  assert.equal((await F.one("select revoked_at from training_load.gpexe_import_approvers where id=$1", [sibling])).revoked_at, null);
  const replacement = await grant();
  assert.equal((await remove(id)).status, 404);
  assert.equal((await viewer()).canApprove, true);
  await enableTeamImportSwitch(k, team, W.paOutside.id, { mode: "team" });
  ok(await remove(replacement));
  const role = await viewer();
  assert.deepEqual([role.canApprove, role.approvalBasis, role.undoImport], [true, "team_coach", true]);
});

test("GPS removal requires a fresh confirmation after a coach leaves, and their account must still be visible", async () => {
  const club = await F.club(), team = await F.team(club);
  const admin = await person("creator", id => F.grantClub(id, club));
  const other = await person("another", id => F.grantClub(id, club));
  const coach = await person("former", id => F.grantTeam(id, team));
  await k.query("update public.users set created_by_user_id=$1 where id=$2", [admin.id, coach.id]);
  await setWorkspace(admin.id, "club", club);
  await setWorkspace(other.id, "club", club);
  await directClubGrant(club, team, admin.id, coach.id);
  const grant = await F.one("select id from training_load.gpexe_import_approvers where user_id=$1", [coach.id]);
  await k.query("update public.user_team_roles set is_active=false where user_id=$1", [coach.id]);
  const remove = (who, onTeam) => srv.api(who.cookie, `/api/training-load/gpexe/teams/${team}/approvers/${grant.id}/revoke`, {
    method: "POST", body: { coachId: coach.id, onTeam, reason: "No future access",
      teamContext: { actor: who.id, type: "club", clubId: club, teamId: team } },
  });
  assert.equal((await remove(admin, true)).status, 404);
  assert.deepEqual((await remove(other, false)).body, { error: "notFound" });
  await assert.rejects(asActor(db.url, other.id, async tx => {
    await tx.query("select public.lock_club_ceiling($1::uuid[],'exclusive')", [[club]]);
    await tx.query(`update training_load.gpexe_import_approvers set revoked_at=now(), revoked_by_user_id=$1, revoke_reason='Test'
      where id=$2`, [other.id, grant.id]);
  }), { code: "42501" });
  ok(await remove(admin, false));
  assert.deepEqual(await F.one("select revoked_by_user_id from training_load.gpexe_import_approvers where id=$1", [grant.id]),
    { revoked_by_user_id: admin.id });
  assert.equal((await F.one("select is_active from public.user_team_roles where user_id=$1", [coach.id])).is_active, false);
});

test("GPS SQL club removal checks actor, workspace, owning role, and reason, preserving audit fields", async () => {
  const club = await F.club(), team = await F.team(club);
  const admin = await person("owner", id => F.grantClub(id, club));
  const coach = await person("receiver", id => F.grantTeam(id, team));
  await setWorkspace(admin.id, "club", club);
  await directClubGrant(club, team, admin.id, coach.id);
  const remove = (actor, signer, reason = "Retire access") => asActor(db.url, actor, async tx => {
    await tx.query("select public.lock_club_ceiling($1::uuid[],'exclusive')", [[club]]);
    return tx.query(`update training_load.gpexe_import_approvers set revoked_by_user_id=$1,revoked_at=now(),revoke_reason=$2
      where owner_team_id=$3 and user_id=$4`, [signer, reason, team, coach.id]);
  });
  await assert.rejects(remove(W.adminB.id, W.adminB.id), { code: "42501" });
  await assert.rejects(remove(coach.id, admin.id), { code: "42501" });
  await assert.rejects(remove(admin.id, W.paOutside.id), { code: "42501" });
  await assert.rejects(remove(admin.id, admin.id, " "), { code: "P0001" });
  await setWorkspace(admin.id, "club", W.B);
  await assert.rejects(remove(admin.id, admin.id), { code: "42501" });
  await setWorkspace(admin.id, "club", club);
  assert.equal((await remove(admin.id, admin.id)).rowCount, 1);
  await assert.rejects(remove(admin.id, admin.id), { code: "P0001" });
  assert.deepEqual(await F.one("select grant_reason,revoke_reason from training_load.gpexe_import_approvers where owner_team_id=$1", [team]),
    { grant_reason: "Test", revoke_reason: "Retire access" });
});

test("GPS removal drops stale visibility if the last other team role ends while waiting for the grant", async () => {
  const club = await F.club(), team = await F.team(club), other = await F.team(club);
  const admin = await person("admin", id => F.grantClub(id, club));
  const coach = await person("retired", async id => { await F.grantTeam(id, team); await F.grantTeam(id, other); });
  await setWorkspace(admin.id, "club", club);
  await directClubGrant(club, team, admin.id, coach.id);
  const id = (await F.one("select id from training_load.gpexe_import_approvers where user_id=$1", [coach.id])).id;
  await k.query("update public.user_team_roles set is_active=false where user_id=$1 and team_id=$2", [coach.id, team]);
  const blocker = new pg.Client({ connectionString: db.url });
  await blocker.connect();
  let pending;
  try {
    await blocker.query("begin");
    await blocker.query("select id from training_load.gpexe_import_approvers where id=$1 for update", [id]);
    pending = srv.api(admin.cookie, `/api/training-load/gpexe/teams/${team}/approvers/${id}/revoke`, {
      method: "POST", body: { coachId: coach.id, onTeam: false, reason: "Rotation",
        teamContext: { actor: admin.id, type: "club", clubId: club, teamId: team } },
    });
    const deadline = Date.now() + 2000;
    let waiting;
    do {
      waiting = (await F.one(`select exists (select 1 from pg_stat_activity where datname=current_database()
        and $1::int = any(pg_blocking_pids(pid))) as waiting`, [blocker.processID])).waiting;
      if (!waiting) await new Promise(resolve => setTimeout(resolve, 15));
    } while (!waiting && Date.now() < deadline);
    assert.ok(waiting, "removal waited on the grant");
    await blocker.query("update public.user_team_roles set is_active=false where user_id=$1 and team_id=$2", [coach.id, other]);
    await blocker.query("commit");
  } finally {
    await blocker.end();
  }
  assert.equal((await pending).status, 404);
  assert.equal((await F.one("select revoked_at from training_load.gpexe_import_approvers where id=$1", [id])).revoked_at, null);
});

test("GPS lost COMMIT answer is bounded and the next read confirms only the exact removal once", async () => {
  const { setClubApprovalCommitForTests } = await import("../src/gpexeImportService.js");
  const club = await F.club(), team = await F.team(club);
  const admin = await person("admin", id => F.grantClub(id, club));
  await setWorkspace(admin.id, "club", club);
  const route = `/api/training-load/gpexe/teams/${team}/approvers`;
  for (const outcome of ["committed", "not sent", "unanswered"]) {
    const coach = await person("coach", id => F.grantTeam(id, team));
    await directClubGrant(club, team, admin.id, coach.id);
    const id = (await F.one("select id from training_load.gpexe_import_approvers where user_id=$1", [coach.id])).id;
    const check = async () => ok(await srv.api(admin.cookie, route + "?view=team&checkGrantId=" + id));
    assert.ok((await check()).approvers.some(row => row.id === id));
    let calls = 0;
    setClubApprovalCommitForTests(async client => {
      calls++;
      if (outcome !== "not sent") await client.query("commit");
      if (outcome === "unanswered") return new Promise(() => {});
      throw new Error("Test connection interrupted");
    }, 350);
    try {
      const start = Date.now();
      const response = await srv.api(admin.cookie, route + "/" + id + "/revoke", {
        method: "POST", body: { coachId: coach.id, onTeam: true, reason: "Rotation",
          teamContext: { actor: admin.id, type: "club", clubId: club, teamId: team } },
      });
      assert.equal(response.status, 503, response.text);
      assert.equal(response.body.error, "right_outcome_unknown");
      assert.ok(Date.now() - start < 5000);
      assert.equal(calls, 1);
      const fresh = await check();
      assert.equal(fresh.approvers.some(row => row.id === id), outcome === "not sent");
      assert.deepEqual(fresh.removed, outcome === "not sent" ? undefined : { id, userId: coach.id });
    } finally {
      setClubApprovalCommitForTests(null);
    }
  }
});
