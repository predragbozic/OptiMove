import assert from "node:assert/strict";
import { installApprovalActivationFixture } from "./support/imports-approve-v132-gitops-fixture.mjs";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { asActor, fixtures, ROLE_IDS } from "./support/permission-roles-world.mjs";

test("database permits unchanged native Team Approve retention without allowing Club actors to change it", async()=>{
  const lab=await createPagesDatabase({through:"202701021000",label:"approve_retained_role"});
  const {client}=lab;
  const role=ROLE_IDS.team_coach, approve="import.approve";
  try {
    await installApprovalActivationFixture(client);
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
    const version=await createVersion(club,"calendar.view");
    const versionHas=async word=>(await client.query(
      "select exists(select from public.permission_club_role_version_items where version_id=$1 and permission_word=$2) as ok",
      [version,word])).rows[0].ok;
    assert.equal(await versionHas(approve),true);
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
    const retained=await createCustom(admin,coach,"dashboards.view","club_admin");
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
    assert.equal((await client.query("select ended_at is not null as ended from public.permission_custom_roles where id=$1",
      [retained])).rows[0].ended,true);
  } finally { await lab.drop(); }
});
