import { test } from "node:test";
import { metricSummary } from "../training-load-dashboard-table.js";

test('summary uses actual paired inputs per metric, never a total for speed or intensity',()=>{
  const rate={unit:'m/min',aggregation:'ratio'};
  const cell=(value,minutes)=>({value,status:'value',raw:{numerator:value*minutes,denominator:minutes}});
  const pairs=[cell(102,50),cell(112,30),cell(200,0),cell(90),{...cell(300,40),status:'conflict'}];
  assert.equal(metricSummary(rate,pairs,'avg'),105.75);
  assert.equal(metricSummary({...rate,calculation:{scale:2}},pairs,'avg'),211.5);
  assert.equal(metricSummary(rate,pairs.slice(2),'avg'),null);
  assert.equal(metricSummary(rate,pairs,'sum'),null);
  assert.equal(metricSummary({...rate,mixed:true},pairs,'avg'),null);
  const speed=[cell(30),cell(32)];
  assert.equal(metricSummary({unit:'km/h'},speed,'sum'),null);
  assert.equal(metricSummary({unit:'km/h'},speed,'avg'),31);
  assert.equal(metricSummary({unit:'km/h'},speed,'max'),32);
  assert.equal(metricSummary({unit:'min'},speed,'sum'),62);
  assert.equal(metricSummary({unit:'m'},[cell(5100),cell(3360)],'sum'),8460);
});
import assert from "node:assert/strict";
import { normalizeDashboardDisplayConfig } from "../training-load-analysis-display-config.js";
import { removeEditorSeries } from "../training-load-analysis-data.js";
import { orderedTableEditorColumns, renderConfiguredDashboardTable, renderDashboardPivotTable, wrapDashboardMetricTable, workspaceZoneChips } from "../training-load-dashboard-table.js";
import { renderTrainingLoadAnalysisHtml } from "../training-load-analysis-view.js";
import { emptyTrainingLoadState, state } from "../state.js";
import { renderComponentRadar } from "../daily-report-component-radar.js";
import { GAME_LOAD_ZONES } from "../fixed-reference-zones.js";
import { orderedBands, zoneSymbol } from "../table-reference-display.js";

const athletes = [{ id: "a", name: "A & Z" }, { id: "b", name: "B" }];
const describe = ({ id }) => id === "distance"
  ? { label: "Total distance", icon: '<span aria-hidden="true">D</span>', unit: "m" }
  : { label: "Load", icon: '<span aria-hidden="true">L</span>', unit: "AU" };
const row = (athleteId, bucketKey, unit, value, extra = {}) => ({
  status: "value", reasons: [], identity: { athleteId, bucketKey, unit }, value, ...extra,
});
const series = (id, current, analytical_aggregation = "sum") => ({
  definition: { id, analytical_aggregation }, current, status: "ready",
});
const model = (groupBy, series) => ({
  groupBy, series, config: { effective: { numberFormat: { maximumFractionDigits: 3 } } },
});

