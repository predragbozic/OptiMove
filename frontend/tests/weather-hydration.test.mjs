import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateHydration, hydrationGuidance } from "../weather-hydration.js";
import { makeHydrationMeasurement, similarHydrationMeasurement } from "../hydration-measurement.js";

const estimate = changes => estimateHydration({ temperature: 20, humidity: 60, uv: null, minutes: 59, intensity: "medium", ...changes });

test("rounds after heat, humidity and UV adjustments, then caps the model", () => {
  assert.equal(estimate().rate, 550);
  assert.equal(estimate({ temperature: 21, humidity: 61, uv: 5.99 }).rate, 591);
  assert.equal(estimate({ temperature: 21, humidity: 61, uv: 6 }).rate, 691);
  assert.equal(estimate({ temperature: 21, humidity: 61, uv: 7.99 }).rate, 691);
  assert.equal(estimate({ temperature: 21, humidity: 61, uv: 8 }).rate, 741);
  assert.equal(estimate({ temperature: 45, humidity: 100, minutes: 180 }).total, 3600);
  assert.equal(estimate({ intensity: "low", minutes: 15 }).total, 100);
});

test("classifies conditions at temperature, humidity and UV boundaries", () => {
  assert.equal(estimate({ temperature: 21.99 }).conditions, "neutral");
  assert.equal(estimate({ temperature: 22 }).conditions, "moderate");
  assert.equal(estimate({ temperature: 28 }).conditions, "moderate");
  assert.equal(estimate({ temperature: 28.01 }).conditions, "high");
  assert.equal(estimate({ humidity: 70, uv: 8 }).conditions, "moderate");
  assert.equal(estimate({ humidity: 70.01, uv: 7.99 }).conditions, "moderate");
  assert.equal(estimate({ humidity: 70.01, uv: 8 }).conditions, "high");
  assert.equal(estimate({ humidity: 70.01 }).conditions, "moderate");
});

test("shows additional guidance for warmer or more demanding sessions", () => {
  const cool = { temperature: 3.1, humidity: 74, minutes: 60, intensity: "medium" };
  assert.equal(estimate(cool).total, 627);
  assert.equal(hydrationGuidance(cool), null);
  assert.equal(hydrationGuidance({ ...cool, intensity: "low" }), null);
  assert.equal(hydrationGuidance({ ...cool, temperature: 28, intensity: "low" }), "warm");
  assert.equal(hydrationGuidance({ ...cool, intensity: "high" }), "demanding");
  assert.equal(hydrationGuidance({ ...cool, temperature: 28, intensity: "high" }), "warmAndDemanding");
  assert.equal(hydrationGuidance({ ...cool, temperature: null, minutes: 90 }), "demanding");
  assert.equal(hydrationGuidance({ ...cool, temperature: null }), null);
});

test("rejects invalid numbers and supports optional UV", () => {
  for (const changes of [{ minutes: 14 }, { minutes: 181 }, { minutes: 60.1 }, { temperature: null },
    { humidity: 101 }, { uv: -1 }, { intensity: "constructor" }]) assert.equal(estimate(changes), null);
  assert.deepEqual(estimate({ uv: null }), estimate({ uv: 0 }));
});

test("uses the latest recent measurement with matching intensity and similar duration", () => {
  const now = Date.UTC(2026, 11, 13);
  const input = { before: 75, after: 74.4, drank: 0.3, urine: 0.2, minutes: 60, intensity: "medium" };
  const sample = makeHydrationMeasurement(input, now);
  assert.deepEqual(sample, { rate: 700, minutes: 60, intensity: "medium", recordedAt: now });
  assert.equal(similarHydrationMeasurement([sample], 75, "medium", now), sample);
  assert.equal(similarHydrationMeasurement([sample], 76, "medium", now), null);
  assert.equal(similarHydrationMeasurement([sample], 60, "high", now), null);
  assert.equal(similarHydrationMeasurement([sample], 60, "medium", now + 31 * 86_400_000), null);
  assert.equal(makeHydrationMeasurement({ ...input, after: 77 }, now), null);
});
