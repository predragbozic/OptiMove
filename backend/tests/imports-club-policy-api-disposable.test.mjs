import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {test} from 'node:test';
import {createPagesDatabase} from './support/dashboard-pages-db.mjs';
import {fixtures,startServer,ROLE_IDS} from './support/permission-roles-world.mjs';

test('mounted Roles Approve policy remains invisible and inert on exact closed v129',async t=>{
 const db=await createPagesDatabase({through:'202612311000',label:'roles_approve_closed'});
 let app;
 try{
  const f=fixtures(db.client),club=await f.club('Roles policy club'),foreign=await f.club('Foreign policy club');
  const platform=await f.user('Platform policy'),target=await f.user('Target admin'),admin=await f.user('Other admin'),outsider=await f.user('No holding');
  await f.grantPlatform(platform);await f.grantClub(platform,club);await f.grantClub(target,club);await f.grantClub(admin,club);
  const platformOnly=await f.user('Platform without membership');await f.grantPlatform(platformOnly);
  const adminB=await f.user('Club B admin');await f.grantClub(adminB,foreign);
  const teamB=await f.team(foreign);await f.grantTeam(target,teamB);
  await db.client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'platform',null)",[platformOnly]);
  const holding=(await db.client.query('select id from public.user_club_roles where user_id=$1 and club_id=$2',[target,club])).rows[0].id;
  const self=(await db.client.query('select id from public.user_club_roles where user_id=$1 and club_id=$2',[platform,club])).rows[0].id;
  app=await startServer(db.url);
  const cookies={platform:await app.cookieFor(platform),platformOnly:await app.cookieFor(platformOnly),adminB:await app.cookieFor(adminB),admin:await app.cookieFor(admin),outsider:await app.cookieFor(outsider)};
  const root='/api/organization/roles',person=`/users/${target}/clubs/${club}`;
  const endpoint=(user=target,owner=club,id=holding)=>`${root}/users/${user}/clubs/${owner}/native-holdings/${id}/import-operations`;
  const body={requestKey:randomUUID(),expectedHoldingVersion:'untrusted',expectedRevision:0,operation:'approve',allowed:false,reason:'Closed-stage proof'};
  await t.test('platform and club person read keep the existing DTO without a staged capability',async()=>{
   for(const who of ['platform','admin']){
    const r=await app.api(cookies[who],root+person);assert.equal(r.status,200,r.text);
    assert.ok(r.body.holdings.length);assert.ok(r.body.holdings.every(h=>!Object.hasOwn(h,'importsClubException')));
   }
  });
  await t.test('edit access is independent of Approve, exact to the selected club, and works from non-member Platform workspace',async()=>{
   for(const owner of [club,foreign]){
    const r=await app.api(cookies.platformOnly,root+`/users/${target}/clubs/${owner}`);assert.equal(r.status,200,r.text);
    assert.ok(r.body.holdings.every(h=>h.actions?.change===true));assert.ok(r.body.holdings.every(h=>!h.importsClubException));
   }
   const a=await app.api(cookies.admin,root+person);assert.equal(a.status,200,a.text);assert.ok(a.body.holdings.every(h=>h.actions.change===false));
   const b=await app.api(cookies.adminB,root+`/users/${target}/clubs/${foreign}`);assert.equal(b.status,200,b.text);assert.ok(b.body.holdings.every(h=>h.actions.change===true));
   assert.ok(b.body.holdings.every(h=>h.scopeId===teamB));
   const selfView=await app.api(cookies.platform,root+`/users/${platform}/clubs/${club}`);assert.equal(selfView.status,200,selfView.text);assert.ok(selfView.body.holdings.every(h=>h.actions.change===false));
   const none=await app.api(cookies.platformOnly,root+`/users/${outsider}/clubs/${club}`);assert.equal(none.status,404,none.text);
   const membership=(await db.client.query('select count(*)::int n from public.user_club_roles where user_id=$1',[platformOnly])).rows[0].n;assert.equal(membership,0);
  });
  await t.test('mounted exact endpoint is neutral404 for closed valid or malformed requests',async()=>{
   for(const value of [body,{}, {...body,operation:'undo'}]){
    const r=await app.api(cookies.platform,endpoint(),{method:'POST',body:value});assert.equal(r.status,404,r.text);assert.deepEqual(r.body,{error:'notFound'});
   }
   assert.equal((await app.api(cookies.platform,endpoint())).status,404);
  });
  await t.test('other principal, self and foreign target have the identical refusal',async()=>{
   for(const [who,path] of [['admin',endpoint()],['outsider',endpoint()],['platform',endpoint(platform,club,self)],['platform',endpoint(target,foreign)],['platform',endpoint(target,club,randomUUID())]]){
    const r=await app.api(cookies[who],path,{method:'POST',body});assert.equal(r.status,404,r.text);assert.deepEqual(r.body,{error:'notFound'});
   }
  });
  await t.test('route mounting creates no policy objects and activates no permission or witness',async()=>{
   const row=(await db.client.query(`select not public.permission_word_honoured('import.approve') as closed,
    to_regclass('training_load.imports_club_exception') is null as no_policy,
    (select count(*)=0 from training_load.import_approve_scope_witness) as empty,
    (select first_scoped_write_at is null from training_load.import_approve_scope_use where singleton) as unused`)).rows[0];
   assert.deepEqual(row,{closed:true,no_policy:true,empty:true,unused:true});
  });

  const policyFilename='202701011000_training_load_v130_imports_club_policy_closed.sql';
  const policySql=await readFile(process.env.OPTIMOVE_IMPORTS_POLICY_SQL_FIXTURE||new URL('../../migrations_v2/'+policyFilename,import.meta.url),'utf8');
  await db.client.query('begin');
  try{await db.client.query(policySql);await db.client.query('insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,$2,$3)',['migrations_v2/'+policyFilename,createHash('sha256').update(policySql).digest('hex'),'disposable-api-proof']);await db.client.query('commit');}
  catch(error){await db.client.query('rollback');throw error;}
  await t.test('actual closed policy SQL does not expose capabilities or Team Approve',async()=>{
   const r=await app.api(cookies.platformOnly,root+person);assert.equal(r.status,200,r.text);assert.ok(r.body.holdings.every(h=>!h.importsClubException));
   assert.equal((await app.api(cookies.platformOnly,endpoint(),{method:'POST',body})).status,404);
   const catalog=await app.api(cookies.platformOnly,root+'/catalog?clubId='+club);assert.equal(catalog.status,200,catalog.text);
   for(const word of ['import.approve','import.undo']){const p=catalog.body.permissions.find(p=>p.word===word);assert.equal(p.honoured,false);assert.equal(p.storable,false);}
  });
  // Only this private disposable database gets a management-stage replacement; no production activation is performed.
  await db.client.query(`create or replace function training_load.imports_club_policy_stage() returns table(management_ready boolean,approve_active boolean,contract_version integer) language sql stable set search_path=pg_catalog as $lab$ select true,false,1 $lab$`);
  const policy=async()=>{const r=await app.api(cookies.platformOnly,root+person);assert.equal(r.status,200,r.text);return r.body.holdings.find(h=>h.importsClubException)?.importsClubException;};
  let current=await policy(),saved;
  const input=(allowed,source=current)=>({requestKey:randomUUID(),expectedHoldingVersion:source.holdingVersion,expectedRevision:source.revision,operation:'approve',allowed,reason:'Approve policy HTTP proof'});
  const counts=async()=> (await db.client.query(`select (select count(*)::int from training_load.imports_club_exception_audit) as audit,(select count(*)::int from training_load.imports_club_policy_requests) as receipts`)).rows[0];
  await t.test('exact non-member Platform capability uses narrow SQL read and omits Undo and foreign holdings',async()=>{
   assert.ok(current);assert.equal(current.approveAllowed,true);assert.equal(current.revision,0);assert.equal(current.enforcementActive,false);assert.deepEqual(current.availableOperations,['approve']);assert.equal(Object.hasOwn(current,'undoAllowed'),false);
   const foreignView=await app.api(cookies.platformOnly,root+`/users/${target}/clubs/${foreign}`);assert.equal(foreignView.status,200,foreignView.text);assert.ok(foreignView.body.holdings.every(h=>!h.importsClubException));
   const other=await app.api(cookies.admin,root+person);assert.equal(other.status,200,other.text);assert.ok(other.body.holdings.every(h=>!h.importsClubException));
   const r=await app.api(cookies.platformOnly,endpoint(),{method:'POST',body:{...input(false),operation:'undo'}});assert.equal(r.status,400,r.text);assert.deepEqual(await counts(),{audit:0,receipts:0});
  });
  await t.test('mounted Approve save/replay/conflict preserves native holding and does not touch Undo',async()=>{
   saved=input(false);let r=await app.api(cookies.platformOnly,endpoint(),{method:'POST',body:saved});assert.equal(r.status,200,r.text);current=r.body;assert.equal(current.approveAllowed,false);assert.equal(current.revision,1);assert.equal(current.replayed,false);
   r=await app.api(cookies.platformOnly,endpoint(),{method:'POST',body:saved});assert.equal(r.status,200,r.text);assert.equal(r.body.replayed,true);assert.equal(r.body.revision,1);
   assert.deepEqual(await counts(),{audit:1,receipts:1});
   r=await app.api(cookies.platformOnly,endpoint(),{method:'POST',body:{...saved,allowed:true}});assert.equal(r.status,409,r.text);assert.equal(r.body.error,'request_key_reused');
   r=await app.api(cookies.platformOnly,endpoint(),{method:'POST',body:{...saved,requestKey:randomUUID()}});assert.equal(r.status,409,r.text);assert.equal(r.body.error,'stale_revision');
   const flags=(await db.client.query('select approve_denied,undo_denied from training_load.imports_club_exception where holding_id=$1',[holding])).rows[0];assert.deepEqual(flags,{approve_denied:true,undo_denied:false});
   assert.equal((await db.client.query('select is_active from public.user_club_roles where id=$1',[holding])).rows[0].is_active,true);
  });
  await t.test('same holding reactivation keeps denial and exact version refuses stale writes',async()=>{
   await db.client.query('update public.user_club_roles set is_active=false where id=$1',[holding]);
   assert.equal((await app.api(cookies.platformOnly,endpoint(),{method:'POST',body:saved})).status,404);
   await db.client.query("update public.user_club_roles set is_active=true,updated_at=updated_at+interval '1 microsecond' where id=$1",[holding]);
   const before=await counts();const r=await app.api(cookies.platformOnly,endpoint(),{method:'POST',body:input(true)});assert.equal(r.status,409,r.text);assert.equal(r.body.error,'stale_holding');assert.deepEqual(await counts(),before);
   current=await policy();assert.equal(current.approveAllowed,false);
  });
  await t.test('queued session revocation rejects a saved result after the ceiling wait',async()=>{
   const who=await app.cookieFor(platformOnly),request=input(false);assert.equal((await app.api(who,endpoint(),{method:'POST',body:request})).status,200);
   const before=await counts();const hash=createHash('sha256').update(who.slice('optimove_session='.length)).digest('base64url');
   await db.client.query('begin');await db.client.query("select public.lock_club_ceiling($1::uuid[],'exclusive')",[[club]]);
   const waiting=app.api(who,endpoint(),{method:'POST',body:request});
   try{let blocked=false;for(let n=0;n<90;n++){const r=await app.pool.query('select pid from pg_stat_activity where $1=any(pg_blocking_pids(pid))',[db.client.processID]);if(r.rowCount){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}assert.equal(blocked,true);await app.pool.query('delete from public.auth_sessions where token_hash=$1',[hash]);}
   finally{await db.client.query('rollback');}
   const r=await waiting;assert.equal(r.status,404,r.text);assert.deepEqual(await counts(),before);
  });
  await t.test('effective EXECUTE absence hides capabilities even when a lab phase is ready',async()=>{
   const role='policy_no_execute_'+randomUUID().replaceAll('-','').slice(0,12);await db.client.query('create role '+role+' nologin');await db.client.query('grant usage on schema training_load to '+role);
   const pool=new pg.Pool({connectionString:db.url,options:'-c role='+role,max:1,connectionTimeoutMillis:2000});
   try{const {createImportsClubPolicy}=await import('../src/importsClubPolicy.js');const {loadAuthorizationContext}=await import('../src/authz.js');
    const ctx={userId:platformOnly,sessionToken:cookies.platformOnly.slice('optimove_session='.length),authz:await loadAuthorizationContext({id:platformOnly},app.pool.query.bind(app.pool))};
    const service=createImportsClubPolicy({pool,enabled:true});await assert.rejects(service.read(ctx,{userId:target,clubId:club,holdingId:holding}),e=>e.status===404);
   }finally{await pool.end();await db.client.query('drop owned by '+role);await db.client.query('drop role '+role);}
  });
  await t.test('effective schema USAGE is required even with every helper EXECUTE grant',async()=>{
   const role='policy_no_usage_'+randomUUID().replaceAll('-','').slice(0,12);
   const prior=(await db.client.query("select exists(select from pg_namespace n,aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a where n.nspname='training_load' and a.grantee=0 and a.privilege_type='USAGE') as allowed")).rows[0].allowed;
   await db.client.query('create role '+role+' nologin');
   const {IMPORTS_POLICY_SIGNATURES}=await import('../src/importsApprovePhase.js');
   for(const signature of IMPORTS_POLICY_SIGNATURES)await db.client.query('grant execute on function '+signature+' to '+role);
   await db.client.query('revoke usage on schema training_load from public');
   const pool=new pg.Pool({connectionString:db.url,options:'-c role='+role,max:1,connectionTimeoutMillis:2000});
   try{
    assert.equal((await pool.query("select has_schema_privilege(current_user,'training_load','USAGE') as allowed")).rows[0].allowed,false);
    const {createImportsClubPolicy}=await import('../src/importsClubPolicy.js'),{loadAuthorizationContext}=await import('../src/authz.js');
    const ctx={userId:platformOnly,sessionToken:cookies.platformOnly.slice('optimove_session='.length),authz:await loadAuthorizationContext({id:platformOnly},app.pool.query.bind(app.pool))};
    await assert.rejects(createImportsClubPolicy({pool,enabled:true}).read(ctx,{userId:target,clubId:club,holdingId:holding}),e=>e.status===404);
   }finally{await pool.end();if(prior)await db.client.query('grant usage on schema training_load to public');await db.client.query('drop owned by '+role);await db.client.query('drop role '+role);}
  });
 }finally{await app?.stop();await db.drop();}
});
