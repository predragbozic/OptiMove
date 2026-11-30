import {createHash} from 'node:crypto';

const signatures=[
 'training_load.import_undo_scope_phase()',
 'training_load.import_undo_scope_authority(uuid,uuid,uuid,text,uuid,text)',
 'training_load.import_undo_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text)',
 'training_load.import_undo_scope_finish_command()',
 'training_load.import_undo_scope_right(uuid,uuid,uuid)',
 'training_load.import_undo_scope_command(uuid,uuid,uuid,uuid,text,uuid,text,text)',
];
// No table-existence activation: the word, exact executable contract and phase
// must all agree. An unstaged historical schema keeps its native Undo path.
export async function undoScopeForRequest(query,req,access){
 if(access.platformAdmin)return undefined;
 const {rows:[presence]}=await query("select to_regprocedure('public.permission_word_honoured(text)') is not null as evaluator,to_regprocedure($1) is not null as phase",[signatures[0]]);
 if(presence?.evaluator!==true)return presence?.evaluator===false&&presence.phase===false?undefined:null;
 const {rows:[word]}=await query("select public.permission_word_honoured('import.undo') as active");
 if(word?.active===false)return undefined;
 if(word?.active!==true||!presence.phase||!req.sessionToken)return null;
 const {rows:[acl]}=await query("select has_schema_privilege(current_user,'training_load','USAGE') and not exists(select from unnest($1::text[]) s where to_regprocedure(s) is null or not has_function_privilege(current_user,to_regprocedure(s),'EXECUTE')) as ready",[signatures]);
 if(acl?.ready!==true)return null;
 const {rows:[phase]}=await query('select * from training_load.import_undo_scope_phase()');
 if(phase?.contract_version!==1||phase.active!==true)return null;
 const {type,scopeId}=access.workspace??{};
 if(!['club','team'].includes(type)||String(scopeId)!==String(type==='club'?access.clubId:access.teamId))return null;
 return {actor:req.user.id,team:access.teamId,club:access.clubId,scopeType:type,scopeId,sessionHash:createHash('sha256').update(req.sessionToken).digest('base64url')};
}
export async function assertUndoAuthority(query,scope){
 if(!scope)return;
 const run=typeof query==='function'?query:query.query.bind(query);
 const {rows:[right]}=await run('select training_load.import_undo_scope_authority($1,$2,$3,$4,$5,$6) as basis',[scope.actor,scope.team,scope.club,scope.scopeType,scope.scopeId,scope.sessionHash]);
 if(!right?.basis)throw Object.assign(new Error('Scoped Undo unavailable'),{code:'42501'});
}
export async function beginUndoScope(client,scope,candidate){
 if(scope)await client.query('select training_load.import_undo_scope_begin($1,$2,$3,$4,$5,$6,$7)',[scope.actor,scope.team,candidate,scope.club,scope.scopeType,scope.scopeId,scope.sessionHash]);
}
export async function finishUndoScope(client,scope,candidate){
 if(!scope)return;
 await client.query('select training_load.import_undo_scope_right($1,$2,$3)',[scope.actor,scope.team,candidate]);
 await client.query('select training_load.import_undo_scope_finish_command()');
}
export async function readWithUndoAuthority(pool,scope,read){
 if(!scope)return read(pool);
 const client=await pool.connect();let broken=false;
 try{
  await client.query('begin isolation level read committed');
  await client.query("select set_config('lock_timeout','5s',true),set_config('statement_timeout','20s',true),set_config('idle_in_transaction_session_timeout','15s',true)");
  await assertUndoAuthority(client,scope);const result=await read(client);await assertUndoAuthority(client,scope);
  await client.query('rollback');return result;
 }catch(error){await client.query('rollback').catch(()=>{broken=true});throw error;}finally{client.release(broken);}
}
