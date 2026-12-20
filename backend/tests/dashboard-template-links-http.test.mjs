import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";

const path = "/api/training-load/dashboards";
const workspace = (sql, userId, type, id = null) => sql.query(
  `insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values ($1,$2,$3)
   on conflict(user_id) do update set workspace_type=excluded.workspace_type,scope_id=excluded.scope_id`,
  [userId, type, id],
);

test("linked dashboard layout reaches club and team in the real page APIs, while the independent copy stays frozen", async () => {
  const database = await createPagesDatabase({ through: "202701151241", label: "template_link" });
  const sql = database.client;
  const priorFlag = process.env.DASHBOARD_PAGES_ENABLED;
  const priorDatabase = process.env.DATABASE_URL;
  let server;
  try {
    const acl = await sql.query(`select c.relname,c.relrowsecurity,
      (select count(*)::integer from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where a.grantee<>c.relowner) foreign_grants
      from pg_class c where c.oid in ('training_load.dashboard_template_links'::regclass,'training_load.dashboard_template_link_objects'::regclass)
      order by c.relname`);
    assert.deepEqual(acl.rows, [
      { relname: "dashboard_template_link_objects", relrowsecurity: true, foreign_grants: 0 },
      { relname: "dashboard_template_links", relrowsecurity: true, foreign_grants: 0 },
    ]);
    const f = fixtures(sql);
    const platform = await f.user("Platform dashboard author");
    const admin = await f.user("Club dashboard admin");
    const coach = await f.user("First team dashboard coach");
    const club = await f.club("Dashboard club");
    const team = await f.team(club, "First team");
    const outsider = await f.team(await f.club("Other club"), "Other first team");
    await f.grantPlatform(platform);
    await f.grantClub(admin, club);
    await f.grantTeam(coach, team);
    await workspace(sql, platform, "platform");
    await workspace(sql, admin, "club", club);
    await workspace(sql, coach, "team", team);
    await sql.query("update training_load.dashboard_pages_activation set enabled=true where singleton");
    process.env.DASHBOARD_PAGES_ENABLED = "true";
    server = await startServer(database.url);
    const platformCookie = await server.cookieFor(platform);
    const clubCookie = await server.cookieFor(admin);
    const coachCookie = await server.cookieFor(coach);
    const request = async (cookie, url, options, expected = 200) => {
      const reply = await server.api(cookie, url, options);
      assert.equal(reply.status, expected, reply.text);
      return reply.body;
    };
    const source = (await request(platformCookie, path,
      { method: "POST", body: { ownerScope: "system", name: "System match report" } }, 201)).dashboard;
    await request(clubCookie, path + "/active", { method: "POST", body: { dashboardId: source.id } });
    assert.equal((await request(clubCookie, path + "/active")).activeDashboard.dashboard_id, source.id);
    await request(clubCookie, path + "/" + source.id, { method: "DELETE", body: { expectedRevision: source.revision } }, 403);
    const { rows: [sourceWidget] } = await sql.query(
      `insert into training_load.dashboard_widgets(dashboard_id,widget_type,title,widget_order,x,y,width,height,mobile_order,group_by)
       values($1,'table','Match report',0,0,0,6,4,0,'athlete') returning id,revision`,
      [source.id],
    );
    const makeMetric = async (key, label) => {
      const { rows: [metric] } = await sql.query(
        "insert into training_load.metric_definitions(key,label,owner_scope,state,created_by_user_id) values($1,$2,'system','active',$3) returning id",
        [key, label, platform],
      );
      const { rows: [version] } = await sql.query(
        "insert into training_load.metric_definition_versions(metric_definition_id,version_number,unit,value_type,daily_aggregation_method,created_by_user_id) values($1,1,'m','numeric','sum',$2) returning id",
        [metric.id, platform],
      );
      await sql.query("update training_load.metric_definitions set current_version_id=$2 where id=$1", [metric.id, version.id]);
      return metric.id;
    };
    const distance = await makeMetric("linked_total_distance", "TotDist");
    const hmld = await makeMetric("linked_hmld", "HMLD");
    const addMetric = async (metric, position) => {
      const { rows: [current] } = await sql.query("select revision from training_load.dashboard_widgets where id=$1", [sourceWidget.id]);
      await sql.query("select * from training_load.add_series($1,$2,$3,$4,null,null,'primary',null,null,'all_with_conflicts',null,'session','sum')",
        [sourceWidget.id, current.revision, position, metric]);
    };
    await addMetric(distance, 0);
    const adopt = async linked => {
      const base = { adoptTemplate: true, ownerScope: "club", ownerClubId: club, linkTemplate: linked || undefined };
      const url = `${path}/${source.id}/clone`;
      const { metricReview } = await request(clubCookie, url, { method: "POST", body: { ...base, previewMetrics: true } });
      return (await request(clubCookie, url, { method: "POST", body: {
        ...base, metricConfirmation: { revision: metricReview.revision, selections: metricReview.columns.map(column => ({ seriesId: column.seriesId, metricDefinitionId: column.suggestedId })) },
      } }, 201)).dashboard;
    };
    if (process.env.LINKED_TEMPLATE_BROWSER_ARTIFACTS) {
      const artifacts = process.env.LINKED_TEMPLATE_BROWSER_ARTIFACTS;
      await mkdir(artifacts, { recursive: true });
      const { launch, openAs, openTrainingLoad } = await import("../../e2e/lib/browser.mjs");
      const browser = await launch();
      try {
        for (const width of [1280, 390]) {
          const world = { baseUrl: server.base, accounts: [{ role: "club_admin", sessionToken: clubCookie.slice("optimove_session=".length) }] };
          const { page, context, pageErrors } = await openAs(browser, world, "club_admin", width);
          try {
            await openTrainingLoad(page);
            await page.getByRole("tab", { name: "Data & Analysis" }).click();
            const dashboards = page.getByRole("tab", { name: "Dashboards", exact: true });
            if (await dashboards.isVisible()) await dashboards.click();
            await page.locator("[data-action=training-load-analysis-open-picker]").first().click();
            await page.locator('[data-dashboard-id="' + source.id + '"]').first().click();
            await page.getByRole("button", { name: "Link to club", exact: true }).click();
            const approval = page.getByRole("form", { name: "Approve dashboard settings" });
            await approval.waitFor();
            assert.equal(await page.getByRole("dialog", { name: "Review club metrics" }).count(), 0);
            assert.equal(await approval.locator("details").evaluate(element => element.open), false);
            assert.equal(await approval.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true);
            assert.equal(await approval.getByRole("button", { name: "Approve recommended settings" }).count(), 1);
            await approval.screenshot({ path: join(artifacts, "linked-template-approval-" + width + ".png") });
            await approval.getByRole("button", { name: "Cancel" }).click();
            await approval.waitFor({state:"hidden"});
            assert.deepEqual(pageErrors, []);
          } finally { await context.close(); }
        }
      } finally { await browser.close(); }
    }
    await sql.query("update training_load.dashboard_widgets set display_config=$2 where id=$1",
      [sourceWidget.id, {schemaVersion:1,tablePresentation:{units:false}}]);
    const frozen = await adopt(false);
    const linked = await adopt(true);
    assert.notEqual(frozen.id, linked.id);
    const assign = (teamId, expected) => request(clubCookie, `${path}/${linked.id}/clone`,
      { method: "POST", body: { adoptTemplate: true, ownerScope: "team", ownerTeamId: teamId } }, expected);
    await assign(outsider, 404);
    const assigned = (await assign(team, 201)).dashboard;
    const snapshot = await request(clubCookie, `${path}/${linked.id}`);
    const originalLocalId = snapshot.widgets[0].id;
    assert.equal(snapshot.widgets[0].width, 6);

    const srcPages = await request(platformCookie, `${path}/${source.id}/pages`);
    const srcPagePath = `${path}/${source.id}/pages/${srcPages.pages[0].id}`;
    const original = await request(platformCookie, srcPagePath);
    assert.equal(original.canManage, true);
    await request(platformCookie, `${srcPagePath}/widgets/${sourceWidget.id}/layout`, { method: "PATCH", body: {
      expectedPageRevision: original.page.revision, expectedWidgetRevision: original.widgets[0].revision,
      x: 1, y: 2, width: 8, height: 5,
    } });
    await addMetric(hmld, 1);
    const read = dashboard => request(clubCookie, `${path}/${dashboard.id}`);
    const [linkedClub, linkedTeam, frozenClub] = await Promise.all([read(linked), read(assigned), read(frozen)]);
    assert.equal(linkedClub.dashboard.linked_template, true);
    assert.equal(linkedTeam.dashboard.linked_template, true);
    assert.equal(linkedClub.widgets[0].id, originalLocalId);
    for (const actual of [linkedClub, linkedTeam]) {
      assert.deepEqual([actual.widgets[0].x, actual.widgets[0].y, actual.widgets[0].width, actual.widgets[0].height], [1, 2, 8, 5]);
    }
    assert.deepEqual([frozenClub.widgets[0].x, frozenClub.widgets[0].y, frozenClub.widgets[0].width, frozenClub.widgets[0].height], [0, 0, 6, 4]);
    const pages = await request(clubCookie, `${path}/${assigned.id}/pages`);
    const detail = await request(clubCookie, `${path}/${assigned.id}/pages/${pages.pages[0].id}`);
    assert.equal(detail.widgets[0].width, 8);
    assert.equal(detail.canManage, false);
    assert.deepEqual(linkedClub.widgets[0].series.map(series => series.metric_definition_id), [distance, null]);
    assert.deepEqual(linkedTeam.widgets[0].series.map(series => series.metric_definition_id), [distance, null]);
    assert.deepEqual(frozenClub.widgets[0].series.map(series => series.metric_definition_id), [distance]);
    const metricPath = `${path}/${linked.id}/metric-review`;
    const { metricReview } = await request(clubCookie, metricPath, { method: "POST", body: { previewMetrics: true } });
    const selected = metricReview.columns.find(column => column.options.some(option => option.id === hmld));
    assert.ok(selected);
    await request(clubCookie, metricPath, { method: "POST", body: { metricConfirmation: {
      revision: metricReview.revision, selections: metricReview.columns.map(column => ({
        seriesId: column.seriesId, metricDefinitionId: column === selected ? hmld : null,
      })),
    } } });
    assert.deepEqual((await read(linked)).widgets[0].series.map(series => series.metric_definition_id), [distance, hmld]);
    assert.deepEqual((await read(assigned)).widgets[0].series.map(series => series.metric_definition_id), [distance, hmld]);
    const radarStyles = { team: { color: "#217661", lineStyle: "dotted" } };
    const newStyles = { team: { color: "#a23d34", lineStyle: "dashed" } };
    const resized = await request(platformCookie, srcPagePath);
    let sourceTable = resized.widgets.find(widget => widget.id === sourceWidget.id);
    const configure = (widget, displayConfig, extras = {}) => request(platformCookie, `${srcPagePath}/widgets/${widget.id}`, {
      method: "PATCH", body: { expectedWidgetRevision: widget.revision, displayConfig, ...extras },
    });
    assert.deepEqual(frozenClub.widgets[0].display_config.tablePresentation,{units:false,zoneChips:false});
    assert.equal(frozenClub.canManage,true);
    // The published template conceals non-portable configurations with 404.
    for(const invalid of [{zoneMarker:"bad"},{zoneMarker:"icons",zoneChips:true}]){
      await request(platformCookie,`${srcPagePath}/widgets/${sourceTable.id}`,{method:"PATCH", body:{
        expectedWidgetRevision:sourceTable.revision,displayConfig:{schemaVersion:2,tablePresentation:invalid},
      }},404);
    }
    for(const appearance of [{zoneMarker:"arrows"},{zoneMarker:"icons"},{zoneChips:true},{units:false}]){
      const config={schemaVersion:2,tablePresentation:appearance,...(appearance.zoneMarker?{numberFormat:{maximumFractionDigits:2}}:{})};
      await configure(sourceTable,config);
      sourceTable = (await request(platformCookie,srcPagePath)).widgets.find(w=>w.id===sourceWidget.id);
      for(const dest of [linked,assigned]){
        const updated=await read(dest);
        assert.equal(updated.canManage,false);
        assert.deepEqual(updated.widgets[0].display_config,config);
      }
      assert.deepEqual((await read(frozen)).widgets[0].display_config.tablePresentation,{units:false,zoneChips:false});
    }
    await configure(sourceTable, { schemaVersion: 2, tablePresentation: { gameRadarOnly: true, radarStyles } });
    const stateWithGameRadar = await request(platformCookie, srcPagePath);
    const sourceRadar = stateWithGameRadar.widgets.find(widget => widget.id === sourceWidget.id);
    await configure(sourceRadar, { schemaVersion: 2, tablePresentation: { gameRadarOnly: true, radarStyles: newStyles } });
    const pageAfterRadar = await request(platformCookie, srcPagePath);
    await request(platformCookie, `${srcPagePath}/widgets`, { method: "POST", body: {
      widgetType: "table", title: "Components radar", widgetOrder: 1, mobileOrder: 1,
      x: 0, y: 7, width: 6, height: 4, groupBy: "component",
      expectedPageRevision: pageAfterRadar.page.revision,
      displayConfig: { schemaVersion: 2, tablePresentation: { componentRadar: true, radarStyles } },
    } }, 200);
    const [styledClub, styledTeam, frozenAfterEdit] = await Promise.all([read(linked), read(assigned), read(frozen)]);
    for (const styled of [styledClub, styledTeam]) {
      assert.equal(styled.widgets.length, 2);
      assert.deepEqual(styled.widgets[0].display_config.tablePresentation, { gameRadarOnly: true, radarStyles: newStyles });
      assert.equal(styled.widgets[1].group_by, "component");
      assert.deepEqual(styled.widgets[1].display_config.tablePresentation, { componentRadar: true, radarStyles });
    }
    assert.equal(frozenAfterEdit.widgets.length, 1);
    assert.equal(frozenAfterEdit.widgets[0].display_config?.tablePresentation?.gameRadarOnly, undefined);
    const answer = await request(coachCookie, `${path}/${assigned.id}/pages/${pages.pages[0].id}/query`, {
      method: "POST", body: { dateFrom: "2026-12-06", dateTo: "2026-12-06" },
    });
    assert.equal(answer.widgets[0].widgetId, detail.widgets[0].id);
    // A restored link retains its local identity but no clone provenance.
    await sql.query("select training_load.detach_dashboard_clone_provenance($1)", [linked.id]);
    const restored = await request(clubCookie, path + "/" + linked.id);
    assert.equal(restored.templateDestinations.find(item => item.id === team).assignment.id, assigned.id);
    assert.equal(restored.templateDestinations.some(item => item.id === outsider), false);
    const retry = await assign(team, 201);
    assert.equal(retry.alreadyAdded, true);
    assert.equal(retry.dashboard.id, assigned.id);
    await assign(outsider, 404);
    const clubTemplate = (await read(linked)).dashboard;
    await request(clubCookie, path + "/" + linked.id, {
      method: "DELETE", body: { expectedRevision: clubTemplate.revision },
    });
    await request(clubCookie, path + "/" + linked.id, undefined, 404);
    assert.deepEqual((await read(assigned)).widgets, styledTeam.widgets);
    const linkedAgain = await adopt(true);
    const beforeSystemDelete = await read(linkedAgain);
    assert.equal(beforeSystemDelete.widgets[0].width, 8);
    const afterResize = await request(platformCookie, `${path}/${source.id}`);
    await request(platformCookie, `${path}/${source.id}`, {
      method: "DELETE", body: { expectedRevision: afterResize.dashboard.revision },
    });
    assert.equal((await request(clubCookie, path + "/active")).activeDashboard, null);
    assert.equal((await read(frozen)).widgets.length, 1);
    const afterSystemDelete = await read(linkedAgain);
    assert.equal(afterSystemDelete.dashboard.template_source_frozen, true);
    assert.deepEqual(afterSystemDelete.widgets, beforeSystemDelete.widgets);
    assert.equal((await read(assigned)).widgets[0].width, 8);
    assert.deepEqual((await read(assigned)).widgets[0].series.map(series => series.metric_definition_id), [distance, hmld]);

  } finally {
    await server?.stop();
    if (priorFlag === undefined) delete process.env.DASHBOARD_PAGES_ENABLED;
    else process.env.DASHBOARD_PAGES_ENABLED = priorFlag;
    if (priorDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = priorDatabase;
    await database.drop();
  }
});

test("athlete report accepts only a single supported reference style", async () => {
  const {validAthleteWidgets}=await import("../src/athleteReportWidgets.js");
  const valid=display=>validAthleteWidgets([{kind:"daily",page:"overview",id:"week",title:"Week",width:12,height:8,
    metricIds:null,labels:{},summaries:[],comparison:"reference",radarStyles:{},
    tablePresentation:{names:true,icons:true,units:true,info:true,freezeColumns:1,freezeHeader:true,widgetHidden:false,zones:true,...display}
  }],[]);
  for(const display of [{},{zoneChips:true},{zoneChips:false},{zoneMarker:"icons"},{zoneMarker:"arrows"}])assert.ok(valid(display));
  for(const display of [{zoneMarker:"other"},{zoneMarker:[]},{zoneMarker:"icons",zoneChips:false}])assert.equal(valid(display),false);
});

test("linked chart identities and radar columns are projected without copying source reference or athlete identifiers", async () => {
  const { projectTemplateLayout, templateSeriesSignature } = await import("../src/dashboardTemplateLinks.js");
  const sourcePage = { id: "source-page", name: "Report", position: 0, is_home: true, revision: 1 };
  const sourceSeries = { id: "5ccbc6aa-bea4-44a4-b82d-e92cfa58db30", widget_id: "source-widget",
    metric_definition_id: "db3d360f-da4c-40dd-ac28-88dce0a24b1c", data_scope_level: "component" };
  const series = { ...sourceSeries, id: "cb8a67b6-ae03-457a-adeb-d111d69789c8", widget_id: "local-widget",
    metric_definition_id: "4651468c-a2a0-457e-8ef1-2f754aefdfdc" };
  const source = { pages: [sourcePage], widgets: [{
    id: "source-widget", page_id: sourcePage.id, title: "Source radar", widget_type: "line_chart", group_by: "component",
    display_config: { schemaVersion: 2, tableCriteria: { sourceOnly: { tableId: "private-reference" } },
      tablePresentation: { componentRadar: true, componentTableColumns: { [sourceSeries.metric_definition_id]: { tableOnly: true, aggregation: "sum" } } } },
    presentation_config: { schemaVersion: 1, chartShape: { schemaVersion: 1, kind: "area", seriesIds: [sourceSeries.id] },
      referenceConfig: { pinned: "source-private-reference" } },
    local_filter_override: { athleteIds: ["source-private-athlete"] },
  }], series: [sourceSeries] };
  const local = { pages: [{ id: "local-page", default_filter: { athleteIds: ["local-player"] } }], widgets: [{
    id: "local-widget", page_id: "local-page", widget_type: "bar_chart", group_by: "day",
    display_config: { schemaVersion: 2, tableCriteria: { localOnly: { tableId: "club-reference" } } },
    presentation_config: { schemaVersion: 1, referenceConfig: { pinned: "club-reference" } },
    local_filter_override: { athleteIds: ["local-player"] },
  }], series: [series] };
  const mappings = [
    { object_type: "page", source_object_id: sourcePage.id, local_object_id: local.pages[0].id },
    { object_type: "widget", source_object_id: source.widgets[0].id, local_object_id: local.widgets[0].id },
    { object_type: "series", source_object_id: sourceSeries.id, local_object_id: series.id, source_series_signature: templateSeriesSignature(sourceSeries) },
  ];
  const projected = projectTemplateLayout("club-template", source, local, mappings);
  const widget = projected.widgets[0];
  assert.equal(widget.widget_type, "line_chart");
  assert.equal(widget.group_by, "component");
  assert.deepEqual(widget.presentation_config.chartShape.seriesIds, [series.id]);
  assert.deepEqual(widget.display_config.tablePresentation.componentTableColumns, { [series.metric_definition_id]: { tableOnly: true, aggregation: "sum" } });
  assert.deepEqual(widget.display_config.tableCriteria, local.widgets[0].display_config.tableCriteria);
  assert.deepEqual(widget.presentation_config.referenceConfig, local.widgets[0].presentation_config.referenceConfig);
  assert.deepEqual(widget.local_filter_override, { athleteIds: ["local-player"] });
  assert.deepEqual(projected.pages[0].default_filter, { athleteIds: ["local-player"] });
  assert.ok(!JSON.stringify(projected).includes("source-private"));
});
