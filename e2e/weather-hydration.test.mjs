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
      window.testViewer = "coach-one";
      bindEventWeatherPanels(content, () => window.testViewer);
      const practice = { eventId: "12345678-1234-4234-8234-123456789012", eventKind: "training", title: "Future training",
        day: "2099-01-01", from: "2099-01-01", startTime: "18:00" };
      window.openTestEvent = (extra = {}, athlete = true, recovery = false) => {
        content.innerHTML = eventWeatherPanelHtml({ ...practice, ...extra }, { athlete, recovery });
        content.querySelector("details").open = true;
      };
      window.openAthleteHome = (ready, extra = {}) => {
        content.innerHTML = '<div id="home"></div>';
        mountWeatherHome(content.firstChild, { scope: "athlete-test", athlete: true, athleteId: "athlete-test", locationReady: ready, rows: [
          { ...practice, eventId: "22345678-1234-4234-8234-123456789012", title: "Away session",
            startTime: "19:00", timezone: "UTC", place: { address: "Away ground" } },
          { ...practice, kind: "planned", eventId: "plan-1", title: "Standalone plan", timezone: "UTC" },
          { ...practice, timezone: "UTC", ...extra },
        ] });
      };
      window.repaintHome = () => {
        content.innerHTML = '<div id="home"></div>';
        mountWeatherHome(content.firstChild, { scope: "test", viewerId: window.testViewer, rows: [{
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

  for (const width of [320, 360, 375, 390, 724, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width < 600 });
    const checkControls = async name => {
      const card = page.locator(".weather-hydration");
      const issues = await card.evaluate(panel => {
        const result = [];
        if (panel.scrollWidth > panel.clientWidth || panel.getBoundingClientRect().right > innerWidth) result.push("overflow");
        for (const el of panel.querySelectorAll("input,select,button")) {
          const style = getComputedStyle(el);
          const bounds = el.getBoundingClientRect();
          if (!bounds.height) continue;
          const [red, green, blue, alpha = 1] = style.backgroundColor.match(/[\d.]+/g).map(Number);
          if (alpha && (red !== green || green !== blue || red < 230)) {
            result.push(el.tagName + " unexpected background " + style.backgroundColor);
          }
          if (bounds.height < 44 || bounds.width < 44 || style.borderTopWidth !== "0px" ||
              (el.tagName !== "BUTTON" && parseFloat(style.fontSize) < 16)) result.push(el.outerHTML.slice(0, 90));
        }
        return result;
      });
      assert.deepEqual(issues, [], name + " " + width);
      if (process.env.WEATHER_TEST_SCREENSHOT && [320,390,724].includes(width)) {
        await card.screenshot({ path: process.env.WEATHER_TEST_SCREENSHOT.replace(/\.png$/, "-" + name + "-" + width + ".png") });
      }
    };
    const requests = [];
    let fail = false;
    let testWeather = { temperature: 20, humidity: 60, uv: 0 };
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
      return route.fulfill({ json: { ...testWeather, location: "Test City",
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
    const staffNotice = page.getByRole("button", { name: "Weather notice", exact: true });
    const closeStaff = page.getByRole("button", { name: "Close weather notice" });
    await staffNotice.scrollIntoViewIfNeeded({ timeout: 3000 });
    await closeStaff.waitFor({ timeout: 3000 });
    assert.match(await page.locator(".weather-advisory").innerText(), /inaccurate for your place or time/);
    assert.match(await page.locator(".weather-advisory").innerText(), /official weather services/);
    const original = await page.locator(".weather-hydration").boundingBox();
    await closeStaff.click();
    assert.equal(await page.locator(".weather-advisory").count(), 0);
    assert.equal((await page.locator(".weather-hydration").boundingBox()).height, original.height);
    assert.equal(await page.getByRole("link", { name: "WeatherAPI.com" }).isVisible(), true);
    await checkControls("coach");
    await staffNotice.press("Enter");
    await closeStaff.waitFor({ timeout: 3000 });
    await staffNotice.press("Escape");
    assert.equal(await staffNotice.getAttribute("aria-expanded"), "false");
    if (width === 724) {
      await page.evaluate(() => window.openTestEvent({ timezone: "UTC", place: { address: "Known venue" } }, false));
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      assert.equal(await staffNotice.getAttribute("aria-expanded"), "false");
      await page.evaluate(() => {
        window.testViewer = "coach-two";
        window.openTestEvent({ timezone: "UTC", place: { address: "Known venue" } }, false);
      });
      await closeStaff.waitFor({ timeout: 3000 });
      await closeStaff.click();
      assert.equal(await page.getByText("Log a completed session").count(), 0);
    }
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
      const device = page.getByRole("button", { name: "Use my location", exact: true });
      const confirm = page.getByRole("button", { name: "Confirm this training place" });
      await page.evaluate(() => window.openTestEvent());
      await device.click();
      await confirm.click();
      await page.getByText("Training place confirmed for you.").waitFor();
      await page.getByText(/Forecast hour.*Asia\/Jakarta/).waitFor();
      assert.deepEqual(requests.at(-1), { latitude: 44.81, longitude: 20.45, localAt: "2099-01-01 18:00" });
      assert.deepEqual(confirmations[0], { latitude: 44.81, longitude: 20.45, timezone: "Asia/Jakarta", eventRevision: 7 });
      assert.equal(await device.count(), 0);
      const beforeKnown = checks.length;
      await page.evaluate(() => window.openTestEvent({ timezone: "UTC", place: { address: "Known venue" } }));
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      assert.deepEqual(requests.at(-1), { city: "Known venue", at });
      assert.equal(checks.length, beforeKnown);
      assert.equal(await device.count(), 0);

      forbidden = true;
      await page.evaluate(() => window.openTestEvent({ timezone: "UTC" }));
      await page.getByText("Could not check the training location.").waitFor();
      assert.equal(await device.count(), 0);
      forbidden = false;
      await page.evaluate(() => {
        window.openAthleteHome(true, { place: { address: "Home venue" } });
      });
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      assert.deepEqual(requests.at(-1), { city: "Home venue", at });
      assert.equal(await device.count(), 0);
    }
    {
      const device = page.getByRole("button", { name: "Use my location", exact: true });
      await page.evaluate(async () => {
        const { mountWeatherHome } = await import("/weather-home.js");
        const content = document.querySelector("#content");
        content.innerHTML = '<div id="home"></div>';
        mountWeatherHome(content.firstChild, { scope: "athlete-empty", athleteId: "athlete-empty",
          athlete: true, locationReady: true, rows: [] });
        window.allowTestLocation = false;
      });
      await device.waitFor();
      await page.getByText("Estimate water for training", { exact: true }).click();
      await page.locator(".weather-session-options select").selectOption("high");
      await page.getByText("Log a completed session", { exact: true }).click();
      await checkControls("measurement");
      await page.getByText("Log a completed session", { exact: true }).click();
      await page.locator(".weather-session-options select").selectOption("medium");
      await page.getByText("Estimate water for training", { exact: true }).click();
      assert.equal(await page.getByLabel("City or training location").count(), 0);
      assert.equal(await page.locator(".weather-session-options").getByLabel("Duration (minutes)").isVisible(), false);
      assert.equal(await page.getByText("Log a completed session", { exact: true }).count(), 0);
      await page.getByText("Estimate water for training", { exact: true }).click();
      await page.getByRole("button", { name: "Calculate" }).click();
      await page.getByText("Water to bring · about 550 mL", { exact: true }).waitFor();
      assert.equal(await page.getByText("Based on duration and intensity only.").isVisible(), true);
      await page.getByText("Estimate water for training", { exact: true }).click();
      const beforeLocation = requests.length;
      await device.click();
      await page.getByText("Device location is unavailable.", { exact: false }).waitFor();
      assert.equal(requests.length, beforeLocation);
      await page.evaluate(() => { window.allowTestLocation = true; });
      await device.click();
      await page.getByText("Current conditions · Test City").waitFor();
      assert.deepEqual(requests.at(-1), { latitude: 44.81, longitude: 20.45 });
      await page.getByText("UV 0", { exact: true }).waitFor();
      const card = page.locator(".weather-hydration-athlete");
      const source = card.locator(".weather-source");
      const toggle = source.getByRole("button", { name: "Weather notice", exact: true });
      const notice = card.locator(".weather-notice");
      const closeNotice = notice.getByRole("button", { name: "Close weather notice" });
      await closeNotice.waitFor({ timeout: 3000 });
      assert.equal(await source.getByRole("link", { name: "WeatherAPI.com" }).isVisible(), true);
      assert.equal(await source.evaluate(row => row.offsetHeight === row.firstElementChild.offsetHeight), true);
      assert.equal(await toggle.evaluate(el => el.offsetWidth >= 44 && el.offsetHeight >= 44), true);
      assert.equal(await notice.evaluate(el => {
        const r = el.getBoundingClientRect();
        const card = el.closest(".weather-hydration").getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight
          && (r.top >= card.bottom || r.bottom <= card.top);
      }), true);
      if (process.env.WEATHER_TEST_SCREENSHOT && (width === 360 || width === 1280)) {
        const clip = await notice.boundingBox();
        await page.screenshot({
          path: process.env.WEATHER_TEST_SCREENSHOT.replace(/\.png$/, "-notice-" + width + ".png"),
          clip: { x: 0, y: 0, width, height: Math.ceil(clip.y + clip.height + 16) },
        });
      }
      const originalHeight = (await card.boundingBox()).height;
      const waterTop = (await card.locator(".hydration-note").boundingBox()).y;
      if (width < 600) await closeNotice.tap(); else await closeNotice.click();
      assert.equal(await notice.isVisible(), false);
      assert.equal((await card.boundingBox()).height, originalHeight);
      assert.equal((await card.locator(".hydration-note").boundingBox()).y, waterTop);
      if (width < 600) await toggle.tap(); else await toggle.press("Enter");
      await closeNotice.waitFor({ timeout: 3000 });
      await toggle.press("Escape");
      assert.equal(await notice.isVisible(), false);
      assert.equal(await toggle.evaluate(el => document.activeElement === el), true);
      assert.equal(await page.getByRole("button", { name: "Confirm this training place" }).count(), 0);
      await page.getByText("Estimate water for training", { exact: true }).click();
      const sessionOptions = page.locator(".weather-session-options");
      await sessionOptions.getByLabel("Duration (minutes)").fill("45");
      await page.getByRole("button", { name: "Calculate" }).click();
      await page.getByText("Water to bring · about 413 mL", { exact: true }).waitFor();
      await sessionOptions.getByLabel("Duration (minutes)").fill("60");
      await page.getByText("Water to bring · about 550 mL", { exact: true }).waitFor();
      assert.equal(await page.getByText(/consider bringing an electrolyte drink/i).count(), 0);
      assert.equal(await page.getByText("Log a completed session", { exact: true }).count(), 0);
      await sessionOptions.locator("select").selectOption("high");
      const noteParagraphs = await page.locator(".hydration-note p:visible").allTextContents();
      const electrolytes = noteParagraphs.findIndex(text => text.includes("Consider bringing an electrolyte drink"));
      const measurement = noteParagraphs.findIndex(text => text.includes("For a more precise estimate"));
      assert.ok(electrolytes >= 0 && electrolytes < measurement);
      assert.equal(await page.getByLabel("Before (kg)").isVisible(), false);
      await page.getByText("Estimate water for training", { exact: true }).click();
      await page.getByText("Log a completed session", { exact: true }).click();
      await page.getByLabel("Before (kg)").fill("75");
      await page.getByLabel("After (kg)").fill("74.5");
      await page.getByLabel("Drank (L)").fill("0.2");
      await page.locator(".hydration-measurement select").selectOption("medium");
      await page.getByRole("button", { name: "Save measurement" }).click();
      await page.getByText("Estimated sweat loss · 700 mL (700 mL/h)", { exact: true }).waitFor();
      await page.getByText("Body mass change · 0.7% lower", { exact: true }).waitFor();
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("optimove:hydration:athlete-empty")));
      assert.equal(saved[0].rate, 700);
      assert.equal(Object.hasOwn(saved[0], "before"), false);
      await page.getByText("Log a completed session", { exact: true }).click();
      await page.getByText("Estimate water for training", { exact: true }).click();
      await sessionOptions.locator("select").selectOption("medium");
      await page.getByText("Estimated sweat loss · 700 mL", { exact: true }).waitFor();
      if (process.env.WEATHER_TEST_SCREENSHOT && width === 360) {
        await page.getByText("Estimate water for training", { exact: true }).click();
        await page.locator(".weather-hydration-athlete").screenshot({ path: process.env.WEATHER_TEST_SCREENSHOT });
      }
      await page.evaluate(() => window.openAthleteHome(true, { place: { address: "Home venue" } }));
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      await closeNotice.waitFor({ timeout: 3000 }); // Another athlete has a separate preference.
      await closeNotice.click();
      await page.reload();
      await page.evaluate(() => window.openAthleteHome(true, { place: { address: "Home venue" } }));
      await page.getByText("Forecast · Test City", { exact: true }).waitFor();
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      assert.equal(await notice.count(), 0);
      if (width === 320) {
        await page.setViewportSize({ width, height: 480 });
        const heightBefore = (await card.boundingBox()).height;
        await toggle.tap();
        await closeNotice.waitFor({ timeout: 3000 });
        assert.equal((await card.boundingBox()).height, heightBefore);
        const box = await closeNotice.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 480);
        await closeNotice.tap();
        assert.equal(await notice.count(), 0);
      }
    }
    if (width === 360) {
      for (const temperature of [27, 34]) {
        testWeather = { temperature, humidity: 93, uv: 8 };
        await page.evaluate(() => window.openTestEvent({ timezone: "UTC", place: { address: "Warm venue" } }));
        await page.getByText(temperature + " °C", { exact: true }).waitFor();
        await page.getByText("Estimate water for training", { exact: true }).click();
        await page.getByRole("button", { name: "Calculate" }).click();
        await page.getByText("Measure sweat loss for a closer estimate", { exact: true }).waitFor();
        assert.equal(await page.getByText(/Water to bring/).count(), 0);
        await page.getByText("Log a completed session", { exact: true }).click();
        assert.equal(await page.getByLabel("Before (kg)").isVisible(), true);
      }
    }
    await page.evaluate(() => window.openTestEvent({}, true, true));
    await page.getByText("Log a completed session", { exact: true }).click();
    await checkControls("recovery");
    assert.equal(await page.locator(".hydration-measurement").evaluate(el => getComputedStyle(el).display), "grid");
    await page.getByLabel("Intensity").selectOption("high");
    assert.equal(await page.getByLabel("Intensity").inputValue(), "high");
    await page.close();
  }
});
