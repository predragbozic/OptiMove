// Informational Approve status only. It neither authorizes a command nor creates a witness or provider request.
import {createHash} from 'node:crypto';
import {importsApproveAvailable} from './importsApprovePhase.js';
const signature='training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)';
export async function effectiveApprovalStatus(query,req,access,native){
 // The native read just proved the live global Platform basis; preserve that independent lane during a pause.
 if(native.basis==='platform_admin')return native;
 const denied={...native,canApprove:false,hasRight:false,basis:null};
 const presence=(await query(`
  select to_regprocedure('public.permission_word_honoured(text)') is not null as evaluator,
         (to_regprocedure('training_load.imports_club_policy_stage()') is not null
          or to_regprocedure($1) is not null
          or to_regclass('training_load.imports_approve_phase_v131') is not null) as staged
 `,[signature])).rows[0];
 if(presence?.evaluator!==true)return presence?.evaluator===false&&presence.staged===false?native:denied;
 const active=(await query("select public.permission_word_honoured('import.approve') as active")).rows[0]?.active;
 if(active===false)return native;
 if(active!==true)return denied;
 try{
  if(!req.sessionToken||!(await importsApproveAvailable(query)))return denied;
  const allowed=(await query("select to_regprocedure($1) is not null and has_function_privilege(current_user,to_regprocedure($1),'EXECUTE') as allowed",[signature])).rows[0]?.allowed;
  if(!allowed)return denied;
  const value=(await query('select training_load.imports_club_policy_approval_status($1,$2,$3,$4,$5,$6) as value',[
   req.user.id,createHash('sha256').update(req.sessionToken).digest('base64url'),access.clubId,access.teamId,access.workspace?.type,access.workspace?.scopeId,
  ])).rows[0]?.value;
  if(!value||typeof value.canApprove!=='boolean'||typeof value.hasRight!=='boolean'
   ||(value.hasRight&&!['platform_admin','team_grant','club_admin','team_coach'].includes(value.basis))
   ||(value.canApprove&&!value.hasRight))return denied;
  return {...native,canApprove:value.canApprove&&native.switchOn,hasRight:value.hasRight,basis:value.hasRight?value.basis:null};
 }catch{return denied;}
}
