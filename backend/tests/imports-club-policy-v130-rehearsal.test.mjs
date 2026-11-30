import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { createFakeSource } from "./support/gpexe-fake-source.mjs";
import { generateKeyEntry } from "../src/sourceCredentialCrypto.js";
import { assertCheckLinkOperator } from "./support/import-check-link-operator-fixture.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";
import { archivedOperations, seedCandidates, seedTeam } from "./support/import-approve-archived-scenarios.mjs";

const build = "67170d8556f8370bca3f30a8d39df729c5d20f4b";
const version = "202701011000";
const filename = version + "_training_load_v130_imports_club_policy_closed.sql";
const checksum = "433865d4f50e9f1e41f1a988b86a5d3a32d3d7d437b6ceca48f122dba6848e83";
const readSql = name => readFile(new URL("../../docs/runbooks/imports-club-policy-v130/" + name + ".sql",import.meta.url),"utf8");
const readPolicy = async (client, args, write = false) => (await client.query(
  "select training_load.imports_club_policy_read($1,$2,$3,$4,$5,$6) as policy", [...args,write],
)).rows[0].policy;
const changePolicy = async (client, args) => (await client.query(
  "select training_load.imports_club_policy_change($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as policy",args,
)).rows[0].policy;
const getReceipt = async (client, args) => (await client.query(
  "select training_load.imports_club_policy_receipt($1,$2,$3,$4,$5,$6,$7,$8) as policy",args,
)).rows[0].policy;

async function rejectInTransaction(client, work, error) {
  await client.query("savepoint expected_failure");
  try { await assert.rejects(work(),error); }
  finally { await client.query("rollback to expected_failure; release savepoint expected_failure"); }
}

async function proveNamedAcl(client, migration) {
  await client.query("begin");
  try {
    for(const role of ["anon","authenticated","service_role"]){
      if(!(await client.query("select 1 from pg_roles where rolname=$1",[role])).rowCount) await client.query("create role "+role+" nologin");
      await client.query("alter default privileges in schema training_load grant all on tables to "+role);
      await client.query("alter default privileges in schema training_load grant execute on functions to "+role);
    }
    await client.query(migration.toString("utf8"));
    const { rows:[check] }=await client.query(`
      select (
        select count(*)=9 and bool_and(not has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
        from pg_roles r cross join pg_class c where r.rolname in ('anon','authenticated','service_role')
          and c.oid in ('training_load.imports_club_exception'::regclass,'training_load.imports_club_exception_audit'::regclass,'training_load.imports_club_policy_requests'::regclass)
      ) as relations,(
        select count(*)=27 and bool_and(not has_function_privilege(r.oid,p.oid,'EXECUTE'))
        from pg_roles r cross join pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where r.rolname in ('anon','authenticated','service_role') and n.nspname='training_load'
          and (starts_with(p.proname,'imports_club_policy_') or starts_with(p.proname,'imports_club_exception_'))
      ) as routines`);
    assert.deepEqual(check,{relations:true,routines:true});
  } finally { await client.query("rollback"); }
}