test("component report uses named components, averages measured players and keeps missing data blank", () => {
  const columns = ["Distance per minute", "HMLD per minute", "Sprint per minute", "Duration"].map((label,index) => ({
    label,index,binding:String(index),unit:index===3?"min":"m/min",status:"ready",aggregation:index===3?"sum":"ratio",metric:{iconUrl:"icon:chart-radar"},
  }));
  const measured = value => ({value,status:"value",raw:{fixedReference:{gameBaseline:{
    tableId:"borac",table:"Game reference",version:2,value:100,unit:"m/min",
  }}}});
  const rows = [
    {athleteId:"a",bucketKey:"first",cells:[measured(80),measured(90),measured(100),measured(48)]},
    {athleteId:"b",bucketKey:"first",cells:[measured(100),measured(110),measured(100),measured(52)]},
    {athleteId:"a",bucketKey:"second",cells:[measured(70),measured(80),measured(90)]},
  ];
  const components = [{id:"first",name:"I pol"},{id:"second",name:"II pol"}];
  const html = renderComponentRadar(columns, rows, components, { icons: true, names: false, freezeColumns: 2, freezeHeader: true }, wrapDashboardMetricTable);
  assert.match(html,/optimove-dashboard-chart/);
  const info = html.match(/<details class="tl-radar-info">([\s\S]*?)<\/details>/)?.[1] ?? "";
  assert.match(info, /100%/);
  assert.match(info, /Distance per minute/);
  assert.match(info, /HMLD per minute/);
  assert.match(info, /m\/min/);
  assert.doesNotMatch(info, /Duration/);
  assert.match(info, /tl-metric-icon/);
  assert.match(html,/data:image\/svg\+xml/);
  assert.match(html,/<th scope="row">I pol<\/th><td>90\.0/);
  assert.doesNotMatch(html, /scope="col">Players|aria-label="Duration/);
  assert.match(html,/data-freeze-columns="2" data-freeze-header/);
  assert.match(html,/\{metric0\| \}&quot;/);
  const namesOnly = renderComponentRadar(columns, rows, components, { icons: false, names: true, freezeColumns: 0, info: false }, wrapDashboardMetricTable);
  assert.doesNotMatch(namesOnly, /data:image\/svg\+xml|data-freeze-header|tl-radar-info/);
  assert.match(namesOnly, /data-freeze-columns="0"/);
  assert.match(namesOnly, /&quot;name&quot;:&quot;Distance per minute&quot;/);
  const custom = renderComponentRadar(columns, rows, components, {
    icons: true, names: false, componentTableCustom: true,
    componentTableColumns: { "3": { aggregation: "sum", tableOnly: true }, "0": { aggregation: "average", tableOnly: false } },
  }, wrapDashboardMetricTable);
  assert.equal(custom.match(/data-chart="([^"]+)/)?.[1], html.match(/data-chart="([^"]+)/)?.[1]);
  assert.match(custom, /Distance per minute, m\/min, Average per player/);
  assert.match(custom, /Duration, min, Team sum/);
  assert.match(custom, /<th scope="row">I pol<\/th><td>90\.0<\/td><td>100\.0<\/td>/);
  assert.match(custom, /<th scope="row">II pol<\/th><td>70\.0<\/td><td>—<\/td>/);
});

test("custom rows summarize displayed numeric values including zero at both scopes", () => {
  const labels = { raw: { tableLabels: { type: "training_session" } } };
  const html = renderConfiguredDashboardTable(model("athlete", [
    series("distance", [row("a", "first", "m", 0, labels), row("a", "second", "m", 10, labels), row("b", "third", "m", 50, labels)]),
    series("load", [row("a", "second", "AU", 2, labels)]),
  ]), athletes, [{ key: "athlete", position: 0 }, { key: "type", position: 1 }], describe,
  { dimensions: ["athlete", "type"], summaries: { athlete: ["sum"], table: ["avg", "min", "max"] } });
  assert.match(html, /A &amp; Z · Total<\/th><td><\/td><td class="tl-configured-metric-cell">10<\/td><td class="tl-configured-metric-cell">2<\/td>/);
  assert.match(html, /Whole table · Average<\/th><td><\/td><td class="tl-configured-metric-cell">20<\/td><td class="tl-configured-metric-cell">2<\/td>/);
  assert.match(html, /Whole table · Minimum<\/th><td><\/td><td class="tl-configured-metric-cell">0<\/td>/);
  assert.match(html, /Whole table · Maximum<\/th><td><\/td><td class="tl-configured-metric-cell">50<\/td>/);
});

test("configured table joins by athlete and session, interleaves columns and keeps missing metrics visible", () => {
  const activity = name => ({ raw: { activity: { name, date: "2026-11-07", team: "Senior" } } });
  const html = renderConfiguredDashboardTable(model("session", [
    series("distance", [row("a", "one", "m", 42, activity("Morning")), row("a", "two", "m", 75, activity("Afternoon"))]),
    series("load", [row("a", "two", "AU", 10)]),
  ]), athletes, [{ key: "activity", position: 0 }, { key: "team", position: 2 }], describe);
  assert.match(html, /Activity<\/th>.*Total distance \(m\)<\/th><th scope="col">Team<\/th>.*Load \(AU\)<\/th>/);
  assert.match(html, /<td>Morning<\/td><td class="tl-configured-metric-cell" data-sort-value="42">42<\/td><td>Senior<\/td><td class="tl-configured-metric-cell" data-sort-value="">—<\/td>/);
  assert.match(html, /<td>Afternoon<\/td><td class="tl-configured-metric-cell" data-sort-value="75">75<\/td><td>Senior<\/td><td class="tl-configured-metric-cell" data-sort-value="10">10<\/td>/);
});

