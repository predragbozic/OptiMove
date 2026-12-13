import { Router } from "express";
import { createHmac, randomBytes } from "node:crypto";

const finite = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;

export function weatherQuery(body) {
  const { city, latitude, longitude, at, localAt } = body ?? {};
  const location = typeof city === "string" ? city.trim() : "";
  const coordinates = finite(latitude, -90, 90) && finite(longitude, -180, 180);
  if ((!location && !coordinates) || location.length > 160 ||
      (location && (latitude != null || longitude != null)) ||
      (at != null && (!Number.isSafeInteger(at) || at < 0 || at > 253402300799))) return null;
  if (localAt != null && (at != null || typeof localAt !== "string" || !/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d$/.test(localAt))) return null;
  return { q: location || [latitude.toFixed(2), longitude.toFixed(2)].join(","), at, ...(localAt ? { localAt } : {}) };
}

export function readWeather(data, at, localAt) {
  const forecast = at != null || localAt != null;
  const hours = data?.forecast?.forecastday?.flatMap(day => day.hour ?? []) ?? [];
  const localHour = localAt?.slice(0, 13) + ":00";
  const hour = forecast ? hours.find(item => at == null ? item.time === localHour
    : item.time_epoch <= at && at < item.time_epoch + 3600) : null;
  const sample = forecast ? hour : data?.current;
  const updated = data?.current?.last_updated_epoch;
  if (!finite(sample?.temp_c, -90, 65) || !finite(sample?.humidity, 0, 100)) return null;
  const timezone = data?.location?.tz_id;
  return {
    ...(typeof timezone === "string" && timezone.length <= 80 ? { timezone } : {}),
    ...(forecast && typeof hour?.time === "string" ? { localTime: hour.time } : {}),
    temperature: sample.temp_c, humidity: sample.humidity,
    uv: finite(sample.uv, 0, 30) ? sample.uv : null,
    location: [data.location?.name, data.location?.country].filter(Boolean).join(", "),
    validAt: (hour?.time_epoch ?? updated) || null,
    updatedAt: updated || null,
    forecast,
  };
}

export function createWeatherRouter({ fetchWeather = fetch, key = () => process.env.WEATHERAPI_KEY, now = Date.now, clubLocation } = {}) {
  const router = Router();
  // The router is mounted behind requireAuth. This is configuration, not a
  // provider health check, and must not require a city or device coordinates.
  const configuredKey = () => key()?.trim();
  router.get("/availability", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ configured: Boolean(configuredKey()) });
  });
  let windowStart = 0;
  let calls = 0;
  const accountCalls = new Map();
  // A forecast response contains current conditions and all hours for the
  // location. Share only that provider response, never a member or event.
  const cache = new Map();
  const salt = randomBytes(32);
  const ttl = 15 * 60_000;
  async function requestWeather(q, apiKey, forecast) {
    const params = new URLSearchParams({ key: apiKey, q });
    if (forecast) params.set("days", "3");
    const method = forecast ? "forecast" : "current";
    const response = await fetchWeather("https://api.weatherapi.com/v1/" + method + ".json?" + params, {
      signal: AbortSignal.timeout(6500), redirect: "error",
    });
    if (response.status === 400) return { unknown: true };
    if (!response.ok) throw new Error("Weather unavailable");
    return { data: await response.json(), fetchedAt: Math.floor(now() / 1000) };
  }
  function getSharedForecast(id, q, apiKey, time) {
    const entry = { expires: time + ttl };
    const remove = () => { if (cache.get(id) === entry) cache.delete(id); };
    entry.promise = requestWeather(q, apiKey, true).then(result => {
      const days = result.data?.forecast?.forecastday;
      if (!Array.isArray(days) || !days.some(day => Array.isArray(day?.hour) && day.hour.length)
          || !readWeather(result.data)) remove();
      else setTimeout(remove, ttl).unref();
      return result;
    }).catch(error => { remove(); throw error; });
    cache.set(id, entry);
    return entry;
  }
  if (clubLocation) router.get("/club-location", async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    try { return res.json({ city: await clubLocation(req) }); }
    catch (error) { return next(error); }
  });
  router.post("/conditions", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const input = weatherQuery(req.body);
    if (!input) return res.status(400).json({ error: "weather_invalid_location" });
    const apiKey = configuredKey();
    if (!apiKey) return res.status(503).json({ error: "weather_unavailable" });
    const time = now();
    if (time - windowStart >= 3_600_000) {
      windowStart = time;
      calls = 0;
      accountCalls.clear();
    }
    const userId = req.user?.id;
    const accountCount = accountCalls.get(userId) ?? 0;
    const forecast = input.at != null || input.localAt != null;
    const shared = forecast || req.body.withForecast === true;
    const id = shared && createHmac("sha256", salt).update(JSON.stringify([apiKey, input.q])).digest("hex");
    let entry = shared && cache.get(id);
    if (entry?.expires <= time) entry = null;
    // The existing limits apply to calls out to WeatherAPI, including failures.
    if (!entry) {
      if (calls >= 130 || accountCount >= 20) return res.status(429).json({ error: "weather_rate_limit" });
      calls += 1;
      accountCalls.set(userId, accountCount + 1);
      if (shared) entry = getSharedForecast(id, input.q, apiKey, time);
    }
    try {
      const { data, fetchedAt, unknown } = await (entry?.promise ?? requestWeather(input.q, apiKey, false));
      if (unknown) return res.status(422).json({ error: "weather_location_unknown" });
      const result = readWeather(data, input.at, input.localAt);
      if (!result) return res.status(422).json({ error: forecast ? "weather_forecast_hour_missing" : "weather_conditions_missing" });
      return res.json({ ...result, fetchedAt });
    } catch {
      return res.status(502).json({ error: "weather_unavailable" });
    }
  });
  return router;
}
