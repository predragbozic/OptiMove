import { randomUUID } from "node:crypto";
import { completeCopiedExerciseImages } from "./exerciseSnapshotMedia.js";

const NODE_COLUMNS = "plan_session_id, parent_id, node_type, name, color, icon_url, short_note, note, node_order";
export const ITEM_FIELDS = [
  "video_source", "video_asset_id", "image_source", "image_asset_id",
  "item_type", "exercise_id", "title", "description", "short_note", "note", "image_url", "video_url",
  "sets", "reps", "load", "item_order", "exercise_order", "source_row_ref",
  "domain_name", "category_name", "section_name", "domain_color", "category_color", "section_color",
  "domain_icon_url", "category_icon_url", "section_icon_url", "domain_short_note", "category_short_note", "section_short_note",
  "domain_note", "category_note", "section_note", "domain_order", "category_order", "section_order",
];

// Bound parameter count and memory even when a coach copies a large program.
export async function insertRows(client, table, columns, rows, returning = false) {
  const created = [];
  for (let offset = 0; offset < rows.length; offset += 500) {
    const batch = rows.slice(offset, offset + 500);
    const params = batch.flat();
    let parameter = 0;
    const values = batch.map((row) => `(${row.map(() => `$${++parameter}`).join(", ")})`);
    const result = await client.query(
      `insert into plans.${table} (${columns}) values ${values.join(", ")}${returning ? " returning id" : ""}`,
      params,
    );
    if (returning) created.push(...result.rows);
  }
  return created;
}

export async function loadBuilderSessionContents(client, sessionIds) {
  const nodes = await client.query(
    "select * from plans.plan_nodes where plan_session_id = any($1::uuid[]) order by node_order",
    [sessionIds],
  );
  const items = await client.query(
    "select * from plans.plan_items where plan_session_id = any($1::uuid[]) order by item_order",
    [sessionIds],
  );
  return { nodes: nodes.rows, items: items.rows };
}

// All sessions share one read and one insert per tree level, not per session.
export async function copyBuilderSessionContents(client, sessionMap, copyLegacySession, sourceContent) {
  if (!sessionMap.size) return;
  const sessionIds = [...sessionMap.keys()];
  const { nodes, items: sourceItems } = sourceContent ?? await loadBuilderSessionContents(client, sessionIds);
  const items = await completeCopiedExerciseImages(client.query.bind(client), sourceItems,
    (item) => sessionMap.get(item.plan_session_id));
  const sessionsWithNodes = new Set(nodes.map((node) => node.plan_session_id));
  const children = new Map();
  for (const node of nodes) {
    const key = node.parent_id || `root:${node.plan_session_id}`;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(node);
  }
  const nodeMap = new Map();
  const sourceNodes = new Map(nodes.map((node) => [node.id, node]));
  let parents = sessionIds.map((id) => `root:${id}`);
  while (parents.length) {
    const level = parents.flatMap((id) => children.get(id) || []).filter((node) =>
      !node.parent_id || sourceNodes.get(node.parent_id)?.plan_session_id === node.plan_session_id,
    );
    if (!level.length) break;
    const created = await insertRows(client, "plan_nodes", NODE_COLUMNS, level.map((node) => [
      sessionMap.get(node.plan_session_id), node.parent_id ? nodeMap.get(node.parent_id) : null,
      node.node_type, node.name, node.color, node.icon_url, node.short_note, node.note, node.node_order,
    ]), true);
    level.forEach((node, index) => nodeMap.set(node.id, created[index].id));
    parents = level.map((node) => node.id);
  }

  const legacyItems = new Map();
  const copiedItems = [];
  for (const item of items) {
    if (!sessionsWithNodes.has(item.plan_session_id)) {
      if (!legacyItems.has(item.plan_session_id)) legacyItems.set(item.plan_session_id, []);
      legacyItems.get(item.plan_session_id).push(item);
      continue;
    }
    const targetNode = nodeMap.get(item.plan_node_id);
    if (!targetNode || sourceNodes.get(item.plan_node_id)?.plan_session_id !== item.plan_session_id) continue;
    copiedItems.push([sessionMap.get(item.plan_session_id), targetNode, ...ITEM_FIELDS.map((field) => item[field] ?? (field.endsWith('_source')?'legacy':null))]);
  }
  await insertRows(client, "plan_items", `plan_session_id, plan_node_id, ${ITEM_FIELDS.join(", ")}`, copiedItems);
  for (const [sourceId, rows] of legacyItems) {
    await copyLegacySession(client, sourceId, sessionMap.get(sourceId), rows);
  }
}

// Same child-before-parent delete order, in four queries for the whole plan.
// Caller owns the transaction and authorization; the plan row is retained.
export async function deleteBuilderPlanContent(client, planId) {
  const condition = Array.isArray(planId) ? "= any($1::uuid[])" : "= $1";
  const days = `select id from plans.plan_days where plan_id ${condition}`;
  const sessions = `select ps.id from plans.plan_sessions ps join plans.plan_days pd on pd.id = ps.plan_day_id where pd.plan_id ${condition}`;
  await client.query(`delete from plans.plan_items where plan_session_id in (${sessions})`, [planId]);
  await client.query(`delete from plans.plan_nodes where plan_session_id in (${sessions})`, [planId]);
  await client.query(`delete from plans.plan_sessions where plan_day_id in (${days})`, [planId]);
  await client.query(`delete from plans.plan_days where plan_id ${condition}`, [planId]);
}

export async function loadBuilderDaySessions(client, dayIds) {
  if (!dayIds.length) return [];
  const { rows } = await client.query(
    "select * from plans.plan_sessions where plan_day_id = any($1::uuid[]) order by plan_day_id, session_order",
    [dayIds],
  );
  return rows;
}

export async function copyBuilderDaySessions(client, dayMap, { preserveLogicalId = false, copyExplicit = false, sourceSessions = null } = {}) {
  if (!dayMap.size) return new Map();
  const sessions = sourceSessions ?? await loadBuilderDaySessions(client, [...dayMap.keys()]);
  const fields = ["am_pm", "bta", "session_time", "session_order", "name", "rpe_enabled", "training_load_enabled"];
  if (preserveLogicalId) fields.push("logical_session_id");
  // Only an edit round-trip or the chosen members of this weekly batch.
  if (preserveLogicalId || copyExplicit) fields.push("rpe_explicit");
  const copies = new Map(sessions.map(session => [session.id, randomUUID()]));
  await insertRows(client, "plan_sessions", `id, plan_day_id, ${fields.join(", ")}`,
    sessions.map(session => [copies.get(session.id), dayMap.get(session.plan_day_id), ...fields.map(field => session[field])]));
  return copies;
}

export async function updateBuilderWeeklyDays(client, days, weekStart) {
  if (!days.length) return;
  await client.query(
    `update plans.plan_days pd
     set date = $2::date + (d.weekday - 1), block_name = d.block_name,
         block_type = d.block_type, day_note = d.day_note, block_order = d.block_order, updated_at = now()
     from jsonb_to_recordset($1::jsonb) as d(id uuid, weekday integer, block_name text, block_type text, day_note text, block_order numeric)
     where pd.id = d.id`,
    [JSON.stringify(days), weekStart],
  );
}