test("day pivot puts metrics in series order with their icons and units and joins sparse rows by athlete and date", () => {
  const html = renderDashboardPivotTable(model("day", [
    series("load", [row("b", "2026-11-08", "AU", 19), row("a", "2026-11-07", "AU", 0)]),
    series("distance", [row("A", "2026-11-07", "m", 42.567), row("a", "2026-11-08", "m", 55)]),
  ]), athletes, describe);
  assert.match(html, /<th scope="col"[^>]*>Athlete<\/th><th scope="col">Date<\/th><th scope="col"[^>]*><span aria-hidden="true">L<\/span>Load \(AU\)<\/th><th scope="col"[^>]*><span aria-hidden="true">D<\/span>Total distance \(m\)<\/th>/);
  assert.match(html, /<tr><td[^>]*>A &amp; Z<\/td><td[^>]*>07\.11\.2026<\/td><td[^>]*>0<\/td><td[^>]*>42\.57<\/td><\/tr><tr><td[^>]*>A &amp; Z<\/td><td[^>]*>08\.11\.2026<\/td><td[^>]*>—<\/td><td[^>]*>55<\/td><\/tr><tr><td[^>]*>B<\/td><td[^>]*>08\.11\.2026<\/td><td[^>]*>19<\/td><td[^>]*>—<\/td><\/tr>/);
});

test("athlete pivot keeps explicit conflicts, omits IDs and reports a series with mixed units", () => {
  const unknown = "123e4567-e89b-12d3-a456-426614174000";
  const html = renderDashboardPivotTable(model("athlete", [
    series("distance", [row("a", "a", "m", 14), row("b", "b", "km", 2)]),
    series("load", [row(null, unknown, "AU", 1000, { status: "conflict", reasons: ["conflict", "unitConflict"] })]),
  ]), athletes, describe);
  assert.match(html, /Athlete name unavailable/);
  assert.match(html, /Conflict \/ Unit conflict/);
  assert.match(html, /Values use different or unknown units/);
  assert.doesNotMatch(html, /123e4567|1000|>Date</);
});

test("raw, duplicate or unsupported buckets fall back rather than collapsing distinct results", () => {
  const day = row("a", "2026-11-07", "m", 3);
  const second = series("load", []);
  for (const candidate of [
    model("day", [series("distance", [day], "none"), second]),
    model("day", [series("distance", [day, day]), second]),
    model("day", [series("distance", [{ ...day, value: [3] }]), second]),
    model("session", [series("distance", [day]), second]),
  ]) {
    assert.equal(renderDashboardPivotTable(candidate, athletes, describe), null);
  }
});

test("saved dashboard table uses the pivot and returns to the raw renderer for a measurement-level series", () => {
  state.trainingLoad = emptyTrainingLoadState();
  const a = state.trainingLoad.analysis;
  state.trainingLoad.orgPickerData = { athletes };
  a.dashboard = { id: "d", name: "Dashboard", status: "active" };
  a.metricPicker.definitions = [{ id: "distance", label: "Total distance", unit: "m", iconUrl: "icon:activity" }];
  const widget = {
    id: "widget", widget_type: "table", title: "Metrics", width: 6, height: 4,
    x: 0, y: 0, mobile_order: 1, group_by: "athlete", display_config: { schemaVersion: 1 },
    series: [
      { id: "load", built_in_series_key: "srpe", resolution_status: "resolved", analytical_aggregation: "sum" },
      { id: "distance", metric_definition_id: "distance", resolution_status: "resolved", analytical_aggregation: "sum" },
    ],
  };
  a.widgets = [widget];
  a.queryResult = { widgets: [{ widgetId: "widget", series: [
    { seriesId: "distance", status: "ok", data: { current: [{ athleteId: "a", bucketKey: "a", unit: "m", value: 9 }] } },
    { seriesId: "load", status: "ok", data: { current: [{ athleteId: "a", bucketKey: "a", unit: "AU", value: 3 }] } },
  ] }] };
  const html = renderTrainingLoadAnalysisHtml();
  assert.match(html, /<th scope="col"[^>]*>Athlete<\/th>.*sRPE \(AU\).*Total distance \(m\)/);
  assert.match(html, /<td[^>]*>A &amp; Z<\/td><td[^>]*>3<\/td><td[^>]*>9<\/td>/);
  const radarCopy = {...widget, id:"radar-widget", title:"Team radar", y:4, mobile_order:2,
    display_config:{schemaVersion:2,tablePresentation:{gameRadarOnly:true,widgetHidden:true}}};
  a.widgets = [widget, radarCopy];
  const hidden = renderTrainingLoadAnalysisHtml();
  assert.match(hidden, /data-analysis-widget-id="widget"/);
  assert.doesNotMatch(hidden, /data-analysis-widget-id="radar-widget"/);
  a.widgets = [widget];
  widget.series[1].analytical_aggregation = "none";
  const raw = renderTrainingLoadAnalysisHtml();
  assert.match(raw, /<th scope="col">Series<\/th><th scope="col">Bucket<\/th>/);
  assert.doesNotMatch(raw, /<td[^>]*>A &amp; Z<\/td><td[^>]*>3<\/td><td[^>]*>9<\/td>/);
});

