import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { pool } from "../db.js";
import { athleteIdTaken, athleteIdConflict } from "../athleteProfileId.js";
import { resolveActiveWorkspaceReadOnly } from "../workspace.js";
import { holdsClubAdminRole, holdsTeamCoachRole, isPlatformAdministrator } from "../authz.js";
import { canViewAthletesAt } from "../access.js";
import { can, clubScope, teamScope } from "../permissions.js";
import { lockProgramRpeActor } from "../programRpeSettingsAccess.js";
import { assessment, bulkFields, mergeInputs, inputError, validLevel, validRosterDate, validRosterName } from "../../../frontend/athlete-fitness-model.js";

const router = Router();
const uuid = value => typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const shape = (obj, keys) => obj && typeof obj === "object" && !Array.isArray(obj)
  && Object.keys(obj).every(key => keys.includes(key));
class Refusal extends Error {
  constructor(status, code) { super(code); this.status = status; }
}
const missing = () => new Refusal(404, "notFound");
const invalid = () => new Refusal(400, "invalidFitness");
const conflict = () => new Refusal(409, "staleRevision");

function checkScope(authz, scope, teamId, clubId) {
  if (scope.type === "platform" && isPlatformAdministrator(authz)) return;
  const team = scope.type === "team" && scope.teamId === teamId && holdsTeamCoachRole(authz, teamId);
  const club = scope.type === "club" && scope.clubId === clubId && holdsClubAdminRole(authz, clubId);
  if (!team && !club) throw missing();
  const target = team ? teamScope(teamId) : clubScope(clubId);
  if (!canViewAthletesAt(authz, target) || !can(authz, "athletes.manage", target)) throw missing();
}

// Reading and editing a fitness record require an actual staff workspace.
// Parent club administration in another active workspace grants no access here.
async function authorize(req, client, teamId, writing) {
  const { workspace } = await resolveActiveWorkspaceReadOnly(req.user.id, req.authz, client.query.bind(client));
  if (!workspace) throw missing();
  const scope = { type: workspace.type, teamId: workspace.scopeId, clubId: workspace.scopeId };
  const context = [req.user.id, scope.type, workspace.scopeId || ""].join(":");
  const { rows: [team] } = await client.query("select club_id from public.teams where id=$1", [teamId]);
  if (!team) throw missing();
  checkScope(req.authz, scope, teamId, team.club_id);
  if (writing) {
    if (req.body?.context !== context) throw missing();
    // Reuse the session / permission ceiling / workspace locks used for staff writes.
    const actor = await lockProgramRpeActor(client, req, scope);
    if (!actor) throw missing();
    checkScope(actor.authz, scope, teamId, team.club_id);
  }
  const live = await client.query(
    "select 1 from public.teams t join public.clubs c on c.id=t.club_id where t.id=$1 and t.club_id=$2 and t.is_active and c.is_active"
      + (writing ? " for share of t, c" : ""), [teamId, team.club_id]);
  if (!live.rowCount) throw missing();
  return { context, clubId: team.club_id, requireClub: scope.type === "club", scopeType:scope.type };
}

const roster = `
  from public.athlete_memberships m
  join public.athletes a on a.id=m.athlete_id and a.is_active
  where m.team_id=$1 and m.club_id=$2 and m.membership_type='team' and m.status='active'`;

async function list(client, teamId, clubId, requireClub) {
  // The newest inputs and the most recent assessment by effective date are independent.
  const { rows } = await client.query(`
    with active as (select distinct a.id, a.birth_date, a.full_name, a.image_url, coalesce(a.source_external_id,a.athlete_id) as external_id, a.xmin::text as version ${roster}
      and (not $3::boolean or exists (
        select 1 from public.athlete_memberships cm where cm.athlete_id=a.id
          and cm.club_id=$2 and cm.membership_type='club' and cm.status='active')))
    select a.id, a.full_name as "fullName", a.external_id as "externalId", a.image_url as "imageUrl", a.birth_date::text as "birthDate", a.version as "profileVersion",
           public.athlete_position_in_force(a.id,$2) as "positionId",
           extract(year from a.birth_date)::integer as "birthYear",
           extract(year from age(a.birth_date))::integer as age,
           case when not coalesce(o.hidden,false) then coalesce(o.name,p.name) end as position,
           coalesce(last.revision,0) as revision, coalesce(last.inputs,'{}'::jsonb) as inputs,
           last.created_at as "updatedAt", coalesce(history.items,'[]'::jsonb) as history
    from active a
    left join public.sport_positions p on p.id=public.athlete_position_in_force(a.id,$2)
        and (p.owner_scope='system' or p.owner_club_id=$2) and p.archived_at is null
    left join public.club_position_overrides o on o.position_id=p.id and o.club_id=$2
    left join lateral (
      select revision,inputs,created_at from public.athlete_team_fitness
      where athlete_id=a.id and team_id=$1 order by revision desc limit 1
    ) last on true
    left join lateral (
      select jsonb_agg(h order by h.date desc,h.revision desc) as items from (
        select revision,assessed_on as date,level,purpose,source from public.athlete_team_fitness
        where athlete_id=a.id and team_id=$1 and assessed_on is not null
        order by assessed_on desc,revision desc limit 12
      ) h
    ) history on true`, [teamId, clubId, requireClub]);
  return rows;
}

