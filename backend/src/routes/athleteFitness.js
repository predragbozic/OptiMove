import { createHash } from "node:crypto";
import { Router } from "express";
import { pool } from "../db.js";
import { resolveActiveWorkspaceReadOnly } from "../workspace.js";
import { holdsClubAdminRole, holdsTeamCoachRole, isPlatformAdministrator } from "../authz.js";
import { canViewAthletesAt } from "../access.js";
import { can, clubScope, teamScope } from "../permissions.js";
import { lockProgramRpeActor } from "../programRpeSettingsAccess.js";
import { assessment, bulkFields, mergeInputs, inputError, validLevel } from "../../../frontend/athlete-fitness-model.js";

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
  return { context, clubId: team.club_id, requireClub: scope.type === "club" };
}

const roster = `
  from public.athlete_memberships m
  join public.athletes a on a.id=m.athlete_id and a.is_active
  where m.team_id=$1 and m.club_id=$2 and m.membership_type='team' and m.status='active'`;

async function list(client, teamId, clubId, requireClub) {
  // The newest inputs and the most recent assessment by effective date are independent.
  const { rows } = await client.query(`
    with active as (select distinct a.id, a.birth_date ${roster}
      and (not $3::boolean or exists (
        select 1 from public.athlete_memberships cm where cm.athlete_id=a.id
          and cm.club_id=$2 and cm.membership_type='club' and cm.status='active')))
    select a.id, extract(year from a.birth_date)::integer as "birthYear",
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
      if (Object.hasOwn(v, "manual") ? !validLevel(v.manual) : !Object.keys(v.changes).length) throw invalid();
    }
  }
  if (kind === "manual" || kind === "manualInputs" || kind === "estimate" || kind === "entry" && rows.some(r => r.value.manual != null)) {
    if (typeof date !== "string" || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date))
      || new Date(date).toISOString().slice(0,10) !== date || date < "1900-01-01"
      || date > new Date(Date.now() + 14 * 3600000).toISOString().slice(0,10)) throw invalid();
  } else if (date !== undefined) throw invalid();
  const ids = new Set();
  for (const row of rows) {
    if (!shape(row, ["id","revision","value"]) || !uuid(row.id) || ids.has(row.id)
      || !Number.isSafeInteger(row.revision) || row.revision < 0 || !Object.hasOwn(row,"value")) throw invalid();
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

async function save(req, client, teamId, clubId, requireClub) {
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
  const athletes = await client.query(
    "select id,birth_date::text as birth from public.athletes where id=any($1::uuid[]) and is_active order by id for no key update", [ids]);
  if (athletes.rowCount !== ids.length) throw missing();
  await client.query("select pg_advisory_xact_lock(hashtextextended($1, 1307))", [author + ":" + body.requestId]);
  const seen = await client.query(
    "select request_hash from public.athlete_team_fitness where author_id=$1 and request_id=$2 limit 1", [author,body.requestId]);
  if (seen.rowCount) {
    if (seen.rows[0].request_hash !== hash) throw conflict();
    return { saved: ids.length, replayed: true };
  }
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
      const { context, clubId, requireClub } = await authorize(req, client, teamId, writing);
      const result = writing ? await save(req,client,teamId,clubId,requireClub) : { context, rows: await list(client,teamId,clubId,requireClub) };
      await client.query("commit");
      res.json(result);
    } catch (error) {
      if (client) await client.query("rollback").catch(() => {});
      if (error instanceof Refusal) return res.status(error.status).json({ error: error.message });
      if (["23505","40001","40P01"].includes(error.code)) return res.status(409).json({ error: "staleRevision" });
      next(error);
    } finally { client?.release(); }
  };
}
router.get("/:teamId", handler(false));
router.post("/:teamId", handler(true));
export default router;
