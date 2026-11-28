import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";

const read = name => readFile(new URL(`../../docs/runbooks/messages-closed-scope-${name}.draft.sql`, import.meta.url),"utf8");

test("the closed Messages scope draft is private, reversible and transparent to the predecessor", async t => {
  const savedUrl=process.env.DATABASE_URL;
  const lab=await createPagesDatabase({through:"202612231000",label:"message_scope"});
  const {client}=lab;
  let server;
  try {
    const world=fixtures(client);
    const club=await world.club("Scoped Messages club");
    const otherClub=await world.club("Another club");
    const team=await world.team(club,"Scoped Messages team");
    const coach=await world.user("Scoped coach");
    const athlete=await world.user("Scoped athlete");
    const [low,high]=[coach,athlete].sort();
    await world.grantTeam(coach,team);
    await world.makeAthlete(athlete);
    const {id: athleteId}=await world.one("select id from public.athletes where user_id=$1",[athlete]);
    await client.query("insert into public.user_athletes(user_id,athlete_id,relationship_type,is_active) values($1,$2,'coach',true)",[coach,athleteId]);
    server=await startServer(lab.url);
    const cookie=await server.cookieFor(athlete);
    const post=(url,body)=>server.api(cookie,`/api/messages${url}`,{method:"POST",body});
    const old=await post("/direct",{coachUserId:coach});
    assert.equal(old.status,200,old.text);
    const oldId=old.body.conversationId;
    assert.equal((await post(`/${oldId}/messages`,{body:"Before closed scope"})).status,201);
    const beforeRows=await world.one("select to_jsonb(c) as row from public.message_conversations c where id=$1",[oldId]);

    await client.query(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin;
      create role message_fixture_extra nologin;
      create role message_fixture_legacy_writer nologin;
      alter default privileges grant usage on schemas to anon,message_fixture_extra;
      alter default privileges grant all on tables to authenticated,message_fixture_extra;
      alter default privileges grant execute on functions to service_role,message_fixture_extra;
      grant insert on public.message_conversations to message_fixture_legacy_writer;
    `);
    const dumpDb=new URL(lab.url);
    assert.ok(["127.0.0.1","localhost","[::1]"].includes(dumpDb.hostname));
    assert.match(dumpDb.port,/^\d+$/);
    assert.match(dumpDb.pathname,/^\/optimove_tests_[a-z0-9_]+$/);
    const schema=()=>execFileSync("pg_dump",["--schema-only","--no-password","--host",
      dumpDb.hostname.replace(/^\[|\]$/g,""),"--port",dumpDb.port,"--username",
      decodeURIComponent(dumpDb.username),"--dbname",dumpDb.pathname.slice(1)],{
      env:{...process.env,PGPASSWORD:decodeURIComponent(dumpDb.password)},
      encoding:"utf8",maxBuffer:16*1024*1024,
    }).split(/\r?\n/).filter(line=>!/^\\(?:un)?restrict /.test(line)).join("\n");
    const verify=async name=>{
      const results=await client.query(await read(name));
      const row=results.find(value=>value.command==="SELECT")?.rows[0];
      assert.ok(row && Object.values(row).every(Boolean),JSON.stringify(row));
    };
    const apply=await read("apply");
    const rollback=await read("rollback");

    await t.test("predecessor process stays writable while closed and ACL defaults are removed",async ()=>{
      await verify("preflight");
      const originalSchema=schema();
      await client.query(apply);
      await verify("postcheck");
      assert.deepEqual(await world.one("select to_jsonb(c) as row from public.message_conversations c where id=$1",[oldId]),beforeRows);
      const extra=await world.one(`
        select has_schema_privilege('message_fixture_extra','messages_staff','usage') as schema,
          has_table_privilege('message_fixture_extra','messages_staff.scope','references,trigger,select') as table,
          has_function_privilege('message_fixture_extra','messages_staff.assert_scope_agrees()','execute') as fn
      `);
      assert.deepEqual(extra,{schema:false,table:false,fn:false});
      await client.query("grant select on messages_staff.scope to message_fixture_extra");
      await assert.rejects(verify("postcheck"), /closed catalogue or ACL changed/);
      await client.query("rollback");
      await assert.rejects(client.query(rollback), /closed catalogue or ACL changed/);
      await client.query("rollback");
      await client.query("revoke select on messages_staff.scope from message_fixture_extra");
      await assert.rejects(client.query("update messages_staff.admission set enabled=true"),{code:"55000"});
      await assert.rejects(client.query(`
        insert into public.message_conversations(conversation_type,source_type,source_id)
        values('direct','staff_scoped',$1)
      `,[team]),{code:"55000"});
      await assert.rejects(client.query("update public.message_conversations set source_type='staff_scoped',source_id=$2 where id=$1",[oldId,team]),{code:"23514"});
      await assert.rejects(client.query(`insert into messages_staff.scope
        (conversation_id,scope_type,club_id,team_id,user_low,user_high) values($1,'team',$2,$3,$4,$5)`,
        [oldId,club,team,low,high]),{code:"55000"});
      await client.query("begin");
      try {
        await client.query("set local role message_fixture_legacy_writer");
        await client.query("insert into public.message_conversations(conversation_type) values('direct')");
      } finally { await client.query("rollback"); }
      assert.equal((await post("/direct",{coachUserId:coach})).body.conversationId,oldId);
      assert.equal((await post(`/${oldId}/messages`,{body:"After closed scope"})).status,201);
      await client.query(rollback);
      assert.equal(schema(),originalSchema);
      await client.query(apply);
      await verify("postcheck");
    });

    await t.test("deferred identity checks pin the normalized exact pair and immutable marker",async ()=>{
      const rehearse=async work=>{
        await client.query("begin");
        try {
          // The opening is intentionally private to this transaction; rollback
          // restores the actual hard-closed database.
          await client.query(`alter table public.message_conversations disable trigger messages_staff_marker_guard;
            alter table messages_staff.scope disable trigger messages_staff_scope_keep_closed`);
          await work();
        } finally { await client.query("rollback"); }
      };
      const marker=async scopeId=>(await world.one(`
        insert into public.message_conversations(conversation_type,source_type,source_id)
        values('direct','staff_scoped',$1) returning id`,[scopeId])).id;
      const includePair=id=>client.query(`insert into public.message_participants(conversation_id,user_id,participant_role)
        values($1,$2,'owner'),($1,$3,'member')`,[id,low,high]);
      const addScope=(id,owner=club)=>client.query(`insert into messages_staff.scope
        (conversation_id,scope_type,club_id,team_id,user_low,user_high) values($1,'team',$2,$3,$4,$5)`,[id,owner,team,low,high]);
      await rehearse(async ()=>{
        await marker(team);
        await assert.rejects(client.query("set constraints all immediate"),{code:"23514"});
      });
      await rehearse(async ()=>{
        const id=await marker(team);
        await includePair(id);
        await addScope(id,otherClub);
        await assert.rejects(client.query("set constraints all immediate"),{code:"23514"});
      });
      await rehearse(async ()=>{
        const id=await marker(team);
        await includePair(id);
        await addScope(id);
        await client.query("set constraints all immediate");
        await client.query("alter table public.message_conversations enable trigger messages_staff_marker_guard");
        assert.deepEqual(await world.one("select scope_type,scope_id,user_low,user_high from messages_staff.scope where conversation_id=$1",[id]),
          {scope_type:"team",scope_id:team,user_low:low,user_high:high});
        await assert.rejects(client.query("update public.message_conversations set source_type=null where id=$1",[id]),{code:"23514"});
      });
      await rehearse(async ()=>{
        for (let i=0;i<2;i++) {
          const id=await marker(team);
          await includePair(id);
          if (i===0) await addScope(id);
          else await assert.rejects(addScope(id),{code:"23505"});
        }
      });
      await verify("postcheck");
    });
  } finally {
    try { await server?.stop(); }
    finally { await lab.drop(); process.env.DATABASE_URL=savedUrl; }
  }
});