test("table appearance groups adjacent headers and toggles metric labels, units and legend", () => {
  const data = model("session", [
    series("distance", [row("a", "one", "m", 42)]),
    series("load", [row("a", "one", "AU", 10)]),
  ]);
  const describeGrouped = definition => ({ ...describe(definition), domain: "Physical", category: "External load" });
  const visible = renderConfiguredDashboardTable(data, athletes, [], describeGrouped);
  assert.match(visible, /colspan="2">Physical<\/th>/);
  assert.match(visible, /colspan="2">External load<\/th>/);
  assert.match(visible, /ⓘ Info/);
  const quiet = renderConfiguredDashboardTable(data, athletes, [], describeGrouped, {
    presentation: { names: false, units: false, categories: false, info: false },
  });
  assert.match(quiet, /aria-label="Total distance"><span aria-hidden="true">D<\/span>/);
  assert.doesNotMatch(quiet, /External load|ⓘ Info| \(m\)/);
  assert.match(quiet, /<td class="tl-configured-metric-cell" data-sort-value="42">42<\/td>/);
});

test("configured table uses a short heading and one sourced description in Info", () => {
  const label = "High Metabolic Load Distance";
  const metric = {
    label,
    description: label + ": >25.5 W/kg. More information for editors.",
    calculated: true,
    calculation: { kind: "sum", inputs: [{ name: "Zone 3" }, { name: "Zone 4" }] },
  };
  const data = model("session", [series("hmld", [row("a", "one", "m", 42)])]);
  const rendered = renderConfiguredDashboardTable(data, athletes, [], () => ({ label, shortLabel: "HMLD", unit: "m", metric }));
  assert.match(rendered, /aria-label="HMLD – High Metabolic Load Distance \(m\)">HMLD \(m\)<\/th>/);
  assert.match(rendered, /<strong>HMLD<\/strong> – High Metabolic Load Distance · m · &gt;25\.5 W\/kg\./);
  assert.doesNotMatch(rendered, /More information for editors|Zone 3/);
  assert.equal((rendered.match(/<strong>HMLD<\/strong>/g) || []).length, 1);

  const alias = renderConfiguredDashboardTable(data, athletes, [], () => ({
    label: "Match HMLD", unit: "m", metric, icon: '<svg class="metric-test-icon"></svg>',
  }));
  assert.match(alias, /<span class="tl-table-info-icon" aria-hidden="true"><svg class="metric-test-icon"><\/svg><\/span><div><strong>Match HMLD/);
  assert.match(alias, /<\/svg>Match HMLD \(m\)<\/th>/);
  assert.match(alias, /<strong>Match HMLD<\/strong> – High Metabolic Load Distance · m · &gt;25\.5 W\/kg\./);
  assert.doesNotMatch(alias, /More information for editors|Zone 3/);
});

test("unavailable history has no athlete details in Info", () => {
  const raw = { activity: { name: "Training", date: "2026-11-07" }, fixedReference: {
    status: "insufficientHistory", history: { status: "insufficientHistory", required: 2, included: [] },
  } };
  const data = model("session", [series("distance", [row("a", "one", "m", 42, { raw })])]);
  const html = renderConfiguredDashboardTable(data, athletes, [], describe);
  assert.match(html, /No comparison: 1 value/);
  assert.doesNotMatch(html, /Athlete history details|Training · 1 metric/);
  assert.match(html, /<td class="tl-fixed-criteria-cell tl-configured-metric-cell" data-sort-value="42" data-tone="neutral">42<\/td>/);
  const quiet = renderConfiguredDashboardTable(data, athletes, [], describe, { presentation: { info: false } });
  assert.doesNotMatch(quiet, /History|Not enough valid sessions/);
});

