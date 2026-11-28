import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures } from "./support/permission-roles-world.mjs";
import { openClaimStoreFixture } from "./support/source-provider-v121-lab-admission.mjs";

test("raw binding writers respect exact leases and a verified Bind commits its receipt and effect atomically", async () => {
  const lab = await createPagesDatabase({ through: "202612261000", label: "direct_bind_end" });
  const { client } = lab;
  try {
    const w = fixtures(client);
    const saved = await w.one("select md5(prosrc) as body,pg_get_functiondef(oid) as ddl from pg_proc where oid='training_load.hold_gpexe_team_lock(uuid,text)'::regprocedure");
    assert.equal(saved.body, "fa686ac3a0f9771e0a53a435d1cc2d44");
    const existingLabels = "('connection change','first connection','session time zone change')";
    const labels = "('connection change','first connection','session time zone change','athlete link','check','check source','binding','ending a binding','moving the team to another club','ending a source instance')";
    assert.equal(saved.ddl.split(existingLabels).length, 2);
    await client.query(saved.ddl.replace(existingLabels, labels));
    const club = await w.club("Raw source owner");
    const otherClub = await w.club("Raw move destination");
    const anchor = await w.team(club, "Already bound");
    const target = await w.team(club, "Candidate bind");
    const unrelated = await w.team(club, "Unrelated team");
    const actor = await w.user("Raw source operator");
    await w.grantPlatform(actor);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'platform')", [actor]);
    const { id: session } = await w.one(
      "insert into public.auth_sessions(user_id,token_hash,expires_at) values($1,$2,now()+interval '1 hour') returning id",
      [actor, randomUUID()],
    );
    const { id: connection } = await w.one(`
      insert into training_load.source_credential_connections(source_system,owner_scope,owner_club_id,host_key,account_label,credential_kind,created_by_user_id)
      values('gpexe','club',$1,'server3','Fixture binding','exchanged_token',$2) returning id
    `, [club, actor]);
    await client.query("insert into training_load.gpexe_team_settings(owner_team_id,gpexe_team_id,configured_by_user_id) values($1,'9101',$3),($2,'9102',$3)", [anchor, target, actor]);
    const bind = (team, pair) => w.one(`
      insert into training_load.source_team_bindings(team_id,connection_id,source_system,source_team_id,bound_by_user_id,legacy_gpexe_settings_team_id)
      values($1,$2,'gpexe',$3,$4,$1) returning id
    `, [team, connection, pair, actor]);
    const existing = await bind(anchor, "9101");
    const instance = await w.one(`
      insert into training_load.metric_source_connections(source_system,owner_scope,owner_team_id,source_host_key,source_instance_key)
      values('gpexe','team',$1,'server3','9102') returning id
    `, [target]);
    const attempt = randomUUID();
    const nonce = randomBytes(32);
    const claim = async (command, outcome = null) => (await w.one(`
      select training_load.source_provider_claim_command($1,$2,$3,$4,$5,$6,$7,'platform','platform_admin','bind',$8,'9102',20000,100,$9) as result
    `, [command, attempt, nonce, actor, session, club, connection, target, outcome])).result;
    await openClaimStoreFixture(client);
    assert.equal(await claim("reserve"), "reserved");
    assert.equal(await claim("consume"), "dispatching");
    const busy = { code: "P0001", message: /GPEXE check, import or connection change is running/ };
    await assert.rejects(bind(target, "9102"), busy);
    await assert.rejects(client.query(`
      update training_load.source_team_bindings set state='ended',ended_at=now(),ended_by_user_id=$2,end_reason='Raw end'
      where id=$1
    `, [existing.id, actor]), busy);
    await assert.rejects(client.query("update public.teams set club_id=$2 where id=$1", [target, otherClub]), busy);
    assert.equal((await client.query("update public.teams set club_id=$2 where id=$1", [unrelated, otherClub])).rowCount, 1);

    await client.query("begin");
    try {
      await client.query("select set_config('optimove.source_metric_actor',$1 || ':' || pg_current_xact_id()::text,true)", [actor]);
      await assert.rejects(client.query("update training_load.metric_source_connections set state='inactive' where id=$1", [instance.id]), busy);
    } finally {
      await client.query("rollback");
    }
    assert.deepEqual(await w.one("select state from training_load.metric_source_connections where id=$1", [instance.id]), { state: "active" });
    assert.deepEqual(await w.one("select state from training_load.source_team_bindings where id=$1", [existing.id]), { state: "active" });

    for (const command of ["rollback", "commit"]) {
      await client.query("begin isolation level read committed");
      try {
        // No remote call here. Claim evidence and the actual Bind effect use
        // the same client and commit. Settlement unlocks only this attempt's
        // durable guard while still holding the command's physical team locks.
        assert.equal(await claim("finalize", "succeeded"), "succeeded");
        assert.ok((await bind(target, "9102")).id);
        await client.query(command);
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
      const state = command === "commit" ? "succeeded" : "dispatching";
      assert.deepEqual(await w.one("select state from training_load.source_provider_attempts where id=$1", [attempt]), { state });
      assert.deepEqual(await w.one("select count(*)::int as count from training_load.source_team_bindings where team_id=$1", [target]),
        { count: command === "commit" ? 1 : 0 });
    }
  } finally {
    await client.query("rollback").catch(() => {});
    await lab.drop();
  }
});
