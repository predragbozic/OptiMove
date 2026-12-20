import { validZoneDisplay } from "../../frontend/table-reference-display.js";
import { confirmLinkedTemplateMetrics, freezeTemplateLinks, linkedDashboardContent, readDashboardTemplateRows, templateLinksInstalled, writeTemplateLink } from "./dashboardTemplateLinks.js";
import { validRadarStyles } from '../../frontend/dashboard-radar-style.js';
import { nativeSystemReferenceInstalled, configuredReferenceProvider, providerLabel } from './dashboardReferences/systemCatalog.js';
import { recordVariableManageUse } from './variableManageFirstUse.js';
import { referenceCanWrite } from './dashboardReferences/access.js';
import { alternativeSystemReferences, inheritedSystemRadarOffers, publishedReferenceOffer, clubReferenceChoices, resolveClubReference, systemReferenceChoices, selectSystemReference, currentReferenceMetricUnits } from './dashboardReferences/templateOffer.js';
import { namedReferenceRules } from '../../frontend/fixed-reference-zones.js';
import {remapGalleryPresentation} from './dashboardGallery/remap.js';
import { validateContract } from "./dashboardSimple/schema.js";
import { pageSchemaInstalled } from './dashboardPages/config.js';
// Training Load Analysis Dashboard — dashboard lifecycle: list, detail,
// create, update metadata, clone, archive, and active-selection
// get/set/clear. Every WRITE below calls exactly one of the 15 sanctioned
// SQL functions from migrations_v2's v17 migration — never a raw INSERT/
// UPDATE/DELETE against training_load.dashboards/dashboard_active_
// selection — with ONE documented exception: cloneDashboard() below, a
// genuine multi-table composite transaction (1 dashboard + N widgets + N
// series, with live template-binding re-resolution) that cannot be
// expressed as a single set-based function call; see its own header
// comment for the guarantees it upholds in place of a sanctioned function.
// Pure service functions taking an already-resolved req/scope/context —
// routes/trainingLoadDashboard.js resolves workspace exactly once per
// request and threads the SAME snapshot through authorization, read, and
// write.
import { query, pool } from "./db.js";
import {
  canManageDashboardRow, canViewDashboardRow, dashboardManageBasis, dashboardVisibilitySql, dataWorkspaceMatches,
  resolveDashboardCreateContext, resolveActiveDataWorkspace, dataWorkspaceForActiveWorkspace,
} from "./trainingLoadDashboardAccess.js";
import { confirmedTemplateMetricBindings, readDashboardMetricProofs, reviewClubTemplateMetrics } from "./dashboardTemplateMetricReview.js";
import { resolveTemplateSeriesBatchForWorkspace } from "./trainingLoadDashboardWidgets.js";
import { isMetricVisibleToDashboard, isSourceConnectionVisibleToDashboard } from "./trainingLoadDashboardAccess.js";
import { canManageClub, isPlatformAdministrator } from "./authz.js";
import { calculatedDefinitionSql } from "./calculatedValues.js";
import { pickFallbackWorkspace, resolveActiveWorkspaceReadOnly } from "./workspace.js";
import { dashboardManageOffered, dashboardWorkspaceWriteScope, dashboardOwnerWriteScope, lockDashboardManageCeilings, dashboardManageRightsStillHold, lockDashboardActor, loadDashboardWriteActor, markDashboardManageWrite } from "./dashboardManageAccess.js";

function httpError(status, message, code) {
  const e = new Error(message);
  e.httpStatus = status;
  if (code) e.code = code;
  return e;
}

function ownerScopeForCreate(ctx) {
  return dashboardOwnerWriteScope({ owner_scope: ctx.ownerScope, owner_club_id: ctx.ownerClubId, owner_team_id: ctx.ownerTeamId });
}

function dashboardDestinationDenied(ctx) {
  return httpError(403, ctx.ownerScope === "club" ? "That club is outside your access."
    : ctx.ownerScope === "team" ? "That team is outside your access." : "No active workspace.");
}

async function authorizeLegacyDashboardActor(runQuery, req, dataWorkspace, manageScopes, deny, { viewOnly = [], denyDestination } = {}) {
  const scopes = await lockDashboardManageCeilings(runQuery, [...manageScopes, ...viewOnly]);
  await lockDashboardActor(runQuery, req);
  const actor = await loadDashboardWriteActor(runQuery, req);
  if (!actor) throw deny();
  let freshWorkspace = dataWorkspace;
  if (dataWorkspace) {
    const resolved = await resolveActiveWorkspaceReadOnly(actor.user.id, actor.authz, runQuery);
    freshWorkspace = dataWorkspaceForActiveWorkspace(resolved.workspace ?? pickFallbackWorkspace(resolved.availableWorkspaces), actor);
    if (freshWorkspace.dataWorkspaceType !== dataWorkspace.dataWorkspaceType ||
        String(freshWorkspace.dataWorkspaceScopeId) !== String(dataWorkspace.dataWorkspaceScopeId)) throw deny();
  }
  if (!await dashboardManageRightsStillHold(runQuery, actor, scopes, {
    viewOnly,
    refuse: ({ manage }) => { if (manage && denyDestination) throw denyDestination(); return false; },
  })) throw deny();
  return { actor, freshWorkspace };
}

async function legacyDashboardTransaction(run) {
  const client = await pool.connect();
  let destroy = false;
  try {
    await client.query("begin");
    await client.query("set local statement_timeout = '5000ms'; set local lock_timeout = '2000ms'");
    const result = await run(client.query.bind(client));
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => { destroy = true; });
    throw error;
  } finally {
    client.release(destroy);
  }
}

export async function withLegacyDashboardWrite(req, dataWorkspace, dashboard, run, { lockDashboard = false } = {}) {
  const owner = dashboardOwnerWriteScope(dashboard);
  const scopes = [dashboardWorkspaceWriteScope(dataWorkspace), owner].filter(Boolean);
  if (!scopes.length && !lockDashboard) return run(query, dashboard, req);
  const deny = () => httpError(404, "Dashboard not found.");
  return legacyDashboardTransaction(async runQuery => {
    const { actor } = await authorizeLegacyDashboardActor(runQuery, req, dataWorkspace, scopes, deny);
    const { rows: [current] } = await runQuery("select * from training_load.dashboards where id=$1 for update", [dashboard.id]);
    if (!current || !canManageDashboardRow(actor, current) ||
        JSON.stringify(dashboardOwnerWriteScope(current)) !== JSON.stringify(owner)) throw deny();
    const result = await run(runQuery, current, actor);
    if (result !== null) await markDashboardManageWrite(runQuery, actor, scopes);
    return result;
  });
}

// Deliberately the SAME 404 whether a dashboard doesn't exist or merely
// isn't visible to this account — knowing a valid UUID for someone else's
// private dashboard must not distinguish "not found" from "not yours".
async function fetchVisibleDashboard(req, dataWorkspace, dashboardId) {
  const r = await query(`select * from training_load.dashboards where id = $1`, [dashboardId]);
  const row = r.rows[0];
  if (!row || !canViewDashboardRow(req, row, dataWorkspace)) throw httpError(404, "Dashboard not found.");
  return row;
}

// ------------------------------------------------------------
// List / detail
// ------------------------------------------------------------

export async function listDashboards(req, dataWorkspace, { includeTemplates = true, includeArchived = false, activeWorkspaceOnly = false } = {}) {
  const params = [];
  const visSql = dashboardVisibilitySql(req, dataWorkspace, "d", params);
  const statusSql = includeArchived ? "true" : `d.status = 'active'`;
  const r = await query(
    `select d.id, d.name, d.description, d.owner_scope, d.owner_user_id, d.owner_club_id, d.owner_team_id,
            d.data_workspace_type, d.data_workspace_scope_id, d.is_template, d.status, d.cloned_from_dashboard_id,
            d.revision, d.created_by_user_id, d.created_at, d.updated_at
     from training_load.dashboards d
     where (${visSql}) and (${statusSql}) ${includeTemplates ? "" : "and d.is_template = false"}
     order by d.updated_at desc`,
    params,
  );
  const dashboards = activeWorkspaceOnly
    ? r.rows.filter(row => (row.is_template && row.owner_scope === 'system' && row.status === 'active') || dataWorkspaceMatches(dataWorkspace, row))
    : r.rows;
  const canCreateDashboard = dashboardManageOffered(req, dataWorkspace);
  const clubId = dataWorkspace.dataWorkspaceScopeId;
  const clubTemplateScopeId = canCreateDashboard && dataWorkspace.type === "club" &&
    canManageClub(req.authz, clubId) ? clubId : null;
  return { dashboards, canCreateDashboard, clubTemplateScopeId };
}

