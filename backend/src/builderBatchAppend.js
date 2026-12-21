import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { programCoverPath } from "./routes/programCovers.js";
import { insertRows, ITEM_FIELDS } from "./builderTreeBatch.js";
import { completeCopiedExerciseImages } from "./exerciseSnapshotMedia.js";

const dayFields = ["date", "day_order", "day_note", "block_index", "block_order", "block_name", "block_type"];
const sessionFields = ["am_pm", "bta", "session_time", "session_order", "name", "rpe_enabled", "training_load_enabled", "rpe_explicit"];
const nodeFields = ["node_type", "node_order", "name", "color", "icon_url", "short_note", "note"];
const values = (row, fields) => fields.map(field => row[field] ?? (field.endsWith("_source") ? "legacy" : null));

function indexTree(days, sessions, nodes, items, omittedItems) {
  const result = new Map();
  const ids = new Map();
  function add(parent, order, row, fields) {
    if (order == null || parent == null) return false;
    const key = JSON.stringify([parent, order]);
    if (result.has(key)) return false;
    result.set(key, { row, values: values(row, fields) });
    ids.set(row.id, key);
    return true;
  }
  for (const day of days) if (!add("day", day.block_index, day, dayFields)) return null;
  for (const session of sessions) if (!add(ids.get(session.plan_day_id), session.session_order, session, sessionFields)) return null;
  for (const type of ["domain", "category", "section"]) {
    for (const node of nodes.filter(row => row.node_type === type)) {
      const parent = ids.get(node.parent_id ?? node.plan_session_id);
      if (!add(parent, [type, node.node_order], node, nodeFields)) return null;
    }
  }
  if (nodes.some(node => !ids.has(node.id))) return null;
  for (const item of items) {
    if (omittedItems.has(item.id)) continue;
    if (!add(ids.get(item.plan_node_id), ["item", item.item_order], item, ITEM_FIELDS)) return null;
  }
  return { result, ids };
}

async function loadBatchTrees(client, planIds) {
  const records = (await client.query(
    `select id, week_start, builder_cover_key, cover_image_url,
            track_training_load_default, request_rpe_default
     from plans.plans where id=any($1::uuid[])`, [planIds],
  )).rows;
  const byId = new Map(records.map(row => [row.id, { ...row, days: [], sessions: [], nodes: [], items: [] }]));
  const tables = [
    ["days", "d", "plans.plan_days d"],
    ["sessions", "s", "plans.plan_sessions s join plans.plan_days d on d.id=s.plan_day_id"],
    ["nodes", "n", "plans.plan_nodes n join plans.plan_sessions s on s.id=n.plan_session_id join plans.plan_days d on d.id=s.plan_day_id"],
    ["items", "i", "plans.plan_items i join plans.plan_sessions s on s.id=i.plan_session_id join plans.plan_days d on d.id=s.plan_day_id"],
  ];
  for (const [kind, alias, tablesSql] of tables) {
    const { rows } = await client.query(
      `select ${alias}.*, d.plan_id as batch_plan_id from ${tablesSql} where d.plan_id=any($1::uuid[])`, [planIds],
    );
    for (const row of rows) byId.get(row.batch_plan_id)[kind].push(row);
  }
  return byId;
}

