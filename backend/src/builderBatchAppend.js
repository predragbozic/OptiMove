import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { programCoverPath } from "./routes/programCovers.js";
import { insertRows, ITEM_FIELDS } from "./builderTreeBatch.js";
import { completeCopiedExerciseImages } from "./exerciseSnapshotMedia.js";

const dayFields = ["date", "day_order", "day_note", "block_index", "block_order", "block_name", "block_type"];
const sessionFields = ["am_pm", "bta", "session_time", "session_order", "name", "rpe_enabled", "training_load_enabled"];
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
    "select id, week_start, builder_cover_key, cover_image_url from plans.plans where id=any($1::uuid[])", [planIds],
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

export async function appendWeeklyBatchSession(client, sourceId, siblingIds, sessionId) {
  const trees = await loadBatchTrees(client, [sourceId, ...siblingIds]);
  const source = trees.get(sourceId);
  const session = source?.sessions.find(row => row.id === sessionId);
  if (!session || !hasCanonicalWeeklyDays(source) || source.nodes.some(row => row.plan_session_id === sessionId)
      || source.items.some(row => row.plan_session_id === sessionId)) return null;
  const base = indexTree(source.days, source.sessions.filter(row => row.id !== sessionId), source.nodes, source.items, new Set());
  const withNew = indexTree(source.days, source.sessions, source.nodes, source.items, new Set());
  if (!base || !withNew) return null;
  const dayPath = base.ids.get(session.plan_day_id);
  const writes = [];
  const copies = new Map();
  for (const planId of siblingIds) {
    const sibling = trees.get(planId);
    if (!hasCanonicalWeeklyDays(sibling)) return null;
    const target = indexTree(sibling.days, sibling.sessions, sibling.nodes, sibling.items, new Set());
    if (target?.result.size !== base.result.size) return null;
    for (const [path, entry] of base.result) {
      if (!isDeepStrictEqual(entry.values, target.result.get(path)?.values)) return null;
    }
    const targetId = randomUUID();
    writes.push([targetId, target.result.get(dayPath).row.id, ...values(session, sessionFields)]);
    copies.set(planId, new Map([[sessionId, targetId]]));
  }
  await insertRows(client, "plan_sessions", `id, plan_day_id, ${sessionFields.join(", ")}`, writes);
  return copies;
}
