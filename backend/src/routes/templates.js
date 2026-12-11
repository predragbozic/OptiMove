import { Router } from "express";
import { pool, query } from "../db.js";
import { assertExerciseReuseAllowed, lockExerciseReuse, withExerciseReuseTransaction } from "../exerciseAccess.js";
import { canAccessAllAthletes, canAccessAthlete, canViewProgramsAt } from "../access.js";
import { isPlatformAdministrator } from "../authz.js";
import { assertProgramAssignmentHeld, assertProgramEditOwnership, lockProgramEditActor, recordProgramAssignmentUse, recordProgramEditUse, refuseProgramEdit } from "../programEditAccess.js";
import { createNotification } from "../notifications.js";
import { currentProgramWorkspace, privateOrganizationTemplateScopeSql } from "../programTemplateWorkspace.js";
import { NO_VIEWER_ID, coachModuleGate, handOnReadsRefuseWrites, viewEntryGate } from "../moduleView.js";
import {
  accessExpiresAt,
  accessTypeForLicense,
  canEditTemplate,
  canUseTemplate,
  isPublicLibraryTemplate,
  PUBLIC_LIBRARY_TEMPLATE_SQL,
  licenseSnapshot,
  loadAthleteLibraryAccess,
  requireUsedProgramAccess,
  templateScopesForUser,
} from "../programAccessPolicy.js";

import { nativeProgramRpeScope } from "../programRpeSettingsAccess.js";
import { isAthleteInWorkspaceScope } from "../trainingLoadAccess.js";

const router = Router();

// Roles V-7 (docs/ai/roles-v-steps-plan.md, "V-7 design"): a view workspace (club_view / team_view) with programs.view
// reads the PUBLIC Program Library only - the list, its filter options and a template's reviews - bound to NO_VIEWER_ID,
// so nothing of its own (templates, access, requests) and no management count is in the answer. An unlisted read is
// handed on as before; every write is 403 and never runs. In a club or team workspace the module needs programs.view
// there (coachModuleGate, R4 section 6).
router.use(viewEntryGate("programs", [
  { method: "GET", path: "/" }, { method: "GET", path: "/options" },
  { method: "GET", path: "/:planId/reviews" }, { method: "GET", path: "/:planId/tags" },
], { refuse: handOnReadsRefuseWrites }));
router.use(coachModuleGate("programs", { allowed: canViewProgramsAt }));
const isProgramsView = (req) => req.moduleView?.module === "programs";

// The keys of a template row a view workspace never receives: the author's e-mail, the account's own access and request
// state, and the author's management counts (pending requests, assigned athletes).
export const VIEW_TEMPLATE_HIDDEN_KEYS = Object.freeze([
  "creator_email", "user_access_status", "user_access_type", "user_access_used_at", "user_access_expires_at",
  "pending_access_count", "assigned_count",
]);
function viewTemplateRow(row) {
  const out = { ...row };
  for (const keyName of VIEW_TEMPLATE_HIDDEN_KEYS) delete out[keyName];
  if (out.creator_name && out.creator_name === row.creator_email) out.creator_name = "Coach";
  return out;
}