function parse(body) {
  if (!shape(body, ["context","requestId","kind","date","rows","purpose"]) || !uuid(body.requestId)
    || !Array.isArray(body.rows) || !body.rows.length || body.rows.length > 250
    || typeof body.kind !== "string") throw invalid();
  const { kind, rows, date, purpose } = body;
  if (!Object.hasOwn(bulkFields, kind) && !["inputs", "estimate", "entry", "manualInputs"].includes(kind)) throw invalid();
  if (["inputs","estimate","manualInputs"].includes(kind) && rows.length !== 1) throw invalid();
  if (kind === "estimate" ? purpose !== "general" : purpose !== undefined) throw invalid();
  if (kind === "entry") {
    for (const row of rows) {
      const v = row?.value;
      if (!shape(v, ["changes", "manual"]) || !v.changes || typeof v.changes !== "object" || Array.isArray(v.changes)) throw invalid();
      if (Object.hasOwn(v, "manual") ? !validLevel(v.manual) : !Object.keys(v.changes).length && !row.profile) throw invalid();
    }
  }
  if (kind === "manual" || kind === "manualInputs" || kind === "estimate" || kind === "entry" && rows.some(r => r.value.manual != null)) {
    if (typeof date !== "string" || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date))
      || new Date(date).toISOString().slice(0,10) !== date || date < "1900-01-01"
      || date > new Date(Date.now() + 14 * 3600000).toISOString().slice(0,10)) throw invalid();
  } else if (date !== undefined) throw invalid();
  const ids = new Set();
  for (const row of rows) {
    if (!shape(row, ["id","revision","value","profile"]) || !uuid(row.id) || ids.has(row.id)
      || !Number.isSafeInteger(row.revision) || row.revision < 0 || !Object.hasOwn(row,"value")) throw invalid();
    if (Object.hasOwn(row,"profile")) {
      const profile=row.profile;
      if (!["entry","inputs","manual","manualInputs","estimate"].includes(kind) ||
          !shape(profile,["birthDate","positionId","fullName","externalId","imageUrl"]) || !Object.keys(profile).length) throw invalid();
      for (const [key,v] of Object.entries(profile)) {
        if (!shape(v,["before","after"]) || !Object.hasOwn(v,"before") || !Object.hasOwn(v,"after")) throw invalid();
        if (key==="birthDate") {
          if (!validRosterDate(v.after,new Date().toISOString().slice(0,10)) ||
            v.before!==null && !validRosterDate(v.before,"9999-12-31")) throw invalid();
        } else if (key==="positionId") {
          if (!uuid(v.after) || v.before!==null && !uuid(v.before)) throw invalid();
        } else {
          const max={fullName:150,externalId:64,imageUrl:1024}[key];
          if (v.before!==null && typeof v.before!=="string" || typeof v.after!=="string" || !v.after.trim() ||
            v.after!==v.after.trim() || v.after.length>max || /[\x00-\x1f\x7f]/.test(v.after)) throw invalid();
          if (key==="fullName" && !validRosterName(v.after)) throw invalid();
          if (key==="imageUrl" && (!/^https?:\/\//i.test(v.after)||!URL.canParse(v.after))) throw invalid();
        }
      }
    }
    ids.add(row.id);
  }
  return [...ids].sort();
}

function nextSnapshot(body, row, previous) {
  if (row.revision !== (previous?.revision ?? 0)) throw conflict();
  const { kind, purpose } = body;
  let inputs = previous?.inputs ?? {};
  if (kind === "manualInputs") {
    if (!shape(row.value, ["inputs","manual"]) || !validLevel(row.value.manual) || inputError(row.value.inputs)) throw invalid();
    return { inputs: row.value.inputs, source: "manual", level: row.value.manual };
  }
  if (kind === "manual") {
    if (!validLevel(row.value)) throw invalid();
    return { inputs, source: "manual", level: row.value };
  }
  if (kind === "entry") {
    if (Object.hasOwn(row.value.changes,"total") && (inputs.group!=null || inputs.individual!=null) ||
        (Object.hasOwn(row.value.changes,"group") || Object.hasOwn(row.value.changes,"individual")) && inputs.total!=null) throw invalid();
    inputs = mergeInputs(inputs, row.value.changes);
    if (inputError(inputs)) throw invalid();
    if (row.value.manual != null) return { inputs, source: "manual", level: row.value.manual };
    return { inputs, source: "inputs", level: null };
  }
  inputs = kind === "estimate" || kind === "inputs" ? row.value : mergeInputs(inputs, { [kind]: row.value });
  if (inputError(inputs)) throw invalid();
  if (kind === "estimate") {
    // Backdated ratings belong in history. Do not let an older estimate replace current training inputs.
    if (previous?.latest && body.date < previous.latest) throw invalid();
    const { level } = assessment(inputs, purpose);
    if (!validLevel(level)) throw invalid();
    return { inputs, source: "estimate", level };
  }
  return { inputs, source: "inputs", level: null };
}

// Profile fields live in their canonical records, never in an assessment's JSON.
// v87 checks the setter again on insert. All edits share the roster transaction.
async function applyProfiles(client, body, athletes, author, clubId, setter, hash) {
  const profiles = new Map(body.rows.map(row=>[row.id,row.profile]));
  for (const a of athletes) {
    const profile=profiles.get(a.id);
    if (!profile) continue;
    const {birthDate,positionId,fullName,externalId,imageUrl}=profile;
    for(const k of ["fullName","externalId","imageUrl"]) if(profile[k]&&a[k]!==profile[k].before) throw conflict();
    if(externalId && await athleteIdTaken(client,a.id,externalId.after)) throw new Refusal(409,"identifierUnavailable");
    if(fullName||externalId||imageUrl){
      const [first,...rest]=fullName?.after.split(/\s+/)??[];
      await client.query(`update public.athletes set
        first_name=coalesce($2,first_name),last_name=coalesce($3,last_name),
        full_name=coalesce($4,full_name),display_name=coalesce($4,display_name),
        athlete_id=case when source_external_id is null or athlete_id=source_external_id then coalesce($5,athlete_id) else athlete_id end,
        source_external_id=coalesce($5,source_external_id),
        image_url=coalesce($6,image_url),updated_at=now() where id=$1`,
        [a.id,first,fullName?rest.join(" "):null,fullName?.after,externalId?.after,imageUrl?.after]);
    }
    if (birthDate && a.birth!==birthDate.before) throw conflict();
    if (birthDate && birthDate.after!==a.birth) {
      const earlier=await client.query("select 1 from public.athlete_team_fitness where athlete_id=$1 and assessed_on<$2::date limit 1",[a.id,birthDate.after]);
      if (earlier.rowCount) throw invalid();
      await client.query("update public.athletes set birth_date=$2::date,updated_at=now() where id=$1",[a.id,birthDate.after]);
      a.birth=birthDate.after;
    }
    if (positionId) {
      const {rows:[{current}]}=await client.query("select public.athlete_position_in_force($1,$2) as current",[a.id,clubId]);
      if (current!==positionId.before) throw conflict();
      if (current===positionId.after) continue;
      const {rows:[{ok}]}=await client.query("select public.sport_position_offered($1,$2,true) as ok",[positionId.after,clubId]);
      if (!ok) throw conflict();
      await client.query(`insert into public.athlete_positions
        (athlete_id,club_id,position_id,set_by_user_id,basis,via_team_id,request_key,request_hash)
        values ($1,$2,$3,$4,$5,$6,$7,$8)`,[a.id,clubId,positionId.after,author,setter.basis,setter.team,randomUUID(),hash]);
    }
  }
}

async function save(req, client, teamId, clubId, requireClub, scopeType) {
  const body = req.body;
  const ids = parse(body);
  const args = [teamId, clubId, ids];
  const author = req.user.id;
  const hash = createHash("sha256").update(JSON.stringify([teamId, body])).digest("hex");
  // Lock every active membership before the athlete rows, in stable order.
  // Even an initial write has a row to lock. Check revisions after taking the locks.
  if (requireClub) {
    const clubs = await client.query(`
      select athlete_id from public.athlete_memberships
      where club_id=$1 and athlete_id=any($2::uuid[]) and membership_type='club' and status='active'
      order by athlete_id,id for share`, [clubId,ids]);
    if (new Set(clubs.rows.map(r => r.athlete_id)).size !== ids.length) throw missing();
  }
  const members = await client.query(`select m.athlete_id ${roster}
    and a.id=any($3::uuid[]) order by m.athlete_id,m.id for share of m`, args);
  if (new Set(members.rows.map(r => r.athlete_id)).size !== ids.length) throw missing();
  const positions = body.rows.filter(r=>r.profile?.positionId).map(r=>r.id).sort();
  const setter = requireClub ? {basis:"club_admin",team:null} : {basis:"team_coach",team:teamId};
  if (positions.length) {
    if (!["club","team"].includes(scopeType)) throw missing();
    await client.query("select set_config('optimove.position_actor', $1 || ':' || pg_current_xact_id()::text,true)",[author]);
    for (const id of positions) {
      const {rows:[{ok}]}=await client.query("select public.athlete_position_right($1,$2,$3,$4,$5) as ok",
        [author,id,clubId,setter.basis,setter.team]);
      if (!ok) throw missing();
    }
  }
  const athletes = await client.query(
    `select id,birth_date::text as birth,full_name as "fullName",image_url as "imageUrl",
      coalesce(source_external_id,athlete_id) as "externalId"
      from public.athletes where id=any($1::uuid[]) and is_active order by id for no key update`, [ids]);
  if (athletes.rowCount !== ids.length) throw missing();
  await client.query("select pg_advisory_xact_lock(hashtextextended($1, 1307))", [author + ":" + body.requestId]);
  const seen = await client.query(
    "select request_hash from public.athlete_team_fitness where author_id=$1 and request_id=$2 limit 1", [author,body.requestId]);
  if (seen.rowCount) {
    if (seen.rows[0].request_hash !== hash) throw conflict();
    return { saved: ids.length, replayed: true };
  }
  await applyProfiles(client,body,athletes.rows,author,clubId,setter,hash);
  const dated = new Set(body.rows.filter(row => body.kind !== "entry" || row.value.manual != null).map(row => row.id));
  if (body.date && athletes.rows.some(a=>dated.has(a.id) && a.birth && a.birth > body.date)) throw invalid();
  // An accepted estimate is for today at the coach's location. Historical dates are manual only.
  if (body.kind === "estimate" && body.date < new Date(Date.now() - 12 * 3600000).toISOString().slice(0,10)) throw invalid();
  const { rows } = await client.query(`
    select distinct on (athlete_id) athlete_id,revision,inputs,
           (max(assessed_on) over (partition by athlete_id))::text as latest
    from public.athlete_team_fitness
    where team_id=$1 and athlete_id=any($2::uuid[]) order by athlete_id,revision desc`, [teamId,ids]);
  const existing = new Map(rows.map(r => [r.athlete_id,r]));
  const batch = body.rows.map(r => ({ id: r.id, revision: r.revision + 1, ...nextSnapshot(body,r,existing.get(r.id)) }));
  await client.query(`
    insert into public.athlete_team_fitness
    (team_id,athlete_id,revision,author_id,request_id,request_hash,inputs,source,level,assessed_on,purpose,formula_version)
    select $1,b.id,b.revision,$2,$3,$4,b.inputs,b.source,b.level,case when b.level is not null then $5::date end,$6,$7
    from jsonb_to_recordset($8::jsonb) b(id uuid,revision integer,inputs jsonb,source text,level numeric)`,
    [teamId,author,body.requestId,hash,body.date ?? null,body.purpose ?? null,body.kind === "estimate" ? 1 : null,JSON.stringify(batch)]);
  return { saved: ids.length, replayed: false };
}

function handler(writing) {
  return async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const { teamId } = req.params;
    let client;
    try {
      if (!uuid(teamId)) throw missing();
      client = await pool.connect();
      await client.query(writing ? "begin" : "begin isolation level repeatable read read only");
      const { context, clubId, requireClub, scopeType } = await authorize(req, client, teamId, writing);
      const result = writing ? await save(req,client,teamId,clubId,requireClub,scopeType) : { context, rows: await list(client,teamId,clubId,requireClub) };
      await client.query("commit");
      res.json(result);
    } catch (error) {
      if (client) await client.query("rollback").catch(() => {});
      if (error instanceof Refusal) return res.status(error.status).json({ error: error.message });
      if (athleteIdConflict(error))
        return res.status(409).json({ error:"identifierUnavailable" });
      if (["23505","40001","40P01"].includes(error.code)) return res.status(409).json({ error: "staleRevision" });
      next(error);
    } finally { client?.release(); }
  };
}
router.get("/:teamId", handler(false));
router.post("/:teamId", handler(true));
export default router;
