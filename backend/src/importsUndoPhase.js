const signatures=Object.freeze([
 'training_load.imports_club_policy_undo_stage()',
 'training_load.imports_club_policy_undo_read(uuid,text,uuid,uuid,uuid,boolean)',
 'training_load.imports_club_policy_undo_change(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,boolean,text)',
 'training_load.imports_club_policy_undo_receipt(uuid,text,uuid,uuid,uuid,uuid,text,text)',
]);
const runOf=client=>typeof client==='function'?client:client.query.bind(client);
export async function readImportsUndoPolicyPhase(client){
 const query=runOf(client);
 const schema=(await query("select has_schema_privilege(current_user,'training_load','USAGE') as ready")).rows[0]?.ready;if(schema!==true)return null;
 const ready=(await query("select bool_and(to_regprocedure(s) is not null and has_function_privilege(current_user,to_regprocedure(s),'EXECUTE')) as ready from unnest($1::text[]) s",[signatures])).rows[0]?.ready;if(ready!==true)return null;
 const phase=(await query('select management_ready,undo_active,contract_version from training_load.imports_club_policy_undo_stage()')).rows[0];
 return phase?.management_ready===true&&phase.contract_version===1?phase:null;
}
export async function importsUndoAvailable(client){
 const phase=await readImportsUndoPolicyPhase(client);if(phase?.undo_active!==true)return false;
 const query=runOf(client),status='training_load.imports_club_policy_undo_status(uuid,text,uuid,uuid,text,uuid)';
 const ready=(await query("select bool_and(to_regprocedure(s) is not null and has_function_privilege(current_user,to_regprocedure(s),'EXECUTE')) as ready from unnest($1::text[]) s",[[status,'training_load.import_undo_scope_phase()']])).rows[0]?.ready;if(ready!==true)return false;
 const command=(await query('select contract_version,active from training_load.import_undo_scope_phase()')).rows[0];
 return command?.contract_version===1&&command.active===true&&(await query("select public.permission_word_honoured('import.undo') as active")).rows[0]?.active===true;
}
