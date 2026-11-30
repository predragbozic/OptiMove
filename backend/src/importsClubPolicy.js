// Independently staged Imports operation policy API. A mounted route is inert until the database's explicit stage and effective grants allow it.
import {createHash} from 'node:crypto';
import {Router} from 'express';
import {can,GLOBAL_SCOPE} from './permissions.js';
import {rolesInternals} from './permissionRolesService.js';
import {readImportsPolicyPhase} from './importsApprovePhase.js';
import {readImportsUndoPolicyPhase,importsUndoAvailable} from './importsUndoPhase.js';
const {withinBound,guardClient,commitCertainlyRefused,isUuid,CLUB_ADMIN_ROLE_ID}=rolesInternals;
class PolicyRefusal extends Error { constructor(status,code){super(code);this.status=status;this.code=code;} }
class UnconfirmedCommit extends Error {}
const missing=()=>new PolicyRefusal(404,'notFound');
const hashSession=ctx=>createHash('sha256').update(ctx.sessionToken).digest('base64url');
const targetOf=target=>({userId:target.userId.toLowerCase(),clubId:target.clubId.toLowerCase(),holdingId:target.holdingId.toLowerCase()});
export function createImportsClubPolicy({pool,enabled=false}={}){
 function admitted(ctx,target){return enabled===true && ctx && isUuid(ctx.userId) && typeof ctx.sessionToken==='string' && ctx.sessionToken.length>0
  && ctx.authz && can(ctx.authz,'platform.admin',GLOBAL_SCOPE) && target && isUuid(target.userId) && isUuid(target.clubId) && isUuid(target.holdingId)
  && ctx.userId.toLowerCase()!==target.userId.toLowerCase();}
 function gate(ctx,target){if(!admitted(ctx,target))throw missing();}
  async function transaction(fn, { write = false, budgetMs = 10000 } = {}) {
    const deadline = performance.now() + budgetMs;
    const checkout = Promise.resolve().then(() => pool.connect());
    let client;
    try {
      client = await withinBound(checkout, budgetMs);
    } catch {
      // A checkout can succeed after its caller lost its budget.
      checkout.then(late => late.release(), () => {}).catch(() => {});
      throw new PolicyRefusal(409, 'try_again');
    }
    const release = guardClient(client);
    let begun = false, uncertain = false, broken = false, commitDispatched = false;
    const send = async (sql,values) => {
      const remaining = Math.floor(deadline - performance.now());
      if(remaining<1)throw new PolicyRefusal(409,'try_again');
      try {
        const pending = client.query(sql, values);
        if (sql === 'commit') commitDispatched = true;
        return await withinBound(pending, remaining);
      }
      catch(error){if(/^no answer within /.test(error.message))broken=true;throw error;}
    };
    const query = async (sql, values) => {
      const remaining = Math.floor(deadline - performance.now());
      if (remaining < 1) throw new PolicyRefusal(409, 'try_again');
      await send(`set local statement_timeout='${remaining}ms'`);
      await send(`set local lock_timeout='${Math.min(remaining, 2000)}ms'`);
      return send(sql, values);
    };
    try {
      await send('begin'); begun = true;
      await send("set local idle_in_transaction_session_timeout='12000ms'");
      const result = await fn(query);
      if (!write || result.readOnly) {
        await send('rollback'); begun = false;
        return write ? result.value : result;
      }
      // Deferred guard refusal is definite and is rolled back, never outcome_unknown.
      await query('set constraints all immediate');
      await result.checkSession();
      try {
        await send('commit'); begun = false;
      } catch (error) {
        if (!commitDispatched || commitCertainlyRefused(error)) throw error;
        uncertain = true;
        throw new UnconfirmedCommit();
      }
      return result.value;
    } catch (error) {
      if (begun && !uncertain && !broken) await withinBound(client.query('rollback'),1000).catch(() => { broken = true; });
      if (error instanceof PolicyRefusal || error instanceof UnconfirmedCommit) throw error;
      if(error.code==='22000'&&error.message==='imports_club_policy:stale_holding')throw new PolicyRefusal(409,'stale_holding');
      if(error.code==='22000'&&error.message==='imports_club_policy:request_key_reused')throw new PolicyRefusal(409,'request_key_reused');
      if(error.code==='22023')throw new PolicyRefusal(400,'invalid_request');
      if (error.code === '40001') throw new PolicyRefusal(409, 'stale_revision');
      if (['55P03','57014','40P01'].includes(error.code) || broken) throw new PolicyRefusal(409, 'try_again');
      if (error.code === '23514') throw new PolicyRefusal(409,'constraint_failed');
      if (error.code === '42501') throw missing();
      throw error;
    } finally { release(uncertain || broken); }
  }

 const stage=readImportsPolicyPhase;
 const checkedRead=async(query,ctx,target,write=false,phase=null)=>{
  const helper=phase?.undoPhase?'imports_club_policy_undo_read':'imports_club_policy_read';
  const result=(await query('select training_load.'+helper+'($1,$2,$3,$4,$5,$6) as value',
   [ctx.userId,hashSession(ctx),target.clubId,target.userId,target.holdingId,write])).rows[0]?.value;
  if(!result || result.holdingId!==target.holdingId)throw missing();
  return result;
 };
 function projection(value,phase){
  if(phase.undoPhase&&typeof value.undoAllowed!=='boolean')throw new Error('Invalid Undo policy projection');
  if(typeof value.holdingVersion!=='string'||!Number.isSafeInteger(value.revision)||typeof value.approveAllowed!=='boolean')throw new Error('Invalid policy projection');
  return {canManage:true,holdingId:value.holdingId,holdingVersion:value.holdingVersion,revision:value.revision,
   approveAllowed:value.approveAllowed,availableOperations:phase.undoPhase?[...(phase.approveManageable?['approve']:[]),'undo']:['approve'],effectiveImportsClosed:value.effectiveImportsClosed===true,enforcementActive:phase.approve_active===true,
   ...(phase.undoPhase?{undoAllowed:value.undoAllowed,undoEnforcementActive:phase.undoPhase.enforcement_ready===true}:{} )};
 }
 async function managementStage(query){
  const approve=await stage(query),undoPhase=await readImportsUndoPolicyPhase(query);
  return undoPhase?{...(approve??{approve_active:false}),approveManageable:Boolean(approve),undoPhase:{...undoPhase,enforcement_ready:await importsUndoAvailable(query)}}:approve;
 }
 async function requireStage(query,undo=false){
  const phase=undo?await managementStage(query):await stage(query);
  if(!phase)throw missing();return phase;
 }
 async function read(ctx,targetRaw){
  gate(ctx,targetRaw);const target=targetOf(targetRaw);
  return transaction(async query=>{
   const phase=await managementStage(query);if(!phase)throw missing();const value=await checkedRead(query,ctx,target,false,phase);
   // The SQL proof rechecks the live session at wall clock after all waits and before returning protected data.
   await checkedRead(query,ctx,target,false,phase);
   return projection(value,phase);
  });
 }
 async function change(ctx,targetRaw,body){
  gate(ctx,targetRaw);const target=targetOf(targetRaw);const key=body?.requestKey;const undo=body?.operation==='undo';const operation=undo?'undo':'approve';let hash;
  try{return await transaction(async query=>{
   const phase=await requireStage(query,undo);
   if(isUuid(key))await query("select pg_advisory_xact_lock(hashtextextended('imports_club_policy:' || $1,0))",[ctx.userId.toLowerCase()+':'+key.toLowerCase()]);
   // Current SQL standing precedes body diagnostics, including a malformed request key.
   await checkedRead(query,ctx,target,true,phase);
   if(!isUuid(key)||body.operation!==operation||(undo&&!phase.undoPhase)||typeof body.allowed!=='boolean'||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0
    ||typeof body.expectedHoldingVersion!=='string'||!body.expectedHoldingVersion.length||body.expectedHoldingVersion.length>100
    ||typeof body.reason!=='string'||!body.reason.trim()||body.reason.trim().length>1000)throw new PolicyRefusal(400,'invalid_request');
   hash=createHash('sha256').update(JSON.stringify({...target,expectedHoldingVersion:body.expectedHoldingVersion,expectedRevision:body.expectedRevision,
    operation,allowed:body.allowed,reason:body.reason.trim()})).digest('hex');
   const value=(await query('select training_load.'+(undo?'imports_club_policy_undo_change':'imports_club_policy_change')+'($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value',
    [ctx.userId,hashSession(ctx),target.clubId,target.userId,target.holdingId,key,hash,body.expectedHoldingVersion,body.expectedRevision,body.allowed,body.reason.trim()])).rows[0]?.value;
   if(!value)throw new Error('Missing policy change result');
   const result={...projection(value,phase),replayed:value.replayed===true};
   // Saved replay is read-only and never dispatches COMMIT. Fresh writes are re-proved after deferred guards.
   return value.replayed===true ? {readOnly:true,value:result} : {value:result,checkSession:()=>checkedRead(query,ctx,target,true,phase)};
  },{write:true});}catch(error){
   if(!(error instanceof UnconfirmedCommit))throw error;
   try{
    const saved=await transaction(async query=>{
     const phase=await requireStage(query,undo);
     const value=(await query('select training_load.'+(undo?'imports_club_policy_undo_receipt':'imports_club_policy_receipt')+'($1,$2,$3,$4,$5,$6,$7,$8) as value',
      [ctx.userId,hashSession(ctx),target.clubId,target.userId,target.holdingId,key,hash,body.expectedHoldingVersion])).rows[0]?.value;
     if(!value)return null;await checkedRead(query,ctx,target,false,phase);
     return {...projection(value,phase),replayed:false,verified_after_commit_error:true};
    },{budgetMs:2500});
    if(saved)return saved;
   }catch{/* A failed proof must never expose a saved receipt or be misreported as a failed write. */}
   throw new PolicyRefusal(503,'outcome_unknown');
  }
 }
 async function decoratePerson(ctx,person){
  if(enabled!==true||!person||!ctx?.authz||!can(ctx.authz,'platform.admin',GLOBAL_SCOPE)||!ctx.sessionToken
   ||ctx.userId.toLowerCase()===person.userId?.toLowerCase())return person;
  const candidates=(person.holdings||[]).filter(h=>h.source==='basic'&&h.scopeType==='club'&&h.scopeId===person.clubId&&h.roleId===CLUB_ADMIN_ROLE_ID);
  if(candidates.length!==1)return person;
  return transaction(async query=>{
   const phase=await managementStage(query);if(!phase)return person;
   const native=(await query("select id from public.user_club_roles where user_id=$1 and club_id=$2 and role='club_admin' and is_active",[person.userId,person.clubId])).rows;
   if(native.length!==1)return person;
   const target={userId:person.userId,clubId:person.clubId,holdingId:native[0].id};gate(ctx,target);
   const value=await checkedRead(query,ctx,target,false,phase);await checkedRead(query,ctx,target,false,phase);
   return {...person,holdings:person.holdings.map(h=>h===candidates[0]?{...h,importsClubException:projection(value,phase)}:h)};
  });
 }
 const router=Router();router.use((req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
 const path='/users/:userId/clubs/:clubId/native-holdings/:holdingId/import-operations';
 for(const [method,fn] of [['get',read],['post',change]])router[method](path,async(req,res)=>{
  try{res.json(await fn({userId:req.user?.id,authz:req.authz,sessionToken:req.sessionToken},req.params,req.body));}
  catch(error){if(error instanceof PolicyRefusal){if(error.code==='try_again')res.setHeader('Retry-After','5');return res.status(error.status).json({error:error.code});}
   console.error('[roles-import-policy] '+String(error.code||error.name||'error'));return res.status(500).json({error:'internal_error'});}
 });
 return {router,read,change,decoratePerson};
}
