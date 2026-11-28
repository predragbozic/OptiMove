import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import { test } from "node:test";
import { encryptCredential, parseKeyring } from "../src/sourceCredentialCrypto.js";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures } from "./support/permission-roles-world.mjs";
import { openClaimStoreFixture } from "./support/source-provider-v121-lab-admission.mjs";
import { readBasisRunbook } from "./support/source-provider-platform-owning-club-fixture.mjs";

const v122Previous = "93e0c1bf2488a578a3e444cb8318f6e143ce5b43";
const darkPrevious = "20a76dc8dc3e9270144351f87e8e114ad9e0ee01";
const attempts = "training_load.source_provider_attempts";

test("a platform grant in the owning club stays distinct from native Sources authority",async t => {
  const lab = await createPagesDatabase({ through:"202612231000",label:"platform_club_basis" });
  const { client } = lab;
  const pool = new Pool({ connectionString:lab.url });
  let previous;
  let resetFetch;
  let previousPost;
  let currentPool;
  try {
    const world = fixtures(client);
    const club = await world.club("Platform basis connection owner");
    const other = await world.club("Platform basis foreign club");
    const platform = await world.user("Mixed platform Sources administrator");
    const stalePlatform = await world.user("Platform account without a Club workspace");
    const coach = await world.user("Native Sources administrator to promote");
    await world.grantPlatform(platform);
    await world.grantClub(platform,club);
    await world.grantClub(platform,other);
    await world.grantPlatform(stalePlatform);
    await world.grantClub(coach,club);
    const preference = (id,type,scope) => client.query(`
      insert into public.user_workspace_preferences(user_id,workspace_type,scope_id)
      values($1,$2,$3) on conflict(user_id) do update set workspace_type=excluded.workspace_type,scope_id=excluded.scope_id
    `,[id,type,scope]);
    await preference(platform,"club",club);
    await preference(coach,"club",club);
    await preference(stalePlatform,"club",club);
    const session = async actor => (await client.query(`
      insert into public.auth_sessions(user_id,token_hash,expires_at)
      values($1,$2,clock_timestamp()+interval '1 day') returning id
    `,[actor,randomUUID()])).rows[0].id;
    const platformSession = await session(platform);
    const staleSession = await session(stalePlatform);
    const nativeSession = await session(coach);
    const connection = async owner => (await client.query(`
      insert into training_load.source_credential_connections(
        source_system,owner_scope,owner_club_id,host_key,account_label,credential_kind,created_by_user_id)
      values('gpexe','club',$1,'server3','Platform basis test','exchanged_token',$2) returning id
    `,[owner,platform])).rows[0].id;
    const owned = await connection(club);
    const outside = await connection(other);
    const row = async id => (await client.query(`
      select actor_basis,workspace_type,workspace_club_id,state,counted from ${attempts} where id=$1
    `,[id])).rows[0];
    const request = override => ({
      id:randomUUID(),actor:platform,session:platformSession,club,connection:owned,workspace:"club",basis:"platform_admin",
      digest:createHash("sha256").update(randomUUID()).digest(),...override,
    });
    const invoke = async (executor,action,input,outcome=null) => (await executor.query(`
      select training_load.source_provider_claim_command($1,$2,$3,$4,$5,$6,$7,$8,$9,'test',null,null,5000,100,$10) as status
    `,[action,input.id,input.digest,input.actor,input.session,input.club,input.connection,input.workspace,input.basis,outcome])).rows[0].status;

    const darkPreviousPath = process.env.OPTIMOVE_SOURCES_DARK_PREVIOUS_SERVER;
    const priorPath = darkPreviousPath ?? process.env.OPTIMOVE_SOURCES_PLATFORM_PREVIOUS_SERVER;
    const previousBuild = darkPreviousPath ? darkPrevious : v122Previous;
    await t.test("the exact mounted legacy Test reaches its normal no-credential response only in the owning club",{
      skip:!priorPath && "Set the exact v125 dark predecessor or the historical v122 predecessor",
    },async () => {
      const location = path.resolve(priorPath);
      const previousGit = (...args) => execFileSync("git",["-C",location,...args],{encoding:"utf8"}).trim();
      assert.equal(previousGit("rev-parse","HEAD"),previousBuild);
      assert.equal(previousGit("status","--porcelain","--untracked-files=no"),"");
      const { startServer } = await import(pathToFileURL(path.join(location,"backend/tests/support/permission-roles-world.mjs")).href);
      previous = await startServer(lab.url);
      const { setSourceFetchForTests } = await import(pathToFileURL(path.join(location,"backend/src/sourceConnectionService.js")).href);
      resetFetch = () => setSourceFetchForTests(null);
      let calls = 0;
      setSourceFetchForTests(async () => { calls++; throw new Error("This fixture must not reach a provider"); });
      const cookie = await previous.cookieFor(platform);
      const route = id => "/api/training-load/sources/gpexe/connections/" + id + "/test";
      const post = id => previous.api(cookie,route(id),{method:"POST",body:{}});
      previousPost = post;
      const accepted = await post(owned);
      assert.equal(accepted.status,409,accepted.text);
      assert.equal(accepted.body.error,"not_connected");
      const foreign = await post(outside);
      const missing = await post(randomUUID());
      assert.equal(foreign.status,404);
      assert.deepEqual(foreign,missing);
      await preference(platform,"club",other);
      try { assert.deepEqual(await post(owned),missing); }
      finally { await preference(platform,"club",club); }
      assert.equal(calls,0);
    });

    await t.test("only exact verified basis and owning preference reserve; original store remains closed until test opt-in",async () => {
      await client.query(`grant select on ${attempts} to public`);
      await assert.rejects(client.query(await readBasisRunbook("preflight")),/attempts table grants changed/);
      await client.query("rollback");
      await client.query(`revoke select on ${attempts} from public`);
      for (const unpinned of ["migrations_v2/202612221000_disposable_unpinned_v120.sql"]) {
        await client.query(`insert into public.schema_migrations(migration_name,checksum,runner_version,applied_at)
          values($1,repeat('0',64),'fixture','2000-01-01')`,[unpinned]);
        try {
          await assert.rejects(client.query(await readBasisRunbook("preflight")),/original closed store/);
          await client.query("rollback");
          await assert.rejects(lab.applyThrough("202612241000"),/ABORT while applying .*v122.*SQLSTATE P0001/);
        } finally {
          await client.query("delete from public.schema_migrations where migration_name=$1",[unpinned]);
        }
      }
      await client.query(await readBasisRunbook("preflight"));      const earlier = (await client.query(`select md5(pg_get_functiondef(
        'training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,uuid,text,integer,integer,text)'::regprocedure
      )) as digest`)).rows[0].digest;
      await lab.applyThrough("202612241000");
      await client.query(await readBasisRunbook("postcheck"));
      const hadServiceRole = (await client.query("select from pg_roles where rolname='service_role'")).rowCount>0;
      if (!hadServiceRole) await client.query("create role service_role nologin");
      const inherited = "source_basis_acl_" + randomUUID().replaceAll("-","");
      await client.query("create role " + inherited + " nologin");
      try {
        await client.query("grant " + inherited + " to service_role");
        await client.query(`grant select on ${attempts} to ${inherited}`);
        await assert.rejects(client.query(await readBasisRunbook("postcheck")),/attempts table grants changed/);
        await client.query("rollback");
        await assert.rejects(client.query(await readBasisRunbook("rollback")),/attempts table grants changed/);
      } finally {
        await client.query("rollback");
        await client.query(`revoke select on ${attempts} from ${inherited}`);
        await client.query("revoke " + inherited + " from service_role");
        await client.query("drop role " + inherited);
        if (!hadServiceRole) await client.query("drop role service_role");
      }      const signature = "training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)";
      await client.query("grant execute on function " + signature + " to public");
      await assert.rejects(client.query(await readBasisRunbook("rollback")),/catalogue changed/);
      await client.query("rollback");
      await client.query("revoke execute on function " + signature + " from public");
      const later = "migrations_v2/209912311000_disposable_v122_later.sql";
      await client.query(`insert into public.schema_migrations(migration_name,checksum,runner_version,applied_at)
        values($1,repeat('0',64),'fixture','2000-01-01')`,[later]);
      await assert.rejects(client.query(await readBasisRunbook("rollback")),/original closed store|registry changed/);
      await client.query("rollback");
      await client.query("delete from public.schema_migrations where migration_name=$1",[later]);
      await client.query(await readBasisRunbook("rollback"));
      assert.equal((await client.query(`select from public.schema_migrations
        where migration_name='migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql'`)).rowCount,0);
      const reverted = (await client.query(`select to_regprocedure($1) as basis,md5(pg_get_functiondef(
        'training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,uuid,text,integer,integer,text)'::regprocedure
      )) as digest`,[signature])).rows[0];
      assert.deepEqual(reverted,{basis:null,digest:earlier});
      await lab.applyThrough("202612241000");
      await client.query(await readBasisRunbook("postcheck"));
      if (previousPost) {
        const compatible = await previousPost(owned);
        assert.equal(compatible.status,409,compatible.text);
        assert.equal(compatible.body.error,"not_connected");
      }
      const original = request();
      assert.equal(await invoke(client,"reserve",original),"disabled");
      await assert.rejects(client.query("update training_load.source_provider_admission set enabled=true,epoch=1"),{code:"55000"});
      await openClaimStoreFixture(client);
      // Even if a lab opens admission, the old command cannot make a
      // reservation without the new basis. The real old HTTP path does
      // not call that command and was checked while the store was closed.
      await preference(platform,"platform",null);
      try {
        const retired = request();
        await assert.rejects(client.query(`
          select training_load.source_provider_claim_command(
            'reserve',$1,$2,$3,$4,$5,$6,'platform','test',null,null,5000,100,null)
        `,[retired.id,retired.digest,retired.actor,retired.session,retired.club,retired.connection]),{code:"23502"});
        assert.equal(await row(retired.id),undefined);
      } finally {
        await preference(platform,"club",club);
      }
      assert.equal(await invoke(client,"reserve",request({actor:stalePlatform,session:staleSession})),"missing");
      const foreign = request({club:other,connection:outside});
      assert.equal(await invoke(client,"reserve",foreign),"missing");
      await preference(platform,"club",other);
      assert.equal(await invoke(client,"reserve",original),"missing");
      await preference(platform,"club",club);
      assert.equal(await invoke(client,"reserve",{...original,basis:"club_admin"}),"missing");
      assert.equal(await invoke(client,"reserve",{...original,workspace:"platform"}),"missing");
      assert.equal(await invoke(client,"reserve",original),"reserved");
      assert.deepEqual(await row(original.id),{
        actor_basis:"platform_admin",workspace_type:"club",workspace_club_id:club,state:"reserved",counted:true,
      });
      assert.equal(await invoke(client,"consume",{...original,basis:"club_admin"}),"missing");
      assert.equal(await invoke(client,"consume",original),"dispatching");
      assert.equal(await invoke(client,"finalize",original,"not_sent"),"not_sent");
    });

    await t.test("internal HTTP harness uses the real Sources resolver and persists the verified platform basis",async () => {
      process.env.DATABASE_URL = lab.url;
      const [{authMiddleware,attachAuthorizationContext,requireAuth,createSession},{createSourceProviderTestEntry},{sourceConnectionTestRoute,sourceConnectionLegacyTransportRoute},{createSourceTestParityAdapter,setSourceFetchForTests,setSourceConnectionTimingForTests},database] =
        await Promise.all([import("../src/auth.js"),import("../src/sourceProviderTestEntry.js"),import("../src/routes/sourceConnections.js"),import("../src/sourceConnectionService.js"),import("../src/db.js")]);
      currentPool=database.pool;
      const app=express();
      let sent=0;
      let checkedCalls=0;
      let selected=false;
      let storedAttempt;
      const entry=createSourceProviderTestEntry({
        enabled:true,pool,loadTransport:async () => ({fixture:true}),
        invokeTransport:async (_payload,{signal}) => {
          assert.equal(signal.aborted,false);
          sent++;
          return {sent:true,ok:true};
        },
        applyResult:async (db,{attemptId}) => {
          const proof=(await db.query(`select actor_basis, workspace_type, workspace_club_id
            from ${attempts} where id=$1`,[attemptId])).rows[0];
          assert.deepEqual(proof,{actor_basis:"platform_admin",workspace_type:"club",workspace_club_id:club});
          storedAttempt=attemptId;
          return {recorded:true};
        },
      });
      let rejectCredential=false;
      let useParity=false;
      let parityCalls=0;
      const fixtureKeySpec = "1:" + randomBytes(32).toString("base64");
      const fixtureKeyring = parseKeyring(fixtureKeySpec);
      const fixtureToken = "disposable-provider-token";
      const parityAdapter=createSourceTestParityAdapter({
          readKeyring: () => fixtureKeyring,
          fetchImpl: async (url, init) => {
            assert.match(String(url), /\/team\/$/);
            assert.equal(init.headers.Authorization,"Token " + fixtureToken);
            parityCalls++;
            return new Response(JSON.stringify(rejectCredential
              ? {error:"fixture rejection"} : [{id:111,name:"Fixture team"}]), {
                status:rejectCredential ? 401 : 200,
                headers:{"content-type":"application/json","x-total-count":"1"},
              });
          },
      });
      let loseCommitResponse=false;
      const parityPool = {
        async connect() {
          const client=await pool.connect();
          let hasSinkWrite=false;
          const wrapped={
            async query(...args) {
              const result=await client.query(...args);
              if (String(args[0]).includes("insert into training_load.source_connection_audit")) hasSinkWrite=true;
              if (args[0] === "commit" && hasSinkWrite && loseCommitResponse) {
                loseCommitResponse=false;
                throw new Error("Disposable lost Test settlement acknowledgement");
              }
              return result;
            },
            release: destroy => client.release(destroy),
          };
          return wrapped;
        },
      };
      const parityEntry=createSourceProviderTestEntry({
        enabled:true,pool:parityPool,...parityAdapter,
      });
      app.use(express.json());
      app.post("/api/training-load/sources/:source/connections/:id/test",authMiddleware,
        attachAuthorizationContext,requireAuth,sourceConnectionTestRoute({
          admissionSelected: async () => selected,
          run: req => {
            checkedCalls++;
            return (useParity ? parityEntry : entry)(req);
          },
        }));
      for (const [path,action] of [["connect","connect"],["reconnect","reconnect"],["bindings","bindTeam"]]) {
        app.post("/api/training-load/sources/:source/connections/:id/"+path,authMiddleware,
          attachAuthorizationContext,requireAuth,sourceConnectionLegacyTransportRoute(action,{durableFence:true}));
      }
      const http=createServer(app);
      await new Promise((resolve,reject) => {
        http.once("error",reject);
        http.listen(0,"127.0.0.1",resolve);
      });
      try {
        const cookie="optimove_session="+await createSession(platform);
        const call=async (id, selectedCookie=cookie, body={}) => (await fetch("http://127.0.0.1:"+http.address().port+"/api/training-load/sources/gpexe/connections/"+id+"/test",
          {method:"POST",headers:{Cookie:selectedCookie,"Content-Type":"application/json"},body:JSON.stringify(body)})).json();
        assert.equal((await call(owned)).error,"not_connected");
        assert.equal(checkedCalls,0,"closed server selection uses the routed legacy handler");
        assert.equal(sent,0);

        selected=true;
        assert.equal((await call(owned,cookie,{unused:true})).error,"invalid_body");
        assert.equal(checkedCalls,0);
        await client.query("update training_load.source_provider_admission set enabled=false,epoch=0 where singleton");
        try {
          assert.equal((await call(owned)).error,"try_again");
          assert.equal(checkedCalls,1);
          assert.equal(sent,0,"the database denied dispatch after the route selected the checked attempt");
        } finally {
          await client.query("update training_load.source_provider_admission set enabled=true,epoch=1 where singleton");
        }
        assert.deepEqual(await call(outside),{error:"notFound"});
        assert.deepEqual(await call(randomUUID()),{error:"notFound"});
        assert.equal(sent,0);
        assert.deepEqual(await call(owned),{recorded:true});
        assert.equal(sent,1);
        assert.equal((await row(storedAttempt)).state,"succeeded");
        const pendingTest = request();
        assert.equal(await invoke(client,"reserve",pendingTest),"reserved");
        const target = await connection(club);
        const team = await world.team(club,"Test fence chosen team");
        await client.query(`
          insert into training_load.gpexe_team_settings(owner_team_id,gpexe_team_id,configured_by_user_id)
          values($1,'111',$2)
        `,[team,platform]);
        // Seed a separate verified connection for Reconnect/Bind. Updating
        // the actual reserved connection would invalidate its witness.
        const ready = await connection(club);
        const readyCredential = encryptCredential(fixtureToken,{
          connectionId:ready,ownerScope:"club",ownerClubId:club,ownerTeamId:null,
          sourceSystem:"gpexe",hostKey:"server3",credentialKind:"exchanged_token",
        },fixtureKeyring);
        await client.query(`
          update training_load.source_credential_connections set state='verified',last_verified_at=clock_timestamp(),
            credential_ciphertext=$2,credential_nonce=$3,credential_auth_tag=$4,credential_key_version=$5 where id=$1
        `,[ready,readyCredential.ciphertext,readyCredential.nonce,readyCredential.authTag,readyCredential.keyVersion]);
        let legacyCalls=0;
        setSourceFetchForTests(async () => {
          legacyCalls++;
          throw new Error("Legacy endpoint sent during checked Test");
        });
        setSourceConnectionTimingForTests({userLockWait:200});
        const postLegacy=async (id,operation,body,selectedCookie=cookie) => (await fetch(
          "http://127.0.0.1:"+http.address().port+"/api/training-load/sources/gpexe/connections/"+id+"/"+operation,
          {method:"POST",headers:{Cookie:selectedCookie,"Content-Type":"application/json"},body:JSON.stringify(body)},
        )).json();
        const pair={username:"fixture-user",password:"fixture-password"};
        try {
          assert.equal((await postLegacy(target,"connect",pair)).error,"try_again");
          assert.equal((await postLegacy(ready,"reconnect",{
            ...pair,confirmation:{sourceSystem:"gpexe",ownerClubId:club,affectedTeamCount:0},
          })).error,"try_again");
          assert.equal((await postLegacy(ready,"bindings",{teamId:team,sourceTeamId:"111"})).error,"try_again");
          assert.equal(legacyCalls,0);
          assert.deepEqual(await postLegacy(outside,"connect",pair),{error:"notFound"});
          assert.deepEqual(await postLegacy(randomUUID(),"connect",pair),{error:"notFound"});
          const differentActor=await world.user("Other legacy connection operator");
          await world.grantPlatform(differentActor);
          await world.grantClub(differentActor,club);
          await preference(differentActor,"club",club);
          const secondCookie="optimove_session="+await createSession(differentActor);
          const previousKey=process.env.SOURCE_CREDENTIAL_KEYS;
          const previousActive=process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION;
          process.env.SOURCE_CREDENTIAL_KEYS=fixtureKeySpec;
          process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION="1";
          setSourceFetchForTests(async (url,init) => {
            legacyCalls++;
            if (init.method==="POST") {
              assert.equal(String(url),"https://server3.gpexe.com/api-token-auth/");
              return new Response(JSON.stringify({token:fixtureToken}),{headers:{"content-type":"application/json"}});
            }
            assert.equal(String(url),"https://server3.gpexe.com/rest/v1/team/");
            return new Response(JSON.stringify([{id:111,name:"Fixture team"}]),{
              headers:{"content-type":"application/json","x-total-count":"1"},
            });
          });
          const waiting=postLegacy(owned,"connect",pair,secondCookie);
          try {
            await delay(65);
            assert.equal(legacyCalls,0,"a different actor waits for the reserved connection");
            assert.equal(await invoke(client,"consume",pendingTest),"dispatching");
            assert.equal(await invoke(client,"finalize",pendingTest,"not_sent"),"not_sent");
            assert.equal((await waiting).result.state,"verified");
            assert.equal(legacyCalls,2,"the existing exchange and read each run once after release");
            const expiredActor=await world.user("Legacy operator expires during provider read");
            await world.grantPlatform(expiredActor);
            await world.grantClub(expiredActor,club);
            await preference(expiredActor,"club",club);
            const expiringToken=await createSession(expiredActor);
            const expiresConnection=await connection(club);
            await client.query(`
              update public.auth_sessions set expires_at=clock_timestamp()+interval '500 milliseconds'
              where user_id=$1 and token_hash=$2
            `,[expiredActor,createHash("sha256").update(expiringToken).digest("base64url")]);
            setSourceFetchForTests(async (url,init) => {
              legacyCalls++;
              if (init.method==="POST") {
                return new Response(JSON.stringify({token:fixtureToken}),{headers:{"content-type":"application/json"}});
              }
              assert.equal(String(url),"https://server3.gpexe.com/rest/v1/team/");
              await delay(650);
              return new Response(JSON.stringify([{id:111,name:"Fixture team"}]),{
                headers:{"content-type":"application/json","x-total-count":"1"},
              });
            });
            const refused=await postLegacy(expiresConnection,"connect",pair,"optimove_session="+expiringToken);
            assert.equal(legacyCalls,4);
            assert.equal(refused.error,"rights_changed");
            const {rows:[record]}=await client.query(`
              select c.state,a.outcome,a.error_code,a.metadata->>'counted' as counted
              from training_load.source_credential_connections c
              join training_load.source_connection_audit a on a.connection_id=c.id
              where c.id=$1 and a.action='connect'
            `,[expiresConnection]);
            assert.deepEqual(record,{state:"not_connected",outcome:"failed",error_code:"rights_changed",counted:"true"});
          } finally {
            await waiting.catch(()=>{});
            if (previousKey === undefined) delete process.env.SOURCE_CREDENTIAL_KEYS;
            else process.env.SOURCE_CREDENTIAL_KEYS=previousKey;
            if (previousActive === undefined) delete process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION;
            else process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION=previousActive;
          }
        } finally {
          setSourceFetchForTests(null);
          setSourceConnectionTimingForTests();
        }

        useParity=true;
        const fixtureConnection = await connection(club);
        const fixtureCredential = encryptCredential(fixtureToken, {
          connectionId: fixtureConnection, ownerScope: "club", ownerClubId: club, ownerTeamId: null,
          sourceSystem: "gpexe", hostKey: "server3", credentialKind: "exchanged_token",
        }, fixtureKeyring);
        await client.query(`
          update training_load.source_credential_connections set state='verified',last_verified_at=clock_timestamp(),
            credential_ciphertext=$2,credential_nonce=$3,credential_auth_tag=$4,credential_key_version=$5 where id=$1
        `,[fixtureConnection,fixtureCredential.ciphertext,fixtureCredential.nonce,fixtureCredential.authTag,fixtureCredential.keyVersion]);
        const success=await call(fixtureConnection);
        assert.equal(success.result.state,"verified");
        assert.equal(success.connection.state,"verified");
        assert.equal(success.result.outcome,"ok");
        assert.equal(success.result.sourceTeams[0].sourceTeamId,"111");
        assert.equal(parityCalls,1);
        rejectCredential=true;
        const rejected=await call(fixtureConnection);
        assert.equal(rejected.result.state,"needs_reconnect");
        assert.equal(rejected.result.outcome,"refused");
        assert.equal(rejected.connection.state,"needs_reconnect");
        assert.equal(parityCalls,2);
        const {rows: audit}=await client.query(`
          select a.outcome,a.error_code,p.state,p.counted
          from training_load.source_connection_audit a
          join training_load.source_provider_attempts p on p.id::text=a.metadata->>'attempt_id'
          where a.connection_id=$1 order by a.performed_at
        `,[fixtureConnection]);
        assert.deepEqual(audit,[
          {outcome:"ok",error_code:null,state:"succeeded",counted:true},
          {outcome:"refused",error_code:"source_auth_rejected",state:"failed",counted:true},
        ]);
        rejectCredential=false;
        loseCommitResponse=true;
        const reconciled = await call(fixtureConnection);
        assert.equal(reconciled.result.commitConfirmation,"verified_after_commit_error");
        assert.equal(parityCalls,3,"a lost settlement acknowledgement never sends again");
        assert.equal(loseCommitResponse,false);
        assert.equal((await client.query("select state from training_load.source_credential_connections where id=$1",[fixtureConnection])).rows[0].state,"verified");
        const {rows: ordinals} = await client.query(`
          select (metadata->>'attempt_no')::int as ordinal from training_load.source_connection_audit
          where connection_id=$1 order by performed_at
        `,[fixtureConnection]);
        assert.equal(ordinals.length,3);
        assert.ok(ordinals[0].ordinal>=1);
        assert.deepEqual(ordinals.map(item=>item.ordinal),[ordinals[0].ordinal,ordinals[0].ordinal+1,ordinals[0].ordinal+2]);
        assert.equal((await client.query(`
          select count(*)::int as n from training_load.source_connection_audit a
          join training_load.source_provider_attempts p on p.id::text=a.metadata->>'attempt_id'
          where a.connection_id=$1 and p.counted
        `,[fixtureConnection])).rows[0].n,3);

        async function debit(actor, connectionId, number) {
          await client.query(`
            insert into training_load.source_connection_audit(connection_id,action,outcome,performed_by_user_id,basis,metadata)
            select $1,'test','ok',$2,'platform_admin',jsonb_build_object('attempt_id',gen_random_uuid()::text,'counted',true)
            from generate_series(1,$3::int)
          `,[connectionId,actor,number]);
        }
        const actorLimited=await world.user("Actor-only Test quota");
        await world.grantPlatform(actorLimited);
        await world.grantClub(actorLimited,club);
        await preference(actorLimited,"club",club);
        await debit(actorLimited,fixtureConnection,5);
        const actorCookie="optimove_session="+await createSession(actorLimited);
        const emptyConnection=await connection(club);
        assert.equal((await call(emptyConnection,actorCookie)).error,"source_auth_throttled");

        const connectionLimited=await world.user("Connection-only Test quota");
        await world.grantPlatform(connectionLimited);
        await world.grantClub(connectionLimited,club);
        await preference(connectionLimited,"club",club);
        const connectionCookie="optimove_session="+await createSession(connectionLimited);
        assert.equal((await call(fixtureConnection,connectionCookie)).error,"source_auth_throttled");
        assert.equal(parityCalls,3,"both throttle axes refuse before provider dispatch");
      } finally {
        http.closeAllConnections();
        await new Promise(resolve=>http.close(resolve));
      }
    });
    await t.test("losing the underlying Club workspace stops the attempt even with a live platform grant",async () => {
      const input = request();
      assert.equal(await invoke(client,"reserve",input),"reserved");
      const setClubStanding = value => client.query(
        "update public.user_club_roles set is_active=$3 where user_id=$1 and club_id=$2 and role='club_admin'",
        [platform,club,value],
      );
      await setClubStanding(false);
      try {
        assert.equal(await invoke(client,"consume",input),"missing");
        assert.equal((await row(input.id)).state,"not_sent");
      } finally {
        await setClubStanding(true);
      }
    });
    await t.test("revoked platform basis cannot reuse its native holding for the reserved command",async () => {
      const former = request();
      assert.equal(await invoke(client,"reserve",former),"reserved");
      await client.query("update public.user_global_roles set is_active=false where user_id=$1 and role='platform_admin'",[platform]);
      assert.equal(await invoke(client,"consume",{...former,basis:"club_admin"}),"missing");
      assert.equal((await row(former.id)).state,"reserved");
      assert.equal(await invoke(client,"consume",former),"missing");
      assert.deepEqual([ (await row(former.id)).state,(await row(former.id)).counted ],["not_sent",false]);
      const fresh = request({basis:"club_admin"});
      assert.equal(await invoke(client,"reserve",fresh),"reserved");
      assert.equal((await row(fresh.id)).actor_basis,"club_admin");
      assert.equal(await invoke(client,"consume",fresh),"dispatching");
      assert.equal(await invoke(client,"finalize",fresh,"not_sent"),"not_sent");
    });

    await t.test("a live promotion queued ahead of consume refuses the captured native basis",async () => {
      const native = request({actor:coach,session:nativeSession,basis:"club_admin"});
      assert.equal(await invoke(client,"reserve",native),"reserved");
      const consumeClient = await pool.connect();
      let queued;
      let holding = false;
      try {
        const pid = (await consumeClient.query("select pg_backend_pid() as pid")).rows[0].pid;
        await client.query("begin");
        holding = true;
        await client.query("select from public.users where id=$1 for update",[coach]);
        await world.grantPlatform(coach);
        queued = invoke(consumeClient,"consume",native);
        // Observe the real database wait instead of a synthetic chronology.
        for (let i=0;i<80;i++) {
          const { waiting } = (await client.query("select cardinality(pg_blocking_pids($1))>0 as waiting",[pid])).rows[0];
          if (waiting) break;
          if (i===79) assert.fail("consume did not queue behind the platform promotion");
          await delay(10);
        }
        await client.query("commit");
        holding = false;
        assert.equal(await queued,"missing");
      } finally {
        if (holding) await client.query("rollback");
        await queued?.catch(() => {});
        consumeClient.release();
      }
      const refused = await row(native.id);
      assert.deepEqual([refused.actor_basis,refused.state,refused.counted],["club_admin","not_sent",false]);
      assert.equal(await invoke(client,"consume",{...native,basis:"platform_admin"}),"missing");
      const different = request({actor:coach,session:nativeSession});
      assert.equal(await invoke(client,"reserve",different),"reserved");
      assert.equal((await row(different.id)).actor_basis,"platform_admin");
    });
    await t.test("rollback refuses existing attempts even after restoring the physical closure in the lab",async () => {
      await client.query(`
        update training_load.source_provider_admission set enabled=false,epoch=0 where singleton;
        alter table training_load.source_provider_admission
          add constraint source_provider_admission_closed check (not enabled and epoch=0);
        alter table training_load.source_provider_admission enable trigger source_provider_admission_keep_closed;
        alter table training_load.source_provider_attempts enable trigger source_provider_attempts_keep_closed;
        alter table training_load.source_provider_attempt_teams enable trigger source_provider_attempt_teams_keep_closed;
      `);
      await assert.rejects(client.query(await readBasisRunbook("rollback")),/original closed store/);
      await client.query("rollback");
      assert.ok((await client.query(`select actor_basis from ${attempts} limit 1`)).rowCount);
    });
  } finally {
    resetFetch?.();
    await previous?.stop();
    await currentPool?.end();
    await pool.end();
    await lab.drop();
  }
});