test("athlete daily and match Info distinguish position, general, history and unreferenced values without empty days", () => {
  const references = [{ source: "history" }, { source: "fixed", byPosition: true },
    { source: "fixed", byPosition: true }, { source: "fixed" }, null, null];
  const measured = references.map((reference, index) => {
    const date = `2026-12-0${index + 1}`;
    return row(null, date, "m", index === 4 ? 0 : index === 5 ? undefined : 500, {
      status: index === 5 ? "missing" : "value",
      raw: { activity: { date }, fixedReference: reference && { status: "matched", baseline: 1000, ...reference } },
    });
  });
  for (const group of ["day", "session"]) {
    const html = renderConfiguredDashboardTable(model(group, [series("distance", measured)]),
      [], [{ key: "date", position: 0 }], describe, { presentation: { info: true, dateActions: true } });
    assert.match(html, /Athlete history: 1 value · Game reference by position: 2 values · Fixed game reference: 1 value · No comparison: 1 value</);
  }
});

test("table Info lists the comparison sources actually used and shares their color legend", () => {
  const bands = [{ label: "High", tone: "high", lower: 90, upper: 120 }];
  const compared = (athlete, source) => row(athlete, "one", "m", 100, { raw: {
    fixedReference: {
      status: "matched", table: "Athlete History · (linked cc728d0a-b29c-4485-947e-d3a3b1d57691)", version: 1, baseline: 100, unit: "m",
      zone: bands[0], bands, history: { source, target: 100, unit: "m", required: 3, included: [] },
    },
  } });
  const render = (...rows) => renderConfiguredDashboardTable(model("session", [series("distance", rows)]), athletes, [], describe);
  const fallback = compared("a", "fixedFallback");
  const fixedOnly = render(fallback);
  assert.match(fixedOnly, /Compared with<\/strong> · Fixed game reference: 1 value/);
  assert.doesNotMatch(fixedOnly, /Athlete history: \d|Athlete history details|linked cc728d0a/);
  const mixed = render(fallback, compared("b", "athleteHistory"));
  assert.match(mixed, /Athlete history: 1 value · Fixed game reference: 1 value/);
  assert.match(mixed, /Athlete history details/);
  assert.equal((mixed.match(/ · 1 metric<\/summary>/g) || []).length, 1);
  assert.equal((mixed.match(/aria-label="Load zones"/g) || []).length, 1);
  assert.ok(mixed.indexOf('Compared with') < mixed.indexOf('Metrics and units'));
  assert.doesNotMatch(mixed,/athlete-report-zone-value/);
  const chips = renderConfiguredDashboardTable(model("session",[series("distance",[fallback,compared("b","athleteHistory")])]),
    athletes,[],describe,{presentation:{zoneChips:true,freezeColumns:2}});
  assert.equal((chips.match(/class="athlete-report-zone-value" data-tone="high"/g)??[]).length,2);
  assert.equal((chips.match(/data-sort-value="100"/g)??[]).length,2);
  assert.equal((chips.match(/aria-label="Load zones"/g)??[]).length,1);
  assert.match(chips,/Athlete history: 1 value · Fixed game reference: 1 value/);
  assert.match(chips,/Athlete history details/);
  assert.match(chips,/data-freeze-columns="2"/);
});

test("removing a metric preserves the order of surviving table columns", () => {
  const draft = { series: [{ key: "first" }, { key: "second" }], tableColumns: [{ key: "date", position: 1 }], removedIds: [] };
  removeEditorSeries(draft, "first");
  assert.deepEqual(orderedTableEditorColumns(draft.series, draft.tableColumns), [{ key: "date" }, { item: { key: "second" } }]);
});

test("V2 table display configuration allows appearance settings", () => {
  const config = normalizeDashboardDisplayConfig({ widget_type: "table", display_config: { schemaVersion: 2, tablePresentation: { icons: false } } });
  assert.equal(config.status, "ready");
});

