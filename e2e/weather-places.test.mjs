import assert from "node:assert/strict";
import { test } from "node:test";
import express from "../backend/node_modules/express/index.js";
import { chromium } from "playwright";
import path from "node:path";

test("Places keeps the address, coordinates and zone editable when search or map images fail", async t => {
  const app = express();
  app.get("/places-test", (_req, res) => res.send(`<!doctype html><html><head>
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/weather-hydration.css">
    </head><body><main id="content"></main></body></html>`));
  app.use(express.static(path.resolve(import.meta.dirname, "../frontend")));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.WEATHER_TEST_CHROMIUM || undefined });
  t.after(() => browser.close());
  const club = "10000000-0000-4000-8000-000000000001";
  const address = "Example street 12";
  const result = { address, latitude: 44.77, longitude: 17.19, timezone: "Europe/Sarajevo" };
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    let response = "down";
    const saves = [];
    const base = "**/api/calendar/settings";
    await page.route("**/api/app-errors", route => route.fulfill({ json: {} }));
    await page.route(base, route => route.fulfill({ json: {
      clubId: club, locations: [], types: [], fields: [], teams: [],
    } }));
    await page.route(base + "/locations/geocode?*", route => response === "down"
      ? route.fulfill({ status: 503, json: { error: "calendar_map_unavailable" } })
      : route.fulfill({ json: { places: [result] } }));
    await page.route(base + "/locations/map?*", route => {
      if (response === "down") return route.fulfill({ status: 503, json: { error: "calendar_map_unavailable" } });
      return route.fulfill({ contentType: "image/png", body: response === "broken" ? "not an image"
        : Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") });
    });
    await page.route(base + "/locations", route => {
      const body = route.request().postDataJSON();
      saves.push(body);
      return route.fulfill({ status: 201, json: { location: { id: "20000000-0000-4000-8000-000000000002", ...body, revision: 1 } } });
    });
    await page.goto("http://127.0.0.1:" + server.address().port + "/places-test");
    await page.evaluate(async clubId => {
      const { state } = await import("/state.js");
      const { loadCalendarSettings } = await import("/calendar-settings-data.js");
      const actions = await import("/calendar-settings-actions.js");
      const { renderCalendarSettingsPanelHtml } = await import("/calendar-settings-view.js");
      state.currentUser = { id: "admin", activeWorkspace: { type: "club", scopeId: clubId },
        clubs: [{ id: clubId, name: "Test Club", role: "club_admin" }] };
      state.organization.data = { isPlatformAdmin: false, clubs: state.currentUser.clubs,
        manageableClubIds: [clubId], teams: [], users: [], athletes: [] };
      state.organization.section = "calendar";
      const root = document.querySelector("#content");
      const render = () => { root.innerHTML = renderCalendarSettingsPanelHtml(); };
      document.addEventListener("load", actions.handleCalendarMapImage, true);
      document.addEventListener("error", actions.handleCalendarMapImage, true);
      root.addEventListener("click", event => {
        const action = event.target.closest("[data-action]");
        if (action) void actions.handleCalendarSettingsAction(action, { render, event });
      });
      root.addEventListener("input", event => actions.handleCalendarSettingsInput(event.target, { render }));
      root.addEventListener("submit", event => {
        event.preventDefault();
        void actions.submitCalendarSettingsForm(event.target, { render });
      });
      await loadCalendarSettings(render);
      render();
    }, club);
    await page.locator('[data-calendar-settings-section="places"]').click();
    await page.locator('[data-action="calendar-settings-new"][data-kind="location"]').click();
    const field = id => page.locator("#cs-location-" + id);
    const find = page.getByRole("button", { name: "Find address" });
    const open = page.getByRole("button", { name: "Open map" });
    const image = page.locator("[data-cs-map-image]");
    const unavailable = page.getByText("Map unavailable.", { exact: false });
    const attribution = page.locator(".cs-address-search");
    assert.match(await attribution.innerText(), /Powered by Geoapify/);
    assert.equal(await attribution.locator("a").getAttribute("href"), "https://www.geoapify.com/");
    await field("name").fill("Manual stadium");
    await field("address").fill(address);
    await find.click();
    await page.getByText("Address search unavailable.", { exact: false }).waitFor();
    assert.equal(await field("address").inputValue(), address);
    for (const key of ["latitude", "longitude", "timezone"]) await field(key).fill(String(result[key]));
    for (response of ["down", "broken"]) {
      const received = page.waitForResponse(r => r.url().includes("/locations/map?"));
      await open.click();
      await received;
      await unavailable.waitFor();
      assert.equal(await image.count(), 0);
      assert.equal(await page.locator(".cs-map-pin").count(), 0);
      assert.equal(await page.getByText(/Click the map|with a keyboard/).count(), 0);
      for (const [key, value] of Object.entries(result)) assert.equal(await field(key).inputValue(), String(value));
    }
    response = "working";
    await find.click();
    await page.locator('[data-action="calendar-settings-map-result"]').click();
    await image.waitFor();
    assert.equal(await image.evaluate(el => el.naturalWidth), 1);
    assert.equal(await page.locator(".cs-map-pin").isVisible(), true);
    assert.equal(await unavailable.count(), 0);
    await page.getByText("Click the map", { exact: false }).waitFor();
    const credits = page.locator("[data-cs-map-ready]");
    for (const [label, url] of [["© OpenStreetMap contributors", "https://www.openstreetmap.org/copyright"],
      ["© OpenMapTiles", "https://openmaptiles.org/"]]) {
      const link = credits.getByRole("link", { name: label });
      assert.equal(await link.isVisible(), true);
      assert.equal(await link.getAttribute("href"), url);
    }
    // A new pin must fetch a different image, not reuse the previous decoded tile.
    response = "down";
    await field("latitude").fill("44.78");
    const retry = page.waitForResponse(r => r.url().includes("/locations/map?lat=44.78"));
    await open.click();
    assert.equal((await retry).status(), 503);
    await unavailable.waitFor();
    if (process.env.CALENDAR_TEST_PROOF) {
      await page.locator("[data-calendar-settings-form]").screenshot({
        path: path.join(process.env.CALENDAR_TEST_PROOF, "map-offline-" + width + ".png"),
      });
    }
    const saved = page.waitForResponse(r => r.url().endsWith("/locations") && r.request().method() === "POST");
    await page.locator("[data-calendar-settings-form] button[type=submit]").click();
    await saved;
    assert.equal(saves.length, 1);
    for (const [key, value] of Object.entries({ ...result, latitude: 44.78 })) assert.equal(saves[0][key], value);
    await page.close();
  }
});
