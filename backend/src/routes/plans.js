import { decorateMediaRows } from '../exerciseMedia.js';
import { decoratePlanItemEnglish } from '../planItemEnglish.js';
import { Router } from "express";
import { query } from "../db.js";
import { buildProgramData, buildWeeks } from "../utils/grouping.js";
import { canAccessPlan, canViewProgramsAt } from "../access.js";
import { hasTemplateAccessRecord, isPublicLibraryTemplate, needsTemplateApproval } from "../programAccessPolicy.js";
import { linkedSessionTimes } from "../linkedSessionTimes.js";
import { coachModuleGate, handOnReadsRefuseWrites, viewEntryGate } from "../moduleView.js";

const router = Router();

// Roles V-7 (docs/ai/roles-v-steps-plan.md, "V-7 design"): a view workspace with programs.view opens a public Program
// Library template's program (GET /:planId/program) and nothing else here; a missing id and one it may not open answer
// the same 403. An unlisted read (/:planId/weekly) is handed on and answers as before. In a club or team workspace the
// module needs programs.view there (coachModuleGate, R4 section 6).
router.use(viewEntryGate("programs", [{ method: "GET", path: "/:planId/program" }], { refuse: handOnReadsRefuseWrites }));
router.use(coachModuleGate("programs", { allowed: canViewProgramsAt }));

router.get("/:planId/weekly", async (req, res, next) => {
  try {
    if (!(await canAccessPlan(query, req, req.params.planId))) return res.status(403).json({ error: "Forbidden" });
    // Mirrors plans.v_weekly_plan_items's own internal ORDER BY exactly (see
    // migrations_v2/202608231000_weekly_plan_items_hierarchy_order.sql) -
    // same reasoning as loadWeeklyData() in athletes.js: a `select *` from a
    // view is not guaranteed pre-sorted for the caller, so this outer query
    // must re-apply the same order (day_order + hierarchy included) or the
    // view's fix would be silently undone here.
    const result = await query(
      `
      select *
      from plans.v_weekly_plan_items
      where plan_id = $1
      order by date, day_order, session_order, hierarchy_sort_path, item_order, plan_item_id, plan_node_id
      `,
      [req.params.planId],
    );
    await decorateMediaRows(result.rows,'plan_item',query);
    await decoratePlanItemEnglish(result.rows, query);
    // K3 / K2c-3: a session without its own time shows its linked event's time.
    await linkedSessionTimes({ query }, result.rows);
    res.json({
      mode: "date",
      weeks: buildWeeks(result.rows),
      rows: result.rows,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/:planId/program", async (req, res, next) => {
  try {
    if (req.moduleView?.module === "programs") {
      if (!(await isPublicLibraryTemplate(query, req.params.planId))) return res.status(403).json({ error: "Forbidden" });
      const viewSummary = await query("select * from plans.v_plan_summary where plan_id = $1", [req.params.planId]);
      if (!viewSummary.rows.length) return res.status(403).json({ error: "Forbidden" });
      return res.json(await programAnswer(viewSummary.rows[0], req.params.planId));
    }
    const summary = await query("select * from plans.v_plan_summary where plan_id = $1", [req.params.planId]);
    if (!summary.rows.length) return res.status(404).json({ error: "Plan not found" });
    const canReadPlan = await canAccessPlan(query, req, req.params.planId);
    const hasAccessRecord = await hasTemplateAccessRecord(query, req, summary.rows[0], req.params.planId);
    if (!canReadPlan && !hasAccessRecord) return res.status(403).json({ error: "Forbidden" });
    if (await needsTemplateApproval(query, req, summary.rows[0], req.params.planId)) {
      return res.status(403).json({ error: "Program access requires coach approval." });
    }

    res.json(await programAnswer(summary.rows[0], req.params.planId));
  } catch (error) {
    next(error);
  }
});

// Keep day/session identity independent of their labels. Indexes reference
// the existing, ordered rows array, without sending another copy of every exercise.
function templateSchedule(rows) {
  const templateDays = [];
  const items = [];
  let dayId, sessionId;
  for (const row of rows) {
    if (row.preview_day !== dayId) {
      dayId = row.preview_day;
      sessionId = null;
      templateDays.push({
        index: row.preview_index, name: row.preview_label || "", kind: row.preview_kind,
        note: row.preview_note || "", sessions: [],
      });
    }
    if (!row.preview_session) continue;
    const sessions = templateDays.at(-1).sessions;
    if (row.preview_session !== sessionId) {
      sessionId = row.preview_session;
      sessions.push({
        name: row.preview_name || "", amPm: row.preview_slot || "", bta: row.preview_phase || "",
        time: String(row.preview_time || "").slice(0, 5), itemIndexes: [],
      });
    }
    if (row.plan_item_id) {
      sessions.at(-1).itemIndexes.push(items.length);
      items.push(row);
    }
  }
  return { templateDays, items };
}

async function programAnswer(summaryRow, planId) {
  if (summaryRow.is_template && summaryRow.plan_type === "program") {
    // The item view alone drops empty days. Read the schedule and the same
    // authorized item rows in one snapshot. Keep draft/inactive exclusions
    // even for days with no match in the view.
    const { rows } = await query(
      `select i.*, d.id as preview_day, d.block_index as preview_index,
              d.block_name as preview_label, d.block_type as preview_kind, d.day_note as preview_note,
              s.id as preview_session, s.name as preview_name, s.am_pm as preview_slot,
              s.bta as preview_phase, s.session_time as preview_time
       from plans.plans p
       join plans.plan_days d on d.plan_id = p.id
       left join plans.plan_sessions s on s.plan_day_id = d.id
       left join plans.v_program_plan_items i on i.plan_id = p.id
             and i.plan_block_id = d.id and i.plan_session_id = s.id
       left join plans.v_plan_node_sort_path nsp on nsp.plan_node_id = i.plan_node_id
       where p.id = $1 and p.is_template and p.plan_type = 'program'
             and coalesce(p.is_active, true) and not coalesce(p.is_edit_draft, false)
       order by d.block_order nulls last, d.block_index, d.id,
                s.session_order nulls last, s.id, nsp.sort_path, i.item_order, i.plan_item_id`,
      [planId],
    );
    const { templateDays, items } = templateSchedule(rows);
    await decorateMediaRows(items, 'plan_item', query);
    await decoratePlanItemEnglish(items, query);
    return { ...buildProgramData(summaryRow, items), templateDays };
  }
  const items = await query(
    `
    select *
    from plans.v_program_plan_items
    where plan_id = $1
    order by block_index, session_order, item_order
    `,
    [planId],
  );
  await decorateMediaRows(items.rows,'plan_item',query);
  await decoratePlanItemEnglish(items.rows, query);
  return buildProgramData(summaryRow, items.rows);
}

export default router;
