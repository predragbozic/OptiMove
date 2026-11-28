import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runRawParticipantsSql } from "./support/source-provider-raw-participants-fixture.mjs";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures } from "./support/permission-roles-world.mjs";
import { openClaimStoreFixture } from "./support/source-provider-v121-lab-admission.mjs";

test("direct Check and athlete Link use the scoped durable team guard while keeping finalization available", async () => {
  const lab = await createPagesDatabase({ through: "202612281000", label: "direct_check_link" });
  const { client } = lab;
  const teamLock = "training_load.hold_gpexe_team_lock(uuid,text)";
  const checker = "training_load.source_provider_team_is_fenced(uuid)";
  const busy = { code: "P0001", message: /GPEXE check, import or connection change is running/ };
  try {
    const existing = await client.query("select md5(prosrc) as body,pg_get_functiondef(oid) as ddl from pg_proc where oid=$1::regprocedure", [teamLock]);
    assert.equal(existing.rows[0].body, "fa686ac3a0f9771e0a53a435d1cc2d44");
    const closure = await client.query("select not enabled and epoch=0 as closed from training_load.source_provider_admission");
    assert.deepEqual(closure.rows, [{ closed: true }]);
    const report = await runRawParticipantsSql(client, "preflight");
    assert.ok(Object.values(report).every(value => value === true));
    const apply = restore => restore ? runRawParticipantsSql(client, "rollback") : lab.applyThrough("202612291000");
    const guardMeta = async () => (await client.query(`
      select proowner::text,proacl::text,prosecdef,provolatile,proconfig,md5(prosrc) as body
      from pg_proc where oid=$1::regprocedure
    `, [teamLock])).rows[0];
    const previous = await guardMeta();
    await apply(false);
    const adopted = await guardMeta();
    assert.notEqual(adopted.body, previous.body);
    assert.ok(Object.values(await runRawParticipantsSql(client, "postcheck")).every(value => value === true));
    assert.deepEqual({ ...adopted, body: previous.body }, previous, "ownership and grants unchanged");
    await apply(true);
    assert.deepEqual(await guardMeta(), previous, "restore returns to the exact v124 body");
    await apply(false);
    assert.deepEqual(await guardMeta(), adopted);
    const driftRollback = await readFile(new URL("../../docs/runbooks/sources-raw-participants-draft/rollback.sql", import.meta.url), "utf8");
    for (const drift of [
      `insert into public.schema_migrations (migration_name,checksum,runner_version,applied_at)
       values ('migrations_v2/999912311159_fixture_unreviewed.sql',repeat('0',64),'fixture',clock_timestamp())`,
      `alter table training_load.source_provider_admission drop constraint source_provider_admission_closed;
       alter table training_load.source_provider_admission add constraint source_provider_admission_closed check (true)`,
    ]) {
      await client.query("begin");
      try {
        await client.query(drift);
        await assert.rejects(client.query(driftRollback.replace(/^begin;\s*/i,"").replace(/commit;\s*$/i,"")), /requires the exact closed and unused Sources store/);
      } finally {
        await client.query("rollback");
      }
    }
    assert.deepEqual(await guardMeta(), adopted, "refused restores leave the touched body intact");
    assert.deepEqual((await client.query("select not enabled and epoch=0 as closed from training_load.source_provider_admission")).rows, closure.rows);

    const w = fixtures(client);
    const club = await w.club("Direct source");
    const team = await w.team(club, "Direct affected");
    const other = await w.team(club, "Direct unrelated");
    const actor = await w.user("Direct operator");
    const athleteUser = await w.user("Direct link athlete");
    await w.makeAthlete(athleteUser);
    const { id: athlete } = await w.one("select id from public.athletes where user_id=$1", [athleteUser]);
    await w.grantPlatform(actor);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'platform')", [actor]);
    const { id: session } = await w.one("insert into public.auth_sessions(user_id,token_hash,expires_at) values($1,$2,now()+interval '1 hour') returning id", [actor, randomUUID()]);
    await client.query("insert into training_load.gpexe_team_settings(owner_team_id,gpexe_team_id,configured_by_user_id) values($1,'9101',$3),($2,'9102',$3)", [team, other, actor]);
    await client.query("insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type) values($1,$2,$3,'team'),($1,$2,$4,'team')", [athlete, club, team, other]);
    const { id: connection } = await w.one(`
      insert into training_load.source_credential_connections(source_system,owner_scope,owner_club_id,host_key,account_label,credential_kind,created_by_user_id)
      values('gpexe','club',$1,'server3','Direct guard fixture','exchanged_token',$2) returning id
    `, [club, actor]);
    const attempt = randomUUID();
    const digest = randomBytes(32);
    const claim = async (command, outcome = null) => (await w.one(`
      select training_load.source_provider_claim_command($1,$2,$3,$4,$5,$6,$7,'platform','platform_admin','bind',$8,'9101',20000,100,$9) as result
    `, [command, attempt, digest, actor, session, club, connection, team, outcome])).result;
    const check = (target = team, sourceTeam = "9101") => client.query(`
      insert into training_load.gpexe_import_checks(owner_team_id,requested_by_user_id,window_from,window_to,gpexe_team_id)
      values($1,$2,current_date,current_date,$3) returning id
    `, [target, actor, sourceTeam]);
    const link = (target = team) => client.query(`
      insert into training_load.gpexe_athlete_links(owner_team_id,gpexe_athlete_id,athlete_id,linked_by_user_id)
      values($1,'9550',$2,$3) returning id
    `, [target, athlete, actor]);
    const invokeAsRestricted = async (action, expected = null, admitted = false) => {
      await client.query("begin");
      try {
        await client.query(`
          create role opt_sources_direct_invoker;
          grant usage on schema training_load to opt_sources_direct_invoker;
          grant select on training_load.gpexe_team_settings,training_load.source_team_bindings,
            public.athlete_memberships to opt_sources_direct_invoker;
          grant select,insert,update on training_load.gpexe_import_checks,training_load.gpexe_athlete_links to opt_sources_direct_invoker;
          ${admitted ? "grant execute on function " + checker + " to opt_sources_direct_invoker;" : ""}
          set local role opt_sources_direct_invoker;
        `);
        const { ledger, fence } = await w.one("select has_table_privilege(current_user,'training_load.source_provider_attempts','SELECT') as ledger,has_function_privilege(current_user,$1,'EXECUTE') as fence", [checker]);
        assert.deepEqual({ ledger, fence }, { ledger: false, fence: admitted });
        if (expected) await assert.rejects(action(), expected);
        else assert.equal((await action()).rowCount, 1);
      } finally {
        await client.query("rollback");
      }
    };
    await invokeAsRestricted(check);
    await invokeAsRestricted(link);
    const archivedPath = process.env.OPTIMOVE_SOURCES_RAW_ADOPTION_PREVIOUS_SERVER;
    if (archivedPath) {
      assert.equal(execFileSync("git", ["-C", archivedPath, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
        "be36492fc5070c58c28b5d107a32a4538f60e97c");
      const { startServer } = await import(pathToFileURL(path.join(archivedPath, "backend/tests/support/permission-roles-world.mjs")).href);
      const archive = await startServer(lab.url);
      try {
        const cookie = await archive.cookieFor(actor);
        const root = "/api/training-load/gpexe/teams/" + team;
        const linked = await archive.api(cookie, root + "/athlete-links", {
          method: "POST", body: { athleteId: athlete, gpexeAthleteId: "9551" },
        });
        assert.equal(linked.status, 201, linked.text);
        assert.equal((await archive.api(cookie, root + "/athlete-links/" + linked.body.link.id + "/unlink",
          { method: "POST" })).status, 200);
        const malformed = await archive.api(cookie, root + "/checks", { method: "POST", body: { from: "invalid", to: "invalid" } });
        assert.equal(malformed.status, 400, malformed.text);
        assert.deepEqual(await w.one("select count(*)::int as count from training_load.gpexe_import_checks where owner_team_id=$1", [team]), { count: 0 });
      } finally {
        await archive.stop();
      }
    }
    const originalLink = (await link()).rows[0].id;
    await openClaimStoreFixture(client);
    assert.equal(await claim("reserve"), "reserved");
    assert.equal(await claim("consume"), "dispatching");
    await assert.rejects(apply(true), /requires the exact closed and unused Sources store/);
    await invokeAsRestricted(check, busy, true);
    await invokeAsRestricted(link, busy, true);
    await assert.rejects(client.query(`
      update training_load.gpexe_athlete_links set unlinked_at=now(),unlinked_by_user_id=$2 where id=$1
    `, [originalLink, actor]), busy);
    assert.deepEqual(await w.one("select unlinked_at as unlinked from training_load.gpexe_athlete_links where id=$1", [originalLink]), { unlinked: null });
    assert.deepEqual(await w.one("select count(*)::int as count from training_load.gpexe_import_checks where owner_team_id=$1", [team]), { count: 0 });
    assert.equal((await check(other, "9102")).rowCount, 1);
    assert.equal((await link(other)).rowCount, 1);

    // Check's second real trigger is pinned independently from the first.
    await client.query("begin");
    try {
      await client.query("alter table training_load.gpexe_import_checks disable trigger gpexe_import_checks_require_team");
      await assert.rejects(check(), { code: "P0001", message: /check source/ });
    } finally {
      await client.query("rollback");
    }
    await client.query("select training_load.hold_gpexe_team_lock($1,'check finalization')", [team]);
    assert.equal(await claim("finalize", "not_sent"), "not_sent");
    assert.equal((await check()).rowCount, 1);
    assert.equal((await client.query(
      "update training_load.gpexe_athlete_links set unlinked_at=now(),unlinked_by_user_id=$2 where id=$1", [originalLink, actor],
    )).rowCount, 1);
  } finally {
    await client.query("rollback").catch(() => {});
    await lab.drop();
  }
});