export async function getDashboardDetail(req, dataWorkspace, dashboardId, { includeConfirmation = false } = {}) {
  const dashboard = await fetchVisibleDashboard(req, dataWorkspace, dashboardId);
  const pagesInstalled = await pageSchemaInstalled(query);
  const linked = pagesInstalled && await linkedDashboardContent(query, dashboard, readDashboardTemplateRows);
  const widgets = linked ? { rows: linked.widgets.filter(widget => widget.page_id === linked.pages.find(page => page.is_home)?.id) } : await query(
    // Row JSON lets legacy reads run while the Simple sidecar migration is pending.
    `select id, widget_type, title, widget_order, x, y, width, height, mobile_order, group_by, state, display_config, to_jsonb(dashboard_widgets)->'presentation_config' as presentation_config, local_filter_override, revision
     from training_load.dashboard_widgets where dashboard_id = $1 ${pagesInstalled ? "and page_id=(select id from training_load.dashboard_pages where dashboard_id=$1 and is_home)" : ""} order by widget_order`,
    [dashboardId],
  );
  const widgetIds = widgets.rows.map((w) => w.id);
  let seriesByWidget = new Map();
  if (widgetIds.length) {
    const series = linked ? { rows: linked.series.filter(series => widgetIds.includes(series.widget_id)) } : await query(
      `select id, widget_id, series_order, metric_definition_id, built_in_series_key, template_metric_key_hints,
              resolution_status, template_resolution_candidates, axis, color, display_label, source_policy,
              source_connection_id, data_scope_level, analytical_aggregation, aggregation_role_policy, coverage_policy, comparison_period,
              to_regclass('training_load.dashboard_club_metric_proofs') is not null as metric_proof_storage
       from training_load.dashboard_widget_series where widget_id = any($1::uuid[]) order by widget_id, series_order`,
      [widgetIds],
    );
    if (includeConfirmation) await readDashboardMetricProofs(query, series.rows);
    for (const s of series.rows) {
      delete s.metric_proof_storage;
      if (!includeConfirmation) delete s.club_metric_confirmation;
      if (!seriesByWidget.has(s.widget_id)) seriesByWidget.set(s.widget_id, []);
      seriesByWidget.get(s.widget_id).push(s);
    }
  }
  return {
    dashboard: linked ? { ...dashboard, linked_template: true, template_source_frozen: linked.sourceFrozen } : dashboard,
    inActiveWorkspace: dashboard.is_template || dataWorkspaceMatches(dataWorkspace, dashboard),
    canPublishSystemTemplate: canPublishSystemTemplate(req, dataWorkspace, dashboard),
    systemReferenceChoices: canPublishSystemTemplate(req, dataWorkspace, dashboard) ? await systemReferenceChoices(query) : [],
    templateDestinations: await dashboardTemplateDestinations(req, dataWorkspace, dashboard),
    canDelete: canManageDashboardRow(req, dashboard) && (dashboard.owner_scope !== "system" || dataWorkspace.type === "platform"),
    canManage: !linked && canManageDashboardRow(req, dashboard) && dashboardManageOffered(req, dataWorkspace, dashboard),
    canReviewClubMetrics: canReviewExistingClubMetrics(req, dataWorkspace, dashboard) && dashboardManageOffered(req, dataWorkspace, dashboard),
    widgets: widgets.rows.map((w) => ({ ...w, series: seriesByWidget.get(w.id) || [] })),
  };
}

// ------------------------------------------------------------
// Create / update / archive
// ------------------------------------------------------------

// The filter shape both dashboards.default_filter and dashboard_widgets.
// local_filter_override carry — three optional, independently-clearable
// keys. Validated the same way at every write site (dashboard metadata
// PATCH, widget create/update) so an invalid filter is always a clean 400,
// never a value that silently corrupts the query engine's own effective-
// filter merge (trainingLoadDashboardQuery.js's mergeFilters).
const FILTER_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validFilterShape(value) {
  if (value === null || value === undefined) return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  const allowed = new Set(["athleteIds", "activityId", "componentId"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return false;
  }
  if ("athleteIds" in value && value.athleteIds !== null && !(Array.isArray(value.athleteIds) && value.athleteIds.length <= 500 && value.athleteIds.every((v) => typeof v === "string" && FILTER_UUID_RE.test(v)))) return false;
  if ("activityId" in value && value.activityId !== null && !FILTER_UUID_RE.test(value.activityId)) return false;
  if ("componentId" in value && value.componentId !== null && !FILTER_UUID_RE.test(value.componentId)) return false;
  return true;
}

export async function createDashboard(req, body) {
  const ctx = await resolveDashboardCreateContext(req, body);
  if (ctx.error) throw httpError(ctx.status, ctx.error);
  if (!body?.name || typeof body.name !== "string" || body.name.trim().length < 1 || body.name.length > 200) {
    throw httpError(400, "name is required (1-200 characters, not whitespace-only).");
  }
  if (body.description !== undefined && body.description !== null && typeof body.description !== "string") {
    throw httpError(400, "description must be a string or null.");
  }
  // POST /dashboards previously silently ignored defaultFilter — now
  // validated and persisted just like PATCH's own defaultFilter handling.
  if (body.defaultFilter !== undefined && !validFilterShape(body.defaultFilter)) {
    throw httpError(400, "defaultFilter is invalid.");
  }
  const insert = async runQuery => {
    const r = await runQuery(
      `select * from training_load.create_dashboard($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      body.name.trim(), body.description ?? null, ctx.ownerScope, ctx.ownerUserId, ctx.ownerClubId, ctx.ownerTeamId,
      ctx.dataWorkspaceType, ctx.dataWorkspaceScopeId, ctx.isTemplate, req.user.id,
      body.defaultFilter ? JSON.stringify(body.defaultFilter) : null,
      ],
    );
    return { dashboard: r.rows[0] };
  };
  const workspace = ctx.ownerScope === "user" ? await resolveActiveDataWorkspace(req) : null;
  const scope = ownerScopeForCreate(ctx) ?? dashboardWorkspaceWriteScope(workspace);
  if (!scope) return insert(query);
  const deny = () => dashboardDestinationDenied(ctx);
  return legacyDashboardTransaction(async runQuery => {
    const { actor, freshWorkspace } = await authorizeLegacyDashboardActor(runQuery, req, workspace, [scope], deny);
    if ((await resolveDashboardCreateContext(actor, body, freshWorkspace)).error) throw deny();
    const result = await insert(runQuery);
    await markDashboardManageWrite(runQuery, actor, [scope]);
    return result;
  });
}

// PATCH semantics (merge-readiness corrective round, finding #7): one
// rule, applied consistently — an ABSENT key means no change, an
// explicit `null` means clear, any other value means replace. There is
// no separate client-facing clearDescription/clearDefaultFilter field
// anymore (a request that still sends one is rejected as an unknown key
// by the route layer) — the p_clear_* flags the SQL function takes are
// an internal JS<->SQL contract, derived here from hasOwnProperty+null.
export async function updateDashboardMetadata(req, dataWorkspace, dashboardId, body) {
  const row = await fetchVisibleDashboard(req, dataWorkspace, dashboardId);
  if (!canManageDashboardRow(req, row)) throw httpError(403, "Forbidden.");
  if (!Number.isSafeInteger(body?.expectedRevision) || body.expectedRevision < 1) {
    throw httpError(400, "expectedRevision must be a positive integer.");
  }
  if (body.name !== undefined && (typeof body.name !== "string" || body.name.trim().length < 1 || body.name.length > 200)) {
    throw httpError(400, "name must be 1-200 characters, not whitespace-only.");
  }
  const hasDescription = Object.prototype.hasOwnProperty.call(body, "description");
  if (hasDescription && body.description !== null && typeof body.description !== "string") {
    throw httpError(400, "description must be a string or null.");
  }
  const clearDescription = hasDescription && body.description === null;
  const hasDefaultFilter = Object.prototype.hasOwnProperty.call(body, "defaultFilter");
  if (hasDefaultFilter && body.defaultFilter !== null && !validFilterShape(body.defaultFilter)) {
    throw httpError(400, "defaultFilter is invalid.");
  }
  const clearDefaultFilter = hasDefaultFilter && body.defaultFilter === null;
  if (body.isTemplate !== undefined && typeof body.isTemplate !== "boolean") {
    throw httpError(400, "isTemplate must be a strict boolean.");
  }
  if (body.isTemplate === false && row.owner_scope === "system") {
    throw httpError(400, "A system dashboard is always a template.");
  }
  try {
    const r = await withLegacyDashboardWrite(req, dataWorkspace, row, runQuery => runQuery(
      `select * from training_load.update_dashboard_metadata($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        dashboardId, body.expectedRevision, body.name !== undefined ? body.name.trim() : null,
        body.description ?? null, clearDescription,
        body.defaultFilter ? JSON.stringify(body.defaultFilter) : null, clearDefaultFilter,
        body.isTemplate ?? null,
      ],
    ));
    return { dashboard: r.rows[0] };
  } catch (error) {
    if (error?.code === "40001") throw httpError(409, "Stale revision — reload and retry.", "staleRevision");
    if (error?.code === "40002") throw httpError(409, "This dashboard is archived and is read-only.", "dashboardArchived");
    throw error;
  }
}

export async function archiveDashboard(req, dataWorkspace, dashboardId, { expectedRevision }) {
  const row = await fetchVisibleDashboard(req, dataWorkspace, dashboardId);
  if (!canManageDashboardRow(req, row)) throw httpError(403, "Forbidden.");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
    throw httpError(400, "expectedRevision must be a positive integer.");
  }
  try {
    const r = await withLegacyDashboardWrite(req, dataWorkspace, row, runQuery => runQuery(`select * from training_load.archive_dashboard($1, $2)`, [dashboardId, expectedRevision]));
    return { dashboard: r.rows[0] };
  } catch (error) {
    if (error?.code === "40001") throw httpError(409, "Stale revision — reload and retry.", "staleRevision");
    throw error;
  }
}

