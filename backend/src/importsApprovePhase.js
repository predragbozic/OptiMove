// Explicit database phase; no global permission list is mutated by installation or a request.
export const IMPORTS_POLICY_SIGNATURES=Object.freeze([
 'training_load.imports_club_policy_stage()',
 'training_load.imports_club_policy_read(uuid,text,uuid,uuid,uuid,boolean)',
 'training_load.imports_club_policy_change(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,boolean,text)',
 'training_load.imports_club_policy_receipt(uuid,text,uuid,uuid,uuid,uuid,text,text)',
 'training_load.imports_club_exception_allowed(uuid,uuid,uuid,text)',
]);
export async function readImportsPolicyPhase(client){
 const query=typeof client==='function'?client:client.query.bind(client);
 const schema=(await query("select has_schema_privilege(current_user,'training_load','USAGE') as ready")).rows[0]?.ready;
 if(!schema)return null;
 const installed=(await query('select bool_and(to_regprocedure(s) is not null) as ready from unnest($1::text[]) s',[IMPORTS_POLICY_SIGNATURES])).rows[0]?.ready;
 if(!installed)return null;
 const grants=(await query("select bool_and(has_function_privilege(current_user,to_regprocedure(s),'EXECUTE')) as ready from unnest($1::text[]) s",[IMPORTS_POLICY_SIGNATURES])).rows[0]?.ready;
 if(!grants)return null;
 const value=(await query('select management_ready,approve_active,contract_version from training_load.imports_club_policy_stage()')).rows[0];
 return value?.management_ready===true&&value.contract_version===1?value:null;
}
export async function importsApproveAvailable(client){
 const phase=await readImportsPolicyPhase(client);
 if(!phase?.approve_active)return false;
 const statusSignature='training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)';
 const statusQuery=typeof client==='function'?client:client.query.bind(client);
 const status=(await statusQuery("select to_regprocedure($1) is not null and has_function_privilege(current_user,to_regprocedure($1),'EXECUTE') as ready",[statusSignature])).rows[0]?.ready;
 if(!status)return false;
 const query=typeof client==='function'?client:client.query.bind(client);
 return (await query("select public.permission_word_honoured('import.approve') as honoured")).rows[0]?.honoured===true;
}