router.get("/", async (req, res, next) => {
  try {
    const viewer = isProgramsView(req);
    const allowedScopes = new Set(["all", "my_programs", "workspace", "my", "team", "club", "optimove", "marketplace"]);
    const requestedScope = allowedScopes.has(String(req.query.scope || "")) ? String(req.query.scope) : "my_programs";
    const search = text(req.query.search);
    const category = text(req.query.category);
    const tag = text(req.query.tag);
    const pricing = normalizeChoice(req.query.pricing, ["all", "free", "paid"], "all");
    const active = !viewer && req.authz?.isAthlete ? await currentProgramWorkspace(req, query) : null;
    const athleteAccess = viewer || (active && active.type !== "athlete")
      ? null
      : await loadAthleteLibraryAccess(query, req);
    const visibleScopes = templateScopesForUser(athleteAccess);
    const params = [
      viewer ? NO_VIEWER_ID : req.user.id,
      viewer ? false : canAccessAllAthletes(req),
      requestedScope,
      search,
      category,
      tag,
      pricing,
      Boolean(athleteAccess),
      athleteAccess?.athlete_id || null,
      athleteAccess?.can_view_coach_library === true,
      athleteAccess?.can_view_team_library === true,
      athleteAccess?.can_view_club_library === true,
      athleteAccess?.can_view_optimove_library === true,
      athleteAccess?.can_view_marketplace === true,
      athleteAccess?.free_only !== false,
      viewer,
    ];
    const workspaceFilter = viewer || athleteAccess ? "true" : await privateOrganizationTemplateScopeSql(req, params, query);
    const result = await query(
      `
      select ps.*,
        p.note as description,
        p.created_by_user_id,
        creator_profile.id as creator_profile_id,
        creator_profile.photo_url as creator_photo_url,
        creator_profile.headline as creator_headline,
        coalesce(nullif(creator.display_name, ''), nullif(creator.full_name, ''), creator.email) as creator_name,
        creator.email as creator_email,
        coalesce(creator_clubs.club_ids, '[]'::jsonb) as creator_club_ids,
        coalesce(creator_clubs.club_names, '') as creator_club_names,
        reviews.average_rating,
        coalesce(reviews.review_count, 0)::int as review_count,
        user_access.status as user_access_status,
        user_access.access_type as user_access_type,
        user_access.used_at as user_access_used_at,
        user_access.expires_at as user_access_expires_at,
        max(template_days.total) as template_day_count,
        max(template_days.weekly) as template_week_day_count,
        max(template_days.last_index) as template_last_index,
        coalesce(max(access_requests.pending_count), 0)::int as pending_access_count,
        coalesce(max(assigned_access.assigned_count), 0)::int as assigned_count,
        coalesce(
          jsonb_agg(distinct jsonb_build_object('id', t.id, 'name', t.name))
            filter (where t.id is not null),
          '[]'::jsonb
        ) as tags
      from plans.v_plan_summary ps
      join plans.plans p on p.id = ps.plan_id
      left join public.users creator on creator.id = p.created_by_user_id
      left join public.coach_profiles creator_profile on creator_profile.user_id = p.created_by_user_id and creator_profile.is_active = true
      left join lateral (
        select
          jsonb_agg(distinct c.id) filter (where c.id is not null) as club_ids,
          string_agg(distinct c.name, ', ' order by c.name) filter (where c.id is not null) as club_names
        from public.user_club_roles ucr
        join public.clubs c on c.id = ucr.club_id and coalesce(c.is_active, true)
        where ucr.user_id = p.created_by_user_id
          and ucr.is_active = true
      ) creator_clubs on true
      left join lateral (
        select round(avg(pr.rating)::numeric, 1) as average_rating,
               count(*)::int as review_count
        from library.program_reviews pr
        where pr.plan_id = p.id
          and pr.status = 'published'
      ) reviews on true
      left join lateral (
        select pa.status, pa.access_type, pa.used_at, pa.expires_at
        from library.program_access pa
        where pa.plan_id = p.id
          and pa.user_id = $1
          and pa.status <> 'revoked'
          and (pa.expires_at is null or pa.expires_at > now())
        order by case pa.status
          when 'completed' then 4
          when 'used' then 3
          when 'accessed' then 2
          when 'requested' then 1
          when 'rejected' then 1
          else 0
        end desc,
        pa.updated_at desc
        limit 1
      ) user_access on true
      left join lateral (
        select count(*)::int as pending_count
        from library.program_access pa
        where pa.plan_id = p.id
          and pa.status = 'requested'
      ) access_requests on true
      left join lateral (
        select count(*)::int as assigned_count
        from library.program_access pa
        where pa.plan_id = p.id
          and pa.status in ('accessed', 'used', 'completed')
          and (pa.expires_at is null or pa.expires_at > now())
      ) assigned_access on true
      -- A weekly program template (docs/ai/weekly-program-template-plan.md):
      -- every block is a template_week_day.
      left join lateral (
        select count(*)::int as total,
               count(*) filter (where pd.block_type = 'template_week_day')::int as weekly,
               coalesce(max(pd.block_index), 0)::int as last_index
        from plans.plan_days pd
        where pd.plan_id = p.id
      ) template_days on true
      left join library.program_tags pt on pt.plan_id = p.id
      left join library.program_tag_definitions t on t.id = pt.tag_id and t.is_active = true
      where ps.plan_type = 'program'
        and ps.is_template = true
        and ${workspaceFilter}
        and (
          (not $8::boolean and ($2::boolean or p.created_by_user_id = $1 or p.visibility = 'public'))
          or (
            $8::boolean
            and (not $15::boolean or coalesce(ps.is_free, true))
            and coalesce(ps.status, 'active') not in ('draft', 'archived')
            and coalesce(p.library_scope, 'my') <> 'workspace'
            and (
              (coalesce(p.library_scope, 'my') = 'my' and $10::boolean and coalesce(ps.athlete_can_view_directly, false) and exists (
                select 1
                from public.user_athletes coach_rel
                where coach_rel.athlete_id = $9
                  and coach_rel.user_id = p.created_by_user_id
                  and coach_rel.relationship_type = 'coach'
                  and coach_rel.is_active = true
              ))
              -- Keyed off the viewer athlete's ACTIVE athlete_memberships
              -- rows, not the legacy athletes.club_id/team_id pointer - an
              -- athlete can hold several active team/club memberships at
              -- once, and an archived one must never keep unlocking a scope
              -- it no longer belongs to.
              or (coalesce(p.library_scope, 'my') = 'team' and $11::boolean and coalesce(ps.athlete_can_view_directly, false) and p.visibility in ('team', 'club', 'public') and exists (
                select 1
                from public.athlete_memberships viewer_team_membership
                join public.user_team_roles creator_team
                  on creator_team.team_id = viewer_team_membership.team_id
                 and creator_team.user_id = p.created_by_user_id
                 and creator_team.is_active = true
                where viewer_team_membership.athlete_id = $9
                  and viewer_team_membership.membership_type = 'team'
                  and viewer_team_membership.status = 'active'
              ))
              or (coalesce(p.library_scope, 'my') = 'club' and $12::boolean and coalesce(ps.athlete_can_view_directly, false) and p.visibility in ('club', 'public') and exists (
                select 1
                from public.athlete_memberships viewer_club_membership
                join public.user_club_roles creator_club
                  on creator_club.club_id = viewer_club_membership.club_id
                 and creator_club.user_id = p.created_by_user_id
                 and creator_club.is_active = true
                where viewer_club_membership.athlete_id = $9
                  and viewer_club_membership.membership_type = 'club'
                  and viewer_club_membership.status = 'active'
              ))
              or (coalesce(p.library_scope, 'my') = 'optimove' and $13::boolean and coalesce(ps.athlete_can_view_directly, false) and p.visibility = 'public')
              or (coalesce(p.library_scope, 'my') = 'marketplace' and $14::boolean and coalesce(ps.athlete_can_view_directly, false) and p.visibility = 'public')
            )
          )
          or (
            $8::boolean
            and coalesce(ps.status, 'active') not in ('draft', 'archived')
            and coalesce(p.library_scope, 'my') <> 'workspace'
            and user_access.status in ('requested', 'rejected', 'accessed', 'used', 'completed')
          )
        )
        -- Roles V-7: a view workspace reads published public templates only (never a workspace-scope one).
        and (not $16::boolean or (${PUBLIC_LIBRARY_TEMPLATE_SQL}))
        and (
          $3 = 'all'
          or coalesce(p.library_scope, 'my') = $3
          or ($3 = 'my_programs' and coalesce(p.library_scope, 'my') in ('workspace', 'my', 'team', 'club'))
        )
        and ($4 = '' or ps.plan_name ilike '%' || $4 || '%' or coalesce(ps.source_external_id, '') ilike '%' || $4 || '%')
        and ($5 = '' or coalesce(ps.library_category, '') = $5)
        and ($6 = '' or exists (
          select 1
          from library.program_tags fpt
          join library.program_tag_definitions ft on ft.id = fpt.tag_id
          where fpt.plan_id = p.id
            and ft.is_active = true
            and ft.name ilike '%' || $6 || '%'
        ))
        and ($7 = 'all' or ($7 = 'free' and coalesce(ps.is_free, true)) or ($7 = 'paid' and not coalesce(ps.is_free, true)))
      group by ps.plan_id, ps.plan_type, ps.is_template, ps.plan_name, ps.status, ps.source_type, ps.source_external_id,
        ps.week_start, ps.week_end, ps.start_date, ps.valid_until, ps.duration_days, ps.program_order,
        ps.athlete_uuid, ps.athlete_id, ps.athlete_source_external_id, ps.athlete_name, ps.athlete_image_url,
        ps.block_or_day_count, ps.session_count, ps.item_count, ps.matched_exercise_count, ps.item_without_exercise_id_count,
        ps.library_scope, ps.library_category, ps.cover_image_url, ps.is_free, ps.price_cents, ps.available_until, ps.owner_type, ps.visibility,
        ps.access_model, ps.access_duration_days, ps.subscription_period, ps.can_copy, ps.can_edit_copy, ps.can_assign_to_athlete,
        ps.athlete_can_view_directly, ps.requires_approval,
        p.note, p.created_by_user_id, creator_profile.id, creator_profile.photo_url, creator_profile.headline,
        creator.display_name, creator.full_name, creator.email, creator_clubs.club_ids, creator_clubs.club_names,
        reviews.average_rating, reviews.review_count,
        user_access.status, user_access.access_type, user_access.used_at, user_access.expires_at
      order by coalesce(ps.library_category, 'General'), ps.source_external_id, ps.program_order nulls last, ps.plan_name
      `,
      params,
    );
    const kind = normalizeChoice(req.query.kind, ["all", "weekly", "blocks"], "all");
    const templates = result.rows.map(({ template_day_count: total, template_week_day_count: weekly, template_last_index: lastIndex, ...row }) => {
      const isWeekly = Number(total) > 0 && Number(weekly) === Number(total);
      return { ...row, template_kind: isWeekly ? "weekly" : "blocks", week_count: isWeekly ? Math.ceil(Number(lastIndex) / 7) : 0 };
    }).filter((row) => kind === "all" || row.template_kind === kind)
      .map((row) => (viewer ? viewTemplateRow(row) : row));
    res.json({ scope: requestedScope, allowedScopes: visibleScopes, templates });
  } catch (error) {
    next(error);
  }
});

