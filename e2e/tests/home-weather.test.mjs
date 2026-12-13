import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { launch } from "../lib/browser.mjs";

test("Home weather follows the account, device permission, team venue and club on re-entry", async t => {
  const world = await startWorld();
  let db;
  t.after(async () => { try { await db?.end(); } finally { await world.stop(); } });
  const browser = await launch();
  t.after(() => browser.close());
  db = new pg.Client({ connectionString: world.databaseUrl });
  await db.connect();
  const account = role => world.accounts.find(a => a.role === role);
  const independent = account("other_club_admin");
  await db.query("insert into public.user_global_roles(user_id, role, is_active) values ($1,'independent_coach',true)", [independent.id]);
  await db.query("update public.user_workspace_preferences set workspace_type='private_coach',scope_id=null where user_id=$1", [independent.id]);
  await db.query("select calendar.seed_club_event_types($1)", [world.ids.clubA]);
  await db.query("update public.clubs set city=null where id=$1", [world.ids.clubA]);
  const contexts = [];
  for (const role of ["club_admin", "other_club_admin", "athlete"]) {
    const user = account(role);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, timezoneId: "UTC" });
    await ctx.addCookies([{ name: "optimove_session", value: user.sessionToken, url: world.baseUrl }]);
    const page = await ctx.newPage();
    const errors = [], requests = [];
    const url = world.baseUrl + (role === "athlete" ? "/athlete" : "/");
    const button = page.locator(".home-weather-now");
    const dialog = page.locator(".home-weather-dialog");
    const shot = name => process.env.E2E_SHOT_DIR && page.screenshot({ path: process.env.E2E_SHOT_DIR + "/" + role + "-" + name + ".png" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", err => errors.push(err.message));
    await page.route("**/*", rt => rt.request().url().startsWith(world.baseUrl) ? rt.continue() : rt.abort());
    await page.addInitScript(() => {
      window.reads = 0;
      Object.defineProperty(navigator, "permissions", { value: { query: async () => ({ state: sessionStorage.getItem("permission") || "granted" }) } });
      Object.defineProperty(navigator, "geolocation", { value: { getCurrentPosition(ok) {
        window.reads++;
        ok({ coords: { latitude: Number(sessionStorage.getItem("lat") || 44.7746), longitude: 17.19 } });
      } } });
    });
    await page.route("**/api/weather/availability", rt => rt.fulfill({ json: { configured: true } }));
    await page.route("**/api/weather/conditions", rt => {
      const body = rt.request().postDataJSON();
      requests.push(body);
      const forecast = Boolean(body.at || body.localAt);
      return rt.fulfill({ json: { temperature: forecast ? 6 : 8, humidity: 71, uv: 0, forecast, validAt: body.at,
        updatedAt: 3600, fetchedAt: 3600, timezone: "UTC", location: body.city || (body.latitude === 44.77 ? "Laktaši" : "Gradiška") } });
    });
    const has = async text => button.getByText(text, { exact: false }).first().waitFor();
    const reads = () => page.evaluate(() => window.reads);
    const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, role);
    try {
      await page.goto(url);
      await has("Choose location");
      assert.equal(await reads(), 0);
      await button.tap();
      await dialog.getByText("Use device location", { exact: false }).first().tap();
      await has("Laktaši");
      await dialog.getByRole("button", { name: "Close weather", exact: true }).tap();
      assert.equal(await reads(), 1);
      await page.evaluate(() => sessionStorage.setItem("lat", "45.14"));
      await page.reload();
      await has("Gradiška");
      assert.equal(await reads(), 1);
      assert.equal(requests.at(-1).latitude, 45.14);
      await shot("remembered");
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { value: true, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
        sessionStorage.setItem("lat", "44.77");
      });
      assert.equal(await reads(), 1);
      await page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await has("Laktaši");
      assert.equal(await reads(), 2);
      await page.evaluate(() => sessionStorage.setItem("lat", "45.14"));
      await page.evaluate(() => sessionStorage.setItem("permission", "denied"));
      await page.reload();
      await has("Check location");
      assert.equal(await reads(), 0);
      await page.evaluate(() => sessionStorage.removeItem("permission"));
      await page.goto("about:blank");
      await page.goto(url);
      await has("Gradiška");
      assert.equal(await reads(), 1);
      assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("optimove:weather-source:")).map(k => localStorage[k])), ["device"]);
      if (role === "club_admin") {
        const switchLogin = async next => ctx.addCookies([{ name: "optimove_session", value: account(next).sessionToken, url: world.baseUrl }]);
        const count = requests.length;
        await switchLogin("other_club_admin");
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await has("Reload Home");
        assert.equal(await reads(), 1);
        assert.equal(requests.length, count);
        await switchLogin(role);
        await page.reload();
        await has("Gradiška");
        await button.tap();
        await dialog.getByRole("button", { name: "Change location" }).tap();
        await dialog.getByLabel("City for this visit").fill("Trebinje");
        await dialog.getByRole("button", { name: "Use city", exact: true }).tap();
        await has("Trebinje");
        await dialog.getByRole("button", { name: "Close weather", exact: true }).tap();
        const segments = page.locator(".home-calendar-segments");
        await segments.getByText("Training plan", { exact: true }).click();
        await page.getByText("No sessions for this day.", { exact: true }).waitFor();
        await has("Trebinje");
        await segments.getByText("Players", { exact: true }).click();
        await page.getByText("No players have a training plan for this day.", { exact: true }).waitFor();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        await has("Trebinje");
        assert.equal(await reads(), 1);
        await page.reload();
        await has("Gradiška");
        await page.evaluate(() => {
          navigator.geolocation.getCurrentPosition = callback => {
            window.reads++;
            window.finishGps = () => callback({ coords: { latitude: 41, longitude: 17 } });
          };
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await page.waitForFunction(() => typeof window.finishGps === "function");
        const beforeGps = requests.length;
        await switchLogin("other_club_admin");
        await page.evaluate(() => window.finishGps());
        await has("Check location");
        assert.equal(requests.length, beforeGps);
        await switchLogin(role);
      }
      if (role === "other_club_admin") {
        await page.getByRole("heading", { name: "Private coaching", exact: true }).first().waitFor();
        await button.tap();
        await dialog.getByRole("button", { name: "Change location" }).tap();
        await dialog.getByLabel("City for this visit").fill("Trebinje");
        await dialog.getByRole("button", { name: "Use city", exact: true }).tap();
        await has("Trebinje");
        await dialog.getByRole("button", { name: "Close weather", exact: true }).tap();
        const resumed = page.waitForRequest(req => req.url().includes("/api/weather/conditions") && req.postDataJSON()?.city === "Trebinje");
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await resumed;
        await has("Trebinje");
        assert.equal(await reads(), 1);
        await button.tap();
        await dialog.getByRole("button", { name: "Change location" }).tap();
        await dialog.getByRole("button", { name: "Forget" }).tap();
        await page.reload();
        await has("Choose location");
        assert.equal(await reads(), 0);
      }
      for (const width of [320, 390, 1366]) {
        await page.setViewportSize({ width, height: 860 });
        await fits();
        await shot("device-" + width);
      }
      contexts.push({ role, page, button, dialog, reads, has, requests, errors, shot, fits });
      assert.deepEqual(errors, []);
      console.log(role, "device, permission, reload, return passed");
    } catch (error) {
      await shot("failed");
      console.log(role, errors, requests, (await page.locator("body").innerText()).slice(0, 460));
      throw error;
    }
  }
  await db.query("update public.clubs set city='Banja Luka' where id=$1", [world.ids.clubA]);
  const members = contexts.filter(c => c.role !== "other_club_admin");
  for (const { page, has, reads } of members) {
    await page.reload();
    await has("Banja Luka");
    assert.equal(await reads(), 0);
  }
  const headers = { Cookie: "optimove_session=" + account("club_admin").sessionToken, "Content-Type": "application/json" };
  const { types } = await (await fetch(world.baseUrl + "/api/calendar/events/types", { headers })).json();
  const day = new Date().toISOString().slice(0, 10);
  const made = await fetch(world.baseUrl + "/api/calendar/events", { method: "POST", headers,
    body: JSON.stringify({ requestKey: crypto.randomUUID(), title: "Team training", location: "Prijedor",
      eventTypeId: types.find(t => t.kind === "training").id, day, startTime: "23:59",
      timezone: "UTC", expects: [], targets: [{ kind: "team", id: world.ids.teamA }] }) });
  assert.equal(made.status, 201, await made.text());
  for (const { role, page, has, reads, button, dialog, shot, fits, requests, errors } of members) {
    await page.reload();
    await has("Prijedor");
    assert.equal(await reads(), 0);
    if (role === "club_admin") await page.locator(".home-calendar-segments").getByText("Training plan", { exact: true }).click();
    const link = page.locator(".home-forecast-link").filter({ hasText: "6°C" }).first();
    await link.waitFor();
    assert.ok(requests.some(r => r.city === "Prijedor" && r.at === Date.parse(day + "T23:59Z") / 1000));
    for (const width of [320, 390, 1366]) {
      await page.setViewportSize({ width, height: 860 });
      await fits();
      await has("Prijedor");
      await shot("home-" + width);
      if (width === 390 && role === "club_admin") {
        await link.evaluate(el => el.scrollIntoView({block: "center"}));
        await shot("plan-390");
      }
      await link.click();
      await dialog.getByText("Forecast · Prijedor", { exact: true }).waitFor();
      assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
      await shot("forecast-" + width);
      await page.keyboard.press("Escape");
      await button.click();
      await dialog.getByText("Current conditions · Prijedor").waitFor();
      await shot("now-" + width);
      await page.keyboard.press("Escape");
    }
    assert.equal(await reads(), 0);
    assert.deepEqual(errors, []);
    console.log(role, "club, team venue, Now, Forecast, Escape passed");
  }
  const spanning = await fetch(world.baseUrl + "/api/calendar/events", { method: "POST", headers,
    body: JSON.stringify({ requestKey: crypto.randomUUID(), title: "Overnight training", location: "Doboj",
      eventTypeId: types.find(t => t.kind === "training").id,
      day: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), startTime: "23:30",
      endDay: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10), endTime: "00:45",
      timezone: "UTC", expects: [], targets: [{ kind: "team", id: world.ids.teamA }] }) });
  assert.equal(spanning.status, 201, await spanning.text());
  for (const { page, has, reads } of members) {
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await has("Doboj");
    assert.equal(await reads(), 0);
  }
  const { page, button, dialog, requests, has } = members.find(row => row.role === "club_admin");
  // Add a standalone Builder card only to the plan response. The foreground
  // calendar check reads event only, so it must not remove the forecast slot.
  let override = "";
  await page.route("**/api/calendar?**", async route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("kinds") !== "event,planned" || params.has("include")) return route.fallback();
    const response = await route.fetch();
    const json = await response.json();
    if (override) for (const d of json.days) for (const event of d.items) {
      if (event.title !== "Overnight training") continue;
      event.location = override;
      event.place = { source: "one_off", text: override };
      event.cancelled = override === "cancelled";
    }
    json.days.find(d => d.date === day)?.items.push({ kind: "planned", key: "standalone", date: day,
      title: "Standalone plan", startTime: "22:00", timezone: "UTC" });
    await route.fulfill({ response, json });
  });
  const modes = page.locator(".home-calendar-segments");
  await modes.getByText("Players", { exact: true }).click();
  await page.getByText("No players have a training plan for this day.", { exact: true }).waitFor();
  await modes.getByText("Training plan", { exact: true }).click();
  const plan = page.locator('[data-home-forecast="standalone"] .home-forecast-link');
  await plan.getByText("Forecast · 6°C").waitFor();
  const renewed = page.waitForResponse(res => res.url().includes("/api/weather/club-location"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await renewed;
  await has("Doboj");
  await plan.getByText("Forecast · 6°C").waitFor();
  for (const [place, expected] of [["Zenica", "Zenica"], ["cancelled", "Prijedor"]]) {
    override = place;
    await modes.getByText("Players", { exact: true }).click();
    await page.getByText("No players have a training plan for this day.", { exact: true }).waitFor();
    await modes.getByText("Training plan", { exact: true }).click();
    await has(expected);
    if (place !== "cancelled") await page.waitForFunction(() => Boolean(document.querySelector(".home-forecast-link")));
  }
  assert.ok(requests.some(r => r.city === "Zenica" && r.withForecast));
  await button.click();
  await dialog.getByText("Current conditions · Prijedor").waitFor();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await dialog.getByText("Current conditions · Doboj").waitFor();
  await plan.getByText("Forecast · 6°C").waitFor({ state: "attached" });
  const beforeSwitch = requests.length;
  await page.context().addCookies([{ name: "optimove_session", value: account("other_club_admin").sessionToken, url: world.baseUrl }]);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await dialog.getByText("Your account or workspace changed.", { exact: false }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Training forecast" }).count(), 0);
  assert.equal(requests.length, beforeSwitch);
  const self = members.find(row => row.role === "athlete");
  for (const open of [false, true]) {
    if (open) {
      await self.button.click();
      await self.dialog.getByText("Current conditions · Doboj").waitFor();
    }
    let release;
    const response = new Promise(resolve => { release = resolve; });
    const stalled = async route => {
      await response;
      if (open) return route.abort("failed");
      return route.fulfill({ status: 401, json: { error: "Unauthorized" } });
    };
    await self.page.route("**/api/auth/me", stalled);
    const count = self.requests.length;
    const checking = self.page.waitForRequest(r => r.url().endsWith("/api/auth/me"));
    await self.page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await checking;
    assert.ok(await self.button.isDisabled());
    const sensitive = self.page.locator(".home-forecast-link,.home-weather-dialog .weather-hydration,.home-weather-tabs");
    assert.equal(await sensitive.count(), 0);
    assert.doesNotMatch(await self.dialog.textContent(), /Doboj|Prijedor|Team training|mL/);
    release();
    await self.has("Reload Home");
    assert.equal(await sensitive.count(), 0);
    assert.equal(self.requests.length, count);
    await self.page.unroute("**/api/auth/me", stalled);
    await self.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await self.has("Doboj");
  }
  await self.page.route("**/api/weather/availability", r => r.fulfill({json: { configured: false }}));
  await self.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await self.has("Unavailable");
  await self.dialog.locator(".weather-hydration").first().waitFor();
});
