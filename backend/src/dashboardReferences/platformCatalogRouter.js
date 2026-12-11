import { Router } from 'express';
import { referenceWriterStillHolds } from './access.js';
import { referenceUuid, validReferenceWrite, REFERENCE_LIMITS } from './contract.js';
import { nativeSystemReferenceInstalled, nativeSystemReferenceDetail, systemReferenceOptions, providerKey, validateSystemDraft, cloneSystemDistanceHistoryDraft, copyPublishedReferenceDraft } from './systemCatalog.js';

const legacyEmptyTemplateId = 'e2b0b01f-0b09-4c8c-bb8f-7db0d28c2a3c';

export function platformReferenceRouter({boundedRead,hashOf,handle,missing,invalid}) {
  const router=Router();
  router.use(async (req,res,next)=>{
    try {
      if(!await boundedRead(client=>nativeSystemReferenceInstalled(client.query.bind(client)))) return missing(res);
      return next();
    } catch(error) { return next(error); }
  });
  router.get('/',handle(async(req,res)=>{
    const {rows:tables}=await boundedRead(client=>client.query(
      'select id,name,source_system,revision,archived,published_template_id published_version_id from training_load.system_reference_catalog order by archived,lower(name),id limit 200',
    ));
    return res.json({tables,canCreate:true});
  }));
  router.get('/options',handle(async(req,res)=>res.json(await boundedRead(client=>systemReferenceOptions(client.query.bind(client))))));
  router.get('/system-templates',handle(async(req,res)=>{
    const {rows:withdrawable}=await boundedRead(client=>client.query(
      `select s.id,s.name from training_load.dashboard_reference_system_templates s
       where s.id=$1 and s.source_version_id is not null and s.withdrawn_at is null
         and coalesce(s.structure->'cells','[]'::jsonb)='[]'::jsonb
         and coalesce(s.structure->'fixedThresholds','{}'::jsonb)='{}'::jsonb
         and not exists(select 1 from training_load.dashboard_widgets w where w.display_config->'systemReferenceOffer'->>'id'=s.id::text)
       order by s.name,s.id`,[legacyEmptyTemplateId],
    ));
    return res.json({templates:[],withdrawable});
  }));
  const detail=handle(async(req,res)=>{
    if(!referenceUuid(req.params.id)||req.params.versionId&&!referenceUuid(req.params.versionId)) return missing(res);
    const result=await boundedRead(client=>nativeSystemReferenceDetail(client.query.bind(client),req.params.id,req.params.versionId));
    return result ? res.json(result) : missing(res);
  });
  router.get('/:id',detail);
  router.get('/:id/versions/:versionId',detail);
  const write=action=>handle(async(req,res)=>{
    const create=action==='create',withdraw=action==='withdrawEmpty',body=req.body;
    if(!create && (!referenceUuid(req.params.id) || (withdraw && req.params.id.toLowerCase()!==legacyEmptyTemplateId))) return missing(res);
    const shape=create && body ? {requestId:body.requestId,name:body.name} : body;
    if(withdraw ? (!body || Object.keys(body).length!==1 || !referenceUuid(body.requestId))
      : (!validReferenceWrite(action,shape) || Buffer.byteLength(JSON.stringify(body))>REFERENCE_LIMITS.bytes ||
        create && (body.historyVariant!==undefined&&(body.historyVariant!==true||!body.seedVersionId)||!providerKey(body.sourceSystem) || body.seedVersionId!==undefined&&!referenceUuid(body.seedVersionId) || Object.keys(body).some(key=>!['requestId','name','sourceSystem','seedVersionId','historyVariant'].includes(key))))) return invalid(res);
    const ctx=req.referenceContext;
    const hash=hashOf({contract:'system-reference-catalog/v1',action,id:req.params.id??null,body});
    const result=await boundedRead(async client=>{
      if(!await referenceWriterStillHolds(client,req,ctx)) return null;
      const run=client.query.bind(client);
      const {rows:[prior]}=await run('select request_hash,receipt from training_load.system_reference_catalog_requests where actor_id=$1 and request_id=$2',[ctx.userId,body.requestId]);
      if(prior) {
        if(prior.request_hash!==hash) throw Object.assign(new Error('requestIdReused'),{code:'23514'});
        return prior.receipt;
      }
      let payload=create ? {name:body.name.trim(),sourceSystem:body.sourceSystem} : {};
      if(create&&body.seedVersionId){
        payload.draft=body.historyVariant ? await cloneSystemDistanceHistoryDraft(run,body.seedVersionId,body.sourceSystem)
          : await copyPublishedReferenceDraft(run,body.seedVersionId);
        if(!payload.draft)return null;
      }
      if(action==='draft') payload=await validateSystemDraft(run,body.draft);
      if(action==='publish'){
        const {rows:[row]}=await run('select draft,revision,archived from training_load.system_reference_catalog where id=$1',[req.params.id]);
        if(!row) return null;
        if(row.revision!==body.expectedRevision) throw Object.assign(new Error('staleRevision'),{code:'23514'});
        if(row.archived) throw Object.assign(new Error('referenceArchived'),{code:'23514'});
        payload=await validateSystemDraft(run,row.draft,{publishing:true});
      }
      return (await run('select training_load.mutate_system_reference_catalog($1,$2,$3,$4,$5,$6,$7) receipt',
        [ctx.userId,body.requestId,hash,req.params.id??null,body.expectedRevision??null,action,payload])).rows[0].receipt;
    },{locks:true});
    return result ? res.status(create?201:200).json(result) : missing(res);
  });
  router.post('/',write('create'));
  router.patch('/:id/draft',write('draft'));
  router.post('/:id/publish',write('publish'));
  router.post('/:id/archive',write('archive'));
  router.post('/system-templates/:id/withdraw-empty',write('withdrawEmpty'));
  router.use((_req,res)=>missing(res));
  return router;
}
