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

test("Home shares one provider read across a team, with independent hourly selection, expiry and retry", async t => {
  let ms = 1_000_000, calls = 0, failed = false, secret = "one";
  const app = express();
  app.use(express.json(), (req, res, next) => { req.user = { id: req.headers["x-test"] }; next(); },
    createWeatherRouter({ key: () => secret, now: () => ms, fetchWeather: async url => {
      calls++;
      assert.equal(new URL(url).pathname, "/v1/forecast.json");
      await new Promise(resolve => setTimeout(resolve, 30));
      if (failed) return new Response(null, { status: 502 });
      return Response.json({ ...provider, forecast: { forecastday: [{ hour: [
        ...provider.forecast.forecastday[0].hour, { time_epoch: 10800, temp_c: 17, humidity: 90 },
      ] }] } });
    } }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => server.close());
  const get = (i, body) => fetch("http://127.0.0.1:" + server.address().port + "/conditions", {
    method: "POST", headers: { "Content-Type": "application/json", "x-test": String(i) }, body: JSON.stringify(body),
  });
  const place = { latitude: 44.77, longitude: 17.19 };
  const responses = await Promise.all(Array.from({ length: 26 }, (_, i) => get(i,
    i === 0 ? { ...place, withForecast: true } : { ...place, at: i === 25 ? 11000 : 7500 }).then(r => r.json())));
  assert.equal(calls, 1);
  assert.equal(responses[0].temperature, 20);
  assert.ok(responses.slice(1, 25).every(r => r.temperature === 22 && r.forecast && r.fetchedAt === 1000));
  assert.equal(responses[25].temperature, 17);
  ms += 899_999;
  assert.equal((await (await get(5, { ...place, localAt: "2026-12-11 02:30" })).json()).fetchedAt, 1000);
  assert.equal((await get(6, { ...place, at: 22 })).status, 422);
  assert.equal(calls, 1);
  await get(7, { city: "Different venue", at: 7200 });
  assert.equal(calls, 2);
  secret = "";
  assert.equal((await get(8, { ...place, at: 7200 })).status, 503);
  secret = "one";
  ms++;
  failed = true;
  assert.equal((await get(9, { ...place, at: 7200 })).status, 502);
  failed = false;
  assert.equal((await get(10, { ...place, at: 7200 })).status, 200);
  assert.equal(calls, 4);
});
