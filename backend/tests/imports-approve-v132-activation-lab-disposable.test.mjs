import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { generateKeyEntry } from "../src/sourceCredentialCrypto.js";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { asActor, fixtures, startServer } from "./support/permission-roles-world.mjs";
import { createFakeSource } from "./support/gpexe-fake-source.mjs";
import { archivedOperations, seedCandidates, seedTeam } from "./support/import-approve-archived-scenarios.mjs";
import { enableTeamImportSwitch } from "./support/team-import-switch.mjs";
import { assertApproveRoleLayerSeed, seedApproveRoleLayers } from "./support/imports-approve-v132-seed-proof.mjs";
import { installApprovalActivationFixture, changeApprovalFixturePhase } from "./support/imports-approve-v132-gitops-fixture.mjs";

const dormantBuild="3311a3715cc6614566e7955558494fe0b6d1c0bb";
const legacyBuild="b38bb73531eb98cf17f6f85a4e3e63534995dd85";
const sessionHash=cookie=>createHash("sha256").update(cookie.slice("optimove_session=".length)).digest("base64url");
const denied={canApprove:false,hasRight:false,basis:null};
const as=(basis,canApprove=true)=>({canApprove,hasRight:true,basis});

test("disposable Approve activation fences stale v59/v67 writes and retains scoped current and platform rights",async()=>{
  const original=Object.fromEntries(["DATABASE_URL","SOURCE_CREDENTIAL_KEYS","SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION","GPEXE_IMPORT_APPLY_ENABLED"].map(key=>[key,process.env[key]]));
  const lab=await createPagesDatabase({through:"202701021000",label:"approve_cutover"});
  const {client}=lab;
  let app,archive,previous,attach,resolve;
  try {
    process.env.SOURCE_CREDENTIAL_KEYS=generateKeyEntry(1);
    process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION="1";
    process.env.GPEXE_IMPORT_APPLY_ENABLED="true";
    app=await startServer(lab.url);
    attach=await import("../src/sourceConnectionService.js");
    resolve=await import("../src/sourceImportCredentialResolver.js");
    const provider=createFakeSource();
    attach.setSourceFetchForTests(provider.fetchImpl);
    resolve.setImportSourceFetchForTests(provider.fetchImpl);
    const org=await seedTeam(client,app,provider);
    previous=await previousDashboardServer(lab.url,{GPEXE_IMPORT_APPLY_ENABLED:"true"},dormantBuild);
    const previousStatus=async()=>{
      const reply=await fetch(previous.baseUrl+org.root+"/status",{headers:{cookie:org.cookie}});
      assert.equal(reply.status,200);
      return (await reply.json()).viewer;
    };
    const initialPrevious=await previousStatus();
    assert.equal(initialPrevious.canApprove,true);
    archive=await previousDashboardServer(lab.url,{GPEXE_IMPORT_APPLY_ENABLED:"true"},legacyBuild);
    const first=await archivedOperations(client,archive,org,await seedCandidates(app,provider,org,0));
    const prior=first.choices[0];
    await fixtures(client).grantClub(org.coach,org.club);
    const workspace=type=>client.query(`update public.user_workspace_preferences set workspace_type=$2,scope_id=$3 where user_id=$1`,
      [org.coach,type,type==="club"?org.club:org.team]);
    const holding=(await client.query("select id from public.user_club_roles where user_id=$1 and club_id=$2",[org.coach,org.club])).rows[0].id;
    const count=async()=> (await client.query(`
      select (select count(*)::int from training_load.gpexe_import_approvals where owner_team_id=$1) as approvals,
             (select count(*)::int from training_load.gpexe_track_choices where owner_team_id=$1) as tracks`,[org.team])).rows[0];
    const status=async(user,cookie,type,scopeId,team=org.team)=> (await client.query(
      "select training_load.imports_club_policy_approval_status($1,$2,$3,$4,$5,$6) as result",
      [user,sessionHash(cookie),org.club,team,type,scopeId],
    )).rows[0].result;
    const old=async(cookie,tail,method,body)=>{
      const r=await fetch(archive.baseUrl+org.root+tail,{method,headers:{cookie,"content-type":"application/json"},body:JSON.stringify(body)});
      return {status:r.status,body:await r.json()};
    };

    // The archived v59 writer may already hold its candidate before visiting
    // the journal. A nonblocking cutover must lose to that journal transaction
    // without keeping the role ceiling or leaving any partially staged state.
    const { Client } = await import("pg").then(module => module.default);
    const archivedWriter = new Client({ connectionString: lab.url });
    await archivedWriter.connect();
    try {
      await archivedWriter.query("begin");
      await archivedWriter.query(
        "lock table training_load.gpexe_track_choices in row exclusive mode"
      );
      await assert.rejects(installApprovalActivationFixture(client), { code: "55P03" });
      const { rows: [unchanged] } = await client.query(
        "select * from training_load.imports_club_policy_stage()"
      );
      assert.equal(unchanged.approve_active, false);
      assert.equal((await client.query(
        "select public.permission_word_honoured('import.approve') as active"
      )).rows[0].active, false);
      await archivedWriter.query("rollback");
    } finally {
      await archivedWriter.end();
    }
    const [,,heldCandidate] = await seedCandidates(app, provider, org, 3);
    await client.query(`
      create function training_load.test_hold_v131_track() returns trigger
      language plpgsql as $fixture$ begin
        perform pg_advisory_xact_lock(13131131);
        return new;
      end $fixture$;
      create trigger zz_test_hold_v131_track before insert on training_load.gpexe_track_choices
      for each row execute function training_load.test_hold_v131_track()
    `);
    const hold = new Client({ connectionString: lab.url });
    await hold.connect();
    let heldRequest;
    try {
      const { rows: [blocker] } = await hold.query(
        "select pg_backend_pid() as pid, pg_advisory_lock(13131131)"
      );
      heldRequest = old(org.cookie, "/candidates/"+heldCandidate.id+"/track-choices/103", "PUT",
        {requestKey:randomUUID(),choice:"none",expectedChoiceId:null});
      let observed = false;
      for (let attempt=0; attempt<100 && !observed; attempt++) {
        observed=(await client.query(`
          select exists(select from pg_locks l
            where l.relation='training_load.gpexe_track_choices'::regclass
              and l.mode='RowExclusiveLock' and l.granted and $1=any(pg_blocking_pids(l.pid))
          ) as held
        `,[blocker.pid])).rows[0].held;
        if (!observed) await delay(25);
      }
      assert.equal(observed,true,"real archived HTTP writer must hold the track journal");
      await assert.rejects(installApprovalActivationFixture(client), { code: "55P03" });
      assert.equal((await client.query(
        "select public.permission_word_honoured('import.approve') as active"
      )).rows[0].active,false);
    } finally {
      await hold.end();
      if (heldRequest) {
        const completed=await heldRequest;
        assert.equal(completed.status,201,JSON.stringify(completed.body));
      }
      await client.query(`
        drop trigger zz_test_hold_v131_track on training_load.gpexe_track_choices;
        drop function training_load.test_hold_v131_track()
      `);
    }
    const runbook=mode=>{
      const conn=new URL(lab.url);
      return execFileSync("pwsh",["-NoProfile","-File",fileURLToPath(new URL(
        "../../docs/runbooks/import-approve-v132/Test-ActivationCatalog.ps1",import.meta.url
      )),"-Mode",mode],{encoding:"utf8",env:{...process.env,PGHOST:conn.hostname,PGPORT:conn.port,
        PGUSER:conn.username,PGDATABASE:conn.pathname.slice(1)}});
    };
    assert.match(runbook("preflight"),/passed 4\/4 read-only checks/);
    const preflight=await readFile(new URL("../../docs/runbooks/import-approve-v132/preflight.sql",import.meta.url),"utf8");
    assert.ok(Object.values((await client.query(preflight)).rows[0]).every(value=>value===true));
    for (const signature of [
      "training_load.validate_gpexe_import_approval()",
      "training_load.validate_gpexe_track_choice()",
      "training_load.import_approve_scope_track_inserted()",
      "training_load.guard_imports_approve_phase_v131()",
    ]) {
      const { rows: [functionRow] }=await client.query("select pg_get_functiondef($1::regprocedure) as definition",[signature]);
      const drifted=functionRow.definition.replace(
        /^[\t ]*AS (\$[a-zA-Z_0-9]*\$)\r?\n/m, "$&-- v132 private body drift\n"
      );
      assert.notEqual(drifted,functionRow.definition,signature);
      await client.query(drifted);
      try {
        assert.equal((await client.query(preflight)).rows[0].exact_write_and_phase_bodies,false,signature);
        await assert.rejects(installApprovalActivationFixture(client),{code:"23514"},signature);
      } finally {
        await client.query(functionRow.definition);
      }
    }
    for (const [table, trigger] of [
      ["permission_club_role_version_items", "permission_club_role_version_items_guard"],
      ["permission_custom_roles", "permission_custom_roles_complete"],
    ]) {
      await client.query(`ALTER TABLE ONLY public.${table} DISABLE TRIGGER ${trigger}`);
      try {
        assert.equal((await client.query(preflight)).rows[0].exact_existing_role_guards, false, trigger);
        await assert.rejects(installApprovalActivationFixture(client), {
          code: "23514",
          message: "Imports Approve role trigger catalog changed",
        }, trigger);
      } finally {
        await client.query(`ALTER TABLE ONLY public.${table} ENABLE TRIGGER ${trigger}`);
      }
    }
    await assert.rejects(installApprovalActivationFixture(client,{pinned:false}), { code: "23514" });
    assert.equal((await client.query("select public.permission_word_honoured('import.approve') as active")).rows[0].active,false);
    const roleLayers=await seedApproveRoleLayers(lab,org);
    const [approve,batch,track]=await seedCandidates(app,provider,org,1);
    const staleSnapshot = new Client({ connectionString: lab.url });
    await staleSnapshot.connect();
    try {
      await staleSnapshot.query("begin isolation level repeatable read");
      assert.equal((await staleSnapshot.query(
        "select approve_active from training_load.imports_club_policy_stage()"
      )).rows[0].approve_active,false);
      await installApprovalActivationFixture(client);
      await assert.rejects(staleSnapshot.query(
        "select * from training_load.lock_imports_approve_write_phase_v131()"
      ),{code:"40001"});
    } finally {
      await staleSnapshot.end();
    }
    const postcheck=await readFile(new URL("../../docs/runbooks/import-approve-v132/postcheck.sql",import.meta.url),"utf8");
    assert.ok(Object.values((await client.query(postcheck)).rows[0]).every(value=>value===true));
    assert.match(runbook("postcheck"),/passed 8\/8 read-only checks/);
    assert.equal((await client.query("select public.permission_word_honoured('import.undo') as active")).rows[0].active,false);
    assert.equal((await previousStatus()).canApprove,true,"exact dormant predecessor adopts the active eligibility safely");
    await assertApproveRoleLayerSeed(client,roleLayers);
    assert.deepEqual(await status(org.coach,org.cookie,"team",org.team),as("team_coach"));
    assert.deepEqual(await status(org.coach,org.cookie,"club",org.club),denied,"selected Team cannot project Club authority");
    assert.deepEqual(await status(org.coach,org.cookie,"team",org.team,randomUUID()),denied);
    assert.deepEqual(await status(org.platform,org.platformCookie,"platform",null),as("platform_admin"));
    await enableTeamImportSwitch(client,org.team,org.platform,{mode:"team",enabled:false});
    assert.deepEqual(await status(org.coach,org.cookie,"team",org.team),as("team_coach",false));
    await enableTeamImportSwitch(client,org.team,org.platform,{mode:"team"});

    const before=await count();
    const staleApprove=await old(org.cookie,"/candidates/"+approve.id+"/approve","POST",{previewHash:approve.previewHash});
    assert.ok(staleApprove.status>=400,"stale nonplatform approval must fail");
    const choice={requestKey:randomUUID(),choice:"none",expectedChoiceId:null};
    const trackPath="/candidates/"+track.id+"/track-choices/103";
    const staleTrack=await old(org.cookie,trackPath,"PUT",choice);
    assert.ok(staleTrack.status>=400,"stale nonplatform track choice must fail");
    assert.deepEqual(await count(),before);
    assert.equal((await client.query("select status from training_load.gpexe_import_candidates where id=$1",[approve.id])).rows[0].status,"pending");
    const { id: priorCandidate }=(await client.query(
      "select id from training_load.gpexe_import_candidates where owner_team_id=$1 and gpexe_team_session_id=$2",
      [org.team,prior.gpexe_team_session_id])).rows[0];
    const replay=await old(org.cookie,"/candidates/"+priorCandidate+"/track-choices/103","PUT",
      {requestKey:prior.request_key,choice:"none",expectedChoiceId:null});
    assert.equal(replay.status,200);
    assert.equal(replay.body.choice.id,prior.id);
    assert.deepEqual(await count(),before);

    const accepted=await old(org.platformCookie,"/candidates/"+approve.id+"/approve","POST",{previewHash:approve.previewHash});
    assert.equal(accepted.status,200,JSON.stringify(accepted.body));
    const acceptedTrack=await old(org.platformCookie,trackPath,"PUT",choice);
    assert.equal(acceptedTrack.status,201,JSON.stringify(acceptedTrack.body));
    assert.deepEqual(await count(),{approvals:before.approvals+1,tracks:before.tracks+1});
    const scoped=await app.api(org.cookie,org.root+"/candidates/"+batch.id+"/approve",{method:"POST",body:{previewHash:batch.previewHash}});
    assert.equal(scoped.status,200,scoped.text);
    assert.equal((await client.query("select first_scoped_write_at from training_load.import_approve_scope_use")).rows[0].first_scoped_write_at instanceof Date,true);

    await workspace("club");
    assert.deepEqual(await status(org.coach,org.cookie,"club",org.club),as("club_admin"));
    const policyArgs=[org.platform,sessionHash(org.platformCookie),org.club,org.coach,holding];
    const current=(await client.query("select training_load.imports_club_policy_read($1,$2,$3,$4,$5,false) as result",policyArgs)).rows[0].result;
    await client.query("select training_load.imports_club_policy_change($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [...policyArgs,randomUUID(),"a".repeat(64),current.holdingVersion,current.revision,false,"Test selective denial"]);
    assert.deepEqual(await status(org.coach,org.cookie,"club",org.club),denied);
    await workspace("team");
    assert.deepEqual(await status(org.coach,org.cookie,"team",org.team),as("team_coach"),"Club denial does not narrow an exact Team holding");
    await enableTeamImportSwitch(client,org.team,org.platform,{mode:"pilot"});
    assert.deepEqual(await status(org.coach,org.cookie,"team",org.team),denied);
    const grant=await app.api(org.platformCookie,org.root+"/approvers",{method:"POST",body:{userId:org.coach,reason:"Explicit pilot test grant"}});
    assert.equal(grant.status,201,grant.text);
    assert.deepEqual(await status(org.coach,org.cookie,"team",org.team),as("team_grant"));
    const revoke=await app.api(org.platformCookie,org.root+"/approvers/"+grant.body.grant.id+"/revoke",{method:"POST",body:{reason:"End pilot test grant"}});
    assert.equal(revoke.status,200,revoke.text);
    assert.deepEqual(await status(org.coach,org.cookie,"team",org.team),denied);
    await enableTeamImportSwitch(client,org.team,org.platform,{mode:"team"});

    for(const module of ["imports","training_load"]){
      await asActor(lab.url,org.platform,async k=>{
        await k.query("select public.lock_club_ceiling($1::uuid[],'exclusive')",[[org.club]]);
        await k.query("insert into public.club_permission_ceiling(club_id,module_word,closed_by_user_id,reason) values($1,$2,$3,'Test licence status')",[org.club,module,org.platform]);
        await k.query("insert into public.club_permission_ceiling_changes(club_id,module_word,action,performed_by_user_id,reason) values($1,$2,'close',$3,'Test licence status')",[org.club,module,org.platform]);
      });
      assert.deepEqual(await status(org.coach,org.cookie,"team",org.team),denied);
      assert.deepEqual(await status(org.platform,org.platformCookie,"platform",null),as("platform_admin"));
      await asActor(lab.url,org.platform,async k=>{
        await k.query("select public.lock_club_ceiling($1::uuid[],'exclusive')",[[org.club]]);
        await k.query("delete from public.club_permission_ceiling where club_id=$1 and module_word=$2",[org.club,module]);
        await k.query("insert into public.club_permission_ceiling_changes(club_id,module_word,action,performed_by_user_id,reason) values($1,$2,'open',$3,'Test licence restoration')",[org.club,module,org.platform]);
      });
      assert.deepEqual(await status(org.coach,org.cookie,"team",org.team),as("team_coach"));
    }
    await workspace("club");
    assert.deepEqual(await status(org.coach,org.cookie,"club",org.club),denied,"reopening a licence does not clear a Club policy bit");
    await workspace("team");
    const [pausedOld,pausedCurrent,pausedTrack]=await seedCandidates(app,provider,org,2);
    await changeApprovalFixturePhase(client,1,false);
    assert.deepEqual(await status(org.coach,org.cookie,"team",org.team),denied);
    const beforePause=await count();
    const blockedOld=await old(org.cookie,"/candidates/"+pausedOld.id+"/approve","POST",{previewHash:pausedOld.previewHash});
    assert.ok(blockedOld.status>=400,"pause cannot restore the retired legacy path");
    const blockedCurrent=await app.api(org.cookie,org.root+"/candidates/"+pausedCurrent.id+"/approve",{method:"POST",body:{previewHash:pausedCurrent.previewHash}});
    assert.ok(blockedCurrent.status>=400,"pause also prevents a new checked journal mutation");
    const blockedTrack=await old(org.cookie,"/candidates/"+pausedTrack.id+"/track-choices/103","PUT",{requestKey:randomUUID(),choice:"none",expectedChoiceId:null});
    assert.ok(blockedTrack.status>=400);
    const checkedTrack=await app.api(org.cookie,org.root+"/candidates/"+pausedTrack.id+"/track-choices/103",
      {method:"PUT",body:{requestKey:randomUUID(),choice:"none",expectedChoiceId:null}});
    assert.ok(checkedTrack.status>=400,"pause also prevents a witnessed v67 insert");
    assert.deepEqual(await count(),beforePause);
    const platformPause=await old(org.platformCookie,"/candidates/"+pausedOld.id+"/approve","POST",{previewHash:pausedOld.previewHash});
    assert.equal(platformPause.status,200,"platform legacy is a separate still-authorized path");
    await changeApprovalFixturePhase(client,2,true);
    const [,,clubTrack] = await seedCandidates(app,provider,org,4);
    await workspace("club");
    const blockedPolicy=(await client.query(
      "select training_load.imports_club_policy_read($1,$2,$3,$4,$5,false) as result",policyArgs
    )).rows[0].result;
    await client.query("select training_load.imports_club_policy_change($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [...policyArgs,randomUUID(),"d".repeat(64),blockedPolicy.holdingVersion,blockedPolicy.revision,true,"Restore scoped Club approval"]);
    const clubRoute=org.root+"/candidates/"+clubTrack.id+"/track-choices/103";
    const clubChoice={requestKey:randomUUID(),choice:"none",expectedChoiceId:null};
    const saved=await app.api(org.cookie,clubRoute,{method:"PUT",body:clubChoice});
    assert.equal(saved.status,201,saved.text);
    assert.equal((await client.query("select chosen_basis from training_load.gpexe_track_choices where id=$1",
      [saved.body.choice.id])).rows[0].chosen_basis,"club_admin");

    await changeApprovalFixturePhase(client,3,false);
    const beforeClubReplay=await count();
    const clubReplay=await app.api(org.cookie,clubRoute,{method:"PUT",body:clubChoice});
    assert.equal(clubReplay.status,200,clubReplay.text);
    assert.equal(clubReplay.body.replayed,true);
    assert.equal(clubReplay.body.choice.id,saved.body.choice.id);
    await client.query("begin");
    try {
      await client.query("select training_load.import_approve_scope_begin($1,$2,$3,$4,'club',$4,$5,'track_choice')",
        [org.coach,org.team,clubTrack.id,org.club,sessionHash(org.cookie)]);
      assert.equal((await client.query(
        "select basis from training_load.import_approve_scope_right($1,$2,$3,false,'track_choice',true)",
        [org.coach,org.team,clubTrack.id]
      )).rows[0].basis,"club_admin");
      await client.query("select set_config('optimove.track_choice_actor',$1 || ':' || pg_current_xact_id()::text,true)",[org.coach]);
      await assert.rejects(client.query(`
        insert into training_load.gpexe_track_choices
          (owner_team_id,gpexe_team_session_id,gpexe_athlete_id,track_set_fingerprint,choice,
           chosen_by_user_id,chosen_basis,supersedes_choice_id,request_key,request_hash)
        select owner_team_id,gpexe_team_session_id,gpexe_athlete_id,track_set_fingerprint,'cleared',
               chosen_by_user_id,chosen_basis,id,$2,request_hash
        from training_load.gpexe_track_choices where id=$1
      `,[saved.body.choice.id,randomUUID()]),{code:"42501"});
    } finally {
      await client.query("rollback");
    }
    assert.deepEqual(await count(),beforeClubReplay);
  }finally{
    attach?.setSourceFetchForTests(null);
    resolve?.setImportSourceFetchForTests(null);
    try{await archive?.stop();}finally{try{await previous?.stop();}finally{try{await app?.stop();}finally{await lab.drop();}}}
    for(const [key,value] of Object.entries(original)){
      if(value===undefined)delete process.env[key];
      else process.env[key]=value;
    }
  }
});
