import assert from "node:assert/strict";
import { test } from "node:test";
import express from "../backend/node_modules/express/index.js";
import { chromium } from "playwright";
import path from "node:path";

test("weather and hydration through the Home bridge on desktop and mobile", async t => {
  const app = express();
  app.get("/weather-preview", (_req, res) => res.send(`<!doctype html><html><head>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/weather-hydration.css">
    </head><body><main id="content"><div id="home"></div></main><script type="module">
      import { mountWeatherHome, observeWeatherHome } from "/weather-home.js";
      import { bindEventWeatherPanels, eventWeatherPanelHtml } from "/event-weather-panel.js";
      import { weatherActivityRows } from "/athlete-home-events-data.js";
      const content = document.querySelector("#content");
      observeWeatherHome(content);
      bindEventWeatherPanels(content);
      const practice = { eventId: "12345678-1234-4234-8234-123456789012", eventKind: "training", title: "Future training",
        day: "2099-01-01", from: "2099-01-01", startTime: "18:00" };
      window.openTestEvent = (extra = {}) => {
        content.innerHTML = eventWeatherPanelHtml({ ...practice, ...extra }, { athlete: true });
        content.querySelector("details").open = true;
      };
      window.openAthleteHome = (ready, extra = {}) => {
        content.innerHTML = '<div id="home"></div>';
        mountWeatherHome(content.firstChild, { scope: "athlete-test", athlete: true, locationReady: ready, rows: [
          { ...practice, eventId: "22345678-1234-4234-8234-123456789012", title: "Away session",
            startTime: "19:00", timezone: "UTC", place: { address: "Away ground" } },
          { ...practice, kind: "planned", eventId: "plan-1", title: "Standalone plan", timezone: "UTC" },
          { ...practice, timezone: "UTC", ...extra },
        ] });
      };
      window.repaintHome = () => {
        content.innerHTML = '<div id="home"></div>';
        mountWeatherHome(content.firstChild, { scope: "test", rows: [{
          eventId: "event", title: "Evening practice", day: "2099-01-01", from: "2099-01-01",
          startTime: "18:00", timezone: "UTC", place: { address: "Practice venue" },
        }, ...weatherActivityRows({ days: [{ date: "2099-01-01", items: [
          { kind: "planned", key: "planned", title: "Club training", startTime: "20:30" },
        ] }] })] });
      };
      window.repaintHome();
    </script></body></html>`));
  app.use(express.static(path.resolve(import.meta.dirname, "../frontend")));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.WEATHER_TEST_CHROMIUM || undefined,
    args: ["--no-sandbox"],
  });
  t.after(() => browser.close());

  for (const width of [360, 375, 390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const requests = [];
    let fail = false;
    let zoneGate;
    await page.addInitScript(() => {
      window.positionCalls = 0;
      window.permissionReads = 0;
      Object.defineProperty(navigator, "permissions", { value: {
        async query() { window.permissionReads++; return { state: window.permissionMode || "prompt" }; },
      } });
      Object.defineProperty(navigator, "geolocation", { value: {
        getCurrentPosition(success, denied) {
          window.positionCalls++;
          if (window.blockPosition) throw new DOMException("Blocked", "SecurityError");
          if (window.delayTestLocation) { window.resolveLocation = success; return; }
          if (window.allowTestLocation) success({ coords: { latitude: 44.81456, longitude: 20.45456 } });
          else denied({ code: 1 });
        },
      } });
    });
    let configured = true;
    let availabilityGate;
    await page.route("**/api/weather/availability", async route => {
      if (availabilityGate) await availabilityGate;
      if (configured === null) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({ json: { configured } });
    });
    await page.route("**/api/weather/club-location", route => route.fulfill({ json: { city: "Club City" } }));
    await page.route("**/api/app-errors", route => route.fulfill({ json: {} }));
    await page.route("**/api/weather/conditions", async route => {
      const body = route.request().postDataJSON();
      requests.push(body);
      if (zoneGate) await zoneGate;
      await new Promise(resolve => setTimeout(resolve, 250));
      if (fail) return route.fulfill({ status: 502, json: { error: "weather_unavailable" } });
      return route.fulfill({ json: { temperature: 20, humidity: 60, uv: 0, location: "Test City",
        updatedAt: 3600, validAt: 7200, timezone: "Asia/Jakarta", forecast: Boolean(body.at || body.localAt) } });
    });
    await page.goto("http://127.0.0.1:" + server.address().port + "/weather-preview");
    await page.getByRole("heading", { name: "Weather and hydration" }).waitFor();
    assert.equal(requests.length, 0);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.getByRole("button", { name: "Use device location" }).click();
    await page.getByText("Device location is unavailable.", { exact: false }).waitFor();
    assert.equal(requests.length, 0);
    await page.getByLabel("Temperature (°C)").fill("20");
    await page.getByLabel("Humidity (%)").fill("60");
    await page.getByText("Approximate hydration estimate · 550 mL", { exact: true }).waitFor();
    await page.evaluate(() => window.repaintHome());
    assert.equal(await page.getByLabel("Temperature (°C)").inputValue(), "20");
    const dimensions = await page.locator(".weather-hydration").evaluate(panel => ({
      fits: panel.getBoundingClientRect().right <= innerWidth && panel.scrollWidth <= panel.clientWidth,
      controls: [...panel.querySelectorAll("input,select,button")].every(control => control.getBoundingClientRect().height >= 44),
    }));
    assert.deepEqual(dimensions, { fits: true, controls: true });

    await page.getByLabel("City or training location").fill("Test City");
    await page.getByRole("button", { name: "Check weather" }).click();
    await page.getByText("Loading weather…", { exact: true }).waitFor();
    await page.getByText("Current conditions · Test City").waitFor();
    assert.deepEqual(requests.at(-1), { city: "Test City" });
    await page.getByText("UV 0", { exact: false }).waitFor();
    if (process.env.WEATHER_TEST_SCREENSHOT && width === 390) {
      await page.locator(".weather-hydration").screenshot({ path: process.env.WEATHER_TEST_SCREENSHOT });
    }
    await page.getByLabel("Planned activity").selectOption("event");
    await page.getByRole("button", { name: "Check forecast" }).click();
    await page.getByText("Forecast · Test City", { exact: true }).waitFor();
    assert.equal(requests.at(-1).city, "Practice venue");
    assert.ok(requests.at(-1).at);
    await page.getByLabel("Planned activity").selectOption("planned");
    await page.getByRole("button", { name: "Check forecast" }).click();
    await page.getByText("Loading weather…", { exact: true }).waitFor();
    await page.getByText("Forecast · Test City", { exact: true }).waitFor();
    assert.deepEqual(requests.at(-1), { city: "Club City", localAt: "2099-01-01 20:30" });
    fail = true;
    await page.getByRole("button", { name: "Use club location" }).click();
    await page.getByText("Could not load weather.", { exact: false }).waitFor();
    assert.equal(requests.at(-1).city, "Club City");
    assert.equal(await page.getByLabel("Temperature (°C)").inputValue(), "20");
    assert.equal(await page.getByLabel("Humidity (%)").inputValue(), "60");
    fail = false;
    await page.evaluate(() => { window.allowTestLocation = true; });
    await page.getByRole("button", { name: "Use device location" }).click();
    await page.getByText("Current conditions · Test City").waitFor();
    assert.deepEqual(requests.at(-1), { latitude: 44.81, longitude: 20.45 });
    assert.equal(await page.locator(".weather-advisory").isVisible(), true);
    assert.match(await page.locator(".weather-advisory").innerText(), /Never rely on these estimates alone for safety/);
    assert.match(await page.locator(".weather-advisory").innerText(), /official weather services/);
    if (width === 360) {
      const count = requests.length;
      await page.evaluate(() => { window.delayTestLocation = true; });
      await page.getByRole("button", { name: "Use device location" }).click();
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        window.resolveLocation({ coords: { latitude: 44.81456, longitude: 20.45456 } });
        delete document.hidden;
        window.delayTestLocation = false;
      });
      await page.getByText("Location was paused.", { exact: false }).waitFor();
      assert.equal(requests.length, count);
      const key = "12345678-1234-4234-8234-123456789012";
      const at = Date.parse("2099-01-01T18:00:00Z") / 1000;
      let place = null;
      let forbidden = false;
      let waitForPlace = null;
      const confirmations = [], checks = [], confirmationUrls = [];
      let revision = 7;
      await page.route("**/my-weather-place", async route => {
        if (route.request().method() === "PUT") {
          const body = route.request().postDataJSON();
          confirmations.push(body);
          confirmationUrls.push(route.request().url());
          return route.fulfill({ json: { place: body } });
        }
        checks.push(route.request().url());
        const snapshot = { id: key, revision, day: "2099-01-01", startTime: "18:00", place };
        if (waitForPlace) await waitForPlace;
        if (forbidden) return route.fulfill({ status: 403, json: { error: "forbidden" } });
        return route.fulfill({ json: { event: snapshot } });
      });
      await page.evaluate(() => window.openTestEvent());
      await page.getByLabel("City or training location").fill("Manual location");
      await page.getByRole("button", { name: "Check weather" }).click();
      await page.getByText(/Forecast hour.*Asia\/Jakarta/).waitFor();
      assert.deepEqual(requests.at(-1), { city: "Manual location", localAt: "2099-01-01 18:00" });
      await page.getByRole("button", { name: "Use device location" }).click();
      await page.getByRole("button", { name: "Confirm this training place" }).click();
      await page.getByText("Training place confirmed for you.").waitFor();
      await page.getByText(/Forecast hour.*Asia\/Jakarta/).waitFor();
      assert.deepEqual(requests.at(-1), { latitude: 44.81, longitude: 20.45, localAt: "2099-01-01 18:00" });
      assert.deepEqual(confirmations[0], { latitude: 44.81, longitude: 20.45, timezone: "Asia/Jakarta", eventRevision: 7 });

      const device = page.getByRole("button", { name: "Use device location" });
      const confirm = page.getByRole("button", { name: "Confirm this training place" });
      const positions = () => page.evaluate(() => window.positionCalls);
      const delayedLocation = async () => {
        await page.evaluate(() => { window.resolveLocation = null; window.delayTestLocation = true; });
        await device.click();
        await page.waitForFunction(() => !!window.resolveLocation);
      };
      const finishLocation = () => page.evaluate(() => {
        window.resolveLocation({ coords: { latitude: 44.81456, longitude: 20.45456 } });
        window.delayTestLocation = false;
        window.resolveLocation = null;
      });
      const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

      // A stale callback must never submit coordinates after a city edit, close, or background transition.
      await page.evaluate(() => window.openTestEvent({ timezone: "UTC" }));
      await delayedLocation();
      const beforeStale = requests.length;
      await page.getByLabel("City or training location").fill("New city");
      await finishLocation();
      await settled();
      assert.equal(requests.length, beforeStale);
      assert.equal(await confirm.count(), 0);
      await delayedLocation();
      await page.evaluate(() => { document.querySelector("details").open = false; });
      await finishLocation();
      await page.locator("[data-event-weather-mount] .weather-hydration").waitFor({ state: "detached" });
      assert.equal(requests.length, beforeStale);
      await page.evaluate(() => window.openTestEvent({ timezone: "UTC" }));
      await delayedLocation();
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await finishLocation();
      await page.getByText("Location was paused.", { exact: false }).waitFor();
      assert.equal(requests.length, beforeStale);

      // A current-condition request cannot confirm before the provider actually returns a zone.
      let allowZone;
      zoneGate = new Promise(resolve => { allowZone = resolve; });
      const gpsRequest = page.waitForRequest(req => req.url().endsWith("/api/weather/conditions"));
      await device.click();
      await gpsRequest;
      assert.equal(await confirm.count(), 0);
      allowZone();
      zoneGate = null;
      await page.getByText("18:00 (UTC)", { exact: false }).waitFor();
      await confirm.click();
      await page.getByText("Training place confirmed for you.").waitFor();
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      assert.deepEqual(requests.at(-1), { latitude: 44.81, longitude: 20.45, at });
      assert.deepEqual(confirmations.at(-1), { latitude: 44.81, longitude: 20.45, timezone: "Asia/Jakarta", eventRevision: 7 });
      assert.equal(await device.isDisabled(), true);

      const beforeChecks = await positions();
      await page.evaluate(() => { window.permissionMode = "granted"; window.openAthleteHome(false); });
      await page.getByRole("heading", { name: "Weather and hydration" }).waitFor();
      assert.equal(await device.isDisabled(), true);
      const permissions = await page.evaluate(() => window.permissionReads);
      let release;
      waitForPlace = new Promise(resolve => { release = resolve; });
      place = { latitude: 41.2, longitude: 14.6 };
      const check = page.waitForRequest(req => req.url().endsWith("/my-weather-place"));
      await page.evaluate(() => window.openAthleteHome(true));
      assert.ok((await check).url().endsWith("/" + key + "/my-weather-place"));
      assert.equal(await device.isDisabled(), true);
      assert.equal(await positions(), beforeChecks);
      release();
      waitForPlace = null;
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      assert.deepEqual(requests.at(-1), { latitude: 41.2, longitude: 14.6, at });
      assert.equal(await positions(), beforeChecks);
      assert.equal(await page.evaluate(() => window.permissionReads), permissions);

      const beforeKnown = checks.length;
      await page.evaluate(() => window.openTestEvent({ timezone: "UTC", place: { address: "Known venue" } }));
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      assert.deepEqual(requests.at(-1), { city: "Known venue", at });
      assert.equal(checks.length, beforeKnown);
      assert.equal(await positions(), beforeChecks);

      // Neither an authorization failure nor a blocked browser method should break manual entry.
      forbidden = true;
      await page.evaluate(() => window.openTestEvent({ timezone: "UTC" }));
      await page.getByText("Could not check the training place.", { exact: false }).waitFor();
      assert.equal(await device.isDisabled(), true);
      assert.equal(await positions(), beforeChecks);
      await page.getByLabel("Temperature (°C)").fill("20");
      await page.getByLabel("Humidity (%)").fill("60");
      await page.getByText("Approximate hydration estimate · 550 mL", { exact: true }).waitFor();
      forbidden = false;
      place = null;
      await page.evaluate(() => { window.blockPosition = true; window.openTestEvent({ timezone: "UTC" }); });
      await page.getByText("Device location is unavailable.", { exact: false }).waitFor();
      assert.equal(await positions(), beforeChecks + 1);
      await page.getByLabel("Temperature (°C)").fill("21");
      await page.getByLabel("Humidity (%)").fill("52");
      await page.getByText("Approximate hydration estimate", { exact: false }).waitFor();

      // Home: a personal proposal for A must not survive selection of B with a known venue.
      const choice = page.getByLabel("Planned activity");
      const away = "22345678-1234-4234-8234-123456789012";
      const beforePuts = confirmations.length;
      const beforeReads = checks.length;
      const begin = await positions();
      revision = 8;
      await page.evaluate(() => { window.blockPosition = false; window.openAthleteHome(true); });
      await confirm.waitFor();
      assert.equal(await choice.inputValue(), key);
      assert.equal(await positions(), begin + 1);
      const selectAway = async () => {
        await choice.selectOption(away);
        await page.getByText("Forecast · Test City", { exact: true }).waitFor();
        assert.equal(await choice.inputValue(), away);
        assert.equal(await device.isDisabled(), true);
        assert.equal(await confirm.count(), 0);
        assert.deepEqual(requests.at(-1), { city: "Away ground", at: at + 3600 });
        assert.equal(confirmations.length, beforePuts);
      };
      await selectAway();
      assert.equal(await positions(), begin + 1);
      assert.equal(checks.length, beforeReads + 1);
      await page.getByLabel("City or training location").fill("Away city");
      await page.getByRole("button", { name: "Check weather" }).click();
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      assert.deepEqual(requests.at(-1), { city: "Away city", at: at + 3600 });

      // While A is waiting for its second place check, switch back to B.
      let releaseOld;
      waitForPlace = new Promise(resolve => { releaseOld = resolve; });
      const oldRead = page.waitForRequest(req => req.url().endsWith("/" + key + "/my-weather-place"));
      await choice.selectOption(key);
      await oldRead;
      assert.equal(await device.isDisabled(), true);
      assert.equal(await confirm.count(), 0);
      await selectAway();
      waitForPlace = null;
      releaseOld();
      await settled();
      assert.equal(await positions(), begin + 1);
      assert.equal(await confirm.count(), 0);
      assert.equal(await device.isDisabled(), true);

      // A fresh check, then a delayed GPS result for A after selecting a row with no calendar id.
      await page.evaluate(() => { window.delayTestLocation = true; window.resolveLocation = null; });
      await choice.selectOption("");
      await page.waitForFunction(() => !!window.resolveLocation);
      assert.equal(await choice.inputValue(), key);
      assert.equal(checks.length, beforeReads + 3);
      const beforeLate = requests.length;
      await choice.selectOption("plan-1");
      await finishLocation();
      await settled();
      assert.equal(await choice.inputValue(), "plan-1");
      assert.equal(await device.isDisabled(), true);
      assert.equal(await confirm.count(), 0);
      assert.equal(requests.length, beforeLate);
      assert.equal(checks.length, beforeReads + 3);
      assert.equal(confirmations.length, beforePuts);

      // Only a new GET and a fresh explicit confirmation can write the current revision of A.
      revision = 9;
      await choice.selectOption(key);
      await confirm.waitFor();
      assert.equal(checks.length, beforeReads + 4);
      assert.ok(checks.slice(beforeReads).every(url => url.endsWith("/" + key + "/my-weather-place")));
      assert.equal(await positions(), begin + 3);
      await confirm.click();
      await page.getByText("Training place confirmed for you.").waitFor();
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      assert.equal(confirmations.length, beforePuts + 1);
      assert.ok(confirmationUrls.at(-1).endsWith("/" + key + "/my-weather-place"));
      assert.equal(confirmations.at(-1).eventRevision, 9);
      assert.deepEqual(requests.at(-1), { latitude: 44.81, longitude: 20.45, at });
    }
    // An existing grant must not trigger even a permission query if the server
    // cannot use weather. Manual entry also works while the check is pending.
    if (width === 360 || width === 1280) {
      const counters = () => page.evaluate(() => [window.permissionReads, window.positionCalls]);
      const start = await counters();
      const calls = requests.length;
      const offline = page.getByText("Live weather is unavailable.", { exact: false });
      const retry = page.getByRole("button", { name: "Retry weather" });
      const device = page.getByRole("button", { name: "Use device location" });
      const disclosure = page.locator(".weather-hydration-note");
      let placeCalls = 0;
      page.on("request", req => { if (req.url().endsWith("/my-weather-place")) placeCalls++; });
      configured = false;
      await page.evaluate(() => {
        window.permissionMode = "granted";
        window.allowTestLocation = true;
        window.openTestEvent({ timezone: "UTC" });
      });
      await offline.waitFor();
      assert.equal(await device.count(), 0);
      assert.equal(await disclosure.count(), 0);
      assert.equal(await page.locator(".weather-advisory").count(), 0);
      await page.getByLabel("Temperature (°C)").fill("20");
      await page.getByLabel("Humidity (%)").fill("60");
      await page.getByText(/Approximate hydration estimate/).waitFor();
      configured = null;
      await page.evaluate(() => window.openAthleteHome(true));
      await page.getByRole("heading", { name: "Weather and hydration" }).waitFor();
      await offline.waitFor();
      assert.deepEqual(await counters(), start);
      assert.equal(requests.length, calls);
      assert.equal(placeCalls, 0);
      let release;
      availabilityGate = new Promise(resolve => { release = resolve; });
      const checking = page.waitForRequest(req => req.url().endsWith("/weather/availability"));
      await retry.click();
      await checking;
      await page.getByRole("button", { name: "Enter conditions" }).click();
      await page.getByLabel("Temperature (°C)").fill("23");
      await page.getByLabel("Humidity (%)").fill("65");
      assert.deepEqual(await counters(), start);
      configured = true;
      release();
      availabilityGate = null;
      await disclosure.waitFor();
      assert.equal(await page.getByLabel("Temperature (°C)").inputValue(), "23");
      assert.equal(await page.getByLabel("Humidity (%)").inputValue(), "65");
      await page.getByLabel("City or training location").fill("Test City");
      await page.getByRole("button", { name: "Check weather" }).click();
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      assert.equal(await page.locator(".weather-advisory").isVisible(), true);
      assert.match(await disclosure.innerText(), /When OptiMove requests weather/);
      assert.equal(requests.length, calls + 1);
      assert.equal(requests.at(-1).city, "Test City");
      assert.deepEqual(await counters(), start);
    }
    await page.close();
  }
});