router.get("/options", async (req, res, next) => {
  try {
    const viewer = isProgramsView(req);
    // A view workspace: the public templates' options only (NO_VIEWER_ID), with no creator e-mail.
    const libraryParams = viewer ? [NO_VIEWER_ID, false] : [req.user.id, canAccessAllAthletes(req)];
    const visibilitySql = viewer
      ? `(${PUBLIC_LIBRARY_TEMPLATE_SQL})`
      : await privateOrganizationTemplateScopeSql(req, libraryParams, query);
    const [categories, tags, creators, clubs] = await Promise.all([
      query(
        `
        select distinct library_category as name
        from plans.plans p
        where p.plan_type = 'program'
          and p.is_template = true
          and coalesce(p.is_active, true)
          and nullif(trim(p.library_category), '') is not null
          and ($2::boolean or p.created_by_user_id = $1 or p.visibility = 'public')
          and ${visibilitySql}
        order by library_category
        `,
        libraryParams,
      ),
      query(
        `
        select distinct t.name
        from library.program_tag_definitions t
        join library.program_tags pt on pt.tag_id = t.id
        join plans.plans p on p.id = pt.plan_id
        where t.is_active = true
          and p.plan_type = 'program'
          and p.is_template = true
          and coalesce(p.is_active, true)
          and ($2::boolean or p.created_by_user_id = $1 or p.visibility = 'public')
          and ${visibilitySql}
        order by t.name
        `,
        libraryParams,
      ),
      query(
        `
        select distinct
          p.created_by_user_id as id,
          coalesce(nullif(u.display_name, ''), nullif(u.full_name, ''), u.email) as name,
          u.email
        from plans.plans p
        join public.users u on u.id = p.created_by_user_id
        where p.plan_type = 'program'
          and p.is_template = true
          and coalesce(p.is_active, true)
          and ($2::boolean or p.created_by_user_id = $1 or p.visibility = 'public')
          and ${visibilitySql}
        order by name, u.email
        `,
        libraryParams,
      ),
      query(
        `
        select distinct c.id, c.name
        from plans.plans p
        join public.user_club_roles ucr on ucr.user_id = p.created_by_user_id and ucr.is_active = true
        join public.clubs c on c.id = ucr.club_id and coalesce(c.is_active, true)
        where p.plan_type = 'program'
          and p.is_template = true
          and coalesce(p.is_active, true)
          and ($2::boolean or p.created_by_user_id = $1 or p.visibility = 'public')
          and ${visibilitySql}
        order by c.name
        `,
        libraryParams,
      ),
    ]);
    res.json({
      categories: categories.rows.map((row) => row.name).filter(Boolean),
      tags: tags.rows.map((row) => row.name).filter(Boolean),
      creators: viewer ? creators.rows.map(({ id, name, email }) => ({ id, name: name && name !== email ? name : "Coach" })) : creators.rows,
      clubs: clubs.rows,
    });
  } catch (error) {
    next(error);
  }
});

