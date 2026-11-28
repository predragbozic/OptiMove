import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { applyCheckLinkOperator, PREVIOUS_CHECK_LINK_BUILD, readCheckLinkOperator } from "./support/import-check-link-operator-fixture.mjs";
import { enableTeamImportSwitch } from "./support/team-import-switch.mjs";
import { fixtures, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";
import { editVariablesManageTestRole } from "./support/variables-manage-grants.mjs";

test("provisional raw Sources and checked Imports overlap on the real staged Check and Link operator SQL", async () => {
  const original = process.env.DATABASE_URL;
  const lab = await createPagesDatabase({ through: "202612281000", label: "imports_overlap" });
  const { client } = lab;
  let previous;
  let current;
  try {
    const f = fixtures(client);
    const club = await f.club("Imports club");
    const team = await f.team(club);
    const coach = await f.user("Imports coach");
    const athleteUser = await f.user("Imports athlete");
    await f.grantTeam(coach, team);
    await f.makeAthlete(athleteUser);
    const { id: athlete } = await f.one("select id from public.athletes where user_id=$1", [athleteUser]);
    await client.query("insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type) values($1,$2,$3,'team')", [athlete, club, team]);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'team',$2)", [coach, team]);
    await client.query("insert into training_load.gpexe_team_settings(owner_team_id,gpexe_team_id,configured_by_user_id) values($1,'793',$2)", [team, coach]);

    previous = await previousDashboardServer(lab.url, {}, PREVIOUS_CHECK_LINK_BUILD);
    current = await startServer(lab.url);
    const cookie = await current.cookieFor(coach);
    const teams = "/api/training-load/gpexe/teams/";
    const old = async (tail, body) => {
      const response = await fetch(previous.baseUrl + teams + team + tail, {
        method: body ? "POST" : "GET", headers: { cookie, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    };
    const now = (tail, body) => current.api(cookie, teams + team + tail, { method: body ? "POST" : "GET", body });
    assert.equal((await old("/athlete-links")).status, 200);
    assert.equal((await now("/athlete-links")).status, 200);
    const packet = await readCheckLinkOperator(client);
    await applyCheckLinkOperator(client, packet);
    const status = async () => (await now("/status")).body.viewer;
    assert.deepEqual([(await status()).canCheck, (await status()).canLink], [true, true]);
    await editVariablesManageTestRole(client, "import.link", false, ROLE_IDS.team_coach);
    assert.deepEqual([(await status()).canCheck, (await status()).canLink], [true, false]);
    await editVariablesManageTestRole(client, "import.link", true, ROLE_IDS.team_coach);
    await editVariablesManageTestRole(client, "import.check", false, ROLE_IDS.team_coach);
    assert.deepEqual([(await status()).canCheck, (await status()).canLink], [false, true]);

    await editVariablesManageTestRole(client, "import.check", false, ROLE_IDS.team_coach);
    await editVariablesManageTestRole(client, "import.link", false, ROLE_IDS.team_coach);
    await enableTeamImportSwitch(client, team, coach, { mode: "team" });
    const approvalOnly = await status();
    assert.deepEqual({
      canCheck: approvalOnly.canCheck, canLink: approvalOnly.canLink,
      canApprove: approvalOnly.canApprove, undoImport: approvalOnly.undoImport,
    }, { canCheck: false, canLink: false, canApprove: true, undoImport: true });
    const missing = await current.api(cookie, teams + randomUUID() + "/status");
    const invalidWindow = { from: "yesterday", to: "today" };
    const blockedCheck = await now("/checks", invalidWindow);
    const oldInvalid = await old("/checks", invalidWindow);
    assert.equal(oldInvalid.status, 400, "old writer still validates its body while checked Check is revoked");
    assert.deepEqual([blockedCheck.status, blockedCheck.text], [missing.status, missing.text]);
    const body = { athleteId: athlete, gpexeAthleteId: "288" };
    const blockedLink = await now("/athlete-links", body);
    assert.deepEqual([blockedLink.status, blockedLink.text], [missing.status, missing.text]);
    const oldLink = await old("/athlete-links", body);
    assert.equal(oldLink.status, 201, JSON.stringify(oldLink.body));
    const oldUnlink = await old("/athlete-links/" + oldLink.body.link.id + "/unlink", {});
    assert.equal(oldUnlink.status, 200, JSON.stringify(oldUnlink.body));
    const first = async () => (await f.one("select first_checked_write_at from training_load.import_check_link_bridge_use")).first_checked_write_at;
    assert.equal(await first(), null, "legacy writes and checked refusals cannot claim scoped use");

    await editVariablesManageTestRole(client, "import.check", true, ROLE_IDS.team_coach);
    const checkedInvalid = await now("/checks", invalidWindow);
    assert.deepEqual([checkedInvalid.status, checkedInvalid.body], [oldInvalid.status, oldInvalid.body]);
    assert.equal(await first(), null);
    await editVariablesManageTestRole(client, "import.link", true, ROLE_IDS.team_coach);
    const linked = await now("/athlete-links", { ...body, gpexeAthleteId: "289" });
    assert.equal(linked.status, 201, linked.text);
    const recorded = await first();
    assert.ok(recorded instanceof Date);
    assert.equal((await now("/athlete-links/" + linked.body.link.id + "/unlink", {})).status, 200);
    assert.deepEqual(await first(), recorded, "the real authorized write marker is sticky");
    await assert.rejects(client.query(packet.rollback), /refuses checked/);
    await client.query("rollback");
  } finally {
    try {
      try { await current?.stop(); } finally { await previous?.stop(); }
    } finally {
      await lab.drop();
      process.env.DATABASE_URL = original;
    }
  }
});
