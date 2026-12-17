import { randomUUID } from 'node:crypto';
import { MediaStorageError, bytes, uuid } from './mediaStorage.js';
import { exerciseLibraryScopeSql, hasExerciseAdministration } from './exerciseAccess.js';
import { inspectMedia, DRIVE_IMPORT_MAX_VIDEO_SECONDS } from './mediaInspection.js';
import { isPlatformAdministrator } from './authz.js';
import { clubExerciseWorkspace, isClubExerciseAdmin, lockExerciseWriter, resolveExerciseWriteWorkspace } from './exerciseWriteAccess.js';
import { copyKind, driveFileId, driveFileInUse, withReadOnly } from './driveCopies.js';
const fail=(status,code,retryable=false)=>{const e=new MediaStorageError(status,code);e.retryable=retryable;throw e;};
const sourcePurposes=new Set(['video_frame','automatic_thumbnail']);
const terminal=new Set(['completed','cancelled','failed']);
// A Drive import (migration 202610291100): a platform administrator copies a
// Drive file that exercises or plan items name into the platform account.
const importPurposes={video:'drive_import_video',image:'drive_import_image'};
const importMimeTypes={video:['video/mp4'],image:['image/jpeg','image/png','image/webp']};
const isImport=u=>u?.context?.type==='drive_import';
const dto=u=>({uploadId:u.id,mediaId:u.asset_id,status:u.status==='reserved'?'pending':u.status,expiresAt:u.expires_at,errorCode:u.error_code || null});