// Permanent delete (v19) — irreversible, unlike archiveDashboard() above:
// the row, every one of its widgets and series (dashboard_widgets/
// dashboard_widget_series cascade automatically, v16), and any active-
// selection pointing at it (cleared by delete_dashboard() itself, before
// the delete, in the same transaction — see that migration's own header)
// are all gone. Deliberately NOT gated by assert_dashboard_writable() —
// an archived dashboard can (and typically will) be the one being
// permanently deleted; Archive stays the reversible, softer action.
//
// Every permanent delete is recorded in training_load.dashboard_deletion_log
// (who, on what authority, what, when) by delete_dashboard() itself, in the
// same transaction - a refused or rolled-back delete leaves no record.
//
// A system template can NEVER be deleted — checked here unconditionally,
// for every caller including a platform admin (who otherwise passes
// canManageDashboardRow for every row): a deliberate carve-out with no
// exception, not an authorization gap.
export async function deleteDashboard(req, dataWorkspace, dashboardId, { expectedRevision }) {
  const row = await fetchVisibleDashboard(req, dataWorkspace, dashboardId);
  const templateControl = row.is_template && ["club", "system"].includes(row.owner_scope)
    && (await query("select to_regprocedure('training_load.detach_dashboard_clone_provenance(uuid)') is not null as enabled")).rows[0]?.enabled;
  if (row.owner_scope === "system" && !templateControl) throw httpError(409, "System templates cannot be permanently deleted.", "systemTemplateProtected");
  if (row.owner_scope === "system" && (dataWorkspace.type !== "platform" || !isPlatformAdministrator(req.authz))) {
    throw httpError(403, "Only a platform administrator can delete a system dashboard.");
  }
  if (!canManageDashboardRow(req, row)) throw httpError(403, "Forbidden.");
  const authorizedVia = dashboardManageBasis(req, row);
  // Defensive: the two helpers must agree; never log a delete without a basis.
  if (!authorizedVia) throw httpError(403, "Forbidden.");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
    throw httpError(400, "expectedRevision must be a positive integer.");
  }
  try {
    await withLegacyDashboardWrite(req, dataWorkspace, row, async (runQuery, current, actor) => {
      const basis = dashboardManageBasis(actor, current);
      if (!basis) throw httpError(403, "Forbidden.");
      if (current.revision !== expectedRevision) throw httpError(409, "Stale revision — reload and retry.", "staleRevision");
      if (templateControl && current.is_template && ["club", "system"].includes(current.owner_scope)) {
        await freezeTemplateLinks(runQuery, current);
        await runQuery("select training_load.detach_dashboard_clone_provenance($1)", [dashboardId]);
      }
      return runQuery(`select * from training_load.delete_dashboard($1, $2, $3, $4)`, [dashboardId, expectedRevision, actor.user.id, basis]);
    }, { lockDashboard: true });
    return { deleted: true, dashboardId };
  } catch (error) {
    if (error?.code === "40001") throw httpError(409, "Stale revision — reload and retry.", "staleRevision");
    // Deleted by a concurrent request while this one waited on the row
    // lock (delete_dashboard raises P0002) - the same info-hiding 404 as
    // any dashboard that does not exist.
    if (error?.code === "P0002") throw httpError(404, "Dashboard not found.");
    // dashboards.cloned_from_dashboard_id is ON DELETE RESTRICT and
    // immutable (v15) — a dashboard that has been cloned from cannot be
    // deleted without breaking that lineage guarantee. Surfaced as a
    // clean, specific conflict rather than the generic 400 the route's
    // default SQLSTATE mapping would otherwise give a raw 23503.
    // Matched by constraint NAME, not just SQLSTATE: any other 23503 (a
    // future FK, or the active-selection RESTRICT if delete_dashboard()
    // ever stopped clearing it first) must never be misreported as
    // "has clones" - it falls through to the route's generic mapping.
    if (error?.code === "23503" && ["dashboards_cloned_from_dashboard_id_fkey", "dashboard_template_links_source_dashboard_id_fkey"].includes(error?.constraint)) {
      throw httpError(409, "This dashboard has been cloned into other dashboards and cannot be permanently deleted. Archive it instead.", "dashboardHasClones");
    }
    throw error;
  }
}

// ------------------------------------------------------------
// Clone — the REAL clone service the design proof explicitly left as
// future application logic (DASHBOARD_MODEL_REPORT.md §0-R4.7): inserts
// the new dashboard (cloned_from_dashboard_id set, firing the real
// snapshot-semantics/lock trigger), copies every widget's layout/content,
// and for each series either copies a workspace-agnostic binding as-is
// (built-in) or genuinely RE-RESOLVES its template_metric_key_hints
// against the NEW dashboard's own data workspace (never trusting the
// template's own binding blindly) — a hint resolving to zero/one/many
// candidates lands the new series in 'unresolved'/'resolved'/'ambiguous'
// exactly like every other binding decision in this model. The whole
// operation is one transaction: either every widget/series lands, or
// none do.
//
// The transaction locks the source template before reading its hierarchy.
// Scoped callers acquire their ceiling and actor locks first, then repeat
// visibility, template and archive checks on the protected source row.
// default_filter is copied along with name/description/
// widgets/series (previously silently dropped). A pinned source
// connection (source_policy='source_connection') that is not active and
// visible in the TARGET workspace aborts the WHOLE clone atomically with
// 409 sourceConnectionResolutionRequired — never a silent policy change
// or a substituted connection (finding #6).
// ------------------------------------------------------------
function canPublishSystemTemplate(req, workspace, dashboard) {
  return Boolean(req.authz?.platformRoles?.length) && isPlatformAdministrator(req.authz) && workspace.dataWorkspaceType === "platform"
    && dashboard?.data_workspace_type === "platform" && dashboard.status === "active" && !dashboard.is_template
    && dashboard.owner_scope === "user" && dashboard.owner_user_id === req.user?.id;
}

export function validComponentTableColumns(value) {
  return value != null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length <= 20
    && Object.entries(value).every(([key, entry]) =>
      (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key) || /^builtin:[a-z][a-z0-9_]{0,40}$/.test(key))
      && entry != null && typeof entry === "object" && !Array.isArray(entry)
      && Object.keys(entry).length === 2 && typeof entry.tableOnly === "boolean"
      && ["average", "sum", null].includes(entry.aggregation));
}

export function portableTemplateDisplay(config) {
  if (config == null) return true;
  const { schemaVersion, tableColumns, tableDimensions, tableSummaries, tablePresentation, ...standard } = config;
  const dimensions = ["athlete", "date", "week", "activity", "type", "team"];
  const groupKeys = ["athlete", "table"];
  const methods = ["sum", "avg", "min", "max"];
  const appearanceKeys = ["names", "icons", "units", "domains", "categories", "info", "boracGameRadar", "gameRadarOnly", "gameRadarTotal", "gameRadarTeamHistory", "widgetHidden", "componentRadar", "freezeHeader", "zoneChips", "componentTableCustom"];
  const objectEntriesMatch = (value, matches) => value == null || typeof value === "object"
    && !Array.isArray(value) && Object.entries(value).every(matches);
  return [1, 2].includes(schemaVersion)
    && validateContract("displayV2", { schemaVersion: 2, ...standard }).valid
    && (tableColumns == null || Array.isArray(tableColumns) && tableColumns.every(column => column
      && Object.keys(column).length === 2 && (dimensions.includes(column.key) || column.key === "position") && Number.isInteger(column.position)))
    && (tableDimensions == null || Array.isArray(tableDimensions) && tableDimensions.every(value => dimensions.includes(value)))
    && objectEntriesMatch(tableSummaries, ([key, value]) => groupKeys.includes(key) && Array.isArray(value) && value.every(method => methods.includes(method)))
    && (tablePresentation == null || validZoneDisplay(tablePresentation))
    && objectEntriesMatch(tablePresentation, ([key, value]) => key === "zoneMarker" ? true
      : key === "componentTableColumns" ? validComponentTableColumns(value)
      : key === "radarStyles" ? validRadarStyles(value) : key === "freezeColumns" ? [0,1,2].includes(value) : appearanceKeys.includes(key) && typeof value === "boolean");
}

function checkCloneTemplate(req, workspace, template, publish, publishClub) {
  if (publishClub) {
    if (!personalClubTemplateDestination(req, workspace, template)) throw httpError(404, "Dashboard not found.");
    return;
  }
  if (publish) {
    if (!canPublishSystemTemplate(req, workspace, template)) throw httpError(404, "Dashboard not found.");
    return;
  }
  if (!template || !canViewDashboardRow(req, template, workspace)) throw httpError(404, "Template not found.");
  if (!template.is_template) throw httpError(400, "That dashboard is not a template.");
  if (template.owner_scope !== "system" && !dataWorkspaceMatches(workspace, template)) throw httpError(404, "Template not found.");
  if (template.status === "archived") throw httpError(409, "That template is archived and cannot be cloned.", "dashboardArchived");
}

function personalClubTemplateDestination(req, workspace, dashboard) {
  const id = workspace.dataWorkspaceScopeId;
  return workspace.type === "club" && !workspace.view && dashboard?.owner_scope === "user" &&
    String(dashboard.owner_user_id) === String(req.user.id) && dashboard.status === "active" &&
    !dashboard.is_template && dataWorkspaceMatches(workspace, dashboard) && canManageClub(req.authz, id) &&
    dashboardManageOffered(req, workspace) ? id : null;
}

function templateClub(req, workspace, template) {
  const clubId = workspace.dataWorkspaceScopeId;
  if (workspace.type !== "club" || workspace.view || !template?.is_template ||
      template.status !== "active" || !canManageClub(req.authz, clubId) ||
      !dashboardManageOffered(req, workspace)) return null;
  if (template.owner_scope === "system" ||
      template.owner_scope === "club" && dataWorkspaceMatches(workspace, template) &&
      String(template.owner_club_id) === String(clubId)) return clubId;
  return null;
}

async function clubPublicationInstalled(queryRunner) {
  const { rows: [schema] } = await queryRunner(
    "select to_regclass('training_load.dashboard_club_template_publications') is not null as installed",
  );
  return schema?.installed === true;
}

// Deleting a template clears immutable clone provenance. A restored team link
// remains an assignment even though its original source no longer exists.
// Both callers separately constrain the authorized team and dashboard state.
async function teamAssignmentSource(runQuery) {
  if (!await templateLinksInstalled(runQuery)) return "cloned_from_dashboard_id=$1";
  return `(cloned_from_dashboard_id=$1 or (cloned_from_dashboard_id is null and exists (
    select 1 from training_load.dashboard_template_links active_link
    where active_link.dashboard_id=dashboards.id and active_link.source_dashboard_id=$1
  )))`;
}

