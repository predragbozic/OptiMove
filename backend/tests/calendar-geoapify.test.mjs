import assert from "node:assert/strict";
import { test } from "node:test";
import { geoapifyCalendarRequest, queryCalendarMap } from "../src/calendarGeoapify.js";
import { eventPlaceOf } from "../src/calendarEventAccess.js";

test("only valid map queries reach Geoapify and missing configuration performs no request", async () => {
  assert.equal(geoapifyCalendarRequest({ latitude: "", longitude: "0" }, "key"), null);
  assert.equal(geoapifyCalendarRequest({ latitude: "86", longitude: "0" }, "key"), null);
  const url = new URL(geoapifyCalendarRequest({ search: "Banja Luka" }, "test"));
  assert.equal(url.host, "api.geoapify.com");
  assert.equal(url.searchParams.get("text"), "Banja Luka");
  await assert.rejects(queryCalendarMap({ search: "Banja Luka" }, { key: "", fetchResult: () => assert.fail() }), { status: 503 });
});

test("normalizes geocoding coordinates, preserves the saved snapshot and hides a foreign place", async () => {
  const expected = { address: "Public venue", latitude: 44.77, longitude: 17.19, timezone: "Europe/Sarajevo" };
  const results = await queryCalendarMap({ search: "Banja Luka" }, {
    key: "test", fetchResult: async () => Response.json({ results: [
      { formatted: expected.address, lat: expected.latitude, lon: expected.longitude, timezone: { name: expected.timezone } },
      { formatted: "Invalid", lat: 91, lon: 0 },
    ] }),
  });
  assert.deepEqual(results, [expected]);
  const snapshot = { name: "Original venue", ...expected, note: null };
  assert.deepEqual(eventPlaceOf({ place_id: "venue", place_name: "Renamed", place_snapshot: snapshot }),
    { source: "library", locationId: "venue", ...snapshot });
  assert.equal(eventPlaceOf({ place_snapshot: snapshot }), null);
});

test("an old place keeps its own nulls and remains subject to current club visibility", () => {
  const legacy = { name: "Old hall", address: "Old road", note: null, latitude: null, longitude: null, timezone: null };
  const row = { place_id: "hall", place_name: "New hall", place_address: "New road", place_note: "New note",
    place_latitude: 44, place_longitude: 17, place_timezone: "Europe/Sarajevo", legacy_place_snapshot: legacy };
  assert.deepEqual(eventPlaceOf(row), { source: "library", locationId: "hall", name: "Old hall", address: "Old road", note: null });
  const saved = { name: "Another hall", address: null, note: null, latitude: 47, longitude: 19, timezone: "Europe/Budapest" };
  assert.deepEqual(eventPlaceOf({ ...row, place_snapshot: saved }), { source: "library", locationId: "hall", ...saved });
  assert.equal(eventPlaceOf({ ...row, place_id: null }), null);
  assert.equal(eventPlaceOf({ ...row, place_id: null, place_snapshot: saved }), null);
});
