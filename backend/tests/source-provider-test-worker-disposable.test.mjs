import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { createClosedSourceTestWorker } from "../src/sourceProviderTestWorker.js";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures } from "./support/permission-roles-world.mjs";
import { openClaimStoreFixture } from "./support/source-provider-v121-lab-admission.mjs";

const attempts = "training_load.source_provider_attempts";
const connectionTable = "training_load.source_credential_connections";

test("internal Sources Test worker dispatches only after a witnessed commit and inside one absolute budget",async t => {
  const lab = await createPagesDatabase({ through:"202612231000",label:"closed_source_test_worker" });
  const { client } = lab;
  const pool = new Pool({ connectionString:lab.url, max:1, connectionTimeoutMillis:1000 });
  try {
    const world = fixtures(client);
    const club = await world.club("Sources Test owning club");
    const other = await world.club("Sources Test other club");
    const actor = await world.user("Sources Test native administrator");
    const platform = await world.user("Sources Test platform administrator");
    const sessionToken = randomUUID();
    const platformToken = randomUUID();
    await world.grantClub(actor,club);
    await world.grantPlatform(platform);
    const preference = (user,type,scope) => client.query(`
      insert into public.user_workspace_preferences(user_id,workspace_type,scope_id)
      values($1,$2,$3) on conflict(user_id) do update set workspace_type=excluded.workspace_type,scope_id=excluded.scope_id
    `,[user,type,scope]);
    await preference(actor,"club",club);
    await preference(platform,"club",club);
    for(const [user,token] of [[actor,sessionToken],[platform,platformToken]]) await client.query(`
      insert into public.auth_sessions(user_id,token_hash,expires_at)
      values($1,$2,clock_timestamp()+interval '1 day')
    `, [user,createHash("sha256").update(token).digest("base64url")]);
    await client.query("create table training_load.source_test_effect_fixture (id uuid primary key)");
    const connection = async (owner=club) => (await client.query(`
      insert into ${connectionTable}(source_system,owner_scope,owner_club_id,host_key,account_label,credential_kind,created_by_user_id)
      values('gpexe','club',$1,'server3','Worker Test','exchanged_token',$2) returning id
    `,[owner,actor])).rows[0].id;
    const request = async overrides => ({
      context:{ userId:actor,basis:"club_admin",workspace:{ type:"club",scopeId:club } },
      sessionToken,connectionId:await connection(),attemptId:randomUUID(),...overrides,
    });
    const row = async id => (await client.query(`select state,counted,dispatched_at from ${attempts} where id=$1`,[id])).rows[0];
    const effect = async id => (await client.query("select from training_load.source_test_effect_fixture where id=$1",[id])).rowCount;
    const write = async (conn,{ attemptId }) => {
      await conn.query("insert into training_load.source_test_effect_fixture values($1)",[attemptId]);
      return { recorded:true };
    };
    const worker = overrides => createClosedSourceTestWorker({
      enabled:true,pool,loadTransport:async () => ({ fixture:true }),
      invokeTransport:async () => ({ sent:true,ok:true }),applyResult:write, ...overrides,
    });
    const noSend = () => assert.fail("no provider adapter should be called");
    const afterCommandCommit = callback => ({
      async connect() {
        const real = await pool.connect();
        let phase;
        return {
          async query(text,args) {
            const result = await real.query(text,args);
            if (["reserve","consume","finalize"].includes(args?.[0])) phase=args[0];
            if (phase && text === "commit") await callback(phase);
            return result;
          },
          release: destroy => real.release(destroy),
        };
      },
    });

    await t.test("off worker, physical admission and wrong context make no transport call",async () => {
      const off = createClosedSourceTestWorker();
      assert.deepEqual(await off(),{ status:"disabled" });
      const closed = worker({ invokeTransport:noSend, loadTransport:noSend });
      const input = await request();
      assert.deepEqual(await closed(input),{ status:"disabled" });
      assert.equal(await row(input.attemptId),undefined);
      await openClaimStoreFixture(client);
      assert.deepEqual(await closed({ ...input,sessionToken:randomUUID() }),{ status:"missing" });
      const foreign = await request({ connectionId:await connection(other) });
      assert.deepEqual(await closed(foreign),{ status:"missing" });
      const unsupported = await request({
        context:{userId:platform,basis:"platform_admin",workspace:{type:"club",scopeId:club}},sessionToken:platformToken,
      });
      assert.deepEqual(await closed(unsupported),{ status:"unsupported_scope" });
      assert.equal(await row(unsupported.attemptId),undefined);
      assert.equal(await row(foreign.attemptId),undefined);
    });

    await t.test("fresh native workspace check blocks send after a previously authorized reserve",async () => {
      const input = await request();
      const switched = worker({ pool:afterCommandCommit(async phase => {
        if (phase === "reserve") await preference(actor,"club",other);
      }),invokeTransport:noSend,loadTransport:noSend });
      try {
        assert.deepEqual(await switched(input),{ status:"missing" });
        assert.equal((await row(input.attemptId)).state,"not_sent");
        assert.equal((await row(input.attemptId)).counted,false);
      } finally {
        await preference(actor,"club",club);
      }
    });
    await t.test("real command commits before transport, keeps the single borrower free and returns one atomic effect",async () => {
      const input = await request();
      let sent = 0;
      const active = worker({ invokeTransport:async (_payload,{signal}) => {
        assert.equal(signal.aborted,false);
        sent++;
        // This would block if the worker held its client across transport.
        const current = (await pool.query(`select state from ${attempts} where id=$1`,[input.attemptId])).rows[0];
        assert.equal(current.state,"dispatching");
        return { sent:true,ok:true };
      } });
      assert.deepEqual(await active(input),{ status:"succeeded",value:{recorded:true} });
      assert.equal((await row(input.attemptId)).state,"succeeded");
      assert.equal(await effect(input.attemptId),1);
      assert.deepEqual(await active(input),{ status:"missing" });
      assert.equal(sent,1);
    });

    await t.test("pool exhaustion and a blocked DB read obey one deadline and never reach the provider", async () => {
      const input = await request();
      const active = worker({ deadlineMs:120, invokeTransport:noSend, loadTransport:noSend });
      const held = await pool.connect();
      let started = performance.now();
      try {
        assert.deepEqual(await active(input),{ status:"not_sent" });
        assert.ok(performance.now()-started<450,"worker is not bounded by the pool's 1000ms timeout");
      } finally {
        held.release();
      }
      const checkoutDeadline = performance.now()+500;
      while (pool.waitingCount>0 && performance.now()<checkoutDeadline) await delay(10);
      assert.equal(pool.waitingCount,0);
      assert.equal(await row(input.attemptId),undefined);
      await client.query("begin");
      try {
        await client.query("lock table public.auth_sessions in access exclusive mode");
        started=performance.now();
        assert.deepEqual(await active(input),{ status:"not_sent" });
        assert.ok(performance.now()-started<450,"real blocked SQL is bounded by the original deadline");
      } finally {
        await client.query("rollback");
      }
      assert.equal(await row(input.attemptId),undefined);
      assert.equal(await effect(input.attemptId),0);
    });

    await t.test("deadline after preparation prevents send and a late transport result leaves counted unknown",async () => {
      let clock = 0;
      const preflight = await request();
      const budgetEnds = worker({ now:() => clock,deadlineMs:500,loadTransport:async () => {
        clock=501;
        return {};
      },invokeTransport:noSend });
      assert.deepEqual(await budgetEnds(preflight),{ status:"not_sent" });
      assert.equal((await row(preflight.attemptId)).state,"reserved");
      await client.query(`update ${attempts} set state='not_sent',counted=false,settled_at=clock_timestamp() where id=$1`,[preflight.attemptId]);
      const late = await request();
      clock=0;
      const ignoreLate = worker({ now:() => clock,deadlineMs:500,invokeTransport:async () => {
        clock=501;
        return { sent:true,ok:true };
      } });
      assert.deepEqual(await ignoreLate(late),{ status:"unknown" });
      assert.equal((await row(late.attemptId)).counted,true);
      assert.equal(await effect(late.attemptId),0);
      // This test ends the durable live horizon explicitly without waiting.
      await client.query(`update ${attempts} set expires_at=greatest(dispatched_at, reserved_at+interval '1 microsecond')
        where id=$1`,[late.attemptId]);
    });

    await t.test("a lost consume acknowledgement never dispatches and leaves durable dispatch evidence",async () => {
      const input = await request();
      const faultedPool = afterCommandCommit(async phase => {
        if (phase === "consume") throw new Error("fixture dropped consume acknowledgement");
      });
      const active = worker({pool:faultedPool,invokeTransport:noSend});
      assert.deepEqual(await active(input),{ status:"unknown" });
      assert.equal((await row(input.attemptId)).state,"dispatching");
      assert.equal(await effect(input.attemptId),0);
      // Isolate the next test's axis without mutating the recorded dispatch.
      await client.query(`update ${attempts} set state='unknown',settled_at=clock_timestamp(),
        expires_at=greatest(dispatched_at,reserved_at+interval '1 microsecond') where id=$1`,[input.attemptId]);
    });

    await t.test("workspace changed after send cannot apply a result; effect failure rolls back terminal update",async () => {
      const changed = await request();
      const revokedAfterSend = worker({invokeTransport:async () => {
        await preference(actor,"club",other);
        return { sent:true,ok:true };
      }});
      try {
        assert.deepEqual(await revokedAfterSend(changed),{ status:"missing" });
        assert.equal((await row(changed.attemptId)).state,"unknown");
        assert.equal(await effect(changed.attemptId),0);
      } finally {
        await preference(actor,"club",club);
      }
      await client.query(`update ${attempts} set expires_at=greatest(dispatched_at,reserved_at+interval '1 microsecond')
        where id=$1`,[changed.attemptId]);

      const input = await request();
      const failing = worker({applyResult:async (conn,scope) => {
        await write(conn,scope);
        throw new Error("fixture dropped domain effect");
      }});
      assert.deepEqual(await failing(input),{ status:"unknown" });
      assert.equal((await row(input.attemptId)).state,"dispatching");
      assert.equal(await effect(input.attemptId),0);
    });
    await t.test("closing admission after a send leaves an unknown outcome, not a pre-send refusal",async () => {
      await preference(platform,"platform",null);
      const input = await request({
        context:{userId:platform,basis:"platform_admin",workspace:{type:"platform",scopeId:null}},sessionToken:platformToken,
      });
      let sent = 0;
      const interrupted = worker({invokeTransport:async () => {
        sent++;
        await client.query("update training_load.source_provider_admission set enabled=false where singleton");
        return { sent:true,ok:true };
      }});
      assert.deepEqual(await interrupted(input),{ status:"unknown" });
      assert.equal(sent,1);
      assert.equal((await row(input.attemptId)).state,"dispatching");
      assert.equal(await effect(input.attemptId),0);
      assert.deepEqual(await interrupted(input),{ status:"disabled" });
      assert.equal(sent,1);
    });
  } finally {
    await pool.end();
    await lab.drop();
  }
});