async function dashboardTemplateDestinations(req, workspace, template) {
  const personalClub = personalClubTemplateDestination(req, workspace, template);
  const clubId = personalClub ?? templateClub(req, workspace, template);
  if (!clubId) return [];
  if (personalClub || template.owner_scope === "system") {
    if (personalClub && !await clubPublicationInstalled(query)) return [];
    if (!personalClub && await templateLinksInstalled(query)) {
      const { rows } = await query(`select (l.dashboard_id is not null) as linked
        from training_load.dashboards d left join training_load.dashboard_template_links l on l.dashboard_id=d.id
        where d.cloned_from_dashboard_id=$1 and d.owner_scope='club' and d.owner_club_id=$2 and d.is_template and d.status='active'`,
        [template.id, clubId]);
      return [{ id: clubId, scope: "club", name: "Club templates", added: rows.some(row=>!row.linked),
        linkedAdded: rows.some(row=>row.linked), linkingAvailable: true }];
    }
    const { rowCount } = await query(personalClub
      ? "select 1 from training_load.dashboard_club_template_publications p join training_load.dashboards d on d.id=p.club_template_id where p.source_dashboard_id=$1 and d.owner_club_id=$2 and d.status='active' limit 1"
      : "select 1 from training_load.dashboards where cloned_from_dashboard_id=$1 and owner_scope='club' and owner_club_id=$2 and is_template and status='active' limit 1",
      [template.id, clubId],
    );
    return [{ id: clubId, scope: "club", name: "Club templates", ...(personalClub ? { publishClub: true } : {}), ...(rowCount ? { added: true } : {}) }];
  }
  const { rows } = await query(
    "select id, name from public.teams where club_id=$1 and coalesce(is_active,true) order by name,id",
    [clubId],
  );
  const teams = rows.filter(({ id }) => dashboardManageOffered(req, { type: "team", scopeId: id }));
  if (!teams.length) return [];
  const assignments = (await query(
    `select distinct on (owner_team_id) owner_team_id, id, revision from training_load.dashboards
     where ${await teamAssignmentSource(query)} and owner_scope='team' and owner_team_id=any($2::uuid[])
       and status='active' and not is_template order by owner_team_id,created_at,id`,
    [template.id, teams.map(team => team.id)],
  )).rows;
  const byTeam = new Map(assignments.map(({ owner_team_id, id, revision }) => [owner_team_id, { id, revision }]));
  const { rows: references } = await dashboardReferenceView(query,req,clubId) ? await query(
    `select id,name,to_jsonb(t)->>'owner_team_id' as team_id
     from training_load.dashboard_reference_tables t
     where club_id=$1 and not archived and published_version_id is not null
       and to_jsonb(t)->>'owner_team_id'=any($2::text[])
       and ($4::boolean or public.user_has_permission($5,'variables.view','team',(to_jsonb(t)->>'owner_team_id')::uuid))
       and exists(select 1 from training_load.dashboard_widgets
         where dashboard_id=$3 and display_config->'tableCriteria'<>'{}'::jsonb)
     order by name,id`, [clubId, teams.map(team => team.id), template.id, isPlatformAdministrator(req.authz), req.user.id],
  ) : {rows:[]};
  return teams.map(team => ({ ...team, scope: "team", assignment: byTeam.get(team.id) ?? null,
    referenceTables: references.filter(reference => reference.team_id === team.id) }));
}

export async function dashboardReferenceView(runQuery, actor, clubId, teamId = null) {
  if (process.env.DASHBOARD_REFERENCES_ENABLED !== "true") return false;
  if (isPlatformAdministrator(actor.authz)) return true;
  const {rows:[rights]} = await runQuery(
    `select public.user_has_permission($1,'variables.view','club',$2) and
      ($3::uuid is null or public.user_has_permission($1,'variables.view','team',$3)) allowed`,
    [actor.user.id,clubId,teamId],
  );
  return rights?.allowed === true;
}

