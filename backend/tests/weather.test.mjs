import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { createWeatherRouter, weatherQuery, readWeather } from "../src/routes/weather.js";

const provider = {
  location: { name: "Test City", country: "Test Country", tz_id: "Asia/Jakarta" },
  current: { temp_c: 20, humidity: 60, uv: 0, last_updated_epoch: 3600 },
  forecast: { forecastday: [{ hour: [{ time_epoch: 7200, time: "2026-12-11 02:00", temp_c: 22, humidity: 70, uv: 6 }] }] },
};

test("validates places and rounds device coordinates before forwarding", () => {
  assert.deepEqual(weatherQuery({ city: " Test City " }), { q: "Test City", at: undefined });
  assert.equal(weatherQuery({ latitude: 44.812, longitude: 20.451 }).q, "44.81,20.45");
  for (const body of [{ latitude: 91, longitude: 1 }, { latitude: "20", longitude: 1 },
    { city: "X", latitude: 1 }, { city: "X", at: "2" }, {}]) assert.equal(weatherQuery(body), null);
});

test("keeps missing UV distinct from zero and never substitutes another forecast hour", () => {
  assert.equal(readWeather(provider).uv, 0);
  assert.equal(readWeather({ ...provider, current: { temp_c: 20, humidity: 60 } }).uv, null);
  assert.equal(readWeather(provider, 7200).validAt, 7200);
  assert.equal(readWeather(provider, 7200).timezone, "Asia/Jakarta");
  assert.equal(readWeather(provider, 7200).localTime, "2026-12-11 02:00");
  assert.equal(readWeather(provider, null, "2026-12-11 02:35").validAt, 7200);
  assert.equal(readWeather(provider, 10_800), null);
});

test("serves normalized weather over HTTP and handles missing key, failed provider, and forecast", async t => {
  let key = "";
  let upstream;
  let serviceUnavailable = false;
  const app = express();
  app.use(express.json(), createWeatherRouter({
    key: () => key,
    fetchWeather: async input => {
      upstream = new URL(input);
      return serviceUnavailable ? new Response(null, { status: 503 }) : Response.json(provider);
    },
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => server.close());
  const post = body => fetch("http://127.0.0.1:" + server.address().port + "/conditions", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const availability = async configured => {
    const result = await fetch("http://127.0.0.1:" + server.address().port + "/availability");
    assert.equal(result.status, 200);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.deepEqual(await result.json(), { configured });
    assert.equal(upstream, undefined);
  };
  await availability(false);
  key = "   ";
  await availability(false);
  assert.equal((await post({ city: "Test City" })).status, 503);
  assert.equal(upstream, undefined);
  key = "test-placeholder";
  await availability(true);
  const response = await post({ city: "Test City" });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json()).uv, 0);
  assert.equal(upstream.pathname, "/v1/current.json");
  const forecast = await post({ city: "Test City", at: 7500 });
  assert.equal((await forecast.json()).forecast, true);
  assert.equal(upstream.pathname, "/v1/forecast.json");
  serviceUnavailable = true;
  assert.equal((await post({ city: "Test City" })).status, 502);
});
