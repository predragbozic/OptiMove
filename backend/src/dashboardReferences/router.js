import { platformReferenceRouter } from './platformCatalogRouter.js';
import { nativeSystemReferenceInstalled, configuredReferenceProvider, providerLabel } from './systemCatalog.js';
import { randomUUID } from "node:crypto";
import {DEFAULT_REFERENCE_NAMES,hiddenReferenceNameKey,referenceNameInUse} from '../../../frontend/fixed-reference-zones.js';
import { listSessionTypes } from '../sessionTypeService.js';
import { markDashboardManageWrite } from "../dashboardManageAccess.js";
import { recordVariableManageUse } from "../variableManageFirstUse.js";
import { getVariable, readableActiveVariableLabels } from "../canonicalVariableAdminService.js";
import { Router } from "express";
import { adminWriteKit } from "../sourceMetricMappingService.js";
import { resolveReferenceContext, referenceCanWrite, referenceWriterStillHolds } from "./access.js";
import { referenceUuid, validReferenceWrite, REFERENCE_LIMITS } from "./contract.js";
import { referenceDistributionInstalled, referenceTableVisible, teamReferenceVersion } from "./distribution.js";
import { validFixedReferencePolicy } from './fixedThresholds.js';
const { boundedRead, hashOf } = adminWriteKit;
const missing = res => res.status(404).json({ error: "notFound" });
const invalid = res => res.status(400).json({ error: "invalidRequest", message: "Check the reference values and try again." });
const refusalMessages = Object.freeze({
  referenceTemplateNotPortable: "Use system metrics and positions before publishing a system template.",
  referenceMetricMismatch: "The club is missing a compatible variable for this template.",
  referenceVersionNotPublished: "Publish the version before assigning it to a team.",
  staleRevision: "This table changed. Reopen it before saving.", requestIdReused: "This request cannot be repeated. Reopen the table.",
  referenceEmpty: "Add a reference value before publishing.", referenceArchived: "This table is archived. Choose another table.",
  referenceSourceUnavailable: "Choose a supported GPS system.",
  referenceDraftNeedsRefresh: "Reload OptiMove before editing a table with saved targets.",
});
export function createReferenceRouter({ enabled = () => process.env.DASHBOARD_REFERENCES_ENABLED === "true" } = {}) {
  const router = Router();
  router.use(async (req,res,next) => {
    res.set("Cache-Control","no-store");
    try {
      if (!enabled()) return missing(res);
      const ctx = await resolveReferenceContext(req,{allowPlatform:true});
      const canWrite = ctx && await boundedRead(client => referenceCanWrite(client.query.bind(client), ctx));
      if (!ctx || req.method !== "GET" && !canWrite) return missing(res);
      req.referenceContext = ctx;
      req.referenceTableCanWrite = canWrite;
      return next();
    } catch (error) { return next(error); }
  });
  const handle = fn => async (req,res,next) => {
    try { return await fn(req,res); } catch (error) {
      if (error.code === "42501") return missing(res);
      if (Object.hasOwn(refusalMessages,error.message)) return res.status(409).json({error:error.message,message:refusalMessages[error.message]});
      if (["23514","23505","23503","22P02","22003"].includes(error.code)) return invalid(res);
      return next(error);
    }
  };
  const platform=platformReferenceRouter({boundedRead,hashOf,handle,missing,invalid});
  router.use((req,res,next)=>req.referenceContext.workspace.type==="platform"?platform(req,res,next):next());
  router.get("/",handle(async(req,res)=>{
    const result=await boundedRead(client=>client.query("select t.id,t.name,t.revision,t.archived,t.published_version_id from training_load.dashboard_reference_tables t where club_id=$1 and to_jsonb(t)->>'owner_team_id' is null and ($2::boolean or published_version_id is not null) order by lower(name),id limit 100",[req.referenceContext.owner.clubId,req.referenceTableCanWrite]));
    const { workspace } = req.referenceContext;
    let tables = result.rows;
    if (workspace.type === "team") tables = await boundedRead(async client => {
      const query = client.query.bind(client);
      if (!await referenceDistributionInstalled(query)) return tables;
      return (await query(
        `with catalog as (select t.id,t.name,t.revision,t.archived,
           t.owner_team_id,coalesce(a.version_id,t.published_version_id) as published_version_id,
           row_number() over(partition by t.owner_team_id,t.archived order by lower(t.name),t.id) as slot
         from training_load.dashboard_reference_tables t
         left join training_load.dashboard_reference_team_assignments a on a.table_id=t.id and a.team_id=$2
         where t.club_id=$1 and (t.owner_team_id is null and t.published_version_id is not null
           or t.owner_team_id=$2 and ($3::boolean or t.published_version_id is not null))
          and exists(select 1 from public.teams where id=$2 and club_id=$1 and coalesce(is_active,true))
          ) select id,name,revision,archived,owner_team_id,published_version_id
         from catalog where slot<=100 order by archived,lower(name),id`, [req.referenceContext.owner.clubId, workspace.scopeId, req.referenceTableCanWrite],
      )).rows;
    });
    return res.json({tables,canCreate:req.referenceTableCanWrite});
  }));
  router.get("/options",handle(async(req,res)=>{
    const club=req.referenceContext.owner.clubId;
    const result=await boundedRead(async client=>{
      const positions=(await client.query("select p.id,coalesce(o.name,p.name) name from public.sport_positions p left join public.club_position_overrides o on o.position_id=p.id and o.club_id=$1 where p.archived_at is null and (p.owner_scope='system' or p.owner_club_id=$1) and not coalesce(o.hidden,false) order by p.sort_order,coalesce(o.name,p.name),p.id",[club])).rows;
      const teams=(await client.query("select id,name from public.teams where club_id=$1 and coalesce(is_active,true) and ($2::uuid is null or id=$2) order by name,id",[club,req.referenceContext.workspace.type==='team'?req.referenceContext.workspace.scopeId:null])).rows;
      const sports=(await client.query('select id,name from public.sports order by name,id')).rows;
      return {clubId:club,positions,teams,sports,workspaceType:req.referenceContext.workspace.type,canEdit:req.referenceTableCanWrite};
    });return res.json(result);
  }));
  const detail = async(req,res) => {
    if (!referenceUuid(req.params.id) || req.params.versionId && !referenceUuid(req.params.versionId)) return missing(res);
    const result = await boundedRead(async client=>{
      const table=(await client.query("select * from training_load.dashboard_reference_tables where id=$1 and club_id=$2",[req.params.id,req.referenceContext.owner.clubId])).rows[0];
      const workspace = req.referenceContext.workspace;
      const teamId = workspace.type === "team" ? workspace.scopeId : null;
      if (!referenceTableVisible(table, teamId)) return null;
      const canReadDraft = req.referenceTableCanWrite && (teamId ? Boolean(table.owner_team_id) : !table.owner_team_id);
      const canEdit = canReadDraft && !table.archived;
      const preferred = teamId && !table.owner_team_id && await referenceDistributionInstalled(client.query.bind(client))
        ? await teamReferenceVersion(client.query.bind(client), table, teamId) : null;
      const versionId = req.params.versionId ?? preferred;
      const version=(await client.query(versionId
        ? "select * from training_load.dashboard_reference_versions where table_id=$1 and id=$2 and published"
        : "select * from training_load.dashboard_reference_versions where table_id=$1 and ($2::boolean or published) order by version desc limit 1",
      versionId?[table.id,versionId]:[table.id,canReadDraft])).rows[0];
      if (!version) return null;
      const { rows: [contents] } = await client.query(`select
        coalesce((select jsonb_agg(jsonb_build_object('definition_id',c.definition_id,'unit',c.unit,'aggregation',c.aggregation,
            'data_level',c.data_level,'sort_order',c.sort_order) order by c.sort_order)
          from training_load.dashboard_reference_columns c where c.version_id=$1),'[]') as columns,
        coalesce((select jsonb_agg(jsonb_build_object('position_id',r.position_id,'sort_order',r.sort_order,
            'name',coalesce(o.name,p.name)) order by r.sort_order)
          from training_load.dashboard_reference_rows r join public.sport_positions p on p.id=r.position_id
          left join public.club_position_overrides o on o.position_id=p.id and o.club_id=$2 where r.version_id=$1),'[]') as rows,
        coalesce((select jsonb_agg(jsonb_build_object('key',k.key,'name',k.name,'sort_order',k.sort_order) order by k.sort_order)
          from training_load.dashboard_reference_value_kinds k where k.version_id=$1),'[]') as "valueKinds",
        coalesce((select jsonb_agg(jsonb_build_object('position_id',c.position_id,'definition_id',c.definition_id,
            'value_key',c.value_key,'value',c.value::text) order by c.position_id,c.definition_id,c.value_key)
          from training_load.dashboard_reference_cells c where c.version_id=$1),'[]') as cells`,[version.id,table.club_id]);
      const labels=await readableActiveVariableLabels(client.query.bind(client),req.referenceContext,
        contents.columns.map(column=>column.definition_id));
      let distribution = null;
      if (!teamId && req.referenceTableCanWrite && table.published_version_id &&
          await referenceDistributionInstalled(client.query.bind(client))) {
        const assignments = (await client.query(
          "select a.team_id,a.version_id,v.version,t.name,coalesce(t.is_active,true) as active from training_load.dashboard_reference_team_assignments a join training_load.dashboard_reference_versions v on v.id=a.version_id join public.teams t on t.id=a.team_id and t.club_id=$2 where a.table_id=$1", [table.id,table.club_id],
        )).rows;
        const { rows: [published] } = await client.query("select version from training_load.dashboard_reference_versions where id=$1", [table.published_version_id]);
        distribution = { canPublishSystemTemplate:!table.archived && req.referenceContext.basis === "platform_admin", publishedVersionId: table.published_version_id, publishedVersionNumber: published.version, assignments };
      }
      return {distribution,table:{id:table.id,name:table.name,revision:table.revision,archived:table.archived,ownerTeamId:table.owner_team_id??null},version:{id:version.id,number:version.version,published:version.published},rows:contents.rows,valueKinds:contents.valueKinds,
        columns:contents.columns.flatMap(column=>labels.has(column.definition_id)?[{...column,name:labels.get(column.definition_id)}]:[]),
        cells:contents.cells.filter(cell=>labels.has(cell.definition_id)),
        fixedThresholds:Object.fromEntries(Object.entries(version.fixed_thresholds??{}).filter(([id])=>labels.has(id))),
        unavailableColumns:contents.columns.some(column=>!labels.has(column.definition_id)),
        canEdit:canEdit&&labels.size===contents.columns.length};
    });
    return result?res.json(result):missing(res);
  };
  router.get("/system-templates",handle(async (req,res) => {
    const ctx=req.referenceContext;
    if (ctx.workspace.type !== "club" || !req.referenceTableCanWrite) return missing(res);
    const templates = await boundedRead(async client => {
      const run=client.query.bind(client);
      if (!await referenceDistributionInstalled(run)) return [];
      if (!await nativeSystemReferenceInstalled(run)) {
        return (await run("select s.id,s.name,v.version from training_load.dashboard_reference_system_templates s join training_load.dashboard_reference_versions v on v.id=s.source_version_id order by lower(s.name),v.version desc,s.id")).rows;
      }
      const preferred=await configuredReferenceProvider(run,ctx.owner.clubId);
      const {rows}=await run(
        `select s.id,s.name,coalesce(s.catalog_version,v.version) version,s.source_system,
          c.published_template_id is not null and (c.source_system=$1) is true and
            count(c.id) over(partition by c.source_system)=1 recommended
        from training_load.dashboard_reference_system_templates s
        left join training_load.dashboard_reference_versions v on v.id=s.source_version_id
        left join training_load.system_reference_catalog c on c.published_template_id=s.id and not c.archived
        where s.withdrawn_at is null and (s.source_version_id is not null and
          (s.structure->'cells'<>'[]'::jsonb or s.structure->'fixedThresholds'<>'{}'::jsonb) or c.id is not null)
        order by recommended desc,lower(s.name),version desc,s.id`,[preferred],
      );
      return rows.map(item=>({...item,sourceLabel:item.source_system?providerLabel(item.source_system):null}));
    });
    return res.json({templates});
  }));
  router.post("/:id/system-template",handle(async (req,res) => {
    const ctx = req.referenceContext;
    if (!referenceUuid(req.params.id) || ctx.basis !== "platform_admin" || ctx.workspace.type !== "club") return missing(res);
    if (!req.body || Object.keys(req.body).some(key => !["versionId","includeValues"].includes(key)) || !referenceUuid(req.body.versionId) || (req.body.includeValues !== undefined && typeof req.body.includeValues !== "boolean")) return invalid(res);
    const result = await boundedRead(async client => {
      if (!await referenceDistributionInstalled(client.query.bind(client)) ||
          !await referenceWriterStillHolds(client, req, ctx)) return null;
      return (await client.query(req.body.includeValues ? "select training_load.publish_reference_system_values($1,$2,$3,$4) as id" : "select training_load.publish_reference_system_template($1,$2,$3,$4) as id",
        [ctx.userId,ctx.owner.clubId,req.params.id,req.body.versionId])).rows[0];
    }, { locks:true });
    return result ? res.status(201).json(result) : missing(res);
  }));
  router.post("/system-templates/:id/adopt",handle(async (req,res) => {
    const ctx = req.referenceContext;
    if (!referenceUuid(req.params.id) || ctx.workspace.type !== "club") return missing(res);
    if (!validReferenceWrite("create",req.body)) return invalid(res);
    const result = await boundedRead(async client => {
      if (!await referenceDistributionInstalled(client.query.bind(client)) ||
          !await referenceWriterStillHolds(client, req, ctx)) return null;
      const { rows: [template] } = await client.query(
        `select s.structure from training_load.dashboard_reference_system_templates s where s.id=$1
         and to_jsonb(s)->>'withdrawn_at' is null for share`, [req.params.id],
      );
      if (!template) return null;
      const mutate = async (requestId, hash, tableId, revision, action, payload) => (await client.query(
        "select training_load.mutate_dashboard_reference($1,$2,$3,$4,$5,$6,$7,$8) receipt",
        [ctx.userId,ctx.owner.clubId,requestId,hash,tableId,revision,action,payload],
      )).rows[0].receipt;
      const hash = hashOf({contract:"reference-adoption/v1",club:ctx.owner.clubId,template:req.params.id,body:req.body});
      const receipt = await mutate(req.body.requestId,hash,null,null,"create",{name:req.body.name});
      const { rows: [table] } = await client.query(
        "select revision from training_load.dashboard_reference_tables where id=$1 and club_id=$2 for update",
        [receipt.id,ctx.owner.clubId],
      );
      if (table.revision !== receipt.revision) return {...receipt,revision:receipt.revision+1};
      const draft = await mutate(randomUUID(),hash,receipt.id,receipt.revision,"draft",template.structure);
      if (ctx.basis !== "platform_admin") await recordVariableManageUse(client);
      return draft;
    }, { locks:true });
    return result ? res.status(201).json(result) : missing(res);
  }));
  router.get("/:id",handle(detail));
  router.get("/:id/versions/:versionId",handle(detail));
  const write = action => handle(async(req,res)=>{
    if (req.params.id && !referenceUuid(req.params.id)) return missing(res);
    if (!validReferenceWrite(action,req.body) || Buffer.byteLength(JSON.stringify(req.body))>REFERENCE_LIMITS.bytes) return invalid(res);
    const ctx=req.referenceContext;
    let payload=action === "create"?{name:req.body.name}:action === "draft"?req.body.draft:{};
    if (Object.hasOwn(payload, 'fixedThresholds')) {
      const policies = payload.fixedThresholds;
      const definitions = new Set(payload.columns.filter(column=>column.unit).map(column=>column.definitionId.toLowerCase()));
      if (!policies || typeof policies !== 'object' || Array.isArray(policies)
        || !Object.entries(policies).every(([id,policy])=>definitions.has(id) && validFixedReferencePolicy(policy))) return invalid(res);
      for(const item of payload.valueKinds.filter(kind=>kind.key.startsWith('ref__off__'))){
        const builtin=DEFAULT_REFERENCE_NAMES.find(entry=>item.key===hiddenReferenceNameKey(entry.key));
        if(!builtin||payload.cells.some(cell=>cell.valueKey===item.key)||referenceNameInUse(payload,builtin.key))return invalid(res);
      }
      const histories=Object.entries(policies).flatMap(([id,policy])=>(policy.targets??[])
        .filter(target=>target.history).map(target=>({id,history:target.history})));
      if(histories.length){
        const {types}=await listSessionTypes({accountType:'coach',workspace:ctx.workspace,userId:ctx.userId,authz:req.authz});
        const allowed=new Set(types.map(type=>type.key));
        for(const {id,history} of histories){
          const variable=await getVariable({ctx,variableId:id,query:{}});
          if(!allowed.has(history.activityTypes[0])||!/^total distance$/i.test(variable?.variable?.label??'')||
             !payload.columns.some(column=>column.definitionId.toLowerCase()===id&&column.unit==='m'))return invalid(res);
        }
      }
      const names = [...new Set(Object.values(policies).flatMap(policy=>policy.targets?.map(target=>target.name)??[]))];
      const cellKinds = new Set(payload.cells.map(cell=>cell.valueKey));
      if(names.some(name=>cellKinds.has('fixed__'+name)))return invalid(res);
      const valueKinds = payload.valueKinds.filter(kind=>!kind.key.startsWith('fixed__')||cellKinds.has(kind.key));
      if(valueKinds.length+names.length>REFERENCE_LIMITS.valueKinds)return invalid(res);
      for(const name of names){
        const configured=valueKinds.find(kind=>kind.key==='ref__'+name)?.name?.replace(/^Reference name: /,'');
        const display=configured||(name.toUpperCase()==='RTP'?'RTP':name[0].toUpperCase()+name.slice(1).replaceAll('_',' '));
        valueKinds.push({key:'fixed__'+name,name:valueKinds.some(kind=>kind.name===display)?display+' (target card)':display,order:0});
      }
      payload={...payload,valueKinds:valueKinds.map((kind,order)=>({...kind,order}))};
    }
    const teamId = ctx.workspace.type === "team" ? ctx.workspace.scopeId : null;
    const hash=hashOf({contract:"dashboard-reference/v1",action,club:ctx.owner.clubId,...(teamId?{teamId}:{}),table:req.params.id??null,body:req.body});
    const receipt=await boundedRead(async client => {
      if (!await referenceWriterStillHolds(client, req, ctx)) {
        throw Object.assign(new Error("notFound"), { code: "42501" });
      }
      // Same order as the deployed table writer: actor checks, then the request lock.
      await client.query("select pg_advisory_xact_lock(hashtextextended($1,0))",
        ["dashboard-reference:" + ctx.userId.toLowerCase() + ":" + req.body.requestId.toLowerCase()]);
      const native = ctx.basis !== "platform_admin" && !teamId;
      const prior = (native || teamId) && (await client.query(
        "select 1 from training_load.dashboard_reference_requests where actor_id=$1 and request_id=$2 for share",
        [ctx.userId, req.body.requestId],
      )).rowCount;
      if (action === 'publish') {
        const {rows:[draft]} = await client.query(`select to_jsonb(v)->'fixed_thresholds' as fixed_thresholds from training_load.dashboard_reference_tables t
          join training_load.dashboard_reference_versions v on v.table_id=t.id and not v.published
          where t.id=$1 and t.club_id=$2 and t.revision=$3 and not t.archived
            and (to_jsonb(t)->>\'owner_team_id\') is not distinct from $4::text for update of t`,
        [req.params.id,ctx.owner.clubId,req.body.expectedRevision,teamId]);
        if (draft && Object.values(draft.fixed_thresholds ?? {}).some(policy=>!validFixedReferencePolicy(policy))) {
          throw Object.assign(new Error('invalidThresholds'),{code:'23514'});
        }
      }
      const args=[ctx.userId,ctx.owner.clubId,req.body.requestId,hash,req.params.id??null,req.body.expectedRevision??null,action,payload];
      const result=teamId
        ? await client.query("select training_load.mutate_scoped_dashboard_reference($1,$2,$9,$3,$4,$5,$6,$7,$8) receipt",[...args,teamId])
        : await client.query("select training_load.mutate_dashboard_reference($1,$2,$3,$4,$5,$6,$7,$8) receipt",args);
      if (native && !prior) await recordVariableManageUse(client);
      if (teamId && !prior) await markDashboardManageWrite(client.query.bind(client), req, [{type:"team",id:teamId}]);
      return result.rows[0].receipt;
    },{locks:true});
    return res.status(action === "create"?201:200).json(receipt);
  });
  router.put("/:id/teams/:teamId",handle(async (req,res) => {
    if (!referenceUuid(req.params.id) || !referenceUuid(req.params.teamId)) return missing(res);
    const body = req.body;
    if (!body || Object.keys(body).length !== 2 ||
        !(body.versionId === null || referenceUuid(body.versionId)) ||
        !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1) return invalid(res);
    const ctx = req.referenceContext;
    if (ctx.workspace.type !== "club") return missing(res);
    const result = await boundedRead(async client => {
      if (!await referenceDistributionInstalled(client.query.bind(client)) ||
          !await referenceWriterStillHolds(client, req, ctx)) return null;
      const { rows: [row] } = await client.query(
        "select training_load.set_reference_team_assignment($1,$2,$3,$4,$5,$6) as result",
        [ctx.userId, ctx.owner.clubId, req.params.id, req.params.teamId, body.versionId, body.expectedRevision],
      );
      if (ctx.basis !== "platform_admin" && row.result.revision > body.expectedRevision) await recordVariableManageUse(client);
      return row.result;
    }, { locks: true });
    return result ? res.json(result) : missing(res);
  }));
  router.post("/",write("create"));
  router.patch("/:id/draft",write("draft"));
  router.post("/:id/publish",write("publish"));
  router.post("/:id/archive",write("archive"));
  return router;
}
