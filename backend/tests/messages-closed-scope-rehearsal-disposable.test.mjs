import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";

const read = name => readFile(new URL(`../../docs/runbooks/messages-v123-${name}.sql`, import.meta.url),"utf8");
const previousBuild = "93e0c1bf2488a578a3e444cb8318f6e143ce5b43";

test("the closed Messages scope draft is private, reversible and transparent to the predecessor", async t => {
  const savedUrl=process.env.DATABASE_URL;
  const lab=await createPagesDatabase({through:"202612241000",label:"message_scope"});
  const {client}=lab;
  let server;
  let roleAdmin;
  const createdRoles=[];
  const extraRole="message_fixture_extra_"+randomUUID().replaceAll("-","");
  const limitedWriter="message_fixture_writer_"+randomUUID().replaceAll("-","");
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
    const priorPath=process.env.OPTIMOVE_MESSAGES_V123_PREVIOUS_SERVER;
    const priorServer=priorPath
      ? await import(pathToFileURL(path.join(path.resolve(priorPath),"backend/tests/support/permission-roles-world.mjs")).href)
      : { startServer };
    if(priorPath) {
      const git = (...args) => execFileSync("git",["-C",priorPath,...args],{encoding:"utf8"}).trim();
      assert.equal(git("rev-parse","HEAD"),previousBuild);
      assert.equal(git("status","--porcelain","--untracked-files=no"),"");
    }
    server=await priorServer.startServer(lab.url);
    const cookie=await server.cookieFor(athlete);
    const post=(url,body)=>server.api(cookie,`/api/messages${url}`,{method:"POST",body});
    const old=await post("/direct",{coachUserId:coach});
    assert.equal(old.status,200,old.text);
    const oldId=old.body.conversationId;
    assert.equal((await post(`/${oldId}/messages`,{body:"Before closed scope"})).status,201);
    const beforeRows=await world.one("select to_jsonb(c) as row from public.message_conversations c where id=$1",[oldId]);

    const roleAdminUrl=new URL(lab.url);
    roleAdminUrl.pathname="/postgres";
    roleAdmin=new client.constructor({connectionString:roleAdminUrl.href});
    await roleAdmin.connect();
    for(const role of ["anon","authenticated","service_role",extraRole,limitedWriter]){
      if ((await roleAdmin.query("select 1 from pg_roles where rolname=$1",[role])).rowCount) continue;
      try {
        await roleAdmin.query(`create role ${role} nologin`);
        createdRoles.push(role);
      } catch (error) {
        if (error.code!=="42710") throw error;
      }
    }
    await client.query(`
      alter default privileges grant usage on schemas to anon,${extraRole};
      alter default privileges grant all on tables to authenticated,${extraRole};
      alter default privileges grant execute on functions to service_role,${extraRole};
      grant insert on public.message_conversations to ${limitedWriter};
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
    const apply=()=>lab.applyThrough("202612251000");
    const rollback=await read("rollback");

    await t.test("predecessor process stays writable while closed and ACL defaults are removed",async ()=>{
      await verify("preflight");
      const originalSchema=schema();
      const holder=new client.constructor({connectionString:lab.url});
      await holder.connect();
      try {
        await holder.query("begin; lock table public.message_conversations in row exclusive mode");
        await assert.rejects(apply(),/ABORT while applying .*v123.*SQLSTATE 55P03/);
        await verify("preflight");
      } finally {
        await holder.query("rollback");
        await holder.end();
      }
      await apply();
      await verify("postcheck");
      assert.deepEqual(await world.one("select to_jsonb(c) as row from public.message_conversations c where id=$1",[oldId]),beforeRows);
      const extra=await world.one(`
        select has_schema_privilege($1,'messages_staff','usage') as schema,
          has_table_privilege($1,'messages_staff.scope','references,trigger,select') as table,
          has_function_privilege($1,'messages_staff.assert_scope_agrees()','execute') as fn
      `,[extraRole]);
      assert.deepEqual(extra,{schema:false,table:false,fn:false});
      await client.query(`grant select on messages_staff.scope to ${extraRole}`);
      await assert.rejects(verify("postcheck"), /closed catalogue or ACL changed/);
      await client.query("rollback");
      await assert.rejects(client.query(rollback), /closed catalogue or ACL changed/);
      await client.query("rollback");
      await client.query(`revoke select on messages_staff.scope from ${extraRole}`);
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
        await client.query(`set local role ${limitedWriter}`);
        await client.query("insert into public.message_conversations(conversation_type) values('direct')");
      } finally { await client.query("rollback"); }
      assert.equal((await post("/direct",{coachUserId:coach})).body.conversationId,oldId);
      assert.equal((await post(`/${oldId}/messages`,{body:"After closed scope"})).status,201);
      const coachCookie=await server.cookieFor(coach);
      const {id:profile}=await world.one("insert into public.coach_profiles(user_id,visibility) values($1,'public') returning id",[coach]);
      const {id:contact}=await world.one(`insert into public.coach_contact_requests(coach_profile_id,sender_user_id,message)
        values($1,$2,'Archived predecessor contact') returning id`,[profile,athlete]);
      const accepted=await server.api(coachCookie,`/api/coaches/contact-requests/${contact}`,{
        method:"PATCH",body:{status:"accepted"},
      });
      assert.equal(accepted.status,200,accepted.text);
      assert.ok(accepted.body.conversationId);
      assert.deepEqual(await world.one("select source_type from public.message_conversations where id=$1",[accepted.body.conversationId]),
        {source_type:"coach_contact_request"});
      const later="migrations_v2/202612251005_messages_fixture_later.sql";
      await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,repeat('0',64),'fixture')",[later]);
      await assert.rejects(client.query(rollback),/v122 registry|registry changed/);
      await client.query("rollback");
      await client.query("delete from public.schema_migrations where migration_name=$1",[later]);
      await client.query(rollback);
      assert.equal(schema(),originalSchema);
      await apply();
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
    finally {
      try {
        await lab.drop();
        for(const role of createdRoles.reverse()) await roleAdmin.query(`drop role ${role}`);
        if(roleAdmin) {
          const result=await roleAdmin.query("select rolname from pg_roles where rolname=any($1::text[])",[createdRoles]);
          assert.deepEqual(result.rows,[]);
        }
      } finally {
        await roleAdmin?.end();
        process.env.DATABASE_URL=savedUrl;
      }
    }
  }
});