async function withEditableTemplate(req, planId, exerciseReuse, write) {
  const client = await pool.connect();
  const runQuery = client.query.bind(client);
  try {
    await client.query("begin");
    if (exerciseReuse) await lockExerciseReuse(client);
    const writer = await lockProgramEditActor(client, req);
    const { rows: [plan] } = await runQuery(
      "select id,plan_type,status,library_scope,visibility,athlete_can_view_directly from plans.plans where id=$1 for update",
      [planId],
    );
    if (!plan || !await canEditTemplate(runQuery, writer.actor, planId)) throw refuseProgramEdit(404, "Template not found.");
    await assertProgramEditOwnership(client, writer.scope, plan);
    const outcome = await write(client, plan, writer);
    await recordProgramEditUse(client, outcome?.rowCount !== 0 && writer.checked);
    if (outcome?.publishes && outcome.rowCount) await recordProgramAssignmentUse(client, writer);
    await client.query("commit");
    return outcome;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

router.patch("/:planId/metadata", async (req, res, next) => {
  try {
    const planId = req.params.planId;
    if (!(await canEditTemplate(query, req, planId))) return res.status(404).json({ error: "Template not found." });

    const requestedScope = normalizeLibraryScope(req.body?.libraryScope);
    const isFree = req.body?.isFree !== false && req.body?.isFree !== "false";
    const priceCents = isFree ? null : Math.max(0, Math.round(Number(req.body?.priceCents || 0)));
    const requestedStatus = normalizeProgramStatus(req.body?.programStatus);
    const libraryCategory = textOrNull(req.body?.libraryCategory);
    const hasCoverImageUrl = Object.hasOwn(req.body ?? {}, "coverImageUrl");
    const coverImageUrl = textOrNull(req.body?.coverImageUrl);
    const description = textOrNull(req.body?.description);
    const availableUntil = dateTextOrNull(req.body?.availableUntil);
    const accessModel = normalizeChoice(
      req.body?.accessModel,
      ["free_forever", "one_time_forever", "time_limited", "subscription", "assigned", "trial"],
      isFree ? "free_forever" : "one_time_forever",
    );
    const accessDurationDays = positiveIntegerOrNull(req.body?.accessDurationDays);
    const subscriptionPeriod = accessModel === "subscription"
      ? normalizeChoice(req.body?.subscriptionPeriod, ["month", "year"], "month")
      : null;
    const result = await withEditableTemplate(req, planId, true, async (client, current, writer) => {
      // Only the current workspace can authorize a new publication.
      const metadataPolicy = await resolveProgramMetadataPolicy(writer.actor, {
        scope: requestedScope,
        status: requestedStatus,
        athleteCanViewDirectly: booleanValue(req.body?.athleteCanViewDirectly, false),
      });
      if (!metadataPolicy.ok) throw refuseProgramEdit(403, metadataPolicy.error);
      const publishes = metadataPublishes(current, metadataPolicy);
      if (publishes) {
        await assertProgramAssignmentHeld(client, writer, { publishes: true });
      }
      if (metadataPolicy.status === "active" &&
          ((current.library_scope || "my") !== metadataPolicy.scope ||
           (current.visibility || "private") !== metadataPolicy.visibility ||
           (!current.athlete_can_view_directly && metadataPolicy.athleteCanViewDirectly) ||
           (current.status || "active") !== "active")) {
        await assertExerciseReuseAllowed(client, req.user.id, { planIds: [planId] });
      }
      const saved = await client.query(
        `
        update plans.plans
        set library_scope = $2,
            library_category = $3,
            cover_image_url = case when $20 then $4 else cover_image_url end,
            builder_cover_key = case when $20 and cover_image_url is distinct from $4 then null else builder_cover_key end,
            is_free = $5,
            price_cents = $6,
            available_until = $7::date,
            owner_type = $8,
            visibility = $9,
            access_model = $10,
            access_duration_days = $11,
            subscription_period = $12,
            can_copy = $13,
            can_edit_copy = $14,
            can_assign_to_athlete = $15,
            athlete_can_view_directly = $16,
            requires_approval = $17,
            status = $18,
            note = $19,
            updated_at = now()
        where id = $1
        returning id
        `,
        [
          planId,
          metadataPolicy.scope,
          libraryCategory,
          coverImageUrl,
          isFree,
          priceCents,
          availableUntil,
          metadataPolicy.ownerType,
          metadataPolicy.visibility,
          accessModel,
          accessDurationDays,
          subscriptionPeriod,
          booleanValue(req.body?.canCopy, true),
          booleanValue(req.body?.canEditCopy, true),
          booleanValue(req.body?.canAssignToAthlete, true),
          metadataPolicy.athleteCanViewDirectly,
          booleanValue(req.body?.requiresApproval, false),
          metadataPolicy.status,
          description,
          hasCoverImageUrl,
        ],
      );
      return { ...saved, publishes };
    });
    if (!result.rows[0]) return res.status(404).json({ error: "Template not found." });
    res.json({ ok: true, planId: result.rows[0].id });
  } catch (error) {
    next(error);
  }
});

router.get("/:planId/tags", async (req, res, next) => {
  try {
    const viewer = isProgramsView(req);
    const allowed = viewer ? await isPublicLibraryTemplate(query, req.params.planId) : await canUseTemplate(query, req, req.params.planId);
    if (!allowed) {
      return res.status(404).json({ error: "Template not found." });
    }
    const [allTags, programTags] = await Promise.all([
      query(
        `select id, name
         from library.program_tag_definitions
         where is_active = true
           and (
             exists (
               select 1
               from library.program_tags pt
               join plans.plans p on p.id = pt.plan_id
               where pt.tag_id = library.program_tag_definitions.id
                 and p.plan_type = 'program'
                 and p.is_template = true
                 and coalesce(p.is_active, true)
                 and ($2::boolean or p.created_by_user_id = $1 or p.visibility = 'public')
                 and ${viewer ? PUBLIC_LIBRARY_TEMPLATE_SQL : "true"}
             )
             or (
               (owner_scope = 'system' and not exists (select 1 from library.program_tag_hidden h where h.tag_id = library.program_tag_definitions.id and h.user_id = $1))
               or (owner_scope = 'club' and owner_club_id in (select club_id from public.user_club_roles where user_id = $1 and is_active = true))
               or (owner_scope = 'team' and owner_team_id in (select team_id from public.user_team_roles where user_id = $1 and is_active = true))
               or (owner_scope = 'user' and owner_user_id = $1)
             )
           )
         order by name`,
        viewer ? [NO_VIEWER_ID, false] : [req.user.id, canAccessAllAthletes(req)],
      ),
      query(
        `select t.id, t.name
         from library.program_tags pt
         join library.program_tag_definitions t on t.id = pt.tag_id
         where pt.plan_id = $1
           and t.is_active = true
         order by t.name`,
        [req.params.planId],
      ),
    ]);
    res.json({ tags: programTags.rows, options: allTags.rows });
  } catch (error) {
    next(error);
  }
});

router.get("/:planId/reviews", async (req, res, next) => {
  try {
    const viewer = isProgramsView(req);
    const allowed = viewer ? await isPublicLibraryTemplate(query, req.params.planId) : await canUseTemplate(query, req, req.params.planId);
    if (!allowed) {
      return res.status(404).json({ error: "Template not found." });
    }
    const result = await query(
      `select pr.id,
              pr.rating,
              pr.comment,
              pr.is_verified,
              pr.verification_type,
              pr.updated_at,
              pr.created_at,
              coalesce(nullif(u.display_name, ''), nullif(u.full_name, ''), case when $2::boolean then null else u.email end, 'User') as reviewer_name
       from library.program_reviews pr
       left join public.users u on u.id = pr.reviewer_user_id
       where pr.plan_id = $1
         and pr.status = 'published'
       order by pr.updated_at desc, pr.created_at desc
       limit 30`,
      [req.params.planId, viewer],
    );
    res.json({ reviews: result.rows });
  } catch (error) {
    next(error);
  }
});

router.get("/:planId/access-requests", async (req, res, next) => {
  try {
    // Coach-only means "has coach capability", not "lacks athlete identity" -
    // a multi-role athlete+coach account must still pass here. Never gate on
    // the presence of athleteWorkspace/isAthlete.
    if (!req.authz?.capabilities?.coachWorkspace) return res.status(403).json({ error: "Coach access required." });
    const result = await query(
      `select distinct
         pa.id,
         pa.plan_id,
         pa.user_id,
         pa.access_type,
         pa.status,
         case pa.status
           when 'requested' then 0
           when 'accessed' then 1
           when 'used' then 2
           when 'completed' then 3
           when 'rejected' then 4
           else 5
         end as status_sort_order,
         pa.created_at,
         pa.updated_at,
         a.id as athlete_id,
         a.athlete_id as athlete_code,
         coalesce(a.display_name, a.full_name, a.athlete_id) as athlete_name,
         a.image_url as athlete_image_url,
         u.email as athlete_email
       from library.program_access pa
       join public.users u on u.id = pa.user_id
       join public.athletes a on a.user_id = pa.user_id
          or exists (
            select 1
            from public.user_athletes ua
            where ua.user_id = pa.user_id
              and ua.athlete_id = a.id
              and ua.relationship_type = 'athlete'
              and ua.is_active = true
          )
       where pa.plan_id = $1
         and pa.status in ('requested', 'accessed', 'used', 'completed', 'rejected')
         and coalesce(a.is_active, true)
       order by
         status_sort_order,
         pa.updated_at desc,
         pa.created_at desc
       limit 100`,
      [req.params.planId],
    );
    const requests = [];
    for (const row of result.rows) {
      if (await canAccessAthlete(query, req, row.athlete_id)) requests.push(row);
    }
    res.json({ requests });
  } catch (error) {
    next(error);
  }
});

router.post("/:planId/assignments", async (req, res, next) => {
  try {
    // Coach-only means "has coach capability", not "lacks athlete identity" -
    // a multi-role athlete+coach account must still pass here. Never gate on
    // the presence of athleteWorkspace/isAthlete.
    if (!req.authz?.capabilities?.coachWorkspace) return res.status(403).json({ error: "Coach access required." });
    const requestedIds = Array.isArray(req.body?.athleteIds) ? req.body.athleteIds.map(text).filter(Boolean) : [];
    const athleteIds = [...new Set(requestedIds)];
    if (!athleteIds.length) return res.status(400).json({ error: "Choose at least one athlete." });

    const planId = req.params.planId;
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(planId)) {
      return res.status(404).json({ error: "Template not found." });
    }
    let assignment;
    const result = await withExerciseReuseTransaction(pool, req.user.id, [planId], async (runQuery, client) => {
      const current = await loadAssignableTemplate(assignment.actor, planId, runQuery);
      if (!current) throw refuseProgramEdit(404, "Template not found.");
      if (current.can_assign_to_athlete === false) return { refusal: "disabled" };
      const currentWeekly = (await runQuery(
        `select count(*)::int as total, count(*) filter (where block_type = 'template_week_day')::int as weekly from plans.plan_days where plan_id = $1`,
        [planId],
      )).rows[0];
      if (currentWeekly.total > 0 && currentWeekly.total === currentWeekly.weekly) return { refusal: "weekly" };

      const assignable = [];
      const skipped = [];
      for (const athleteId of athleteIds) {
        const athlete = await loadAssignableAthlete(athleteId, runQuery);
        if (!athlete || !(await canAccessAthlete(runQuery, assignment.actor, athlete.id)) ||
            (nativeProgramRpeScope(assignment.scope) && !await isAthleteInWorkspaceScope(assignment.scope, athlete.id, runQuery))) {
          skipped.push({ athleteId, reason: "Athlete not found." });
          continue;
        }
        if (!athlete.user_id) {
          skipped.push({ athleteId, athleteName: athlete.name, reason: "Athlete login is not enabled." });
          continue;
        }
        assignable.push(athlete);
      }

      const assigned = [];
      if (assignable.length) await assertExerciseReuseAllowed(client, req.user.id, { planIds: [planId] });
      for (const athlete of assignable) {
        const access = await assignProgramAccess(current, athlete.user_id, runQuery);
        assigned.push({
          athleteId: athlete.id,
          athleteCode: athlete.athlete_id || athlete.source_external_id,
          athleteName: athlete.name,
          accessId: access.id,
          status: access.status,
        });
      }
      if (assigned.length) await recordProgramAssignmentUse(client, assignment);
      return { assigned, skipped };
    }, {
      beforePlanLock: async (client) => {
        assignment = await lockProgramEditActor(client, req, { requireEdit: false });
        await assertProgramAssignmentHeld(client, assignment, { assigns: true });
      },
      shouldCheck: () => false,
    });
    if (result.refusal === "disabled") return res.status(403).json({ error: "This program cannot be assigned." });
    if (result.refusal === "weekly") {
      return res.status(400).json({ error: "A weekly program is assigned from a date into the athletes' weekly plans.", code: "weekly_template_use_dated_assign" });
    }
    res.status(201).json(result);
  } catch (error) {
    next(error);
  }
});

router.post("/:planId/tags", async (req, res, next) => {
  try {
    if (!(await canEditTemplate(query, req, req.params.planId))) return res.status(404).json({ error: "Template not found." });
    const name = text(req.body?.name);
    const tagId = text(req.body?.tagId);
    if (!tagId && !name) return res.status(400).json({ error: "Tag name is required." });
    const result = await withEditableTemplate(req, req.params.planId, false, async (client) => {
      const runQuery = client.query.bind(client);
      const definition = tagId ? { id: tagId, changed: false } : await findOrCreateProgramTag(req.user, name, runQuery);
      const { rows: [tag] } = await runQuery(
        "select id,name from library.program_tag_definitions where id=$1 and is_active=true",
        [definition.id],
      );
      if (!tag) throw refuseProgramEdit(404, "Tag not found.");
      const link = await runQuery(
        "insert into library.program_tags(plan_id,tag_id) values($1,$2) on conflict(plan_id,tag_id) do nothing",
        [req.params.planId, definition.id],
      );
      return { tag, rowCount: link.rowCount || Number(definition.changed) };
    });
    res.status(201).json({ tag: result.tag });
  } catch (error) {
    next(error);
  }
});

router.delete("/:planId/tags/:tagId", async (req, res, next) => {
  try {
    if (!(await canEditTemplate(query, req, req.params.planId))) return res.status(404).json({ error: "Template not found." });
    await withEditableTemplate(req, req.params.planId, false, client => client.query(
      "delete from library.program_tags where plan_id=$1 and tag_id=$2",
      [req.params.planId, req.params.tagId],
    ));
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.post("/:planId/use", async (req, res, next) => {
  try {
    if (!(await canUseTemplate(query, req, req.params.planId))) {
      return res.status(404).json({ error: "Template not found." });
    }
    const access = await markProgramUsed(req, req.params.planId, text(req.body?.note));
    res.json({ access });
  } catch (error) {
    next(error);
  }
});

router.post("/:planId/reviews", async (req, res, next) => {
  try {
    if (!(await canUseTemplate(query, req, req.params.planId))) {
      return res.status(404).json({ error: "Template not found." });
    }
    const access = await requireUsedProgramAccess(query, req.user, req.params.planId);
    if (!access) {
      return res.status(403).json({ error: "Use this program before leaving a review." });
    }
    const rating = Number.parseInt(req.body?.rating, 10);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: "Rating must be between 1 and 5." });
    }
    const review = await query(
      `insert into library.program_reviews (plan_id, reviewer_user_id, rating, comment, status, is_verified, verified_access_id, verification_type)
       values ($1, $2, $3, nullif(trim($4), ''), 'published', true, $5, $6)
       on conflict (plan_id, reviewer_user_id)
       where reviewer_user_id is not null
       do update set rating = excluded.rating,
                     comment = excluded.comment,
                     status = 'published',
                     is_verified = true,
                     verified_access_id = excluded.verified_access_id,
                     verification_type = excluded.verification_type,
                     updated_at = now()
       returning id, rating, comment, status, is_verified, verification_type, updated_at`,
      [req.params.planId, req.user.id, rating, text(req.body?.comment), access.id, access.access_type],
    );
    res.status(201).json({ review: review.rows[0] });
  } catch (error) {
    next(error);
  }
});

function text(value) {
  return String(value ?? "").trim();
}

function textOrNull(value) {
  const normalized = text(value);
  return normalized ? normalized : null;
}

function dateTextOrNull(value) {
  const normalized = text(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : null;
}

function positiveIntegerOrNull(value) {
  const parsed = Number.parseInt(text(value), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeChoice(value, allowed, fallback) {
  const normalized = text(value).toLowerCase();
  return allowed.includes(normalized) ? normalized : fallback;
}

function normalizeProgramStatus(value) {
  const normalized = text(value).toLowerCase();
  if (normalized === "published") return "active";
  return normalizeChoice(normalized, ["draft", "active", "archived"], "draft");
}

function normalizeLibraryScope(value) {
  const normalized = text(value).toLowerCase();
  if (normalized === "coach") return "my";
  return normalizeChoice(normalized, ["workspace", "my", "team", "club", "optimove", "marketplace"], "my");
}

const PUBLISHED_SCOPE_REACH = Object.freeze({ workspace: 0, my: 1, team: 2, club: 3, optimove: 4, marketplace: 4 });

function metadataPublishes(current, next) {
  if (next.status !== "active") return false;
  if ((current.status || "active") !== "active" || (!current.athlete_can_view_directly && next.athleteCanViewDirectly)) return true;
  const previousScope = current.library_scope || "my";
  if (current.visibility !== "public" && next.visibility === "public") return true;
  if (previousScope === next.scope) return false;
  const previousReach = PUBLISHED_SCOPE_REACH[previousScope];
  const nextReach = PUBLISHED_SCOPE_REACH[next.scope];
  return previousReach === undefined || nextReach > previousReach || (nextReach === previousReach && nextReach === 4);
}

async function resolveProgramMetadataPolicy(req, requested) {
  const requestedScope = requested.scope || "my";
  const requestedStatus = requested.status || "draft";
  let scope = requestedStatus === "draft" ? "workspace" : requestedScope;
  let status = requestedStatus;

  if (scope === "workspace") status = "draft";
  if (status === "draft") scope = "workspace";

  const allowedScopes = await editableLibraryScopesForUser(req);
  if (!allowedScopes.has(scope)) {
    return {
      ok: false,
      error: `You cannot publish programs to ${labelForLibraryScope(scope)} from this workspace.`,
    };
  }

  const inactive = status === "draft" || status === "archived";
  const athleteCanViewDirectly = inactive ? false : requested.athleteCanViewDirectly === true;
  return {
    ok: true,
    scope,
    status,
    athleteCanViewDirectly,
    ownerType: ownerTypeForScope(scope),
    visibility: visibilityForScope(scope),
  };
}

// Fully req.authz-based now - platform_admin is authoritative via
// public.user_global_roles, and club/team scope comes from req.authz's
// real, already-loaded user_club_roles/user_team_roles rows (see
// attachAuthorizationContext). role_hint is never consulted: a role_hint
// string with no matching active scoped row must unlock nothing here.
function editableLibraryScopesForUser(req) {
  const scopes = new Set(["workspace", "my"]);
  if (isPlatformAdministrator(req.authz)) return new Set(["workspace", "my", "team", "club", "optimove", "marketplace"]);
  if (req.authz.clubRoles.length > 0) {
    scopes.add("team");
    scopes.add("club");
    return scopes;
  }
  if (req.authz.teamRoles.length > 0 || req.authz.managedTeamIds.length > 0) scopes.add("team");
  return scopes;
}

function visibilityForScope(scope) {
  if (scope === "team") return "team";
  if (scope === "club") return "club";
  if (scope === "optimove" || scope === "marketplace") return "public";
  return "private";
}

function labelForLibraryScope(scope) {
  return {
    workspace: "Draft / working material",
    my: "My Programs",
    team: "Team programs",
    club: "Club programs",
    optimove: "OptiMove",
    marketplace: "Marketplace",
  }[scope] || scope;
}

function slugify(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || `tag-${Date.now()}`;
}

async function loadAssignableTemplate(req, planId, runQuery = query) {
  const params = [planId, req.user.id, canAccessAllAthletes(req)];
  const workspaceFilter = await privateOrganizationTemplateScopeSql(req, params, runQuery);
  const result = await runQuery(
    `select id,
            access_model,
            access_duration_days,
            subscription_period,
            is_free,
            price_cents,
            can_copy,
            can_edit_copy,
            can_assign_to_athlete,
            athlete_can_view_directly,
            requires_approval
     from plans.plans p
     where p.id = $1
       and p.plan_type = 'program'
       and p.is_template = true
       and coalesce(p.is_active, true)
       and ${workspaceFilter}
       and ($3::boolean or p.created_by_user_id = $2 or p.visibility = 'public')
     limit 1`,
    params,
  );
  return result.rows[0] || null;
}

async function loadAssignableAthlete(athleteId, runQuery) {
  const result = await runQuery(
    `select id,
            athlete_id,
            source_external_id,
            user_id,
            coalesce(display_name, full_name, concat_ws(' ', first_name, last_name), athlete_id, source_external_id) as name
     from public.athletes
     where coalesce(is_active, true)
       and (id::text = $1 or athlete_id = $1 or source_external_id = $1)
     limit 1`,
    [athleteId],
  );
  return result.rows[0] || null;
}

async function assignProgramAccess(plan, userId, runQuery) {
  const snapshot = licenseSnapshot(plan);
  const expiresAt = accessExpiresAt(plan);
  const existing = await runQuery(
    `select id
     from library.program_access
     where plan_id = $1
       and user_id = $2
       and status <> 'revoked'
     order by case status
       when 'requested' then 4
       when 'accessed' then 3
       when 'used' then 2
       when 'completed' then 1
       else 0
     end desc,
     updated_at desc
     limit 1`,
    [plan.id, userId],
  );
  if (existing.rows[0]?.id) {
    const updated = await runQuery(
      `update library.program_access
       set status = case when status = 'completed' then 'completed' else 'accessed' end,
           starts_at = coalesce(starts_at, now()),
           expires_at = $2,
           source = 'coach_assignment',
           license_snapshot = $3::jsonb,
           accessed_at = now(),
           updated_at = now()
       where id = $1
       returning id, plan_id, user_id, access_type, status, expires_at`,
      [existing.rows[0].id, expiresAt, JSON.stringify(snapshot)],
    );
    return updated.rows[0];
  }
  const inserted = await runQuery(
    `insert into library.program_access (
       plan_id, user_id, access_type, status, starts_at, expires_at, source, license_snapshot
     )
     values ($1, $2, 'coach_assigned', 'accessed', now(), $3, 'coach_assignment', $4::jsonb)
     on conflict (plan_id, user_id, access_type)
     do update set status = case when library.program_access.status = 'completed' then 'completed' else 'accessed' end,
                   starts_at = coalesce(library.program_access.starts_at, now()),
                   expires_at = excluded.expires_at,
                   source = excluded.source,
                   license_snapshot = excluded.license_snapshot,
                   accessed_at = now(),
                   updated_at = now()
     returning id, plan_id, user_id, access_type, status, expires_at`,
    [plan.id, userId, expiresAt, JSON.stringify(snapshot)],
  );
  return inserted.rows[0];
}

async function markProgramUsed(req, planId, note) {
  let notification;
  const result = await withExerciseReuseTransaction(pool, req.user.id, [planId], async (runQuery, client) => {
    const user = req.user;
    const plan = await runQuery(
      `select id,
              name,
              created_by_user_id,
              access_model,
              access_duration_days,
              subscription_period,
              is_free,
              price_cents,
              can_copy,
              can_edit_copy,
              can_assign_to_athlete,
              athlete_can_view_directly,
              requires_approval
       from plans.plans
       where id = $1
       limit 1`,
      [planId],
    );
    const license = plan.rows[0] || {};
    const athleteAccess = await loadAthleteLibraryAccess(runQuery, req);
    const approvalRequired = Boolean(athleteAccess) && (license.requires_approval === true || athleteAccess.require_approval === true);
    const snapshot = licenseSnapshot(license);
    const accessType = accessTypeForLicense(license);
    let expiresAt = accessExpiresAt(license);
    const existingAccess = await runQuery(
      `select id, status, access_type, expires_at, (expires_at is null or expires_at > now()) as unexpired
       from library.program_access
       where plan_id = $1
         and user_id = $2
       order by case when access_type <> 'copied' and status in ('accessed','used','completed') and (expires_at is null or expires_at > now()) then 0 else 1 end,
         (access_type = $3) desc, updated_at desc
       limit 1`,
      [planId, user.id, accessType],
    );
    const hasApprovedAccess = existingAccess.rows[0]?.access_type !== "copied"
      && existingAccess.rows[0]?.unexpired === true && ["accessed", "used", "completed"].includes(existingAccess.rows[0]?.status);
    const nextStatus = approvalRequired && !hasApprovedAccess ? "requested" : "used";
    if (hasApprovedAccess) expiresAt = existingAccess.rows[0].expires_at;
    else if (nextStatus !== "requested") await assertExerciseReuseAllowed(client, user.id, { planIds: [planId] });
    const eventType = nextStatus === "requested" ? "requested" : "used";
    const existing = existingAccess.rows[0];
    const finalStatus = hasApprovedAccess && existing?.status === "completed"
      ? "completed"
      : hasApprovedAccess && ["accessed", "used"].includes(existing?.status) && nextStatus === "requested"
        ? existing.status
        : nextStatus;
    const access = existing?.id
      ? await runQuery(
        `update library.program_access
         set status = $2::varchar,
             used_at = case when $2::text = 'used' then coalesce(used_at, now()) else used_at end,
             starts_at = coalesce(starts_at, now()),
             expires_at = $3,
             source = $4,
             license_snapshot = $5::jsonb,
             updated_at = now()
         where id = $1
         returning id, plan_id, user_id, access_type, status, used_at, expires_at, source, license_snapshot`,
        [existing.id, finalStatus, expiresAt, snapshot.accessModel, JSON.stringify(snapshot)],
      )
      : await runQuery(
        `insert into library.program_access (
           plan_id, user_id, access_type, status, used_at, starts_at, expires_at, source, license_snapshot
         )
         values ($1, $2, $3, $7::varchar, case when $7::text = 'used' then now() else null end, now(), $4, $5, $6::jsonb)
         returning id, plan_id, user_id, access_type, status, used_at, expires_at, source, license_snapshot`,
        [planId, user.id, accessType, expiresAt, snapshot.accessModel, JSON.stringify(snapshot), finalStatus],
      );
    await runQuery(
      `insert into library.program_usage_events (program_access_id, user_id, event_type, note)
       values ($1, $2, $3::varchar, nullif(trim($4::text), ''))`,
      [access.rows[0].id, user.id, eventType, note],
    );
    if (finalStatus === "requested" && existing?.status !== "requested" && license.created_by_user_id && String(license.created_by_user_id) !== String(user.id)) {
      notification = {
        recipientUserId: license.created_by_user_id,
        actorUserId: user.id,
        type: "program_access_requested",
        title: "Program access request",
        body: `${user.display_name || user.full_name || user.email || "Athlete"} requested ${license.name || "a program"}.`,
        entityType: "program_access",
        entityId: access.rows[0].id,
        href: "/app?tab=templates&section=requests",
        metadata: { planId },
      };
    }
    return access.rows[0];
  }, { shouldCheck: () => false });
  if (notification) await createNotification(notification);
  return result;
}

async function findOrCreateProgramTag(user, name, runQuery) {
  const find = async () => (await runQuery(
    "select id,is_active from library.program_tag_definitions where lower(name)=lower($1) limit 1",
    [name],
  )).rows[0];
  let existing = await find();
  if (!existing) {
    const { rows: [created] } = await runQuery(
      `insert into library.program_tag_definitions (name, slug, owner_scope, owner_user_id, created_by_user_id, is_active)
       values ($1, concat($2::text, '-', substring(gen_random_uuid()::text from 1 for 8)), 'user', $3, $3, true)
       on conflict do nothing returning id`,
      [name, slugify(name), user.id],
    );
    if (created) return { id: created.id, changed: true };
    existing = await find();
    if (!existing) throw refuseProgramEdit(409, "The tag could not be saved. Try again.");
  }
  if (!existing.is_active) {
    await runQuery("update library.program_tag_definitions set is_active=true,updated_at=now() where id=$1", [existing.id]);
  }
  return { id: existing.id, changed: !existing.is_active };
}

function ownerTypeForScope(scope) {
  if (scope === "team") return "team";
  if (scope === "club") return "club";
  if (scope === "optimove") return "optimove";
  if (scope === "marketplace") return "marketplace";
  return "coach";
}

function booleanValue(value, fallback = false) {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return fallback;
}

router.use((error, req, res, next) => {
  if (error?.code !== "program_edit_scope") return next(error);
  const message = error.status === 404 && error.message === "Draft program not found" ? "Template not found." : error.message;
  return res.status(error.status).json({ error: message });
});

export default router;