async function proveScopedRole(client, args, databaseUrl) {
  const role="v130_policy_runtime_"+randomUUID().split("-")[0];
  const { ddl }=(await client.query("select pg_get_functiondef('training_load.imports_club_policy_stage()'::regprocedure) as ddl")).rows[0];
  const helpers=[
    "training_load.imports_club_policy_stage()",
    "training_load.imports_club_policy_read(uuid,text,uuid,uuid,uuid,boolean)",
    "training_load.imports_club_policy_change(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,boolean,text)",
    "training_load.imports_club_policy_receipt(uuid,text,uuid,uuid,uuid,uuid,text,text)",
  ].join(",");
  const verifier=new pg.Client({connectionString:databaseUrl});
  const evidence=async()=> (await client.query(
    "select (select count(*)::int from training_load.imports_club_exception_audit) as audits, (select count(*)::int from training_load.imports_club_policy_requests) as receipts",
  )).rows[0];
  const before=await evidence();
  let installed=false;
  try {
    await client.query(`
      create role ${role} nologin;
      grant usage on schema training_load to ${role};
      grant execute on function ${helpers} to ${role};
      create or replace function training_load.imports_club_policy_stage()
      returns table(management_ready boolean,approve_active boolean,contract_version integer)
      language sql immutable set search_path=pg_catalog as $fixture$ select true,false,1 $fixture$;
    `);
    installed=true;
    await client.query('begin');
    await client.query('set local role '+role);
    await rejectInTransaction(client,()=>client.query("select * from training_load.imports_club_policy_requests"),{code:"42501"});
    await rejectInTransaction(client,()=>client.query("delete from training_load.imports_club_exception"),{code:"42501"});
    await rejectInTransaction(client,()=>client.query("select training_load.imports_club_policy_projection(null,null,null)"),{code:"42501"});
    const [,authHash,club]=args;
    await rejectInTransaction(client,()=>readPolicy(client,[args[0],authHash,randomUUID(),args[3],args[4]]),{code:"42501"});
    await rejectInTransaction(client,()=>readPolicy(client,[args[0],"x".repeat(43),club,args[3],args[4]]),{code:"42501"});

    const key=randomUUID(), hash="a".repeat(64);
    await client.query("select pg_advisory_xact_lock(hashtextextended('imports_club_policy:'||$1::uuid::text||':'||$2::uuid::text,0))",[args[0],key]);
    const initial=await readPolicy(client,args,true);
    assert.equal(initial.holdingId,args[4]);
    assert.equal(initial.revision,0);
    assert.equal(initial.approveAllowed,true);
    assert.equal(Object.hasOwn(initial,"undoAllowed"),false);
    const command=[...args,key,hash,initial.holdingVersion,0,false,"Distinct role proof"];
    const changed=await changePolicy(client,command);
    assert.deepEqual(changed,{...initial,revision:1,approveAllowed:false,replayed:false});
    assert.deepEqual(await changePolicy(client,command),{...changed,replayed:true});
    await rejectInTransaction(client,()=>changePolicy(client,[...args,key,"c".repeat(64),initial.holdingVersion,0,false,"Changed body"]),{code:"22000",message:"imports_club_policy:request_key_reused"});
    await client.query("commit");
    await verifier.connect();
    await verifier.query("begin");
    await verifier.query("set local role "+role);
    assert.equal(await getReceipt(verifier,[...args,key,"b".repeat(64),initial.holdingVersion]),null);
    assert.deepEqual(await getReceipt(verifier,[...args,key,hash,initial.holdingVersion]),
      {...initial,revision:1,approveAllowed:false});
    await verifier.query("rollback");
    assert.deepEqual(await evidence(),{audits:before.audits+1,receipts:before.receipts+1});
    assert.equal((await client.query("select undo_denied from training_load.imports_club_exception")).rows[0].undo_denied,false);
  } finally {
    await verifier.end();
    await client.query("rollback");
    if(installed){
      await client.query(ddl);
      await client.query("revoke execute on function "+helpers+" from "+role);
      await client.query("revoke usage on schema training_load from "+role);
      await client.query("drop role "+role);
    }
  }
}

async function proveCommandWitness(client, org, candidate, actor, hash) {
  await client.query("begin");
  try {
    await client.query(`
      create or replace function training_load.imports_club_policy_stage()
      returns table(management_ready boolean,approve_active boolean,contract_version integer)
      language sql immutable set search_path=pg_catalog as $fixture$ select true,true,1 $fixture$;
    `);
    const { ddl }=(await client.query("select pg_get_functiondef('public.permission_word_honoured(text)'::regprocedure) as ddl")).rows[0];
    const staged=ddl.replace("'variables.view'","'variables.view','import.approve'");
    assert.notEqual(staged,ddl);
    await client.query(staged);
    await client.query("select public.lock_club_ceiling($1::uuid[],'shared')",[[org.club]]);
    const allowed=async(user,operation)=> (await client.query(
      "select training_load.imports_club_exception_allowed($1,$2,$3,$4) as allowed",[user,org.club,org.team,operation]
    )).rows[0].allowed;
    assert.equal(await allowed(actor,"approve"),false,"shared ceiling alone does not make a checked command");
    await client.query("select training_load.import_approve_scope_begin($1,$2,$3,$4,'club',$4,$5,'approve')",
      [actor,org.team,candidate.id,org.club,hash]);
    assert.equal(await allowed(actor,"approve"),true);
    assert.equal(await allowed(org.coach,"approve"),false);
    assert.equal(await allowed(actor,"undo"),false);
    // The real v129 checked right consumes that same policy witness.
    const right=(await client.query("select * from training_load.import_approve_scope_right($1,$2,$3,false,'approve',false)",[actor,org.team,candidate.id])).rows[0];
    assert.deepEqual(right,{basis:"club_admin",grant_id:null});
    await client.query("select training_load.import_approve_scope_finish_command()");
    assert.equal(await allowed(actor,"approve"),false,"witness cannot survive finish");
  } finally { await client.query("rollback"); }
}

