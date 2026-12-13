import { EventError } from "./calendarEventAccess.js";

const finite = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
let budget = { day: "", credits: 0 };
const MAP_SIZE = { width: "420", height: "270", zoom: "16" };
const failure = (status, code, message) => new EventError(status, code, message);

export function geoapifyCalendarRequest({ search, latitude, longitude }, key) {
  if (typeof search === "string" && search.trim().length >= 3 && search.trim().length <= 200) {
    return "https://api.geoapify.com/v1/geocode/search?" + new URLSearchParams({ text: search.trim(), limit: "5", format: "json", apiKey: key });
  }
  if (search == null && latitude != null && longitude != null && String(latitude).trim() && String(longitude).trim()
    && finite(Number(latitude), -85, 85) && finite(Number(longitude), -180, 180)) {
    const center = "lonlat:" + Number(longitude) + "," + Number(latitude);
    return "https://maps.geoapify.com/v1/staticmap?" + new URLSearchParams({
      ...MAP_SIZE, center, format: "png", style: "osm-bright-grey", apiKey: key,
    });
  }
  return null;
}

export async function queryCalendarMap(input, { fetchResult = fetch, key = process.env.GEOAPIFY_API_KEY } = {}) {
  const url = geoapifyCalendarRequest(input, key || "");
  if (!url) throw failure(400, "invalid_map_query", "Enter an address or valid coordinates.");
  if (!key) throw failure(503, "calendar_map_unavailable", "Map service is unavailable.");
  const day = new Date().toISOString().slice(0, 10);
  if (budget.day !== day) budget = { day, credits: 0 };
  const charge = input.search == null ? 2 : 1;
  if (budget.credits + charge > 2700) throw failure(429, "calendar_map_quota", "The map allowance is temporarily exhausted.");
  budget.credits += charge;
  try {
    const response = await fetchResult(url, { redirect: "error", signal: AbortSignal.timeout(6500) });
    if (!response.ok) throw new Error("geoapify_failed");
    if (input.search == null) {
      if (response.headers.get("content-type")?.split(";")[0] !== "image/png") throw new Error("geoapify_format");
      return Buffer.from(await response.arrayBuffer());
    }
    const { results = [] } = await response.json();
    return results.filter(row => finite(row.lat, -90, 90) && finite(row.lon, -180, 180) && typeof row.formatted === "string")
      .map(row => ({ address: row.formatted, latitude: row.lat, longitude: row.lon, timezone: row.timezone?.name ?? null }));
  } catch {
    throw failure(502, "calendar_map_unavailable", "Map service is unavailable.");
  }
}