test("Borac radar is opt-in and renders after the table using its filtered averages", () => {
  const metrics = [
    ["Total distance", "m", 5250, 10500, 10500],
    ["Distance per minute", "m/min", 46, 92, 115],
    ["High Metabolic Load Distance", "m", 600, 1200, 1500],
  ];
  const makeData = (version, multiplier = 1) => model("athlete", metrics.map(([, unit, first, second, baseline], index) => {
    const extra = version ? {raw:{fixedReference:{gameBaseline:{value:baseline * multiplier, unit, table:"Game reference", version}}}} : {};
    return series(index, [row("a", "all", unit, first, extra), row("b", "all", unit, second, extra)]);
  }));
  const describeMetric = ({id}) => ({label: metrics[id][0], unit: metrics[id][1]});
  const render = (data, options) => renderConfiguredDashboardTable(data, athletes, [], describeMetric, options);
  const enabled = {presentation: {boracGameRadar: true}};
  assert.doesNotMatch(render(makeData(1)), /optimove-dashboard-chart/);
  assert.doesNotMatch(render(makeData(null), enabled), /optimove-dashboard-chart/);
  const html = render(makeData(1), enabled);
  assert.match(html, /<\/table><\/div><\/div><figure class="tl-analysis-plot tl-analysis-sizing-radar">/);
  assert.match(html, /7875\.0 m<\/td>\s*<td>10500 m<\/td><td>75\.0%/);
  assert.match(html, /69\.0 m\/min<\/td>\s*<td>115 m\/min<\/td><td>60\.0%/);
  const standalone = render(makeData(1), {presentation: {gameRadarOnly: true}});
  assert.match(standalone, /optimove-dashboard-chart/);
  assert.doesNotMatch(standalone, /tl-configured-dashboard-table/);
  const historyMode = {presentation: {gameRadarOnly: true,gameRadarTeamHistory: true}};
  const history = makeData(1);
  assert.match(render(history,historyMode), /Using the fixed game reference/);
  for (const row of history.series[0].current) {
    row.raw.fixedReference.teamMatchHistory = {current:9000,baseline:10000,unit:'m',matches:3};
  }
  const mixedHistory = render(history,historyMode);
  assert.match(mixedHistory, /9000\.0 m<\/td>\s*<td>10000 m<\/td><td>90\.0%<\/td>\s*<td>History · 3 matches/);
  assert.match(mixedHistory, /69\.0 m\/min<\/td>\s*<td>115 m\/min<\/td><td>60\.0%<\/td>\s*<td>Fixed game reference/);
  assert.match(render(makeData(2, 2), enabled), /7875\.0 m<\/td>\s*<td>21000 m<\/td><td>37\.5%/);
  const repeated = makeData(1);
  const original = repeated.series[0].current[0];
  repeated.series[0].current.push({...original, identity:{...original.identity,bucketKey:"another-activity"}});
  assert.doesNotMatch(render(repeated, enabled), /optimove-dashboard-chart/);
});

test("team position is displayed after the athlete without changing the grouping", () => {
  const data = model("athlete", [series("distance", [row("a", "all", "m", 42)])]);
  const html = renderConfiguredDashboardTable(data, athletes, [{ key: "athlete", position: 0 }, { key: "position", position: 1 }],
    () => ({ label: "Distance", unit: "m" }), { athletePositions: { a: "Centre back" } });
  assert.match(html, /Athlete<\/th><th scope="col">Position<\/th>/);
  assert.match(html, /<td>Centre back<\/td>/);
  const removed = renderConfiguredDashboardTable(data, athletes, [{ key: "athlete", position: 0 }],
    () => ({ label: "Distance", unit: "m" }), { athletePositions: { a: "Centre back" } });
  assert.doesNotMatch(removed, />Position<|Centre back/);
});

