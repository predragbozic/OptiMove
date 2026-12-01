import { test } from "node:test";
import assert from "node:assert/strict";
import { centralCalendarFormTypesLoaded, newCentralCalendarCreateForm } from "../central-calendar-event-form.js";

const types = [
  { id: "training", label: "Training" },
  { id: "match", label: "Match" },
];
const catalog = { defaultTypeId: "match", fields: [], locations: [], teamDefaults: {} };

test("new event preselects the configured type with a warm or cold catalog", () => {
  const warm = newCentralCalendarCreateForm({ types, catalog });
  assert.equal(warm.draft.eventTypeId, "match");
  assert.equal(warm.draft.title, "Match");
  const cold = newCentralCalendarCreateForm({});
  centralCalendarFormTypesLoaded(cold, types, catalog);
  assert.equal(cold.draft.eventTypeId, "match");
  assert.equal(cold.draft.title, "Match");
});

test("an unavailable default falls back to the first available type", () => {
  const form = newCentralCalendarCreateForm({ types, catalog: { ...catalog, defaultTypeId: "archived" } });
  assert.equal(form.draft.eventTypeId, "training");
});