export async function cloneDashboard(req, dataWorkspace, templateId, body) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const runQuery = c.query.bind(c);
    const publish = body?.publishSystemTemplate === true;
    if (Object.hasOwn(body ?? {}, "publishSystemTemplate") && !publish) throw httpError(400, "Invalid publication request.");
    const publishClub = body?.publishClubTemplate === true;
    if (Object.hasOwn(body ?? {}, "publishClubTemplate") &&
        (!publishClub || Object.keys(body).some(key => !["publishClubTemplate", "name"].includes(key)))) {
      throw httpError(400, "Invalid club template publication request.");
    }
    const targetBody = publishClub
      ? { ownerScope: "club", ownerClubId: dataWorkspace.dataWorkspaceScopeId, isTemplate: true }
      : publish ? { ownerScope: "system", isTemplate: true } : { ...body, ownerScope: body?.ownerScope ?? "user" };
    const requestedAdoption = body?.adoptTemplate === true;
    if (Object.hasOwn(body ?? {}, "adoptTemplate") && (!requestedAdoption || publish)) {
      throw httpError(400, "Invalid template adoption request.");
    }
    const sourceScope = dashboardWorkspaceWriteScope(dataWorkspace);
    let actor = req;
    let workspace = dataWorkspace;
    let checkedDestination;
    const initial = (await runQuery("select * from training_load.dashboards where id = $1", [templateId])).rows[0];
    checkCloneTemplate(req, dataWorkspace, initial, publish, publishClub);
    if (publishClub && !await clubPublicationInstalled(runQuery)) throw httpError(404, "Dashboard not found.");
    const adopt = publishClub || requestedAdoption ||
      (initial.owner_scope === "system" && targetBody.ownerScope === "club") ||
      (initial.owner_scope === "club" && targetBody.ownerScope === "team");
    if (adopt) targetBody.isTemplate = targetBody.ownerScope === "club";
    if (initial.owner_scope !== "system" || sourceScope || ["club", "team"].includes(targetBody.ownerScope)) {
      const target = await resolveDashboardCreateContext(req, targetBody, dataWorkspace);
      if (target.error) throw adopt ? httpError(404, "Template not found.") : httpError(target.status, target.error);
      const destination = ownerScopeForCreate(target) ?? sourceScope;
      const viewOnly = !adopt && sourceScope && (sourceScope.type !== destination?.type || sourceScope.id !== destination?.id) ? [sourceScope] : [];
      const deny = () => httpError(404, "Template not found.");
      const locked = await authorizeLegacyDashboardActor(runQuery, req, dataWorkspace, [destination, adopt && sourceScope].filter(Boolean), deny, {
        viewOnly, denyDestination: adopt ? deny : () => dashboardDestinationDenied(target),
      });
      actor = locked.actor;
      workspace = locked.freshWorkspace;
      checkedDestination = destination;
    }
    const templateRow = (await runQuery(`select * from training_load.dashboards where id = $1 for share`, [templateId])).rows[0];
    checkCloneTemplate(actor, workspace, templateRow, publish, publishClub);

    if (adopt && !publishClub) {
      const clubId = templateClub(actor, workspace, templateRow);
      if (!clubId) throw httpError(404, "Template not found.");
      if (templateRow.owner_scope === "system") {
        if (targetBody.ownerScope !== "club" ||
            String(targetBody.ownerClubId).toLowerCase() !== String(clubId).toLowerCase()) {
          throw httpError(404, "Template not found.");
        }
      } else if (targetBody.ownerScope !== "team" || !(await runQuery(
        "select id from public.teams where id=$1 and club_id=$2 and coalesce(is_active,true) for share",
        [targetBody.ownerTeamId, clubId],
      )).rowCount) {
        throw httpError(404, "Template not found.");
      }
    }

    const linkRequested = body.linkTemplate === true;
    if (body.linkTemplate !== undefined && (!linkRequested || !adopt || publishClub || templateRow.owner_scope !== "system")) {
      throw httpError(400, "Invalid linked template request.", "invalidRequest");
    }
    if (linkRequested && !await templateLinksInstalled(runQuery)) {
      throw httpError(409, "Linked templates are unavailable.", "linkedTemplateUnavailable");
    }
    const referenceTableId = body.referenceTableId;
    if (referenceTableId !== undefined && (typeof referenceTableId !== "string"
      || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(referenceTableId)
      || !adopt || templateRow.owner_scope !== "club" || targetBody.ownerScope !== "team")) {
      throw httpError(400, "Invalid team reference table.", "invalidRequest");
    }
    const reviewRequired = adopt && !publishClub && templateRow.owner_scope === "system";
    if (!reviewRequired && (body.previewMetrics !== undefined || body.metricConfirmation !== undefined || body.clubReference !== undefined)) {
      throw httpError(400, "Invalid metric confirmation request.", "invalidRequest");
    }

    if (body.clubReference !== undefined && !await dashboardReferenceView(runQuery,actor,targetBody.ownerClubId)
      || referenceTableId && !await dashboardReferenceView(runQuery,actor,templateRow.owner_club_id,targetBody.ownerTeamId)) {
      throw httpError(404, "Reference not found.");
    }

    if (adopt) {
      // Serialize retries per destination while allowing independent assignments.
      const targetId = (targetBody.ownerClubId ?? targetBody.ownerTeamId).toLowerCase();
      await runQuery("select pg_advisory_xact_lock(hashtextextended($1,0))",
        [`dashboard-template:${templateRow.id}:${targetBody.ownerScope}:${targetId}`]);
      const filterLinkMode = !publishClub && templateRow.owner_scope === "system" && await templateLinksInstalled(runQuery);
      const { rows: [existing] } = await runQuery(
        publishClub
          ? `select d.* from training_load.dashboard_club_template_publications p join training_load.dashboards d on d.id=p.club_template_id
             where p.source_dashboard_id=$1 and d.owner_scope=$2 and d.data_workspace_scope_id=$3
               and d.status='active' and d.is_template=$4 order by d.created_at,d.id limit 1`
          : `select * from training_load.dashboards where ${targetBody.ownerScope === "team" ? await teamAssignmentSource(runQuery) : "cloned_from_dashboard_id=$1"}
         and owner_scope=$2 and data_workspace_type=$2 and data_workspace_scope_id=$3
         and status='active' and is_template=$4 ${filterLinkMode ? 'and exists (select 1 from training_load.dashboard_template_links l where l.dashboard_id=dashboards.id)=$5' : ''} order by created_at,id limit 1`,
        [templateId, targetBody.ownerScope, targetId, targetBody.isTemplate, ...(filterLinkMode ? [linkRequested] : [])],
      );
      if (existing) {
        await c.query("commit");
        return { dashboard: existing, cloneReport: [], alreadyAdded: true };
      }
    }

    // P1: freeze the full source hierarchy before the first target write.
    const pagesInstalled = await pageSchemaInstalled(c.query.bind(c));
    const linkedSource = pagesInstalled && await linkedDashboardContent(runQuery, templateRow, readDashboardTemplateRows);
    if (adopt && linkedSource?.sourceRetired) throw httpError(409, "The system template is archived.", "dashboardArchived");
    const sourcePages = linkedSource ? linkedSource.pages : pagesInstalled ? (await c.query('select * from training_load.dashboard_pages where dashboard_id=$1 order by id for share', [templateId])).rows : [];
    const widgets = linkedSource ? { rows: linkedSource.widgets } : await c.query('select * from training_load.dashboard_widgets where dashboard_id=$1 order by id for share', [templateId]);
    const series = linkedSource ? { rows: linkedSource.series } : await c.query("select *, to_regclass('training_load.dashboard_club_metric_proofs') is not null as metric_proof_storage from training_load.dashboard_widget_series where widget_id=any($1::uuid[]) order by id for share", [widgets.rows.map(w => w.id)]);
    if (linkedSource || publishClub || adopt && templateRow.owner_scope === "club") await readDashboardMetricProofs(runQuery, series.rows);
    if (reviewRequired) {
      const inherited = await inheritedSystemRadarOffers(runQuery,widgets.rows,series.rows);
      widgets.rows = widgets.rows.map(widget => inherited.has(widget.id)
        ? {...widget,display_config:{...widget.display_config,systemReferenceOffer:inherited.get(widget.id)}} : widget);
    }

    const selectedReferenceId = body.systemReferenceTemplateId;
    if (selectedReferenceId !== undefined && (!publish || typeof selectedReferenceId !== "string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(selectedReferenceId))) {
      throw httpError(400, "Invalid system reference.", "invalidRequest");
    }
    const selectedReference = selectedReferenceId
      ? await selectSystemReference(runQuery,selectedReferenceId,widgets.rows,series.rows) : null;
    if (selectedReferenceId && !selectedReference) throw httpError(409, "No dashboard metric matches this system reference.", "templateNotPortable");
    if (selectedReference) {
      widgets.rows = widgets.rows.map(widget => {
        if (!widget.display_config) return widget;
        const { systemReferenceOffer, tableCriteria, ...display } = widget.display_config;
        return { ...widget, display_config: display };
      });
    }
    const referenceOffer = publish && !selectedReference ? await publishedReferenceOffer(runQuery, widgets.rows, series.rows) : null;
    const inheritedOffers = referenceOffer ? await inheritedSystemRadarOffers(runQuery,widgets.rows,series.rows,referenceOffer) : new Map();
    if (publish) {
      if (sourcePages.some(page => page.period_config && !validateContract("periodConfig", page.period_config).valid)
        || widgets.rows.some(widget => !portableTemplateDisplay(referenceOffer && widget.display_config?.tableCriteria
          ? Object.fromEntries(Object.entries(widget.display_config).filter(([key]) => key !== "tableCriteria"))
          : widget.display_config)
          || widget.presentation_config && (!validateContract("presentationV1", widget.presentation_config).valid
            || widget.presentation_config.referenceConfig || widget.presentation_config.tableFormatting?.rules?.length))
        || series.rows.some(row => row.source_connection_id)) {
        throw httpError(409, "Remove pinned sources, reference rules or unsupported settings before publishing this system template.", "templateNotPortable");
      }
      const metricIds = [...new Set(series.rows.map(s => s.metric_definition_id).filter(Boolean))];
      const metrics = metricIds.length ? (await runQuery(
        `select d.id, d.key, v.unit, v.value_type from training_load.metric_definitions d
         join training_load.metric_definition_versions v on v.id=d.current_version_id
         where d.id=any($1::uuid[]) and d.owner_scope='system' and d.state='active' for share of d,v`,
        [metricIds],
      )).rows : [];
      const definitionById = new Map(metrics.map(metric => [metric.id, metric]));
      for (const row of series.rows) {
        if (row.built_in_series_key) continue;
        const metric = definitionById.get(row.metric_definition_id);
        if (!metric) throw httpError(409, "Use active system metrics before publishing this system template.", "templateNotPortable");
        row.template_metric_key_hints = [{
          key: metric.key, unit: metric.unit, valueType: metric.value_type, scopeLevel: row.data_scope_level,
        }];
      }
    }

    // Pass the ALREADY-RESOLVED dataWorkspace (the route resolved it once)
    // through to resolveDashboardCreateContext, instead of letting its own
    // 'user' branch resolve it AGAIN — resolveActiveWorkspace() must be
    // called exactly once per request (finding #3). A workspace-preference
    // change racing mid-request can therefore never hand this one request
    // two disagreeing snapshots.
    const ctx = await resolveDashboardCreateContext(actor, targetBody, workspace);
    if (ctx.error) throw adopt ? httpError(404, "Template not found.") : httpError(ctx.status, ctx.error);
    const offeredWidgets = reviewRequired ? widgets.rows.filter(widget => widget.display_config?.systemReferenceOffer) : [];
    const offerId = offeredWidgets[0]?.display_config.systemReferenceOffer.id;
    const referenceRules = offeredWidgets.flatMap(widget => Object.entries(widget.display_config.systemReferenceOffer.targets));
    const mayViewReference = offerId && await dashboardReferenceView(runQuery,actor,ctx.ownerClubId);
    const mayImportReference = mayViewReference && await referenceCanWrite(runQuery, {
      owner: { scope:"club", clubId:ctx.ownerClubId },
      workspace: { type:"club" }, view:"admin", userId:req.user.id,
      basis:isPlatformAdministrator(actor.authz) ? "platform_admin" : "club_admin",
    });
    let acceptedReference;
    let confirmedBindings;
    let confirmationColumns;
    if (reviewRequired) {
      const showZoneWarnings = Boolean(mayViewReference) || (!offerId && await dashboardReferenceView(runQuery,actor,ctx.ownerClubId));
      const review = await reviewClubTemplateMetrics(runQuery,templateRow,ctx.ownerClubId,widgets.rows,series.rows,{showZoneWarnings});
      if (body.previewMetrics === true) {
        const { rows: [offer] } = mayViewReference ? await runQuery(
          `select s.id,s.name,to_jsonb(s)->>'source_system' as source_system
           from training_load.dashboard_reference_system_templates s where s.id=$1 and to_jsonb(s)->>'withdrawn_at' is null`, [offerId],
        ) : { rows: [] };
        const referenceMetricIds = [...new Set(offeredWidgets.flatMap(widget => Object.keys(widget.display_config.systemReferenceOffer.targets)))];
        const referenceChoices = offer ? await clubReferenceChoices(runQuery, ctx.ownerClubId) : null;
        let alternatives=[];
        let recommendedReference;
        if (offer && mayImportReference && await nativeSystemReferenceInstalled(runQuery)) {
          if (offer.source_system) offer.sourceLabel=providerLabel(offer.source_system);
          alternatives=await alternativeSystemReferences(runQuery,referenceRules,offer.id);
          const preferred=await configuredReferenceProvider(runQuery,ctx.ownerClubId);
          const matching=preferred ? [offer,...alternatives].filter(item=>item.source_system===preferred) : [];
          if (preferred && offer.source_system===preferred) recommendedReference="system";
          else if (matching.length===1) recommendedReference="system:"+matching[0].id;
          offer.recommended=recommendedReference==="system";
        }
        await c.query("commit");
        return { metricReview: { ...review, ...(offer ? { referenceOffer: offer, referenceChoices, mayImportReference, referenceMetricIds, alternatives, recommendedReference } : {}) } };
      }
      if (!body.metricConfirmation) throw httpError(409, "Review the club's metric bindings first.", "metricConfirmationRequired");
      confirmedBindings = confirmedTemplateMetricBindings(review, body.metricConfirmation);
      if (!confirmedBindings) throw httpError(409, "Metric choices changed. Review them again.", "staleMetricConfirmation");
      const selection = body.clubReference;
      const alternateId=typeof selection==="string" && selection.startsWith("system:") ? selection.slice(7) : null;
      const useSystem=selection==="system" || alternateId!==null;
      if (selection !== undefined && (!offerId || typeof selection !== "string" ||
          (selection !== "system" && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(alternateId??selection)))) {
        throw httpError(400, "Invalid club reference.", "invalidRequest");
      }
      if (useSystem && !mayImportReference) throw httpError(403, "Reference authoring access required.");
      if (selection) {
        if (alternateId && (!await nativeSystemReferenceInstalled(runQuery) ||
            !(await alternativeSystemReferences(runQuery,referenceRules,offerId,alternateId)).some(item=>item.id===alternateId))) {
          throw httpError(404, "Reference not found.");
        }
        // A club's distinct metric is not interchangeable with a system
        // metric merely because their names agree.
        for (const widget of offeredWidgets) for (const metricId of Object.keys(widget.display_config.systemReferenceOffer.targets)) {
          if (!series.rows.some(row => row.widget_id === widget.id && row.metric_definition_id === metricId && confirmedBindings.get(row.id) === metricId)) {
            throw httpError(409, "Select the matching system metrics to use this reference.", "incompatibleClubReference");
          }
        }
        acceptedReference = await resolveClubReference(runQuery, {
          owner:ctx.ownerClubId, actorId:req.user.id, selection:useSystem?"system":selection, offerId:alternateId??offerId,
          dashboardTemplateId:templateId, linked:linkRequested, rules:referenceRules,
        });
        if (!acceptedReference) throw httpError(409, "The reference does not cover the dashboard metrics.", "incompatibleClubReference");
        if (useSystem && !isPlatformAdministrator(actor.authz)) await recordVariableManageUse(c);
      }
      confirmationColumns = new Map(review.columns.map(column => [column.seriesId, column]));
      for (const row of series.rows) {
        if (row.built_in_series_key || row.template_metric_key_hints) continue;
        const column = confirmationColumns.get(row.id);
        row.template_metric_key_hints = [{ key: column.sourceKey ?? "unmatched", scopeLevel: row.data_scope_level }];
      }
    }
    const name = body?.name || (publish || adopt ? templateRow.name : `${templateRow.name} (copy)`);
    if (typeof name !== "string" || name.trim().length < 1 || name.length > 200) {
      throw httpError(400, "name must be 1-200 characters, not whitespace-only.");
    }

    // The dashboard/widget/series inserts below are ONE documented,
    // explicit composite-transaction exception to the "every write goes
    // through a sanctioned SQL function" rule (see v17's own header note
    // on create_dashboard/update_dashboard_metadata) — clone is
    // inherently a multi-table operation (1 dashboard + N widgets + N
    // series) with live template-binding re-resolution baked in, which
    // cannot be expressed as a single set-based function call. The
    // template row is already locked (FOR SHARE, above) BEFORE this
    // insert and before any widget/series is read — genuinely
    // dashboard-first. ctx.isTemplate (never a hardcoded false) lets a
    // clone become a NEW template in its own target owner scope, exactly
    // like a fresh create — already gated by the SAME manage-rights check
    // resolveDashboardCreateContext applies to every owner scope.
    const dash = await c.query(
      `insert into training_load.dashboards (name, description, owner_scope, owner_user_id, owner_club_id, owner_team_id, data_workspace_type, data_workspace_scope_id, is_template, default_filter, created_by_user_id, cloned_from_dashboard_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
      [name.trim(), templateRow.description, ctx.ownerScope, ctx.ownerUserId, ctx.ownerClubId, ctx.ownerTeamId, ctx.dataWorkspaceType, ctx.dataWorkspaceScopeId, ctx.isTemplate, publish || adopt ? null : templateRow.default_filter, req.user.id, publish || publishClub ? null : templateId],
    );
    const newDashboard = dash.rows[0];
    if (publishClub) await runQuery(
      "insert into training_load.dashboard_club_template_publications(source_dashboard_id,club_template_id) values($1,$2)",
      [templateId,newDashboard.id],
    );

    const targetHome = pagesInstalled ? (await c.query('select * from training_load.dashboard_pages where dashboard_id=$1 and is_home', [newDashboard.id])).rows[0] : null;
    const pageIdMap = new Map();
    for (const page of [...sourcePages].sort((a, b) => a.position - b.position)) {
      if (page.is_home) {
        await c.query('update training_load.dashboard_pages set name=$2,period_config=$3 where id=$1', [targetHome.id, page.name, page.period_config]);
        pageIdMap.set(page.id, targetHome.id);
      } else {
        const created = (await c.query('insert into training_load.dashboard_pages(dashboard_id,name,position,default_filter,period_config) values($1,$2,$3,$4,$5) returning id', [newDashboard.id, page.name, page.position, publish || adopt ? null : page.default_filter, page.period_config])).rows[0];
        pageIdMap.set(page.id, created.id);
      }
    }
    const widgetPageMap = new Map(widgets.rows.map(w => [w.id, pageIdMap.get(w.page_id)]));
    const widgetIdMap = new Map();
    const preserveBindings = linkedSource || publishClub || (adopt && templateRow.owner_scope === "club");
    const referenceBindings = widgets.rows.flatMap(widget => Object.entries(widget.display_config?.tableCriteria ?? {}));
    if (adopt && !publishClub && templateRow.owner_scope === "club" && !referenceTableId && referenceBindings.length) {
      const currentUnits = await currentReferenceMetricUnits(runQuery,referenceBindings.map(([id]) => id));
      const { rows: pinned } = await runQuery(
        `select distinct b.metric,b.version,c.unit from jsonb_to_recordset($1::jsonb) b(metric uuid,version uuid,"tableId" uuid)
         join training_load.dashboard_reference_tables t on t.id=b."tableId" and t.club_id=$2 and t.owner_team_id is null
         join training_load.dashboard_reference_versions v on v.id=b.version and v.table_id=t.id and v.published
         join training_load.dashboard_reference_columns c on c.version_id=v.id and c.definition_id=b.metric`,
        [JSON.stringify(referenceBindings.map(([metric,binding]) => ({metric,version:binding.versionId,tableId:binding.tableId}))),templateRow.owner_club_id],
      );
      const units = new Map(pinned.map(row => [`${row.metric}/${row.version}`,row.unit]));
      if (!referenceBindings.every(([metric,binding]) => currentUnits.get(metric) &&
        units.get(`${metric}/${binding.versionId}`) === currentUnits.get(metric))) {
        throw httpError(409, "The club reference does not cover the dashboard metrics.", "incompatibleTeamReference");
      }
    }
    let teamReference;
    if (referenceTableId) {
      const { rows } = await runQuery(
        `select t.id,v.id as version_id,v.fixed_thresholds,c.definition_id,c.unit
         from training_load.dashboard_reference_tables t
         join training_load.dashboard_reference_versions v on v.id=t.published_version_id and v.table_id=t.id and v.published
         join training_load.dashboard_reference_columns c on c.version_id=v.id
         where t.id=$1 and t.club_id=$2 and t.owner_team_id=$3 and not t.archived for share of t`,
        [referenceTableId,templateRow.owner_club_id,targetBody.ownerTeamId],
      );
      const columns = new Map(rows.map(row => [row.definition_id, row]));
      const currentUnits = await currentReferenceMetricUnits(runQuery,referenceBindings.map(([id]) => id));
      for (const [metricId,binding] of referenceBindings) {
        const column = columns.get(metricId);
        const { rows: [original] } = await runQuery(
          `select c.unit from training_load.dashboard_reference_columns c
           join training_load.dashboard_reference_versions v on v.id=c.version_id
           join training_load.dashboard_reference_tables t on t.id=v.table_id
           where t.club_id=$1 and t.id=$2 and v.id=$3 and v.published and c.definition_id=$4`,
          [templateRow.owner_club_id,binding.tableId,binding.versionId,metricId],
        );
        if (!column || !original || !currentUnits.get(metricId) || column.unit !== currentUnits.get(metricId) || column.unit !== original.unit ||
            !namedReferenceRules(column.fixed_thresholds?.[metricId], binding.targetName).length) {
          throw httpError(409, "The team reference does not cover the dashboard metrics.", "incompatibleTeamReference");
        }
      }
      if (!referenceBindings.length || !rows.length) throw httpError(409, "The team reference is unavailable.", "incompatibleTeamReference");
      teamReference = {tableId: rows[0].id, versionId: rows[0].version_id};
    }
    for (const w of widgets.rows) {
      let display = adopt && !preserveBindings && w.display_config?.tableCriteria
        ? Object.fromEntries(Object.entries(w.display_config).filter(([key]) => key !== "tableCriteria"))
        : teamReference && w.display_config?.tableCriteria ? {...w.display_config,tableCriteria:Object.fromEntries(
          Object.entries(w.display_config.tableCriteria).map(([metricId,binding]) => [metricId, {...binding,...teamReference}]),
        )} : w.display_config;
      if (publish && selectedReference?.targets.has(w.id)) {
        display = { ...(display ?? { schemaVersion:2 }), systemReferenceOffer:{id:selectedReference.id, targets:selectedReference.targets.get(w.id)} };
      } else if (publish && referenceOffer && w.display_config?.tableCriteria) {
        const { tableCriteria, ...portable } = display;
        display = { ...portable, systemReferenceOffer: { id:referenceOffer.id, targets:Object.fromEntries(
          Object.entries(tableCriteria).map(([id,binding]) => [id,binding.targetName ?? (namedReferenceRules(referenceOffer.structure.fixedThresholds[id],"normal").length ? "normal"
            : referenceOffer.structure.fixedThresholds[id]?.targets?.[0]?.name ?? "normal")]),
        ) } };
      } else if (publish && inheritedOffers.has(w.id)) {
        display = { ...(display ?? {schemaVersion:2}), systemReferenceOffer:inheritedOffers.get(w.id) };
      } else if (adopt && w.display_config?.systemReferenceOffer) {
        const { systemReferenceOffer, ...portable } = display;
        display = acceptedReference ? { ...portable, tableCriteria:Object.fromEntries(
          Object.entries(systemReferenceOffer.targets).map(([id,targetName]) => [id,{...acceptedReference,targetName}]),
        ) } : portable;
      }
      // An independent copy starts with the published look. A missing setting
      // on a system table means full cells, even when the club prefers badges.
      if (!linkRequested && !(adopt && linkedSource) && (templateRow.owner_scope === "system" || linkedSource)
        && w.widget_type === "table" && [1,2].includes(display?.schemaVersion)
        && (display.tablePresentation || display.tableCriteria || display.tableColumns || display.tableDimensions || display.tableSummaries || display.systemReferenceOffer)
        && !display.tablePresentation?.componentRadar && !display.tablePresentation?.gameRadarOnly
        && display.tablePresentation?.zoneChips == null && !display.tablePresentation?.zoneMarker) {
        display = { ...display, tablePresentation: { ...display.tablePresentation, zoneChips: false } };
      }
      if (pagesInstalled) await c.query("select set_config('optimove.dashboard_page',pg_current_xact_id()::text||':'||$1,true)", [widgetPageMap.get(w.id)]);
      const nw = await c.query(
        `insert into training_load.dashboard_widgets (dashboard_id, widget_type, title, widget_order, x, y, width, height, mobile_order, group_by, state, display_config, local_filter_override, presentation_config${pagesInstalled ? ", page_id" : ""})
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,null${pagesInstalled ? ",$14" : ""}) returning id`,
        [newDashboard.id, w.widget_type, w.title, w.widget_order, w.x, w.y, w.width, w.height, w.mobile_order, w.group_by, w.state, display, publish || adopt ? null : w.local_filter_override, ...(pagesInstalled ? [widgetPageMap.get(w.id)] : [])],
      );
      widgetIdMap.set(w.id, nw.rows[0].id);
    }



    // ONE batch resolution call for EVERY hint-bearing series in this
    // clone — not one call (and its own 1-2 internal SQL statements) PER
    // series (finding #6). resolveTemplateSeriesBatchForWorkspace() itself
    // issues at most 2 SQL statements total for the WHOLE batch, however
    // many series/hints it holds.
    // Within the same club, keep the exact metric when it is available. A shared
    // label or key does not identify the original variable's underlying facts.
    if (preserveBindings) {
      const metricIds = [...new Set(series.rows.map(row => row.metric_definition_id).filter(Boolean))];
      const { rows: metrics } = metricIds.length ? await runQuery(
        `select d.id,d.key,v.unit,v.value_type from training_load.metric_definitions d
         left join training_load.metric_definition_versions v on v.id=d.current_version_id
         where d.id=any($1::uuid[])`, [metricIds],
      ) : { rows: [] };
      const byId = new Map(metrics.map(metric => [metric.id,metric]));
      for (const row of series.rows) {
        const metric = byId.get(row.metric_definition_id);
        if (metric && !row.template_metric_key_hints) row.template_metric_key_hints = [{
          key:metric.key,unit:metric.unit,valueType:metric.value_type,scopeLevel:row.data_scope_level,
        }];
      }
    }
    const hintBearingSpecs = series.rows.filter((s) => !confirmedBindings && !preserveBindings && s.template_metric_key_hints).map((s) => ({ sourceSeriesId: s.id, hints: s.template_metric_key_hints, analyticalAggregation: s.analytical_aggregation, aggregationRolePolicy: s.aggregation_role_policy }));
    const batchResolved = hintBearingSpecs.length
      ? await resolveTemplateSeriesBatchForWorkspace(c, hintBearingSpecs, { dataWorkspaceType: ctx.dataWorkspaceType, dataWorkspaceScopeId: ctx.dataWorkspaceScopeId, ownerUserId: ctx.ownerUserId })
      : new Map();

    const cloneReport = [];
    const clonedProofs = [];
    for (const s of series.rows) {
      if (pagesInstalled) await c.query("select set_config('optimove.dashboard_page',pg_current_xact_id()::text||':'||$1,true)", [widgetPageMap.get(s.widget_id)]);
      const newWidgetId = widgetIdMap.get(s.widget_id);

      // Portable source-connection contract (finding #6) — applies to
      // EVERY non-built-in series path below. A pinned connection is
      // NEVER silently dropped, re-policied, or swapped for another one:
      // if it isn't active and visible in the TARGET workspace, the
      // WHOLE clone aborts atomically. `newDashboard` already exists at
      // this point (inserted above) and carries the target's own owner_
      // scope/owner_user_id/data_workspace_*, so it can stand in directly
      // for a "dashboard row" argument to isSourceConnectionVisibleToDashboard.
      if (s.source_policy === "source_connection" && s.source_connection_id) {
        const connCheck = await isSourceConnectionVisibleToDashboard(newDashboard, s.source_connection_id);
        if (!connCheck.visible || !connCheck.conn || connCheck.conn.state !== "active") {
          throw httpError(409, "A pinned source connection could not be resolved (active and visible) in the target workspace.", "sourceConnectionResolutionRequired");
        }
      }

      if (s.built_in_series_key) {
        await c.query(
          `insert into training_load.dashboard_widget_series (widget_id, series_order, built_in_series_key, resolution_status, axis, color, display_label, source_policy, source_connection_id, data_scope_level, analytical_aggregation, aggregation_role_policy, coverage_policy, comparison_period, created_by_user_id)
           values ($1,$2,$3,'resolved',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [newWidgetId, s.series_order, s.built_in_series_key, s.axis, s.color, s.display_label, s.source_policy, s.source_connection_id, s.data_scope_level, s.analytical_aggregation, s.aggregation_role_policy, s.coverage_policy, s.comparison_period, req.user.id],
        );
        cloneReport.push({ sourceSeriesId: s.id, resolution: "built_in" });
        continue;
      }
      if (s.template_metric_key_hints) {
        // Genuine re-resolution against the NEW dashboard's own workspace
        // — the template's own (possibly stale, possibly workspace-
        // agnostic) binding is never trusted directly. A metric-backed
        // template series ALWAYS carries hints now (add_series() (v17)
        // auto-snapshots them server-side) so this branch is the normal
        // path for every portable metric-backed template series, not just
        // hint-only unresolved/ambiguous ones. `resolved` came from the
        // ONE batch call above, not a per-series resolution.
        let resolved = batchResolved.get(s.id);
        if (publish) {
          resolved = { status:"resolved", candidateIds:[s.metric_definition_id] };
        } else if (confirmedBindings) {
          const selected = confirmedBindings.get(s.id);
          resolved = selected ? { status: "resolved", candidateIds: [selected] } : { status: "unresolved", candidateIds: [] };
        } else if (preserveBindings) {
          const exact = s.metric_definition_id && await isMetricVisibleToDashboard(newDashboard, s.metric_definition_id, runQuery);
          resolved = exact?.visible && exact.def.state === "active"
            ? { status:"resolved", candidateIds:[s.metric_definition_id] }
            : { status:"unresolved", candidateIds:[] };
        }
        const selectedId = resolved.status === "resolved" ? resolved.candidateIds[0] : null;
        const confirmation = confirmedBindings && selectedId ? {
          clubId: ctx.ownerClubId, sourceId: s.metric_definition_id, selectedId, scope: s.data_scope_level,
          proof: confirmationColumns.get(s.id).options.find(option => option.id === selectedId).proof,
        } : preserveBindings && selectedId && s.club_metric_confirmation?.selectedId === selectedId
          ? s.club_metric_confirmation : null;
        const inserted = await c.query(
          `insert into training_load.dashboard_widget_series (widget_id, series_order, metric_definition_id, template_metric_key_hints, resolution_status, template_resolution_candidates, axis, color, display_label, source_policy, source_connection_id, data_scope_level, analytical_aggregation, aggregation_role_policy, coverage_policy, comparison_period, created_by_user_id)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id`,
          [
            newWidgetId, s.series_order,
            selectedId,
            // s.template_metric_key_hints was deserialized to a real JS
            // array by pg on the SELECT above — must be re-stringified
            // before being re-inserted as a jsonb value, or `pg` silently
            // encodes it as a Postgres ARRAY literal instead of JSON
            // (22P02 invalid input syntax for type json).
            JSON.stringify(s.template_metric_key_hints),
            resolved.status,
            resolved.status === "ambiguous" ? JSON.stringify(resolved.candidateIds) : null,
            s.axis, s.color, s.display_label, s.source_policy, s.source_connection_id, s.data_scope_level, s.analytical_aggregation, s.aggregation_role_policy, s.coverage_policy, s.comparison_period, req.user.id,
          ],
        );
        if (confirmation) clonedProofs.push({ series_id: inserted.rows[0].id, proof: confirmation });
        cloneReport.push({ sourceSeriesId: s.id, resolution: resolved.status });
        continue;
      }
      // J21: an athlete's clone never binds a calculated variable (she sees only really measured data). A hint-bearing
      // series lands 'unresolved' through the batch above; a legacy hint-less one cannot, so it is not copied.
      if (ctx.dataWorkspaceType === "athlete" && s.metric_definition_id
        && (await c.query(`select 1 from training_load.metric_definitions d where d.id = $1 and ${calculatedDefinitionSql("d")}`, [s.metric_definition_id])).rowCount) {
        cloneReport.push({ sourceSeriesId: s.id, resolution: "omitted" });
        continue;
      }
      // A plain resolved series with no hints at all — defensive fallback
      // for hint-less legacy data only (every metric-backed series
      // added through addSeries() to a template now always carries
      // hints). The metric-visibility/active-state/type-compat triggers
      // still re-validate it live against the NEW dashboard.
      await c.query(
        `insert into training_load.dashboard_widget_series (widget_id, series_order, metric_definition_id, resolution_status, axis, color, display_label, source_policy, source_connection_id, data_scope_level, analytical_aggregation, aggregation_role_policy, coverage_policy, comparison_period, created_by_user_id)
         values ($1,$2,$3,'resolved',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [newWidgetId, s.series_order, s.metric_definition_id, s.axis, s.color, s.display_label, s.source_policy, s.source_connection_id, s.data_scope_level, s.analytical_aggregation, s.aggregation_role_policy, s.coverage_policy, s.comparison_period, req.user.id],
      );
      cloneReport.push({ sourceSeriesId: s.id, resolution: "copied" });
    }
    if (clonedProofs.length) await runQuery(
      `insert into training_load.dashboard_club_metric_proofs(series_id, proof)
       select series_id, proof from jsonb_to_recordset($1::jsonb) as entries(series_id uuid, proof jsonb)`,
      [JSON.stringify(clonedProofs)],
    );
    const createsLink = linkRequested || Boolean(adopt && linkedSource);
    const clonedSeries = createsLink || widgets.rows.some(w=>w.presentation_config?.schemaVersion===1&&(w.presentation_config?.chartShape||w.presentation_config?.referenceConfig))
      ? (await c.query('select id,widget_id,series_order from training_load.dashboard_widget_series where widget_id=any($1::uuid[])',[[...widgetIdMap.values()]])).rows : [];
    for (const sourceWidget of widgets.rows) {
      if (pagesInstalled) await c.query("select set_config('optimove.dashboard_page',pg_current_xact_id()::text||':'||$1,true)", [widgetPageMap.get(sourceWidget.id)]);
      if(sourceWidget.presentation_config?.schemaVersion!==1||(!sourceWidget.presentation_config.chartShape&&!sourceWidget.presentation_config.referenceConfig)){
        if (linkedSource) {
          await c.query('update training_load.dashboard_widgets set presentation_config=$2 where id=$1',
            [widgetIdMap.get(sourceWidget.id), sourceWidget.presentation_config ? JSON.stringify(sourceWidget.presentation_config) : null]);
          continue;
        }
        // Preserve unknown/opaque JSON in PostgreSQL, including numeric precision.
        await c.query(`update training_load.dashboard_widgets as cloned_widget
          set presentation_config = source_widget.presentation_config
          from training_load.dashboard_widgets as source_widget
          where cloned_widget.id=$1 and source_widget.id=$2`,[widgetIdMap.get(sourceWidget.id),sourceWidget.id]);
        continue;
      }
      const idMap=new Map(series.rows.filter(row=>row.widget_id===sourceWidget.id).map(row=>[row.id.toLowerCase(),clonedSeries.find(next=>next.widget_id===widgetIdMap.get(sourceWidget.id)&&next.series_order===row.series_order)?.id]));
      const config = { ...sourceWidget.presentation_config };
      if (adopt) delete config.referenceConfig;
      const presentation=remapGalleryPresentation(config,idMap);
      await c.query('update training_load.dashboard_widgets set presentation_config=$2 where id=$1',[widgetIdMap.get(sourceWidget.id),JSON.stringify(presentation)]);
    }
    if (createsLink) await writeTemplateLink(runQuery, {
      dashboardId: newDashboard.id,
      sourceId: templateRow.id,
      pages: pageIdMap,
      widgets: widgetIdMap,
      series: series.rows.flatMap(source => {
        const local = clonedSeries.find(entry => entry.widget_id === widgetIdMap.get(source.widget_id) && entry.series_order === source.series_order)?.id;
        return local ? [{ source, local }] : [];
      }),
    });
    if (checkedDestination) await markDashboardManageWrite(runQuery, actor, [checkedDestination]);
    await c.query("commit");
    return { dashboard: newDashboard, cloneReport };
  } catch (error) {
    await c.query("rollback").catch(() => {});
    throw error;
  } finally {
    c.release();
  }
}

// ------------------------------------------------------------
// Active dashboard selection.
// ------------------------------------------------------------

export async function getActiveDashboard(req, dataWorkspace) {
  if (dataWorkspace.type === null) throw httpError(403, "No active workspace.");
  const scopeId = dataWorkspace.dataWorkspaceScopeId ?? null;
  const r = await query(
    `select s.dashboard_id, d.name, d.revision, d.status,
            d.owner_scope, d.owner_user_id, d.data_workspace_type, d.data_workspace_scope_id
     from training_load.dashboard_active_selection s
     join training_load.dashboards d on d.id = s.dashboard_id
     where s.user_id = $1 and s.workspace_type = $2 and s.scope_id is not distinct from $3`,
    [req.user.id, dataWorkspace.dataWorkspaceType, scopeId],
  );
  const row = r.rows[0];
  if (!row) return { activeDashboard: null };
  // V-6: a view read answers a selection (made earlier, under an old role) only when it may still see that dashboard.
  if (dataWorkspace.view === true && !canViewDashboardRow(req, row, dataWorkspace)) return { activeDashboard: null };
  const { dashboard_id, name, revision, status } = row;
  return { activeDashboard: { dashboard_id, name, revision, status } };
}

export async function setActiveDashboard(req, dataWorkspace, dashboardId) {
  if (dataWorkspace.type === null) throw httpError(403, "No active workspace.");
  const row = await fetchVisibleDashboard(req, dataWorkspace, dashboardId);
  // Info-hiding 404, never 400/403 (finding #1) — fetchVisibleDashboard's
  // own canViewDashboardRow already lets a platform admin (or, for a
  // club/team dashboard, anyone with manage rights) see the STRUCTURE of
  // a dashboard whose data workspace does not match their own CURRENT
  // one; setting it active is a further, stricter gate that must never
  // reveal whether the mismatch was "wrong workspace" vs "doesn't exist".
  const systemDefault = row.owner_scope === "system" && row.is_template && !dataWorkspace.view && ["club", "platform"].includes(dataWorkspace.type);
  if (!systemDefault && !dataWorkspaceMatches(dataWorkspace, row)) throw httpError(404, "Dashboard not found.");
  try {
    const r = await query(
      `select * from training_load.set_active_dashboard($1, $2, $3, $4)`,
      [req.user.id, dataWorkspace.dataWorkspaceType, dataWorkspace.dataWorkspaceScopeId ?? null, dashboardId],
    );
    return { selection: r.rows[0] };
  } catch (error) {
    if (error?.code === "P0001") throw httpError(409, "That dashboard cannot be selected as active for this workspace.", "selectionRejected");
    throw error;
  }
}

export async function clearActiveDashboard(req, dataWorkspace) {
  if (dataWorkspace.type === null) throw httpError(403, "No active workspace.");
  const r = await query(
    `select * from training_load.clear_active_dashboard($1, $2, $3)`,
    [req.user.id, dataWorkspace.dataWorkspaceType, dataWorkspace.dataWorkspaceScopeId ?? null],
  );
  return { cleared: r.rows[0]?.cleared === true };
}

export { httpError };

function canReviewExistingClubMetrics(req, workspace, dashboard) {
  return dashboard?.status === "active" && dashboard.owner_scope !== "system"
    && workspace.dataWorkspaceType === "club" && dataWorkspaceMatches(workspace, dashboard)
    && canManageDashboardRow(req, dashboard);
}

export async function reviewExistingClubMetrics(req, workspace, dashboardId, body) {
  const deny = () => httpError(404, "Dashboard not found.", "notFound");
  return legacyDashboardTransaction(async q => {
    const read = async lock => (await q("select * from training_load.dashboards where id=$1" + lock, [dashboardId])).rows[0];
    const initial = await read("");
    if (!canReviewExistingClubMetrics(req, workspace, initial)) throw deny();
    const scope = dashboardWorkspaceWriteScope(workspace);
    const { actor, freshWorkspace } = await authorizeLegacyDashboardActor(q, req, workspace, [scope], deny);
    const dashboard = await read(" for update");
    if (!canReviewExistingClubMetrics(actor, freshWorkspace, dashboard)) throw deny();

    const linked = await linkedDashboardContent(q, dashboard, readDashboardTemplateRows);
    const { rows: widgets } = linked ? { rows: linked.widgets } : await q(
      "select * from training_load.dashboard_widgets where dashboard_id=$1 order by id for update", [dashboardId],
    );
    const { rows: series } = linked ? { rows: linked.series.map(row => ({ ...row, linkedSourceMetricId: linked.sourceSeries.get(row.id)?.metricId })) } : await q(
      "select *, to_regclass('training_load.dashboard_club_metric_proofs') is not null as metric_proof_storage from training_load.dashboard_widget_series where widget_id=any($1::uuid[]) order by id for update",
      [widgets.map(widget => widget.id)],
    );
    await readDashboardMetricProofs(q, series);
    const clubId = freshWorkspace.dataWorkspaceScopeId;
    const review = await reviewClubTemplateMetrics(q, dashboard, clubId, widgets, series, { existing: true });
    if (body.previewMetrics === true) return { metricReview: review };
    const selected = confirmedTemplateMetricBindings(review, body.metricConfirmation);
    if (!selected) throw httpError(409, "Metric choices changed. Review them again.", "staleMetricConfirmation");
    const updates = review.columns.flatMap(column => {
      const selectedId = selected.get(column.seriesId);
      if (!selectedId) return [];
      const option = column.options.find(candidate => candidate.id === selectedId);
      return [{ seriesId: column.seriesId, clubId, selectedId, sourceId: option.sourceId, scope: column.scopeLevel, proof: option.proof, includeDerived: option.includeDerived }];
    });
    if (linked) {
      const changedCount = await confirmLinkedTemplateMetrics(q, dashboardId, updates.flatMap(update => {
        const source = linked.sourceSeries.get(update.seriesId);
        if (!source) return [];
        const { seriesId, ...proof } = update;
        return [{ source: source.id, local: seriesId, signature: source.signature, proof }];
      }));
      if (changedCount) await markDashboardManageWrite(q, actor, [scope]);
      return { confirmed: true, changedCount };
    }
    const changedCount = updates.length ? (await q(
      "select training_load.confirm_existing_club_dashboard_metrics($1,$2,$3,$4) as count",
      [dashboardId, clubId, dashboard.revision, JSON.stringify(updates)],
    )).rows[0].count : 0;
    if (changedCount) await markDashboardManageWrite(q, actor, [scope]);
    return { confirmed: true, changedCount };
  });
}
