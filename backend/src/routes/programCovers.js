import { canAccessPlan } from "../access.js";
import { query } from "../db.js";
import { createProgramCoverStore } from "../programCoverStorage.js";

const store = createProgramCoverStore();

export function programCoverPath(planId) {
  return `/api/program-covers/${encodeURIComponent(planId)}`;
}

export async function readProgramCover(req, res, next) {
  const planId = req.params.planId;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(planId)) {
    return res.status(404).json({ error: "notFound" });
  }
  try {
    const result = await query(
      `select builder_cover_key, status, is_edit_draft
       from plans.plans
       where id = $1 and plan_type = 'program' and builder_cover_key is not null and cover_image_url = $2
         and (coalesce(is_active, true) or is_edit_draft = true)`,
      [planId, programCoverPath(planId)],
    );
    const plan = result.rows[0];
    const draft = plan && (plan.status === "draft" || plan.is_edit_draft);
    if (!plan || (draft && !req.authz?.capabilities?.coachWorkspace)
      || !(await canAccessPlan(query, req, planId, { editable: Boolean(draft) }))) {
      return res.status(404).json({ error: "notFound" });
    }
    if (!store) return res.status(503).json({ error: "coverStorageUnavailable" });
    const image = await store.get(plan.builder_cover_key);
    if (!image) return res.status(404).json({ error: "notFound" });
    return res.set("Cache-Control", "private, no-store").type("image/webp").send(image);
  } catch (error) {
    return next(error);
  }
}
