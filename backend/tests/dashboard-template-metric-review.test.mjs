import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmedTemplateMetricBindings, reviewClubTemplateMetrics, staleClubMetricBindings } from "../src/dashboardTemplateMetricReview.js";

const template = { id: "template", revision: 1 };
const widget = { id: "widget", title: "Match report", revision: 1 };
const field = ["total-distance", "gpexe", "rest", {}, true, false];
const system = {
  id: "system", key: "distance", label: "Distance", owner_scope: "system",
  version_id: "system-version", unit: "m", value_type: "numeric", condition_description: null,
  daily_aggregation_method: "sum", scopes: ["session"], sources: [field],
};
const definition = (id, props = {}) => ({
  ...system, id, version_id: id + "-version", owner_scope: "club", ...props,
});
const series = (id, props = {}) => ({
  id, widget_id: widget.id, series_order: 1, metric_definition_id: system.id, data_scope_level: "session", ...props,
});
const preview = (rows, columns, club = "club", currentWidget = widget) =>
  reviewClubTemplateMetrics(async () => ({ rows }), template, club, [currentWidget], columns);

test("metric review batches 14 columns and ignores same-name metrics with incompatible scope, semantics, unit, or GPS field", async () => {
  const local = definition("local");
  const rows = [
    system, local, definition("wrong-unit", { unit: "km" }),
    definition("wrong-meaning", { condition_description: "High-speed running only" }),
    definition("wrong-scope", { scopes: ["drill"] }),
    definition("wrong-field", { sources: [["high-speed-distance", ...field.slice(1)]] }),
    definition("different-rollup", { daily_aggregation_method: "max" }),
    definition("same-name-only", { sources: [] }),
    definition("extra-field", { sources: [field, ["high-speed-distance", ...field.slice(1)]] }),
  ];
  const columns = Array.from({ length: 14 }, (_, index) => series("column-" + index, { series_order: index }));
  columns.push(series("built-in", { built_in_series_key: "rpe", metric_definition_id: null }));
  const calls = [];
  const review = await reviewClubTemplateMetrics(async (sql, parameters) => {
    calls.push(parameters);
    return { rows };
  }, template, "club-one", [widget], columns);
  assert.deepEqual(calls, [[["system"], "club-one", null]]);
  assert.equal(review.columns.length, 14);
  for (const column of review.columns) {
    assert.deepEqual(column.options.map(option => option.id), ["system", "local"]);
    assert.equal(column.suggestedId, "local");
  }
  const otherClub = await preview([system, rows[5]], columns, "club-two");
  assert.ok(otherClub.columns.every(column => column.suggestedId === "system"));
  assert.notEqual(review.revision, otherClub.revision);

  const secondClubMetric = definition("second-club-local");
  const secondClubReview = await preview([system, secondClubMetric, rows[5]], columns, "club-two");
  assert.ok(secondClubReview.columns.every(column => column.suggestedId === secondClubMetric.id));
  assert.ok(secondClubReview.columns.every(column => !column.options.some(option => option.id === local.id)));
});

test("metric confirmation requires each current column once and permits manual choice or no match", async () => {
  const local = definition("local");
  const secondLocal = definition("second-local");
  const columns = [series("distance"), series("legacy", { metric_definition_id: null, template_metric_key_hints: [{ key: "distance" }] })];
  const review = await preview([system, local, secondLocal], columns);
  assert.equal(review.columns[0].suggestedId, null);
  assert.deepEqual(review.columns[1].options, []);
  const selections = [{ seriesId: "distance", metricDefinitionId: "second-local" }, { seriesId: "legacy", metricDefinitionId: null }];
  const confirmation = { revision: review.revision, selections };
  assert.deepEqual([...confirmedTemplateMetricBindings(review, confirmation)], [["distance", "second-local"], ["legacy", null]]);
  assert.equal(confirmedTemplateMetricBindings(review, { ...confirmation, selections: [selections[0], selections[0]] }), null);
  assert.equal(confirmedTemplateMetricBindings(review, { ...confirmation, selections: [{ ...selections[0], metricDefinitionId: "foreign" }, selections[1]] }), null);
  for (const stale of [
    await preview([system, local], columns),
    await preview([system, local, secondLocal], columns, "different-club"),
    await preview([system, local, secondLocal], columns, "club", { ...widget, revision: 2 }),
  ]) assert.equal(confirmedTemplateMetricBindings(stale, confirmation), null);
});

test("confirmed bindings revalidate together and become stale when the definition or GPS link changes", async () => {
  const local = definition("local");
  const columns = [series("first"), series("second", { series_order: 2 })];
  const review = await preview([system, local], columns);
  const confirmed = columns.map((row, index) => ({
    ...row, metric_definition_id: local.id,
    club_metric_confirmation: {
      sourceId: system.id, selectedId: local.id, clubId: "club", scope: row.data_scope_level,
      proof: review.columns[index].options.find(({ id }) => id === local.id).proof,
    },
  }));
  const check = async rows => {
    const calls = [];
    const stale = await staleClubMetricBindings(async (sql, parameters) => {
      calls.push(parameters);
      assert.doesNotMatch(sql, /for share/);
      return { rows };
    }, [{ ...widget, series: confirmed }]);
    assert.deepEqual(calls, [[[system.id], "club", [local.id], []]]);
    return [...stale];
  };
  assert.deepEqual(await check([system, local]), []);
  assert.deepEqual(await check([system, { ...local, version_id: "changed" }]), ["first", "second"]);
  assert.deepEqual(await check([system, { ...local, sources: [] }]), ["first", "second"]);
  assert.deepEqual(await check([system, { ...local, sources: [field, ["other-field", ...field.slice(1)]] }]), ["first", "second"]);
});

test("selected-activity HMLD uses the explicit legacy key and requires an ordinary session table", async () => {
  const legacy = definition("legacy-hmld", { key: "high_metabolic_load_distance" });
  const fallback = { ...system, key: "hmld_sum", calculation: { kind: "sum" } };
  const unrelated = definition("unrelated", { key: "player-load-distance", label: legacy.label });
  const rows = [legacy, fallback, unrelated];
  const view = { ...widget, widget_type: "table" };
  const columns = [
    series("legacy", { metric_definition_id: legacy.id, source_policy: "all_with_conflicts" }),
    series("same-name", { metric_definition_id: unrelated.id, source_policy: "all_with_conflicts", series_order: 2 }),
    series("manual", { metric_definition_id: legacy.id, source_policy: "manual", series_order: 3 }),
  ];
  const review = await reviewClubTemplateMetrics(async () => ({ rows }), template, "club", [view], columns, { existing: true });
  const eligible = review.columns[0];
  assert.equal(eligible.suggestedId, legacy.id);
  assert.equal(eligible.options.find(option => option.id === fallback.id).includeDerived, true);
  assert.equal(eligible.options.find(option => option.id === fallback.id).sourceId, legacy.id);
  assert.ok(review.columns.slice(1).every(column => !column.options.some(option => option.id === fallback.id)));
});
