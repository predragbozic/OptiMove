import { readFile } from 'node:fs/promises';
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import pg from "pg";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { buildDatabase, fixtures, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";

const v105 = "202612071000_training_load_v105_dashboards_manage_bridge.sql";
const path = "/api/training-load/dashboards";

async function selectWorkspace(db, userId, type, scopeId = null) {
  await db.query(
    `insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values ($1,$2,$3)
     on conflict(user_id) do update set workspace_type=excluded.workspace_type,scope_id=excluded.scope_id`,
    [userId, type, scopeId],
  );
}

test("real Dashboard routes preserve standalone-team authorization and private ownership while checking native writes", async () => {
  const database = await buildDatabase({ label: "dashboard_manage_scope", upTo: v105 });
  const sql = new pg.Client({ connectionString: database.url });
  let server, bridge;
  const priorFlag = process.env.DASHBOARD_PAGES_ENABLED;
  const priorDatabase = process.env.DATABASE_URL;
  const priorBuild = process.env.P1_PREVIOUS_BUILD_SHA;
  try {
    await sql.connect();
    const f = fixtures(sql);
    // Exercise the nullable team shape accepted by the authorization code. This fixture only uses disposable schema.
    await sql.query("alter table public.teams alter column club_id drop not null");
    const standalone = await f.team(null, "Standalone team");
    const club = await f.club("Dashboard club");
    const admin = await f.user("Club and independent coach");
    const coach = await f.user("Standalone team coach");
    const platform = await f.user("Platform admin");
    await f.grantClub(admin, club);
    await f.grantIndependent(admin);
    await f.grantTeam(coach, standalone);
    await f.grantPlatform(platform);
    await selectWorkspace(sql, admin, "club", club);
    await selectWorkspace(sql, coach, "team", standalone);
    await selectWorkspace(sql, platform, "platform");
    await sql.query("update training_load.dashboard_pages_activation set enabled=true where singleton");
    process.env.DASHBOARD_PAGES_ENABLED = "true";
    server = await startServer(database.url);
    const teamCookie = await server.cookieFor(coach);
    const clubCookie = await server.cookieFor(admin);
    const platformCookie = await server.cookieFor(platform);
    const use = async () => (await sql.query("select first_checked_write_at from training_load.dashboards_manage_v105_use where singleton")).rows[0].first_checked_write_at;

    const source = await server.api(platformCookie, path, { method: "POST", body: { name: "OptiMove template", ownerScope: "system" } });
    assert.equal(source.status, 201, source.text);
    const clonePath = `${path}/${source.body.dashboard.id}/clone`;
    const clone = (teamId) => server.api(platformCookie, clonePath, {
      method: "POST", body: { name: "Standalone team dashboard", ownerScope: "team", ownerTeamId: teamId },
    });
    const allowed = await clone(standalone);
    assert.equal(allowed.status, 201, allowed.text);
    assert.equal((await clone(randomUUID())).status, 404);
    assert.equal(await use(), null);
    const pages = `${path}/${allowed.body.dashboard.id}/pages`;
    const listed = await server.api(teamCookie, pages);
    assert.equal(listed.status, 200, listed.text);
    const body = {
      requestId: randomUUID(), requestIssuedAt: listed.body.requestIssuedAt,
      expectedPagesRevision: listed.body.pagesRevision, input: { name: "Checked standalone Page" },
    };
    const created = await server.api(teamCookie, pages, { method: "POST", body });
    assert.equal(created.status, 200, created.text);
    const first = await use();
    assert.ok(first instanceof Date);
    assert.deepEqual(await server.api(teamCookie, pages, { method: "POST", body }), created);
    assert.deepEqual(await use(), first);
    const teamCreate = await server.api(teamCookie, path, { method: "POST", body: { name: "Coach dashboard", ownerScope: "team", ownerTeamId: standalone } });
    assert.equal(teamCreate.status, 201, teamCreate.text);

    const personal = await server.api(clubCookie, path, { method: "POST", body: { name: "Club-bound personal dashboard" } });
    assert.equal(personal.status, 201, personal.text);
    assert.equal(personal.body.dashboard.owner_scope, "user");
    assert.equal(personal.body.dashboard.data_workspace_scope_id, club);
    const personalPath = `${path}/${personal.body.dashboard.id}`;
    await sql.query(await readFile(new URL('../../migrations_v2/202701151233_training_load_dashboard_club_publications.sql',import.meta.url),'utf8'));
    await sql.query(await readFile(new URL('../../migrations_v2/202701151234_training_load_club_metric_confirmation.sql',import.meta.url),'utf8'));
    const privateMetric = (await sql.query(
      "insert into training_load.metric_definitions(key,label,owner_scope,owner_user_id,state,created_by_user_id) values('private_report_fixture','Private report fixture','user',$1,'active',$1) returning id", [admin],
    )).rows[0].id;
    const metricVersion = (await sql.query(
      "insert into training_load.metric_definition_versions(metric_definition_id,version_number,unit,value_type,daily_aggregation_method,created_by_user_id) values($1,1,'m','numeric','sum',$2) returning id", [privateMetric,admin],
    )).rows[0].id;
    await sql.query("update training_load.metric_definitions set current_version_id=$2 where id=$1",[privateMetric,metricVersion]);
    await sql.query("insert into training_load.metric_definition_scope_capabilities values($1,'session')",[privateMetric]);
    const sourceWidget = (await sql.query(
      "insert into training_load.dashboard_widgets(dashboard_id,widget_type,title,widget_order,x,y,width,height,mobile_order,group_by,display_config) values($1,'table','Personal figures',0,0,0,6,4,0,'athlete',$2) returning *",
      [personal.body.dashboard.id,{schemaVersion:1,tableCriteria:{[privateMetric]:{tableId:randomUUID(),versionId:randomUUID(),targetName:"match"}}}],
    )).rows[0];
    await sql.query("select * from training_load.add_series($1,$2,0,$3,null,null,'primary',null,null,'all_with_conflicts',null,'session','sum')",
      [sourceWidget.id,sourceWidget.revision,privateMetric]);
    const publicationPath = `${personalPath}/clone`;
    const offered = await server.api(clubCookie, personalPath);
    assert.ok(offered.body.templateDestinations.some(destination => destination.publishClub && destination.id === club));
    const publication = { method: "POST", body: { publishClubTemplate: true } };
    assert.equal((await server.api(teamCookie, publicationPath, publication)).status, 404);
    assert.equal((await server.api(clubCookie, publicationPath, {
      method: "POST", body: { publishClubTemplate: true, ownerScope: "team", ownerTeamId: standalone },
    })).status, 400);
    const publishedToClub = await server.api(clubCookie, publicationPath, publication);
    assert.equal(publishedToClub.status, 201, publishedToClub.text);
    assert.equal(publishedToClub.body.dashboard.owner_club_id, club);
    assert.equal(publishedToClub.body.dashboard.is_template, true);
    assert.equal(publishedToClub.body.dashboard.cloned_from_dashboard_id, null);
    const lineage = (await sql.query("select source_dashboard_id from training_load.dashboard_club_template_publications where club_template_id=$1", [publishedToClub.body.dashboard.id])).rows[0];
    assert.equal(lineage.source_dashboard_id, personal.body.dashboard.id);
    const publishedDetail = await server.api(clubCookie, `${path}/${publishedToClub.body.dashboard.id}`);
    assert.equal(publishedDetail.body.widgets[0].display_config.tableCriteria, undefined);
    assert.equal(publishedDetail.body.widgets[0].series[0].resolution_status, "unresolved");
    assert.equal(publishedDetail.body.widgets[0].series[0].metric_definition_id, null);
    const sourceDetail = await server.api(clubCookie, personalPath);
    assert.ok(sourceDetail.body.widgets[0].display_config.tableCriteria);
    assert.equal(sourceDetail.body.widgets[0].series[0].metric_definition_id, privateMetric);
    const publicationReplay = await server.api(clubCookie, publicationPath, publication);
    assert.equal(publicationReplay.body.dashboard.id, publishedToClub.body.dashboard.id);
    assert.equal((await server.api(clubCookie, personalPath)).body.dashboard.owner_scope, "user");
    const patch = { method: "PATCH", body: { name: "Updated by the owner", expectedRevision: sourceDetail.body.dashboard.revision } };
    const original = (await sql.query("select pg_get_functiondef('public.permission_word_honoured(text)'::regprocedure) as source")).rows[0].source;
    const unstage = original.replace(", 'dashboards.manage'", "");
    assert.notEqual(unstage, original);
    await sql.query(unstage);
    try {
      const denied = await server.api(clubCookie, personalPath, patch);
      assert.equal(denied.status, 404, denied.text);
      await selectWorkspace(sql, admin, "private_coach");
      const own = await server.api(clubCookie, personalPath, patch);
      assert.equal(own.status, 200, own.text);
      assert.equal(own.body.dashboard.name, patch.body.name);
      assert.deepEqual(await use(), first);
    } finally {
      await sql.query(original);
    }

    const scopedTeam = await f.team(club, "Dashboard scope team");
    const scopedCoach = await f.user("Dashboard Manage assignment coach");
    await f.grantTeam(scopedCoach, scopedTeam);
    await selectWorkspace(sql, scopedCoach, "team", scopedTeam);
    const viewer = await server.cookieFor(scopedCoach);
    await selectWorkspace(sql, admin, "club", club);
    const sharedPrivate = await server.api(clubCookie, `${path}/${publishedToClub.body.dashboard.id}/clone`, {
      method: "POST", body: { adoptTemplate: true, ownerScope: "team", ownerTeamId: scopedTeam },
    });
    assert.equal(sharedPrivate.status, 201, sharedPrivate.text);
    assert.equal(sharedPrivate.body.cloneReport[0].resolution, "unresolved");
    const systemDetail = await server.api(clubCookie, `${path}/${source.body.dashboard.id}`);
    assert.deepEqual(systemDetail.body.templateDestinations, [{ id: club, name: "Club templates", scope: "club" }]);
    const systemMetric = (await sql.query(
      "insert into training_load.metric_definitions(key,label,owner_scope,state,created_by_user_id) values('distance_review_fixture','Match distance','system','active',$1) returning id",
      [platform],
    )).rows[0].id;
    const systemMetricVersion = (await sql.query(
      "insert into training_load.metric_definition_versions(metric_definition_id,version_number,unit,value_type,daily_aggregation_method,created_by_user_id) values($1,1,'m','numeric','sum',$2) returning id",
      [systemMetric, platform],
    )).rows[0].id;
    await sql.query("update training_load.metric_definitions set current_version_id=$2 where id=$1", [systemMetric, systemMetricVersion]);
    const systemWidget = (await sql.query(
      "insert into training_load.dashboard_widgets(dashboard_id,widget_type,title,widget_order,x,y,width,height,mobile_order,group_by) values($1,'table','Match report',0,0,0,6,4,0,'athlete') returning id,revision",
      [source.body.dashboard.id],
    )).rows[0];
    await sql.query("select * from training_load.add_series($1,$2,0,$3,null,null,'primary',null,null,'all_with_conflicts',null,'session','sum')",
      [systemWidget.id, systemWidget.revision, systemMetric]);
    const adoption = { adoptTemplate: true, ownerScope: "club", ownerClubId: club };
    const adopt = body => server.api(clubCookie, clonePath, { method: "POST", body: { ...adoption, ...body } });
    const beforeReview = await adopt();
    assert.equal(beforeReview.status, 409, beforeReview.text);
    assert.equal(beforeReview.body.error, "metricConfirmationRequired");
    const preview = await adopt({ previewMetrics: true });
    assert.equal(preview.status, 200, preview.text);
    const { revision, columns } = preview.body.metricReview;
    assert.deepEqual(columns.map(({ suggestedId, options }) => ({ suggestedId, ids: options.map(option => option.id) })),
      [{ suggestedId: systemMetric, ids: [systemMetric] }]);
    const selections = columns.map(({ seriesId, suggestedId }) => ({ seriesId, metricDefinitionId: suggestedId }));
    const stale = await adopt({ metricConfirmation: { revision: "0".repeat(64), selections } });
    assert.equal(stale.status, 409, stale.text);
    assert.equal(stale.body.error, "staleMetricConfirmation");
    const adoptionCount = async () => Number((await sql.query(
      "select count(*) from training_load.dashboards where cloned_from_dashboard_id=$1 and owner_club_id=$2",
      [source.body.dashboard.id, club],
    )).rows[0].count);
    assert.equal(await adoptionCount(), 0);
    const confirmation = { metricConfirmation: { revision, selections } };
    const [clubTemplate, replayedAdoption] = await Promise.all([adopt(confirmation), adopt(confirmation)]);
    assert.equal(clubTemplate.status, 201, clubTemplate.text);
    assert.equal(replayedAdoption.status, 201, replayedAdoption.text);
    assert.equal(replayedAdoption.body.dashboard.id, clubTemplate.body.dashboard.id);
    assert.equal(await adoptionCount(), 1);
    assert.equal(clubTemplate.body.dashboard.owner_club_id, club);
    assert.equal(clubTemplate.body.dashboard.is_template, true);
    const clubTemplatePath = `${path}/${clubTemplate.body.dashboard.id}`;
    const clubTemplateDetail = await server.api(clubCookie, clubTemplatePath);
    assert.equal(clubTemplateDetail.body.widgets[0].series[0].metric_definition_id, systemMetric);
    assert.deepEqual(clubTemplateDetail.body.templateDestinations.map(({ id, scope }) => ({ id, scope })), [{ id: scopedTeam, scope: "team" }]);
    const clubPages = await server.api(clubCookie, `${clubTemplatePath}/pages`);
    const sourcePage = await server.api(clubCookie, `${clubTemplatePath}/pages`, {
      method: "POST", body: { requestId: randomUUID(), requestIssuedAt: clubPages.body.requestIssuedAt,
        expectedPagesRevision: clubPages.body.pagesRevision, input: { name: "Match report" } },
    });
    assert.equal(sourcePage.status, 200, sourcePage.text);
    const assign = (teamId, cookie = clubCookie) => server.api(cookie, `${clubTemplatePath}/clone`, {
      method: "POST", body: { adoptTemplate: true, ownerScope: "team", ownerTeamId: teamId },
    });
    const foreignClub = await f.club("Other dashboard club");
    const foreignTeam = await f.team(foreignClub, "Other dashboard team");
    // Holding management rights in both clubs still doesn't make the other team a child of this club.
    await f.grantClub(admin, foreignClub);
    for (const adoptTemplate of [undefined, true]) {
      const wrongClub = await server.api(clubCookie, clonePath, {
        method: "POST", body: { adoptTemplate, ownerScope: "club", ownerClubId: foreignClub },
      });
      assert.equal(wrongClub.status, 404, wrongClub.text);
    }
    await selectWorkspace(sql, admin, "club", foreignClub);
    try {
      const foreignAdopt = body => server.api(clubCookie, clonePath, {
        method: "POST", body: { ...adoption, ownerClubId: foreignClub, ...body },
      });
      const wrongConfirmation = await foreignAdopt(confirmation);
      assert.equal(wrongConfirmation.status, 409, wrongConfirmation.text);
      assert.equal(wrongConfirmation.body.error, "staleMetricConfirmation");
      const foreignPreview = await foreignAdopt({ previewMetrics: true });
      assert.equal(foreignPreview.status, 200, foreignPreview.text);
      assert.notEqual(foreignPreview.body.metricReview.revision, revision);
    } finally {
      await selectWorkspace(sql, admin, "club", club);
    }
    for (const teamId of [foreignTeam, standalone, randomUUID()]) {
      const deniedAssignment = await assign(teamId);
      assert.equal(deniedAssignment.status, 404, deniedAssignment.text);
    }
    assert.equal((await assign(scopedTeam, viewer)).status, 404);
    assert.equal((await server.api(clubCookie, `${clubTemplatePath}/clone`, {
      method: "POST", body: { ownerScope: "team", ownerTeamId: foreignTeam },
    })).status, 404);
    const assigned = await assign(scopedTeam);
    assert.equal(assigned.status, 201, assigned.text);
    assert.equal(assigned.body.dashboard.owner_team_id, scopedTeam);
    assert.equal(assigned.body.dashboard.data_workspace_scope_id, scopedTeam);
    assert.equal(assigned.body.dashboard.is_template, false);
    assert.equal(assigned.body.dashboard.cloned_from_dashboard_id, clubTemplate.body.dashboard.id);
    assert.equal((await assign(scopedTeam)).body.dashboard.id, assigned.body.dashboard.id);
    const teamList = await server.api(viewer, `${path}?activeWorkspaceOnly=true`);
    assert.ok(teamList.body.dashboards.some(dashboard => dashboard.id === assigned.body.dashboard.id));
    const assignedPath = `${path}/${assigned.body.dashboard.id}`;
    const assignedPages = await server.api(viewer, `${assignedPath}/pages`);
    assert.equal(assignedPages.status, 200, assignedPages.text);
    assert.ok(assignedPages.body.pages.some(page => page.name === "Match report"));
    const match = { method: "POST", body: { dateFrom: "2026-12-06", dateTo: "2026-12-06" } };
    const beforeMetricChange = await server.api(viewer, `${assignedPath}/query`, match);
    assert.equal(beforeMetricChange.status, 200, beforeMetricChange.text);
    assert.notEqual(beforeMetricChange.body.widgets[0].series[0].status, "unresolved");
    const nextVersion = (await sql.query(
      "insert into training_load.metric_definition_versions(metric_definition_id,version_number,unit,value_type,daily_aggregation_method,created_by_user_id) values($1,2,'km','numeric','sum',$2) returning id",
      [systemMetric, platform],
    )).rows[0].id;
    await sql.query("update training_load.metric_definitions set current_version_id=$2 where id=$1", [systemMetric, nextVersion]);
    const afterMetricChange = await server.api(viewer, `${assignedPath}/query`, match);
    assert.equal(afterMetricChange.status, 200, afterMetricChange.text);
    assert.equal(afterMetricChange.body.widgets[0].series[0].status, "unresolved");
    assert.equal(afterMetricChange.body.widgets[0].series[0].data, null);
    const stillBound = await server.api(viewer, assignedPath);
    assert.equal(stillBound.body.widgets[0].series[0].metric_definition_id, systemMetric);
    const status = await server.api(clubCookie, clubTemplatePath);
    assert.equal(status.body.templateDestinations[0].assignment.id, assigned.body.dashboard.id);
    const revoked = await server.api(clubCookie, `${assignedPath}/archive`, {
      method: "POST", body: { expectedRevision: stillBound.body.dashboard.revision },
    });
    assert.equal(revoked.status, 200, revoked.text);
    const withoutArchived = await server.api(viewer, `${path}?activeWorkspaceOnly=true`);
    assert.ok(!withoutArchived.body.dashboards.some(dashboard => dashboard.id === assigned.body.dashboard.id));
    const reassigned = await assign(scopedTeam);
    assert.equal(reassigned.status, 201, reassigned.text);
    assert.notEqual(reassigned.body.dashboard.id, assigned.body.dashboard.id);
    const clubList = await server.api(clubCookie, `${path}?activeWorkspaceOnly=true`);
    assert.ok(!clubList.body.dashboards.some(dashboard => dashboard.id === reassigned.body.dashboard.id));

    const target = await server.api(viewer, path, { method: "POST", body: { name: "Dashboard reversible role", ownerScope: "team", ownerTeamId: scopedTeam } });
    assert.equal(target.status, 201, target.text);
    const targetPath = `${path}/${target.body.dashboard.id}`;
    const catalog = await server.api(platformCookie, `/api/organization/roles/catalog?clubId=${club}`);
    const permission = catalog.body.permissions.find(item => item.word === "dashboards.manage");
    assert.deepEqual([permission?.storable, permission?.honoured, permission?.checked], [true, true, true]);
    const originalWords = (await server.api(viewer, "/api/auth/me")).body.user.permissions;
    assert.ok(originalWords.includes("dashboards.manage"));
    assert.equal((await server.api(viewer, targetPath)).body.canManage, true);
    assert.equal((await server.api(viewer, path)).body.canCreateDashboard, true);

    const targetPages = await server.api(viewer, `${targetPath}/pages`);
    assert.equal(targetPages.status, 200, targetPages.text);
    const home = targetPages.body.pages.find(page => page.is_home);
    assert.ok(home);
    const copyPath = `${targetPath}/pages/${home.id}/copy`;
    const copyRequest = {
      method: "POST", body: {
        requestId: randomUUID(), requestIssuedAt: targetPages.body.requestIssuedAt,
        expectedPagesRevision: targetPages.body.pagesRevision,
        input: { name: "Receipt before role change", sourceRevision: home.revision, widgetRevisions: {} },
      },
    };
    const receipt = await server.api(viewer, copyPath, copyRequest);
    assert.equal(receipt.status, 200, receipt.text);

    const bridgeCommit = process.env.OPTIMOVE_DASHBOARDS_BRIDGE_SHA;
    if (bridgeCommit) {
      process.env.P1_PREVIOUS_BUILD_SHA = bridgeCommit;
      bridge = await previousDashboardServer(database.url, { DASHBOARD_PAGES_ENABLED: "true" });
      assert.equal(bridge.commit, bridgeCommit);
      console.log("Exact Dashboard Manage bridge build:", bridge.commit);
    }
    const bridgeApi = (target, options = {}, cookie = viewer) => fetch(bridge.baseUrl + target, {
      method: options.method,
      headers: { Cookie: cookie, ...(options.body ? { "Content-Type": "application/json" } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    if (bridge) {
      const me = await bridgeApi("/api/auth/me");
      assert.equal(me.status, 200);
      assert.ok(!(await me.json()).user.permissions.includes("dashboards.manage"));
      const before = await bridgeApi(targetPath);
      assert.equal(before.status, 200);
      assert.equal((await before.json()).canManage, undefined);
    }

    const rolePath = `/api/organization/roles/${ROLE_IDS.team_coach}/clubs/${club}/version`;
    const roleRequest = (expectedRevision, effect) => ({
      method: "POST", body: { requestKey: randomUUID(), expectedRevision, reason: "Adjust Dashboard Manage", ...effect },
    });
    const removeRequest = roleRequest(null, { remove: ["dashboards.manage"] });
    const removed = await server.api(platformCookie, rolePath, removeRequest);
    assert.equal(removed.status, 200, removed.text);
    if (bridge) {
      const evidence = async () => (await sql.query(`
        select (select count(*)::int from public.permission_club_role_versions v where v.club_id=$1 and v.system_role_id=$2) as versions,
               (select count(*)::int from public.permission_club_role_version_changes c join public.permission_club_role_versions v on v.id=c.version_id
                where v.club_id=$1 and v.system_role_id=$2) as audit,
               (select count(*)::int from public.permission_requests r where r.requested_by_user_id=$3 and r.request_key=$4) as receipts
      `, [club, ROLE_IDS.team_coach, platform, removeRequest.body.requestKey])).rows[0];
      assert.deepEqual(await evidence(), { versions: 1, audit: 1, receipts: 1 });
      const replay = await bridgeApi(rolePath, removeRequest, platformCookie);
      assert.equal(replay.status, 200);
      const { replayed, role } = await replay.json();
      assert.equal(replayed, true);
      assert.deepEqual(role.version, removed.body.role.version);
      assert.deepEqual(await evidence(), { versions: 1, audit: 1, receipts: 1 });
    }
    assert.deepEqual((await server.api(viewer, "/api/auth/me")).body.user.permissions, originalWords.filter(word => word !== "dashboards.manage"));
    const detail = await server.api(viewer, targetPath);
    assert.equal(detail.status, 200, detail.text);
    assert.equal(detail.body.canManage, false);
    assert.equal((await server.api(viewer, `${targetPath}/pages`)).body.canManage, false);
    assert.equal((await server.api(viewer, path)).body.canCreateDashboard, false);
    const offeredName = { expectedRevision: target.body.dashboard.revision, name: "Name granted after restore" };
    assert.equal((await server.api(viewer, targetPath, { method: "PATCH", body: offeredName })).status, 404);
    const deniedReceipt = await server.api(viewer, copyPath, copyRequest);
    assert.equal(deniedReceipt.status, 404, deniedReceipt.text);
    if (bridge) {
      const oldDeniedReceipt = await bridgeApi(copyPath, copyRequest);
      assert.equal(oldDeniedReceipt.status, 404);
      assert.equal(await oldDeniedReceipt.text(), deniedReceipt.text);
      const denied = await bridgeApi(targetPath, { method: "PATCH", body: offeredName });
      const missing = await bridgeApi(`${path}/${randomUUID()}`, { method: "PATCH", body: offeredName });
      assert.equal(denied.status, 404);
      assert.equal(missing.status, 404);
      assert.equal(await denied.text(), await missing.text());
    }
    assert.equal((await server.api(viewer, `${path}/active`, { method: "POST", body: { dashboardId: target.body.dashboard.id } })).status, 200);
    assert.equal((await server.api(viewer, `${path}/active`, { method: "DELETE" })).status, 200);
    const restored = await server.api(platformCookie, rolePath, roleRequest(removed.body.role.version.revision, { add: ["dashboards.manage"] }));
    assert.equal(restored.status, 200, restored.text);
    assert.deepEqual((await server.api(viewer, "/api/auth/me")).body.user.permissions, originalWords);
    assert.equal((await server.api(viewer, targetPath)).body.canManage, true);
    assert.deepEqual(await server.api(viewer, copyPath, copyRequest), receipt);
    if (bridge) {
      const bridgeReceipt = await bridgeApi(copyPath, copyRequest);
      assert.equal(bridgeReceipt.status, 200);
      assert.equal(await bridgeReceipt.text(), receipt.text);
    }
    const written = await server.api(viewer, targetPath, { method: "PATCH", body: offeredName });
    assert.equal(written.status, 200, written.text);
    if (bridge) {
      const visible = await bridgeApi(targetPath);
      assert.equal(visible.status, 200);
      const latest = (await visible.json()).dashboard;
      assert.equal(latest.name, offeredName.name);
      const bridgeWrite = await bridgeApi(targetPath, {
        method: "PATCH", body: { name: "Written by the bridge after restore", expectedRevision: latest.revision },
      });
      assert.equal(bridgeWrite.status, 200, await bridgeWrite.text());
      const read = await server.api(viewer, targetPath);
      assert.equal(read.body.dashboard.name, "Written by the bridge after restore");
    }

  } finally {
    await bridge?.stop();
    await server?.stop();
    if (priorBuild === undefined) delete process.env.P1_PREVIOUS_BUILD_SHA;
    else process.env.P1_PREVIOUS_BUILD_SHA = priorBuild;
    if (priorFlag === undefined) delete process.env.DASHBOARD_PAGES_ENABLED;
    else process.env.DASHBOARD_PAGES_ENABLED = priorFlag;
    if (priorDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = priorDatabase;
    await sql.end().catch(() => {});
    await database.drop();
  }
});