// Plan and exercise reuse locks are held by the caller. A mismatch falls back
// before writing anything, including on legacy rows or ambiguous order values.
export async function appendBuilderBatchExercises(client, sourceId, siblingIds, itemIds) {
  if (!itemIds.length || !siblingIds.length) return false;
  const planIds = [sourceId, ...siblingIds];
  const byId = await loadBatchTrees(client, planIds);
  const source = byId.get(sourceId);
  if (!source) return false;
  const isManagedCover = Boolean(source.builder_cover_key);
  if (isManagedCover && source.cover_image_url !== programCoverPath(sourceId)) return false;
  const omitted = new Set(itemIds);
  const additions = source.items.filter(item => omitted.has(item.id));
  if (additions.length !== omitted.size || additions.some(item => item.item_type !== "exercise"
      || !source.nodes.some(node => node.id === item.plan_node_id && node.node_type === "section" && node.plan_session_id === item.plan_session_id))) return false;
  const base = indexTree(source.days, source.sessions, source.nodes, source.items, omitted);
  if (!base || !indexTree(source.days, source.sessions, source.nodes, source.items, new Set())) return false;

  const writes = [];
  for (const id of siblingIds) {
    const sibling = byId.get(id);
    const targetCover = isManagedCover ? programCoverPath(id) : source.cover_image_url;
    if (!sibling || sibling.builder_cover_key !== source.builder_cover_key || sibling.cover_image_url !== targetCover) return false;
    const target = indexTree(sibling.days, sibling.sessions, sibling.nodes, sibling.items, new Set());
    if (target?.result.size !== base.result.size) return false;
    for (const [path, entry] of base.result) {
      if (!isDeepStrictEqual(entry.values, target.result.get(path)?.values)) return false;
    }
    const nodeFor = item => target.result.get(base.ids.get(item.plan_node_id)).row;
    const items = await completeCopiedExerciseImages(client.query.bind(client), additions, item => nodeFor(item).plan_session_id);
    for (const item of items) {
      const node = nodeFor(item);
      writes.push([node.plan_session_id, node.id, ...values(item, ITEM_FIELDS)]);
    }
  }
  await insertRows(client, "plan_items", `plan_session_id, plan_node_id, ${ITEM_FIELDS.join(", ")}`, writes);
  return true;
}

function hasCanonicalWeeklyDays(tree) {
  if (tree?.days.length !== 7 || !tree.week_start) return false;
  const weekStart = Date.parse(`${tree.week_start}T00:00:00Z`);
  if (!Number.isFinite(weekStart) || new Date(weekStart).getUTCDay() !== 1) return false;
  const dayOrders = new Set();
  for (const day of tree.days) {
    const order = Number(day.day_order);
    if (!Number.isInteger(order) || order < 1 || order > 7 || dayOrders.has(order) || Number(day.block_index) !== order) return false;
    if (day.date !== new Date(weekStart + (order - 1) * 86_400_000).toISOString().slice(0, 10)) return false;
    dayOrders.add(order);
  }
  return true;
}

function matchesWeeklyTrainingDefaults(session, plan) {
  const tracks = session.bta === "T" && plan.track_training_load_default === true;
  return !session.rpe_explicit && session.training_load_enabled === tracks && session.rpe_enabled === (tracks && plan.request_rpe_default === true);
}