test("v130 closed Club policy preserves archived #847 and verifies exact scoped nonowner privileges",async()=>{
  const migration=await readFile(new URL("../../migrations_v2/"+filename,import.meta.url));
  assert.equal(createHash("sha256").update(migration).digest("hex"),checksum);
  const [preflight,postcheck,rollback]=await Promise.all(["preflight","postcheck","rollback"].map(readSql));
  const environment=["DATABASE_URL","SOURCE_CREDENTIAL_KEYS","SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION","GPEXE_IMPORT_APPLY_ENABLED"];
  const original=Object.fromEntries(environment.map(key=>[key,process.env[key]]));
  const lab=await createPagesDatabase({through:"202612311000",label:"club_policy_v130"});
  const {client}=lab;
  let app,archived,attach,resolve;
  try{
    await assertCheckLinkOperator(client,preflight);
    await proveNamedAcl(client,migration);
    process.env.SOURCE_CREDENTIAL_KEYS=generateKeyEntry(1);
    process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION="1";
    process.env.GPEXE_IMPORT_APPLY_ENABLED="true";
    app=await startServer(lab.url);
    attach=await import("../src/sourceConnectionService.js");
    resolve=await import("../src/sourceImportCredentialResolver.js");
    const source=createFakeSource();
    attach.setSourceFetchForTests(source.fetchImpl);
    resolve.setImportSourceFetchForTests(source.fetchImpl);
    const org=await seedTeam(client,app,source);
    const f=fixtures(client);
    const target=await f.user("Policy target Club admin");
    await f.grantClub(target,org.club);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'club',$2)",[target,org.club]);
    const targetHash=createHash("sha256").update((await app.cookieFor(target)).slice("optimove_session=".length)).digest("base64url");
    assert.equal((await client.query("select 1 from public.user_club_roles where user_id=$1",[org.platform])).rowCount,0);
    const {id:holding}=await f.one("select id from public.user_club_roles where user_id=$1 and club_id=$2",[target,org.club]);
    const sessionHash=createHash("sha256").update(org.platformCookie.slice("optimove_session=".length)).digest("base64url");
    const args=[org.platform,sessionHash,org.club,target,holding];
    archived=await previousDashboardServer(lab.url,{GPEXE_IMPORT_APPLY_ENABLED:"true"},build);
    const before=await archivedOperations(client,archived,org,await seedCandidates(app,source,org,0));
    const apply=async()=>{
      await assertCheckLinkOperator(client,preflight);
      await lab.applyThrough(version);
      await assertCheckLinkOperator(client,postcheck);
      const closure = (await client.query("select * from training_load.imports_club_policy_stage()")).rows[0];
      assert.deepEqual(closure,{management_ready:false,approve_active:false,contract_version:1});
      await assert.rejects(readPolicy(client,args),{code:"42501"});
      await assert.rejects(changePolicy(client,[...args,randomUUID(),"a".repeat(64),"closed",0,false,"Not active"]),{code:"42501"});
    };
    await apply();
    const unavailable=await fetch(archived.baseUrl+"/api/organization/roles/users/"+target+"/clubs/"+org.club+"/native-holdings/"+holding+"/import-operations",
      {headers:{cookie:org.platformCookie}});
    assert.equal(unavailable.status,404);
    const candidateBlock=await seedCandidates(app,source,org,1);
    await proveCommandWitness(client,org,candidateBlock[0],target,targetHash);
    const after=await archivedOperations(client,archived,org,candidateBlock);
    for(const [field,delta] of [["approvals",2],["choices",1]]){
      assert.equal(after[field].length,before[field].length+delta);
      assert.deepEqual(after[field].filter(row=>before[field].some(old=>old.id===row.id)),before[field]);
    }
    await assertCheckLinkOperator(client,postcheck);
    await client.query(rollback);
    await apply();
    await archivedOperations(client,archived,org,await seedCandidates(app,source,org,2));
    await assertCheckLinkOperator(client,postcheck);

    // A durable no-op receipt alone must refuse inverse, even with no state/audit row.
    await client.query("insert into training_load.imports_club_policy_requests(actor_id,request_key,request_hash,holding_id,result) values($1,$2,$3,$4,jsonb_build_object('holdingId',$4::uuid))",
      [org.platform,randomUUID(),"a".repeat(64),holding]);
    await assert.rejects(client.query(rollback),/rollback refused: policy activation or durable evidence/);
    await client.query("rollback");
    await proveScopedRole(client,args,lab.url);
  }finally{
    attach?.setSourceFetchForTests(null);
    resolve?.setImportSourceFetchForTests(null);
    try{await archived?.stop();}finally{try{await app?.stop();}finally{await lab.drop();}}
    for(const [key,value] of Object.entries(original)){
      if(value===undefined)delete process.env[key];
      else process.env[key]=value;
    }
  }
});