export function createMediaUploadService({pool,storage,store,inspect=inspectMedia,driveCopies=null,commitBoundMs=15000}) {
  async function tx(work,{boundedCommit=false}={}) {
    const c=await pool.connect();
    let discard=false;
    try {
      await c.query('begin');await c.query("set local lock_timeout='5s'");await c.query("set local statement_timeout='15s'");
      const r=await work(c);
      if(!boundedCommit){await c.query('commit');return r;}
      let timer;
      try {
        await Promise.race([c.query('commit'),new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(new Error('commit_timeout')),commitBoundMs);
        })]);
      } catch {
        // Never reuse a connection whose COMMIT may still be in flight.
        discard=true;fail(503,'commit_outcome_unknown',true);
      } finally {clearTimeout(timer);}
      return r;
    } catch(e){if(!discard)await c.query('rollback').catch(()=>{});throw e;}
    finally{c.release(discard || undefined);}
  }
  async function audit(c,u,event,errorCode=null) {
    await c.query('insert into media.upload_events(upload_id,performed_by_user_id,event,error_code) values($1,$2,$3,$4)',[u?.id || null,u.uploaded_by_user_id,event,errorCode]);
  }
  async function locked(c,id) {
    const first=(await c.query('select storage_account_id from media.uploads where id=$1',[id])).rows[0];
    if(!first)fail(404,'resource_not_found');
    await c.query('select id from media.storage_accounts where id=$1 for update',[first.storage_account_id]);
    return (await c.query('select * from media.uploads where id=$1 for update',[id])).rows[0];
  }
  async function owned(req,id) {
    const u=(await pool.query('select * from media.uploads where id=$1 and uploaded_by_user_id=$2',[uuid(id),req.user.id])).rows[0];
    if(!u)fail(404,'resource_not_found');return u;
  }
  async function owner(req,context) {
    if(!req.authz?.capabilities?.coachWorkspace)fail(403,'operation_not_allowed');
    if(!context || !['exercise_create','exercise_edit'].includes(context.type))fail(400,'invalid_request');
    const q=(sql,params)=>pool.query(sql,params);
    const club=await clubExerciseWorkspace(req,q,true);
    if(context.type==='exercise_create') {
      if(context.copyExerciseId) {
        const source=await q(`select e.id from library.exercises e where e.id=$2 and (${exerciseLibraryScopeSql}) and e.is_active`,[req.user.id,uuid(context.copyExerciseId)]);
        if(!source.rowCount)fail(404,'resource_not_found');
        return {type:'user',id:req.user.id};
      }
      if(club)return {type:'club',id:club.scopeId,label:club.label,scoped:true};
      if((req.authz.clubRoles || []).some(role=>role.role==='club_admin') &&
        isClubExerciseAdmin(req.authz,await resolveExerciseWriteWorkspace(req,q)))fail(403,'operation_not_allowed');
      return {type:'user',id:req.user.id};
    }
    const id=uuid(context.exerciseId);
    const admin=await hasExerciseAdministration(req.user.id,req.authz,q);
    const e=(await q(`select e.id,e.owner_scope,e.owner_user_id,e.owner_club_id from library.exercises e
      where e.id=$2 and ((${exerciseLibraryScopeSql}) or (e.owner_scope='club' and e.owner_club_id=$3::uuid)) and e.is_active=true`,[req.user.id,id,club?.scopeId ?? null])).rows[0];
    if(!e)fail(404,'resource_not_found');
    if(e.owner_scope==='system') {if(!admin)fail(403,'operation_not_allowed');return {type:'user',id:req.user.id};}
    if(e.owner_scope==='user' && e.owner_user_id && (e.owner_user_id===req.user.id || admin))return {type:'user',id:e.owner_user_id};
    if(e.owner_scope==='club' && club && e.owner_club_id===club.scopeId)return {type:'club',id:club.scopeId,label:club.label,scoped:true};
    if(e.owner_scope==='club' && e.owner_club_id && admin) {
      const club=(await q('select id from public.clubs where id=$1 and is_active=true',[e.owner_club_id])).rows[0];
      if(club)return {type:'club',id:club.id};
    }
    fail(403,'operation_not_allowed');
  }
  async function lockClubUpload(client,req,clubId) {
    const workspace={type:'club',scopeId:clubId};
    const actor=await lockExerciseWriter(client,req,workspace,'exercises.add');
    if(!actor || !isClubExerciseAdmin(actor.authz,workspace))fail(403,'operation_not_allowed');
  }
  async function authorize(req,u) {
    if(isImport(u)) {
      // Re-checked at every step: a revoked administrator cannot complete an import.
      const a=(await pool.query('select owner_platform from media.storage_accounts where id=$1',[u.storage_account_id])).rows[0];
      if(!isPlatformAdministrator(req.authz || {platformRoles:[]}) || !a?.owner_platform)fail(403,'operation_not_allowed');
      return;
    }
    const actual=await owner(req,u.context);
    const a=(await pool.query('select owner_user_id,owner_club_id from media.storage_accounts where id=$1',[u.storage_account_id])).rows[0];
    if(!a || (actual.type==='user'?a.owner_user_id:a.owner_club_id)!==actual.id || (u.context.clubId && !actual.scoped))fail(403,'operation_not_allowed');
  }
  async function rate(req) {
    await tx(async c=>{
      await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['media-rate:'+req.user.id]);
      const counts=(await c.query("select count(*) as daily,count(*) filter(where created_at>now()-interval '1 minute') as minute from media.upload_events where performed_by_user_id=$1 and event='requested' and created_at>now()-interval '1 day'",[req.user.id])).rows[0];
      if(Number(counts.minute)>=20 || Number(counts.daily)>=200)fail(429,'upload_rate_limit');
      await audit(c,{uploaded_by_user_id:req.user.id},'requested');
    });
  }
  async function issue(req,u,event) {
    return tx(async c=>{
      if(u.context.clubId)await lockClubUpload(c,req,u.context.clubId);
      let current=await locked(c,u.id);
      if(event==='renewed') {
        if(current.status!=='reserved' || new Date(current.expires_at)<=new Date() || Date.now()-new Date(current.created_at).getTime()>1200000)fail(409,'upload_expired');
        current=(await c.query("update media.uploads set expires_at=now()+interval '10 minutes',updated_at=now() where id=$1 returning *",[u.id])).rows[0];
      }
      if(current.status!=='reserved')return {...dto(current),...(current.status==='completed'?{media:await media(current,c)}:{})};
      if(new Date(current.expires_at)<=new Date())fail(409,'upload_expired');
      const upload=await store.signPut(current); // Signature generation is local: no R2 I/O in transaction.
      await audit(c,current,event);
      return {...dto(current),upload,reservation:{bytes:current.reserved_bytes,expiresAt:current.expires_at}};
    });
  }
  async function beginCancel(id,errorCode=null) {
    return tx(async c=>{
      const u=await locked(c,id);
      if(u.status==='completed')fail(409,'upload_already_completed');
      if(terminal.has(u.status))return u;
      if(u.status==='cancelling')return u;
      const r=(await c.query("update media.uploads set status='cancelling',verification_token=null,verification_until=null,error_code=$2,updated_at=now() where id=$1 returning *",[id,errorCode])).rows[0];
      await audit(c,r,'cancelling',errorCode);return r;
    });
  }
  async function cleanup(u) {
    if(terminal.has(u.status))return u;
    // No deletion of pending keys: create-only signed writes may still be in
    // flight. A zero-byte tombstone prevents any later commit to the same key.
    await store.tombstone(u.temporary_object_key);
    return storage.releaseAfterCleanup(u.id,{cleanupVerified:true,outcome:u.error_code?'failed':'cancelled'});
  }
  // The outcome of an import completion whose COMMIT answer was lost: the
  // upload row read under its own lock on another connection, so a COMMIT still
  // in flight finishes first. null: not even this could be read.
  async function importOutcome(id) {
    try {return await tx(async c=>(await c.query('select * from media.uploads where id=$1 for update',[id])).rows[0] || null,{boundedCommit:true});}
    catch {return null;}
  }
  async function media(u,connection=pool) {
    const a=(await connection.query('select * from media.assets where id=$1',[u.asset_id])).rows[0];
    return {source:'asset',mediaId:a.id,kind:a.kind,status:a.status,mimeType:a.mime_type,sizeBytes:a.size_bytes,metadata:a.metadata};
  }
  const api={
    async usageForExercise(req,context) {
      const resolved=await owner(req,context);
      const usage=await storage.getUsage([resolved],resolved.type==='club'?req.user.id:null);
      if(resolved.label)usage.accounts[0].owner.name=resolved.label;
      return {...usage,selectedStorageAccountId:usage.accounts[0].storageAccountId};
    },
    async initiate(req,body,key) {
      uuid(key);
      const resolved=await owner(req,body?.context);store.assertConfigured();
      const file=body?.file;
      if(!file || typeof file.name!=='string' || !file.name.trim() || file.name.length>255)fail(400,'invalid_request');
      bytes(file.sizeBytes,{positive:true});
      if(BigInt(file.sizeBytes)>BigInt(Number.MAX_SAFE_INTEGER))fail(413,'file_too_large');
      const context={type:body.context.type,...(body.context.type==='exercise_edit'?{exerciseId:uuid(body.context.exerciseId)}:{}),fileName:file.name};
      if(body.context.type==='exercise_create' && body.context.copyExerciseId)context.copyExerciseId=uuid(body.context.copyExerciseId);
      if(resolved.scoped)context.clubId=resolved.id;
      const accountId=await storage.ensureAccount(resolved);
      if(body.expectedStorageAccountId && uuid(body.expectedStorageAccountId)!==accountId)fail(409,'state_conflict');
      if(sourcePurposes.has(body.purpose)) {
        const sourceId=uuid(body.sourceMediaId);
        const source=(await pool.query("select id from media.assets where id=$1 and storage_account_id=$2 and kind='video' and status='ready'",[sourceId,accountId])).rows[0];
        if(!source)fail(404,'resource_not_found');
        if(typeof body.frameTimeSeconds!=='number' || !Number.isFinite(body.frameTimeSeconds) || body.frameTimeSeconds<0)fail(400,'invalid_request');
        context.sourceMediaId=sourceId;context.frameTimeSeconds=body.frameTimeSeconds;
      }
      await rate(req);
      const reserve=()=>storage.reserveUpload({storageAccountId:accountId,uploadedByUserId:req.user.id,idempotencyKey:key,kind:body.kind,purpose:body.purpose,
        sizeBytes:file.sizeBytes,mimeType:file.mimeType,context,ttlSeconds:600,precheck:resolved.scoped?c=>lockClubUpload(c,req,resolved.id):null});
      let u;
      try {
        u=await reserve();
      } catch(error) {
        if(error.code!=='parallel_upload_limit')throw error;
        // The reservation transaction has rolled back. Never hold its locks during R2 I/O.
        // Recheck under lock and fence the pending object before releasing any bytes.
        const {cleaned}=await api.cleanupExpired(1,accountId);
        if(!cleaned)throw error;
        u=await reserve();
      }
      return issue(req,u,'issued');
    },
    // A Drive import: the file must be one that an exercise or a plan item names
    // in a legacy slot, have no copy yet and no other import in flight. It is
    // charged to the platform account, outside the coach upload rate limit
    // (the platform account's parallel-upload limit bounds it).
    async importInitiate(req,body,key) {
      if(!isPlatformAdministrator(req.authz || {platformRoles:[]}) || !driveCopies)fail(403,'operation_not_allowed');
      uuid(key);store.assertConfigured();
      if(!body || typeof body!=='object')fail(400,'invalid_request');
      const kind=copyKind(body.kind),id=driveFileId(body.driveFileId),file=body.file;
      if(!file || typeof file!=='object' || typeof file.name!=='string' || !file.name.trim() || file.name.length>255)fail(400,'invalid_request');
      bytes(file.sizeBytes,{positive:true});
      if(!importMimeTypes[kind].includes(file.mimeType))fail(415,'unsupported_media');
      if(!await withReadOnly(pool,run=>driveFileInUse(run,kind,id)))fail(404,'resource_not_found');
      const accountId=await storage.ensureAccount({type:'platform'});
      // Checked and reserved in one transaction under the file's own lock: two
      // imports of one file never both reserve. (A replay of the same key is
      // answered before this, by the reservation's idempotency.)
      const precheck=async c=>{
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[`drive-import:${id}:${kind}`]);
        if((await c.query('select 1 from media.drive_copies where drive_file_id=$1 and kind=$2',[id,kind])).rowCount)fail(409,'already_copied');
        if((await c.query("select 1 from media.uploads where purpose=$1 and context->>'driveFileId'=$2 and status in ('reserved','verifying','cancelling')",[importPurposes[kind],id])).rowCount)fail(409,'import_in_progress');
      };
      let u;
      try {
        u=await storage.reserveUpload({storageAccountId:accountId,uploadedByUserId:req.user.id,idempotencyKey:key,kind,purpose:importPurposes[kind],
          sizeBytes:file.sizeBytes,mimeType:file.mimeType,context:{type:'drive_import',driveFileId:id,fileName:file.name},ttlSeconds:600,precheck});
      } catch(e) {
        // The database's own guard (uploads_active_drive_import), should the lock ever be bypassed.
        if(e?.code==='23505')fail(409,'import_in_progress');
        throw e;
      }
      if(!isImport(u))fail(409,'idempotency_conflict');
      return issue(req,u,'issued');
    },
    async status(req,id) {const u=await owned(req,id);if(isImport(u)||u.context.clubId)await authorize(req,u);return {...dto(u),...(u.status==='completed'?{media:await media(u)}:{})};},
    async renew(req,id) {
      const u=await owned(req,id);await authorize(req,u);store.assertConfigured();if(!isImport(u))await rate(req);
      return issue(req,u,'renewed');
    },
    async complete(req,id) {
      const initial=await owned(req,id);await authorize(req,initial);store.assertConfigured();
      if(initial.status==='completed')return {httpStatus:200,body:{...dto(initial),media:await media(initial)}};
      if(terminal.has(initial.status) || initial.status==='cancelling')fail(409,'state_conflict');
      const token=randomUUID();
      let u;
      try {u=await tx(async c=>{
        const current=await locked(c,initial.id);
        if(current.status==='completed')return current;
        // An abandoned verifier cannot leave retries returning 202 forever.
        // A live lease is never stolen; an expired lease gets a new fenced token.
        if(current.status==='verifying' && new Date(current.verification_until)>new Date())return null;
        if(!['reserved','verifying'].includes(current.status))fail(409,'state_conflict');
        if(new Date(current.expires_at)<=new Date()) {
          const expired=(await c.query("update media.uploads set status='cancelling',verification_token=null,verification_until=null,error_code='upload_expired',updated_at=now() where id=$1 returning *",[current.id])).rows[0];
          await audit(c,expired,'cancelling','upload_expired');return expired;
        }
        const r=(await c.query("update media.uploads set status='verifying',verification_token=$2,verification_until=now()+interval '2 minutes',updated_at=now() where id=$1 returning *",[current.id,token])).rows[0];
        await audit(c,r,'verifying');return r;
      },{boundedCommit:true});}
      catch(e) {
        if(e?.code!=='commit_outcome_unknown')throw e;
        const found=await importOutcome(initial.id);
        if(found?.status==='completed')return {httpStatus:200,body:{...dto(found),media:await media(found),verifiedAfterCommitError:true}};
        if(found?.status!=='verifying' || found.verification_token!==token || new Date(found.verification_until)<=new Date())
          fail(503,'verification_outcome_unknown',true);
        // This invocation still owns the durable claim. Recheck authorization
        // before R2 inspection, just as we do again before committing the asset.
        await authorize(req,found);u=found;
      }
      if(!u)return {httpStatus:202,body:{...dto(initial),status:'verifying'}};
      if(u.status==='completed')return {httpStatus:200,body:{...dto(u),media:await media(u)}};
      if(u.status==='cancelling') {await cleanup(u);fail(409,'upload_expired');}
      try {
        const head=await store.head(u.temporary_object_key);
        if(!head)fail(409,'upload_not_present',true);
        if(head.tombstone || !head.etag || head.sizeBytes!==u.expected_size_bytes || head.mimeType!==u.expected_mime_type)fail(422,'media_verification_failed');
        const videoOptions = isImport(u) ? { maxVideoSeconds: DRIVE_IMPORT_MAX_VIDEO_SECONDS }
          : u.purpose === 'exercise_video' ? { maxVideoSeconds: await storage.getExerciseVideoSeconds() } : {};
        const metadata=await inspect(store,u,head,videoOptions);
        if(isImport(u))metadata.origin='drive_import';
        else if(u.expected_mime_type.startsWith('image/'))Object.assign(metadata,{origin:u.purpose==='exercise_image'?'manual':u.purpose==='video_frame'?'frame':'automatic',
          ...(u.context.sourceMediaId?{sourceVideoMediaId:u.context.sourceMediaId,frameTimeSeconds:u.context.frameTimeSeconds}:{})});
        await authorize(req,u);
        let completed;
        try {
          completed=await storage.commitVerifiedUpload(u.id,{sizeBytes:head.sizeBytes,mimeType:head.mimeType,metadata,verificationToken:token,objectKey:u.temporary_object_key},
            isImport(u)?{beforeCommit:c=>c.query('select media.l1_lock_drive_import($1,$2)',[u.context.driveFileId,u.purpose==='drive_import_video'?'video':'image']),onCommit:(c,current)=>driveCopies.insertCopy(c,current,req.user.id),commitBoundMs}:u.context.clubId?{beforeCommit:c=>lockClubUpload(c,req,u.context.clubId)}:{});
        } catch(e) {
          if(!(isImport(u) && e?.code==='commit_outcome_unknown'))throw e;
          // Never "not written" by guess: written -> 200, still verifying -> not
          // written (retryable, the claim is returned below), unreadable -> unknown.
          const found=await importOutcome(u.id);
          if(found?.status==='completed')return {httpStatus:200,body:{...dto(found),media:await media(found),verifiedAfterCommitError:true}};
          if(found?.status==='verifying')fail(503,'media_storage_unavailable',true);
          fail(503,'import_outcome_unknown',true);
        }
        return {httpStatus:200,body:{...dto(completed),media:await media(completed)}};
      } catch(e) {
        // A refused file, or a copy of this Drive file that landed first: the upload ends now, its reservation and slot are freed.
        if(e instanceof MediaStorageError && ([415,422].includes(e.status) || e.code==='already_copied')) {await cleanup(await beginCancel(u.id,e.code));throw e;}
        // Missing object / transient provider failure can be retried. A cancelled
        // or stolen verification claim cannot return the session to pending.
        await tx(async c=>{const current=await locked(c,u.id);if(current.status==='verifying' && current.verification_token===token)
          await c.query("update media.uploads set status='reserved',verification_token=null,verification_until=null,updated_at=now() where id=$1",[u.id]);});
        throw e;
      }
    },
    async cancel(req,id) {const u=await owned(req,id);if(isImport(u))await authorize(req,u);const cancelled=await cleanup(await beginCancel(u.id));return {httpStatus:200,body:dto(cancelled)};},
    async cleanupExpired(limit=20,accountId=null) {
      store.assertConfigured();
      if(!Number.isInteger(limit) || limit<1 || limit>100)fail(400,'invalid_request');
      const rows=(await pool.query(`select id from media.uploads where
        ($2::uuid is null or storage_account_id=$2) and
        ((status='reserved' and expires_at<=now()) or
         (status='verifying' and verification_until<=now()) or status='cancelling')
        order by updated_at limit $1`,[limit,accountId])).rows;
      let cleaned=0,failed=0;
      for(const row of rows) {
        try {
          const u=await tx(async c=>{
            const current=await locked(c,row.id);
            if(terminal.has(current.status))return null;
            if(current.status==='reserved' && new Date(current.expires_at)>new Date())return null;
            if(current.status==='verifying' && new Date(current.verification_until)>new Date())return null;
            const r=(await c.query("update media.uploads set status='cancelling',verification_token=null,verification_until=null,error_code=coalesce(error_code,'upload_expired'),updated_at=now() where id=$1 returning *",[row.id])).rows[0];
            await audit(c,r,'cancelling',r.error_code);return r;
          });
          if(u){await cleanup(u);cleaned++;}
        } catch {failed++;}
      }
      return {cleaned,failed};
    },
  };
  return api;
}
