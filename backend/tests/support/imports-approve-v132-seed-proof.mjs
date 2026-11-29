import assert from "node:assert/strict";
import { asActor, fixtures, ROLE_IDS } from "./permission-roles-world.mjs";

export async function seedApproveRoleLayers(lab, org) {
  const {client}=lab;
  const fixture=fixtures(client);
  const actors=[];
  for(const label of ["Native version-backed custom","Stale native custom","Assigned custom plus native Team holding"]){
    const user=await fixture.user(label);
    await fixture.grantTeam(user,org.team);
    actors.push(user);
  }
  const {version,customs}=await asActor(lab.url,org.platform,async k=>{
    await k.query("select public.lock_club_ceiling($1::uuid[],'exclusive')",[[org.club]]);
    const {rows:[{id:version}]}=await k.query(`
      insert into public.permission_club_role_versions(club_id,system_role_id,based_on_revision,answered_revision,created_by_user_id)
      select $1,id,revision,revision,$3 from public.permission_roles where id=$2 returning id
    `,[org.club,ROLE_IDS.team_coach,org.platform]);
    await k.query("insert into public.permission_club_role_version_items select $1,permission_word from public.permission_role_items where role_id=$2",
      [version,ROLE_IDS.team_coach]);
    await k.query(`
      insert into public.permission_club_role_version_changes(version_id,revision_after,kind,performed_by_user_id,basis,reason,items_added)
      values($1,1,'create',$2,'platform_admin','Disposable Team version',
        array(select permission_word from public.permission_club_role_version_items where version_id=$1))
    `,[version,org.platform]);

    const customs=[];
    for(const user of actors){
      const {rows:[{id}]}=await k.query(`
        insert into public.permission_custom_roles
         (user_id,base_role_id,scope_type,scope_id,club_id,holding_row_table,holding_row_id,holding_row_version,
          frozen_from,frozen_from_revision,frozen_from_version_id,created_by_user_id)
        select $1,$2,'team',$3,$4,'user_team_roles',h.id,h.updated_at,'club_version',v.revision,v.id,$5
        from public.user_team_roles h join public.permission_club_role_versions v on v.id=$6
        where h.user_id=$1 and h.team_id=$3 returning id
      `,[user,ROLE_IDS.team_coach,org.team,org.club,org.platform,version]);
      await k.query("insert into public.permission_custom_role_items select $1,permission_word from public.permission_club_role_version_items where version_id=$2",
        [id,version]);
      await k.query(`
        insert into public.permission_custom_role_changes(custom_role_id,revision_after,kind,performed_by_user_id,basis,reason,items_added)
        values($1,1,'create',$2,'platform_admin','Disposable Team custom',
          array(select permission_word from public.permission_custom_role_items where custom_role_id=$1))
      `,[id,org.platform]);
      customs.push(id);
    }
    return {version,customs};
  });

  // Reproduce older damaged bindings without weakening any production guard.
  // A normal native stamp change ends its custom, and current APIs reject
  // assigning a built-in role, so these prior-state mutations are disposable only.
  await client.query("begin");
  try {
    await client.query("set local session_replication_role=replica");
    await client.query("update public.user_team_roles set updated_at=updated_at-interval '1 second' where user_id=$1 and team_id=$2",
      [actors[1],org.team]);
    const {rows:[{id:assignment}]}=await client.query(`
      insert into public.user_role_assignments(user_id,role_id,scope_type,scope_id,granted_by_user_id,grant_basis,grant_reason)
      values($1,$2,'team',$3,$4,'platform_admin','Disposable legacy assigned basic role') returning id
    `,[actors[2],ROLE_IDS.team_coach,org.team,org.platform]);
    await client.query(`
      update public.permission_custom_roles
       set holding_assignment_id=$2,holding_row_table=null,holding_row_id=null,holding_row_version=null
      where id=$1
    `,[customs[2],assignment]);
    await client.query("commit");
  } catch(error) {
    await client.query("rollback");
    throw error;
  }
  const {rows:[facts]}=await client.query(`
    select count(*)::int as raw_native_matches,
      count(*) filter(where exists(select from public.permission_user_holdings(c.user_id) canonical
        where canonical.assignment_id is null and canonical.custom_role_id=c.id))::int as exact_native_matches
    from public.permission_custom_roles c join public.user_team_roles h on h.user_id=c.user_id
      and h.team_id=c.scope_id and h.is_active and h.role='team_coach'
    where c.id=any($1::uuid[]) and c.ended_at is null
  `,[customs]);
  assert.deepEqual(facts,{raw_native_matches:3,exact_native_matches:1});
  return {version,customs};
}

export async function assertApproveRoleLayerSeed(client,{version,customs:[valid]}) {
  const {rows}=await client.query("select layer,id from training_load.import_approve_v132_seed order by layer");
  assert.deepEqual(rows,[{layer:"custom",id:valid},{layer:"role",id:ROLE_IDS.team_coach},{layer:"version",id:version}]);
}
