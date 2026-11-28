import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures } from "./support/permission-roles-world.mjs";
import { openClaimStoreFixture } from "./support/source-provider-v121-lab-admission.mjs";

const readRunbook = name => readFile(new URL(`../../docs/runbooks/sources-provider-v121-${name}.sql`, import.meta.url),"utf8");
const previousBuild = "2cd4d6da5269b3e3adcc69ffa44b5892c1073380";
const admission = "training_load.source_provider_admission";
const attempts = "training_load.source_provider_attempts";
const connections = "training_load.source_credential_connections";
const command = "training_load.source_provider_claim_command";
const signature = command + "(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,uuid,text,integer,integer,text)";

test("closed private Sources SQL commands rehearse against the actual v119 store", async t => {
  const lab = await createPagesDatabase({ through:"202612211000", label:"closed_claim_commands" });
  const { client } = lab;
  const pool = new Pool({ connectionString:lab.url });
  const createdRoles = [];
  let previous;
  try {
    const world = fixtures(client);
    const club = await world.club("SQL claim home");
    const foreign = await world.club("SQL claim foreign");
    const actor = await world.user("SQL claim home admin");
    const secondActor = await world.user("SQL claim second admin");
    const platform = await world.user("SQL claim platform admin");
    const team = await world.team(club,"SQL claim approved team");
    const otherTeam = await world.team(club,"SQL claim second team");
    const makeSession = async user => (await client.query(`
      insert into public.auth_sessions(user_id,token_hash,expires_at)
      values($1,$2,clock_timestamp()+interval '1 day') returning id
    `,[user,randomUUID()])).rows[0].id;
    for (const id of [actor,secondActor]) {
      await world.grantClub(id,club);
      await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'club',$2)",[id,club]);
    }
    await world.grantPlatform(platform);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'platform')",[platform]);
    const session = await makeSession(actor);
    const swapped = await makeSession(actor);
    const secondSession = await makeSession(secondActor);
    const platformSession = await makeSession(platform);
    const newConnection = async label => (await client.query(`
      insert into ${connections}(source_system,owner_scope,owner_club_id,host_key,account_label,credential_kind,created_by_user_id)
      values('gpexe','club',$1,'server3',$2,'exchanged_token',$3) returning id
    `,[club,label,actor])).rows[0].id;
    const connection = await newConnection("SQL claim connection");
    const secondConnection = await newConnection("SQL claim second connection");
    const sideConnection = await newConnection("SQL claim unrelated connection");
    await client.query(`insert into training_load.gpexe_team_settings(owner_team_id,gpexe_team_id,configured_by_user_id)
      values($1,'0814',$3),($2,'815',$3)`,[team,otherTeam,actor]);

    const req = overrides => ({
      id:randomUUID(), actor, session, club, connection, workspace:"club", operation:"test",
      digest:createHash("sha256").update(randomUUID()).digest(), lease:5_000, deadline:100, ...overrides,
    });
    const bind = overrides => req({operation:"bind",target:team,pair:"814",...overrides});
    const invoke = async (verb,input,outcome=null) => (await pool.query(`
      select ${command}($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) as decision
    `,[verb,input.id,input.digest,input.actor,input.session,input.club,input.connection,input.workspace,input.operation,
      input.target ?? null,input.pair ?? null,input.lease,input.deadline,outcome])).rows[0].decision;
    const row = async id => (await client.query(`select state,counted,nonce_digest,dispatched_at from ${attempts} where id=$1`,[id])).rows[0];

    let previousWrite;
    let oldBefore;
    if (process.env.OPTIMOVE_SOURCES_V121_PREVIOUS_SERVER) {
      const location = path.resolve(process.env.OPTIMOVE_SOURCES_V121_PREVIOUS_SERVER);
      const previousGit = (...args) => execFileSync("git",["-C",location,...args],{encoding:"utf8"}).trim();
      assert.equal(previousGit("rev-parse","HEAD"),previousBuild);
      assert.equal(previousGit("status","--porcelain","--untracked-files=no"),"");
      const { startServer } = await import(pathToFileURL(path.join(location,"backend/tests/support/permission-roles-world.mjs")).href);
      previous = await startServer(lab.url);
      const cookie = await previous.cookieFor(platform);
      previousWrite = async (name,sourceId) => {
        const response = await previous.api(cookie,"/api/organization/teams",{method:"POST",body:{clubId:club,name}});
        assert.equal(response.status,201,response.text);
        const setting = await previous.api(cookie,`/api/training-load/gpexe/teams/${response.body.team.id}/settings`,{
          method:"PUT",body:{gpexeTeamId:sourceId},
        });
        assert.equal(setting.status,200,setting.text);
        return [Object.keys(response.body.team).sort(),Object.keys(setting.body).sort()];
      };
      oldBefore = await previousWrite("Previous v119 team before closed commands","918");
    }
    await t.test("installation and existing guards leave the command closed, with no effective named API access",async () => {
      for (const role of ["anon","authenticated","service_role","claim_fixture_default_execute"]) {
        if (!(await client.query("select from pg_roles where rolname=$1",[role])).rowCount) {
          await client.query("create role " + role + " nologin");
          createdRoles.push(role);
        }
      }
      await client.query("alter default privileges in schema training_load grant execute on functions to anon,authenticated,service_role,claim_fixture_default_execute");
      try {
        const runnerGuard = /ABORT while applying .*v121.*SQLSTATE P0001/;
        const unsanctioned = "migrations_v2/202612221000_disposable_unpinned_v120.sql";
        await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,repeat('0',64),'fixture')",[unsanctioned]);
        await assert.rejects(lab.applyThrough("202612231000"),runnerGuard);
        assert.equal((await client.query("select to_regprocedure($1) as installed",[signature])).rows[0].installed,null);
        await client.query("delete from public.schema_migrations where migration_name=$1",[unsanctioned]);
        const preflight = await readRunbook("preflight");
        const closedMessage = /requires v119 and the original closed store/;
        await client.query(`alter table ${admission} drop constraint source_provider_admission_closed;
          alter table ${admission} add constraint source_provider_admission_closed check (true)`);
        await assert.rejects(client.query(preflight),closedMessage);
        await client.query("rollback");
        await assert.rejects(lab.applyThrough("202612231000"),runnerGuard);
        await client.query(`alter table ${admission} drop constraint source_provider_admission_closed;
          alter table ${admission} add constraint source_provider_admission_closed check (not enabled and epoch=0)`);
        await client.query(`create trigger extra_store_guard before update on ${attempts}
          for each statement execute function training_load.source_provider_store_closed()`);
        await assert.rejects(client.query(preflight),closedMessage);
        await client.query("rollback");
        await assert.rejects(lab.applyThrough("202612231000"),runnerGuard);
        await client.query(`drop trigger extra_store_guard on ${attempts}`);
        const owner = (await client.query("select quote_ident(current_user) as name")).rows[0].name;
        const driftedOwner = "command_fixture_owner_" + randomUUID().replaceAll("-","");
        await client.query("create role " + driftedOwner + " nologin");
        try {
          await client.query(`alter table ${admission} owner to ${driftedOwner}`);
          await assert.rejects(client.query(preflight),/existing Sources store owner/);
          await client.query("rollback");
          await assert.rejects(lab.applyThrough("202612231000"),runnerGuard);
        } finally {
          await client.query(`alter table ${admission} owner to ${owner}`);
          await client.query("drop role " + driftedOwner);
        }
        await client.query(preflight);
        const holder = await pool.connect();
        try {
          await holder.query(`begin; lock table ${attempts} in row exclusive mode`);
          await assert.rejects(lab.applyThrough("202612231000"),/ABORT while applying .*v121.*SQLSTATE 55P03/);
          assert.equal((await client.query("select to_regprocedure($1) as installed",[signature])).rows[0].installed,null);
        } finally {
          await holder.query("rollback");
          holder.release();
        }
        await lab.applyThrough("202612231000");
        await client.query(await readRunbook("postcheck"));
      } finally {
        await client.query("alter default privileges in schema training_load revoke execute on functions from anon,authenticated,service_role,claim_fixture_default_execute");
      }
      assert.equal(await invoke("reserve",req()),"disabled");
      assert.equal(await invoke("consume",req()),"disabled");
      assert.equal(await invoke("finalize",req(),"succeeded"),"disabled");
      assert.deepEqual((await client.query(`select enabled,epoch from ${admission}`)).rows,[{enabled:false,epoch:"0"}]);
      await assert.rejects(client.query(`update ${admission} set enabled=true,epoch=1`),{code:"55000"});
      await assert.rejects(client.query(`delete from ${attempts}`),{code:"55000"});
      assert.equal((await client.query(`select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where p.oid=$1::regprocedure and a.grantee=0`,[signature])).rowCount,0);
      for (const role of ["anon","authenticated","service_role","claim_fixture_default_execute"]) {
        assert.equal((await client.query("select has_function_privilege($1,$2,'execute') as granted",[role,signature])).rows[0].granted,false);
      }
      const down = await readRunbook("rollback");
      const postcheck = await readRunbook("postcheck");
      const later = "migrations_v2/209912311000_disposable_v121_later.sql";
      await client.query(`insert into public.schema_migrations(migration_name,checksum,runner_version,applied_at)
        values($1,repeat('0',64),'fixture','2000-01-01')`,[later]);
      await assert.rejects(client.query(down),/original closed store|registry changed/);
      await client.query("rollback");
      await client.query("delete from public.schema_migrations where migration_name=$1",[later]);
      await client.query(`create trigger extra_store_guard before update on ${attempts}
        for each statement execute function training_load.source_provider_store_closed()`);
      await assert.rejects(client.query(postcheck),/original closed store/);
      await client.query("rollback");
      await assert.rejects(client.query(down),/original closed store/);
      await client.query("rollback");
      await client.query(`drop trigger extra_store_guard on ${attempts}`);
      await client.query("grant execute on function " + signature + " to service_role");
      await assert.rejects(client.query(down),/command body, owner or ACL changed/);
      await client.query("rollback");
      await client.query("revoke execute on function " + signature + " from service_role");
      await client.query(down);
      assert.equal((await client.query("select to_regprocedure($1) as installed",[signature])).rows[0].installed,null);
      await lab.applyThrough("202612231000");
      await client.query(await readRunbook("postcheck"));
    });

    await t.test("exact pre-v121 server retains its team and approved pointer HTTP writes",{
      skip:!previousWrite && "Set OPTIMOVE_SOURCES_V121_PREVIOUS_SERVER to the exact predecessor checkout",
    },async () => {
      assert.deepEqual(await previousWrite("Previous v119 team after closed commands","919"),oldBefore);
      assert.equal((await client.query(`select from ${attempts}`)).rowCount,0);
    });

    await t.test("rehearse the commands only after opening the ephemeral test store",async () => {
      await openClaimStoreFixture(client);
    });

    await t.test("session and active native scope bind one durable reservation and one dispatch",async () => {
      const input = bind();
      assert.equal(await invoke("reserve",{...input,club:foreign}),"missing");
      assert.equal(await invoke("reserve",{...input,pair:"815"}),"missing");
      assert.equal(await invoke("reserve",input),"reserved");
      assert.equal(await invoke("reserve",input),"missing");
      const stored = await row(input.id);
      assert.equal(stored.nonce_digest.length,32);
      assert.notDeepEqual(stored.nonce_digest,input.digest);
      assert.equal(await invoke("consume",{...input,session:swapped}),"missing");
      assert.equal(await invoke("consume",{...input,actor:secondActor,session:secondSession}),"missing");
      assert.equal((await row(input.id)).state,"reserved");
      const results = await Promise.all([invoke("consume",input),invoke("consume",input)]);
      assert.deepEqual(results.sort(),["dispatching","missing"]);
      assert.equal(await invoke("finalize",input,"succeeded"),"succeeded");
      assert.equal((await row(input.id)).counted,false);
      assert.equal(await invoke("finalize",input,"succeeded"),"missing");
    });

    await t.test("parallel actors cannot reserve the same team and another team remains unaffected",async () => {
      const first = bind();
      const second = bind({actor:secondActor,session:secondSession,connection:secondConnection});
      const results = await Promise.all([invoke("reserve",first),invoke("reserve",second)]);
      assert.deepEqual(results.toSorted(),["busy","reserved"]);
      const winner = results[0]==="reserved" ? first : second;
      const loser = results[0]==="busy" ? first : second;
      const unrelated = bind({actor:loser.actor,session:loser.session,connection:loser.connection,target:otherTeam,pair:"815"});
      assert.equal(await invoke("reserve",unrelated),"reserved");
      assert.equal(await invoke("consume",unrelated),"dispatching");
      assert.equal(await invoke("finalize",unrelated,"succeeded"),"succeeded");
      for (const pair of ["916","814"]) await client.query(`
        update training_load.gpexe_team_settings set gpexe_team_id=$2,change_reason='Test approved pointer change',
          configured_at=clock_timestamp() where owner_team_id=$1
      `,[team,pair]);
      assert.equal(await invoke("consume",winner),"not_sent");
      assert.equal((await row(winner.id)).counted,false);
    });

    await t.test("session revocation before consume prevents send; stale provider completion stays unknown",async () => {
      const abandoned = req({session:swapped});
      assert.equal(await invoke("reserve",abandoned),"reserved");
      await client.query("delete from public.auth_sessions where id=$1",[swapped]);
      assert.equal(await invoke("consume",abandoned),"missing");
      assert.equal((await row(abandoned.id)).state,"not_sent");
      const platformRequest = req({actor:platform,session:platformSession,workspace:"platform",connection:sideConnection});
      assert.equal(await invoke("reserve",platformRequest),"reserved");
      assert.equal(await invoke("consume",platformRequest),"dispatching");
      await client.query(`update ${connections} set credential_kind='api_token' where id=$1`,[sideConnection]);
      assert.equal(await invoke("finalize",platformRequest,"succeeded"),"unknown");
      assert.equal((await row(platformRequest.id)).counted,true);
      assert.equal(await invoke("consume",platformRequest),"missing");
    });

    await t.test("legacy team advisory and row locks both return busy and preserve reserved evidence",async () => {
      const input = bind();
      assert.equal(await invoke("reserve",input),"reserved");
      const holder = await pool.connect();
      try {
        for (const [lock,value] of [
          ["select from public.teams where id=$1 for no key update",team],
          ["select pg_advisory_xact_lock(hashtextextended($1,21))","gpexe-import-team:" + team],
        ]) {
          await holder.query("begin");
          await holder.query(lock,[value]);
          assert.equal(await invoke("consume",input),"busy");
          assert.equal((await row(input.id)).state,"reserved");
          await holder.query("rollback");
        }
      } finally {
        await holder.query("rollback");
        holder.release();
      }
      assert.equal(await invoke("consume",input),"dispatching");
      assert.equal(await invoke("finalize",input,"succeeded"),"succeeded");
    });
    await t.test("the internal command shares actor and connection quota with the old audit",async () => {
      const quotaActor = await world.user("SQL claim quota actor");
      await world.grantClub(quotaActor,club);
      await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'club',$2)",[quotaActor,club]);
      const quotaSession = await makeSession(quotaActor);
      const quotaConnection = await newConnection("SQL claim quota connection");
      const first = req({actor:quotaActor,session:quotaSession,connection:quotaConnection});
      const audit = id => client.query(`insert into training_load.source_connection_audit(
        connection_id,action,outcome,performed_by_user_id,basis,metadata)
       values($1,'test','ok',$2,'club_admin',jsonb_build_object('attempt_id',$3::text))`,
      [quotaConnection,quotaActor,id]);
      assert.equal(await invoke("reserve",first),"reserved");
      assert.equal(await invoke("consume",first),"dispatching");
      assert.equal(await invoke("finalize",first,"succeeded"),"succeeded");
      await audit(first.id);
      for (let i=0; i<3; i++) await audit(randomUUID());
      const lasts = req({actor:quotaActor,session:quotaSession,connection:quotaConnection});
      assert.equal(await invoke("reserve",lasts),"reserved","the shared audit and command row charge once");
      assert.equal(await invoke("consume",lasts),"dispatching");
      assert.equal(await invoke("finalize",lasts,"failed"),"failed");
      assert.equal(await invoke("reserve",req({actor:quotaActor,session:quotaSession})),"throttled");
      assert.equal(await invoke("reserve",req({connection:quotaConnection})),"throttled");
    });
    await t.test("expiry and closing or changing epoch prevent dispatch",async () => {
      const old = req();
      assert.equal(await invoke("reserve",old),"reserved");
      await client.query(`update ${admission} set enabled=false where singleton`);
      assert.equal(await invoke("consume",old),"disabled");
      await client.query(`update ${admission} set enabled=true,epoch=epoch+1 where singleton`);
      assert.equal(await invoke("consume",old),"not_sent");
      const short = req({lease:55,deadline:50});
      assert.equal(await invoke("reserve",short),"reserved");
      await client.query("select pg_sleep(0.07)");
      assert.equal(await invoke("consume",short),"not_sent");
      assert.equal((await row(short.id)).dispatched_at,null);
    });
    await t.test("rollback refuses durable evidence even after the disposable store is closed again",async () => {
      await client.query(`
        update ${admission} set enabled=false,epoch=0 where singleton;
        alter table ${admission} add constraint source_provider_admission_closed check (not enabled and epoch=0);
        alter table ${admission} enable trigger source_provider_admission_keep_closed;
        alter table ${attempts} enable trigger source_provider_attempts_keep_closed;
        alter table training_load.source_provider_attempt_teams enable trigger source_provider_attempt_teams_keep_closed;
      `);
      await assert.rejects(client.query(await readRunbook("rollback")),/original closed store/);
      await client.query("rollback");
      assert.ok((await client.query(`select from ${attempts} limit 1`)).rowCount);
      assert.ok((await client.query("select to_regprocedure($1) as installed",[signature])).rows[0].installed);
    });
  } finally {
    await previous?.stop();
    await pool.end();
    for (const role of createdRoles) await client.query("drop role " + role);
    await lab.drop();
  }
});