test("club/team use the athlete badge with a matching legend only for measured, matched values",()=>{
  const zone={label:"High",tone:"high",lower:80,upper:100};
  const measured={raw:{fixedReference:{status:"matched",table:"Game",version:1,zone,bands:[zone]}}};
  const data=model("athlete",[series("distance",[
    row("a","all","m",9000,measured),row("b","all","m",9500,{...measured,status:"conflict"}),
  ])]);
  for(const type of ["club","team","club_view","team_view","platform","private_coach"]){
    const zoneChips=workspaceZoneChips(null,{type});
    assert.equal(zoneChips,!["platform","private_coach"].includes(type));
    assert.equal(workspaceZoneChips({zoneChips:!zoneChips},{type}),!zoneChips);
    const html=renderConfiguredDashboardTable(data,athletes,[],describe,{presentation:{zoneChips}});
    assert.equal((html.match(/class="athlete-report-zone-value"/g)??[]).length,zoneChips?1:0);
    assert.equal(html.includes("athlete-report-zone-swatch"),zoneChips);
    assert.equal((html.match(/<td[^>]*data-tone="high"/g)??[]).length,zoneChips?0:1);
    assert.match(html,/data-sort-value="9000"/);
  }
});

test("system previews and both linked levels respect the platform's missing or explicit appearance", () => {
  assert.equal(normalizeDashboardDisplayConfig({widget_type:"table", display_config:{
    schemaVersion:2,systemReferenceOffer:{id:"published",targets:{distance:"game"}},tablePresentation:{zoneMarker:"icons"}
  }}).status,"ready");
  for (const type of ["club","team","club_view","team_view"]) {
    for (const source of [{owner_scope:"system"},{linked_template:true}]) {
      assert.equal(workspaceZoneChips({}, {type}, source), false);
      assert.equal(workspaceZoneChips({zoneChips:true}, {type}, source), true);
      assert.equal(workspaceZoneChips({zoneChips:false}, {type}, source), false);
    }
    assert.equal(workspaceZoneChips(null, {type}, {owner_scope:"club"}), true);
  }
});

test("monochrome zone symbols agree with the legend for every level and never mark missing or conflicting data", () => {
  for (const zoneMarker of ["arrows","icons"]) {
    for (let n=1;n<=20;n++) assert.equal(new Set(Array.from({length:n},(_,i)=>zoneSymbol(zoneMarker,i,n))).size,n);
    const bands = [...GAME_LOAD_ZONES].reverse();
    const fixed = {status:"matched",table:"Game",version:1,bands};
    const values = GAME_LOAD_ZONES.map((zone,index)=>row("a","d"+index,"m",index+1,
      {raw:{fixedReference:{...fixed,zone:{...zone}}}}));
    const data=model("athlete",[series("distance",[...values,
      row("b","test1","m",12,{status:"conflict",raw:values[0].raw}),
      row("b","test2","m",null,{status:"missing",raw:values[0].raw}),
      row("b","test3","m",16,{raw:{fixedReference:{...fixed,status:"outsideZones"}}}),
    ])]);
    const html=renderConfiguredDashboardTable(data,athletes,[],describe,{presentation:{zoneMarker}});
    assert.doesNotMatch(html,/athlete-report-zone-value|data-tone=|athlete-report-zone-swatch/);
    assert.equal(html.split('class="tl-zone-reading"').length-1,6);
    for(const [index,zone] of GAME_LOAD_ZONES.entries()){
      assert.equal(html.split(zoneSymbol(zoneMarker,index,6)).length-1,2);
      assert.ok(html.includes('aria-label="'+(index+1)+' · '+zone.label+'"'));
    }
    assert.ok(html.includes('data-sort-value="6"'));
    assert.ok(!html.includes('data-sort-value="12"'));
    assert.deepEqual(orderedBands([{lower:50,upper:null},{lower:50,upper:50}]).map(b=>b.upper),[50,null]);
  }
});

test("Info lists shared load ranges once even when each player has a different target", () => {
  const zone = { label: "Maximal", tone: "maximal", lower: 85, upper: null, lowerInclusive: false, upperInclusive: false };
  const result = baseline => ({ fixedReference: { status: "matched", table: "Game Reference – Borac", version: 1,
    percent: 90, unit: "m", zone, bands: [{ ...zone, min: baseline * 0.85, max: null }] } });
  const data = model("athlete", [series("distance", [
    row("a", "all", "m", 9000, { raw: result(10000) }),
    row("b", "all", "m", 9900, { raw: result(11000) }),
  ])]);
  const html = renderConfiguredDashboardTable(data, athletes, [], describe);
  assert.equal((html.match(/aria-label="Load zones"/g) ?? []).length, 1);
  assert.match(html, /&gt; 85%/);
  assert.equal((html.match(/<td[^>]*data-tone="maximal"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /aria-label="Criteria:/);
});