export async function appendWeeklyBatchSession(client, sourceId, siblingIds, sessionIds, { preserveIndividual = false } = {}) {
  const trees = await loadBatchTrees(client, [sourceId, ...siblingIds]);
  const source = trees.get(sourceId);
  const pending = new Set(sessionIds);
  const sessions = source?.sessions.filter(row => pending.has(row.id)) ?? [];
  if (!pending.size || sessions.length !== pending.size || !hasCanonicalWeeklyDays(source)
      || source.nodes.some(row => pending.has(row.plan_session_id))
      || source.items.some(row => pending.has(row.plan_session_id))) return null;
  if (preserveIndividual && sessions.some(session => !matchesWeeklyTrainingDefaults(session, source))) return null;
  const base = indexTree(source.days, source.sessions.filter(row => !pending.has(row.id)), source.nodes, source.items, new Set());
  const withNew = indexTree(source.days, source.sessions, source.nodes, source.items, new Set());
  if (!base || !withNew) return null;
  const writes = [];
  const copies = new Map();
  for (const planId of siblingIds) {
    const sibling = trees.get(planId);
    if (!hasCanonicalWeeklyDays(sibling)) return null;
    if (preserveIndividual && sessions.some(session => !matchesWeeklyTrainingDefaults(session, sibling))) return null;
    const target = indexTree(sibling.days, sibling.sessions, sibling.nodes, sibling.items, new Set());
    if (!target) return null;
    if (!preserveIndividual) {
      if (target.result.size !== base.result.size) return null;
      for (const [path, entry] of base.result) {
        if (!isDeepStrictEqual(entry.values, target.result.get(path)?.values)) return null;
      }
    }
    const sessionMap = new Map();
    const nextOrders = new Map();
    for (const session of [...sessions].sort((a, b) => Number(a.session_order) - Number(b.session_order))) {
      const dayPath = base.ids.get(session.plan_day_id);
      const targetDay = target.result.get(dayPath)?.row;
      if (!targetDay) return null;
      const sourceDay = base.result.get(dayPath).row;
      if (preserveIndividual && sourceDay.date !== targetDay.date) return null;
      let order = session.session_order;
      if (preserveIndividual) {
        if (!nextOrders.has(targetDay.id)) {
          const orders = sibling.sessions.filter(row => row.plan_day_id === targetDay.id).map(row => Number(row.session_order));
          if (orders.some(value => !Number.isSafeInteger(value) || value < 1)) return null;
          nextOrders.set(targetDay.id, Math.max(0, ...orders));
        }
        order = nextOrders.get(targetDay.id) + 1;
        if (!Number.isSafeInteger(order)) return null;
        nextOrders.set(targetDay.id, order);
      }
      const targetId = randomUUID();
      writes.push([targetId, targetDay.id, ...values({ ...session, session_order: order }, sessionFields)]);
      sessionMap.set(session.id, targetId);
    }
    copies.set(planId, sessionMap);
  }
  await insertRows(client, "plan_sessions", `id, plan_day_id, ${sessionFields.join(", ")}`, writes);
  if (preserveIndividual) {
    // The source's UUID identifies this addition across the athlete drafts.
    // Individual session IDs continue to identify each athlete's own session.
    const links = sessions.map(session => [sourceId, session.id, session.id]);
    for (const [planId, sessionMap] of copies) {
      for (const [sourceSessionId, targetSessionId] of sessionMap) {
        links.push([planId, targetSessionId, sourceSessionId]);
      }
    }
    await insertRows(client, "builder_weekly_group_sessions", "plan_id, session_id, group_session_id", links);
  }
  return copies;
}

export async function appendWeeklyGroupNode(client, sourcePlanId, targetPlanIds, nodeId) {
  const { rows: [source] } = await client.query(
    `select n.*, s.group_session_id, p.group_node_id as parent_group_id
     from plans.plan_nodes n
     join plans.builder_weekly_group_sessions s on s.session_id=n.plan_session_id and s.plan_id=$1
     left join plans.builder_weekly_group_nodes p on p.node_id=n.parent_id and p.session_id=s.session_id
     where n.id=$2`, [sourcePlanId, nodeId],
  );
  if (!source || (source.parent_id && !source.parent_group_id)) return false;
  const { rows: targets } = await client.query(
    `select s.session_id, p.node_id as parent_id,
            coalesce(max(n.node_order), 0) + 1 as next_order
     from plans.builder_weekly_group_sessions s
     left join plans.builder_weekly_group_nodes p on p.session_id=s.session_id and p.group_node_id=$3
     left join plans.plan_nodes n on n.plan_session_id=s.session_id and n.parent_id is not distinct from p.node_id
     where s.plan_id=any($1::uuid[]) and s.group_session_id=$2
       and ($3::uuid is null or p.node_id is not null)
     group by s.session_id, p.node_id`, [targetPlanIds, source.group_session_id, source.parent_group_id],
  );
  if (targets.length !== targetPlanIds.length) return false;
  const copies = targets.map(target => ({ ...target, id: randomUUID() }));
  await insertRows(client, "plan_nodes", `id, plan_session_id, parent_id, ${nodeFields.join(", ")}`,
    copies.map(copy => [copy.id, copy.session_id, copy.parent_id, ...values({ ...source, node_order: copy.next_order }, nodeFields)]));
  await insertRows(client, "builder_weekly_group_nodes", "session_id, node_id, group_node_id",
    [[source.plan_session_id, nodeId, nodeId], ...copies.map(copy => [copy.session_id, copy.id, nodeId])]);
  return true;
}

