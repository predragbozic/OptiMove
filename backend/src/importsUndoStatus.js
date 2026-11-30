// Read-only selected-workspace Undo eligibility; it never stamps a command or contacts a provider.
import {createHash} from 'node:crypto';
import {importsUndoAvailable} from './importsUndoPhase.js';
const signature='training_load.imports_club_policy_undo_status(uuid,text,uuid,uuid,text,uuid)';
export async function effectiveUndoStatus(query,req,access,native){
 if(native.basis==='platform_admin')return native;
 const denied={...native,canUndo:false,hasRight:false,basis:null};
 const presence=(await query("select to_regprocedure('public.permission_word_honoured(text)') is not null as evaluator,(to_regprocedure('training_load.imports_club_policy_undo_stage()') is not null or to_regprocedure('training_load.import_undo_scope_phase()') is not null) as staged")).rows[0];
 if(presence?.evaluator!==true)return presence?.evaluator===false&&presence.staged===false?native:denied;
 const word=(await query("select public.permission_word_honoured('import.undo') as active")).rows[0]?.active;
 if(word===false)return native;if(word!==true)return denied;
 try{
  if(!req.sessionToken||!(await importsUndoAvailable(query)))return denied;
  const value=(await query('select training_load.imports_club_policy_undo_status($1,$2,$3,$4,$5,$6) as value',[req.user.id,createHash('sha256').update(req.sessionToken).digest('base64url'),access.clubId,access.teamId,access.workspace?.type,access.workspace?.scopeId])).rows[0]?.value;
  if(!value||typeof value.canUndo!=='boolean'||typeof value.hasRight!=='boolean'||(value.hasRight&&!['platform_admin','team_grant','club_admin','team_coach'].includes(value.basis))||(value.canUndo&&!value.hasRight))return denied;
  return {...native,canUndo:value.canUndo,hasRight:value.hasRight,basis:value.hasRight?value.basis:null};
 }catch{return denied;}
}
