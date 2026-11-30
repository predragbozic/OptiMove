import assert from "node:assert/strict";
import { undoV134Section } from "./support/imports-undo-v134-sql.mjs";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { asActor, fixtures, key, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";

test("disposable native Team Undo retention remains independent of the existing Approve grant", async()=>{
  const lab=await createPagesDatabase({through:"202701041000",label:"undo_retained_role"});
  const {client}=lab;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  let app;
  const role=ROLE_IDS.team_coach, approve="import.approve", undo="import.undo";
  try {
    const sql = await undoV134Section("Retained Team rights", "Native Club Undo policy");
    assert.equal((await client.query("select current_database() as name")).rows[0].name, lab.name);
    await client.query("alter table public.permission_custom_roles disable trigger permission_custom_roles_complete");
    await client.query("begin");
    try {
      await assert.rejects(client.query(sql),{code:"23514",message:"Retained Team role predecessor catalog differs"});
    } finally {
      await client.query("rollback");
    }
    await client.query("alter table public.permission_custom_roles enable trigger permission_custom_roles_complete");
    await client.query("begin");
    try {
      await client.query(sql);
      const {rows:[word]}=await client.query("select pg_get_functiondef('public.permission_word_honoured(text)'::regprocedure) as ddl");
      const withUndo=word.ddl.replace("'import.approve')","'import.approve','import.undo')");
      assert.notEqual(withUndo,word.ddl);
      await client.query(withUndo);
      // Disposable baseline-role seed only. No rollout seed or opening is in the draft SQL.
      const labMigration="migrations_v2/209912310000_undo_retention_disposable.sql";
      await client.query("select pg_advisory_xact_lock(822026)");
      const changed=await client.query(`update public.permission_roles set revision=revision+1,updated_at=now() where id=$1
        returning owner_scope, public.permission_actor_absent() as actor_absent`,[role]);
      assert.deepEqual(changed.rows,[{owner_scope:"system",actor_absent:true}]);
      await client.query(`insert into public.permission_role_changes(role_id,revision_after,kind,migration_name,items_added)
        select id,revision,'migration',$2,array['import.undo'] from public.permission_roles where id=$1`,[role,labMigration]);
      await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,repeat('f',64),'fixture')",[labMigration]);
      await client.query("insert into public.permission_role_items(role_id,permission_word) values($1,$2)",[role,undo]);
      await client.query("commit");
    } catch(error) {
      await client.query("rollback");
      throw error;
    }
    const f=fixtures(client);
    const club=await f.club("Retained Team"), other=await f.club("Omitted Team");
    const team=await f.team(club);
    const admin=await f.user("Club editor"), platform=await f.user("Platform"), coach=await f.user("Coach"), otherCoach=await f.user("Other Coach");
    await f.grantClub(admin,club);
    await f.grantClub(admin,other);
    await f.grantPlatform(platform);
    await f.grantTeam(coach,team);
    await f.grantTeam(otherCoach,team);
    const lock=(k,scope,mode)=>k.query("select public.lock_club_ceiling($1::uuid[],$2)",[[scope],mode]);

    const createVersion=(scope,omit,chain=false)=>asActor(lab.url,admin,async k=>{
      await lock(k,scope,"exclusive");
      const {rows:[{id}]}=await k.query(`
        insert into public.permission_club_role_versions(club_id,system_role_id,based_on_revision,answered_revision,created_by_user_id)
        select $1,id,revision,revision,$3 from public.permission_roles where id=$2 returning id
      `,[scope,role,admin]);
      await k.query(`
        insert into public.permission_club_role_version_items
        select $1,permission_word from public.permission_role_items where role_id=$2 and permission_word<>$3
      `,[id,role,omit]);
      await k.query(`
        insert into public.permission_club_role_version_changes(version_id,revision_after,kind,performed_by_user_id,basis,reason,items_added)
        select $1,1,'create',$2,'club_admin','Unrelated version edit',array(
          select permission_word from public.permission_club_role_version_items where version_id=$1)
      `,[id,admin]);
      if(chain){
        await k.query("update public.permission_club_role_versions set revision=revision+1 where id=$1",[id]);
        await k.query(`
          insert into public.permission_club_role_version_changes
            (version_id,revision_after,kind,performed_by_user_id,basis,reason,items_added)
          select $1,2,'change',$2,'club_admin','Disposable chained version',array(
            select permission_word from public.permission_club_role_version_items where version_id=$1)
        `,[id,admin]);
      }
      return id;
    });

    await assert.rejects(createVersion(other,approve),{code:"42501",message:"permission club version: Approve is protected"});
    await assert.rejects(createVersion(other,approve,true),{code:"42501",message:"permission club version: Approve is protected"});
    await assert.rejects(createVersion(other,undo),{code:"42501",message:"permission club version: Undo is protected"});
    await assert.rejects(createVersion(other,undo,true),{code:"42501",message:"permission club version: Undo is protected"});
    const version=await createVersion(club,"calendar.view");
    const versionHas=async word=>(await client.query(
      "select exists(select from public.permission_club_role_version_items where version_id=$1 and permission_word=$2) as ok",
      [version,word])).rows[0].ok;
    assert.equal(await versionHas(approve),true);
    assert.equal(await versionHas(undo),true);
    assert.equal(await versionHas("calendar.view"),false);
    await assert.rejects(asActor(lab.url,admin,async k=>{
      await lock(k,club,"exclusive");
      await k.query("update public.permission_club_role_versions set revision=revision+1 where id=$1",[version]);
      await k.query("delete from public.permission_club_role_version_items where version_id=$1 and permission_word=$2",[version,approve]);
    }),{code:"42501",message:"permission club version item: Approve is protected"});
    assert.equal(await versionHas(approve),true);

    const createCustom=(actor,user,omit,basis,chain=false)=>asActor(lab.url,actor,async k=>{
      await lock(k,club,"shared");
      const {rows:[{id}]}=await k.query(`
        insert into public.permission_custom_roles
          (user_id,base_role_id,scope_type,scope_id,club_id,holding_row_table,holding_row_id,holding_row_version,
            frozen_from,frozen_from_revision,frozen_from_version_id,created_by_user_id)
        select h.user_id,$2,'team',h.team_id,$3,'user_team_roles',h.id,h.updated_at,'club_version',v.revision,v.id,$4
        from public.user_team_roles h join public.permission_club_role_versions v on v.id=$5
        where h.user_id=$1 and h.team_id=$6 returning id
      `,[user,role,club,actor,version,team]);
      await k.query(`
        insert into public.permission_custom_role_items
        select $1,permission_word from public.permission_club_role_version_items where version_id=$2 and permission_word<>$3
      `,[id,version,omit]);
      await k.query(`
        insert into public.permission_custom_role_changes(custom_role_id,revision_after,kind,performed_by_user_id,basis,reason,items_added)
        select $1,1,'create',$2,$3,'Unrelated custom edit', array(
          select permission_word from public.permission_custom_role_items where custom_role_id=$1)
      `,[id,actor,basis]);
      if(chain){
        await k.query("update public.permission_custom_roles set revision=revision+1 where id=$1",[id]);
        await k.query(`
          insert into public.permission_custom_role_changes
            (custom_role_id,revision_after,kind,performed_by_user_id,basis,reason,items_added)
          select $1,2,'change',$2,$3,'Disposable chained custom',array(
            select permission_word from public.permission_custom_role_items where custom_role_id=$1)
        `,[id,actor,basis]);
      }
      return id;
    });
    await assert.rejects(createCustom(admin,coach,approve,"club_admin"),{code:"42501",message:"permission custom role: Approve is protected"});
    await assert.rejects(createCustom(admin,coach,approve,"club_admin",true),{code:"42501",message:"permission custom role: Approve is protected"});
    await assert.rejects(createCustom(admin,coach,undo,"club_admin"),{code:"42501",message:"permission custom role: Undo is protected"});
    await assert.rejects(createCustom(admin,coach,undo,"club_admin",true),{code:"42501",message:"permission custom role: Undo is protected"});
    const retained=await createCustom(admin,coach,"dashboards.view","club_admin");
    const {rows:retainedWords}=await client.query(
      "select permission_word from public.permission_custom_role_items where custom_role_id=$1 and permission_word like 'import.%' order by permission_word",
      [retained]);
    assert.ok(retainedWords.some(row=>row.permission_word===approve));
    assert.ok(retainedWords.some(row=>row.permission_word===undo));
    const protectedRemoved=await createCustom(platform,otherCoach,approve,"platform_admin");
    const endCustom=id=>asActor(lab.url,admin,async k=>{
      await lock(k,club,"shared");
      const {rows:[{revision}]}=await k.query(`
        update public.permission_custom_roles set revision=revision+1,ended_at=now(),ended_by_user_id=$2,end_kind='reassigned'
        where id=$1 returning revision
      `,[id,admin]);
      await k.query(`
        insert into public.permission_custom_role_changes(custom_role_id,revision_after,kind,performed_by_user_id,basis,reason)
        values($1,$2,'end',$3,'club_admin','Disposable end')
      `,[id,revision,admin]);
    });
    await assert.rejects(endCustom(protectedRemoved),{code:"42501",message:"permission custom role: Approve is protected"});
    await endCustom(retained);
    const undoRemoved=await createCustom(platform,coach,undo,"platform_admin");
    await assert.rejects(endCustom(undoRemoved),{code:"42501",message:"permission custom role: Undo is protected"});
    const {rows:undoRemovedWords}=await client.query(
      "select permission_word from public.permission_custom_role_items where custom_role_id=$1 and permission_word in ($2,$3)",
      [undoRemoved,approve,undo]);
    assert.deepEqual(undoRemovedWords,[{permission_word:approve}]);
    assert.equal((await client.query("select ended_at is not null as ended from public.permission_custom_roles where id=$1",
      [retained])).rows[0].ended,true);
    app = await startServer(lab.url);
    const cookie = await app.cookieFor(admin);
    const route = `/api/organization/roles/${role}/clubs/${club}/version`;
    const edit = await app.api(cookie, route, { method: "POST", body: {
      requestKey: key(), expectedRevision: 1, reason: "Restore calendar view", add: ["calendar.view"],
    } });
    assert.equal(edit.status, 200, edit.text);
    assert.equal(await versionHas("calendar.view"), true);
    assert.equal(await versionHas(approve), true);
    assert.equal(await versionHas(undo), true);
  } finally {
    try { await app?.stop(); } finally {
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
      await lab.drop();
    }
  }
});