export async function appendWeeklyGroupExercise(client, sourcePlanId, targetPlanIds, itemId, getAncestry) {
  const { rows: [source] } = await client.query(
    `select i.*, s.group_session_id, g.group_node_id
     from plans.plan_items i
     join plans.builder_weekly_group_sessions s on s.session_id=i.plan_session_id and s.plan_id=$1
     join plans.builder_weekly_group_nodes g on g.node_id=i.plan_node_id and g.session_id=s.session_id
     where i.id=$2 and i.item_type='exercise'`, [sourcePlanId, itemId],
  );
  if (!source) return false;
  const { rows: targets } = await client.query(
    `select n.*, coalesce((select max(i.item_order) from plans.plan_items i where i.plan_session_id=s.session_id), 0) + 1 as next_order
     from plans.builder_weekly_group_sessions s
     join plans.builder_weekly_group_nodes g on g.session_id=s.session_id and g.group_node_id=$3
     join plans.plan_nodes n on n.id=g.node_id and n.node_type='section'
     where s.plan_id=any($1::uuid[]) and s.group_session_id=$2`, [targetPlanIds, source.group_session_id, source.group_node_id],
  );
  if (targets.length !== targetPlanIds.length) return false;
  const writes = [];
  const links = [[source.plan_session_id, source.id, source.id]];
  const runQuery = client.query.bind(client);
  for (const target of targets) {
    const ancestry = await getAncestry(target, runQuery);
    const [item] = await completeCopiedExerciseImages(runQuery, [source], () => target.plan_session_id);
    const copy = { ...item, item_order: target.next_order, exercise_order: target.next_order };
    for (const type of ["domain", "category", "section"]) {
      for (const field of ["name", "color", "icon_url", "short_note", "note"]) {
        copy[`${type}_${field}`] = ancestry[type]?.[field] ?? null;
      }
      copy[`${type}_order`] = ancestry[type]?.node_order ?? null;
    }
    const id = randomUUID();
    writes.push([id, target.plan_session_id, target.id, ...values(copy, ITEM_FIELDS)]);
    links.push([target.plan_session_id, id, source.id]);
  }
  await insertRows(client, "plan_items", `id, plan_session_id, plan_node_id, ${ITEM_FIELDS.join(", ")}`, writes);
  await insertRows(client, "builder_weekly_group_items", "session_id, item_id, group_item_id", links);
  return true;
}

export async function patchWeeklyGroupExercise(client, sourcePlanId, targetPlanIds, { id, fields }) {
  const { rows: [source] } = await client.query(
    `select i.*, g.group_item_id, s.group_session_id
     from plans.builder_weekly_group_items g
     join plans.plan_items i on i.id=g.item_id and i.plan_session_id=g.session_id
     join plans.builder_weekly_group_sessions s on s.session_id=g.session_id and s.plan_id=$1
     where i.id=$2`, [sourcePlanId, id],
  );
  if (!source || Object.entries(fields).some(([key, value]) => source[key] !== value)) return false;
  const { rows: targets } = await client.query(
    `select g.item_id from plans.builder_weekly_group_sessions s
     join plans.builder_weekly_group_items g on g.session_id=s.session_id and g.group_item_id=$3
     join plans.plan_items i on i.id=g.item_id and i.plan_session_id=g.session_id
     where s.plan_id=any($1::uuid[]) and s.group_session_id=$2`, [targetPlanIds, source.group_session_id, source.group_item_id],
  );
  if (targets.length !== targetPlanIds.length) return false;
  const changed = ["sets", "reps", "load", "description"].filter(field => Object.hasOwn(fields, field));
  if (changed.length && targets.length) {
    const columns = changed.map((column, index) => `${column} = $${index + 2}`).join(", ");
    await client.query(`update plans.plan_items set ${columns}, updated_at=now() where id=any($1::uuid[])`,
      [targets.map(target => target.item_id), ...changed.map(field => fields[field])]);
  }
  return true;
}
