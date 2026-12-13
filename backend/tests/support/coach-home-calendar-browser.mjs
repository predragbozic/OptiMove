import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { launch, navTo } from "../../../e2e/lib/browser.mjs";

export async function verifyClubHomeCalendar({ server, cases, date, club, team, matchName, planName, artifacts }) {
  await mkdir(artifacts, { recursive: true });
  const browser = await launch();
  try {
    for (const { role, cookie, load } of cases) {
      for (const width of role === "team_denied" ? [390] : load ? [1280, 390, 320] : [1280, 390]) {
        const phone = width < 600;
        const context = await browser.newContext({ viewport: { width, height: 850 }, isMobile: phone, hasTouch: phone });
        try {
          await context.addCookies([{ name: "optimove_session", value: cookie.slice("optimove_session=".length), url: server.base }]);
          const page = await context.newPage();
          page.setDefaultTimeout(12_000);
          const errors = [], requests = [];
          page.on("pageerror", (error) => errors.push(String(error)));
          page.on("request", (request) => requests.push(new URL(request.url())));

          await page.goto(server.base);
          const calendar = page.getByRole("region", { name: "Team calendar" });
          await calendar.waitFor();
          if (role === "platform") await calendar.getByLabel("Club", { exact: true }).selectOption(club);
          if (role !== "team_denied") await calendar.getByLabel("Team", { exact: true }).selectOption(team);
          const today = new Date();
          const [year, month] = date.split("-").map(Number);
          const offset = (year - today.getFullYear()) * 12 + month - today.getMonth() - 1;
          await calendar.getByRole("button", { name: "Month", exact: true }).click();
          for (let i = 0; i < Math.abs(offset); i++) await calendar.getByRole("button", { name: offset < 0 ? "Previous month" : "Next month" }).click();
          await calendar.locator('[data-date="' + date + '"]').click();
          const agenda = calendar.getByRole("region", { name: "Selected day" });
          const visibility = calendar.getByRole("group", { name: "Session visibility" });
          await visibility.getByRole("button", { name: "Players", exact: true }).click();
          assert.equal(await visibility.getByRole("button", { name: "All", exact: true }).count(), 0);
          await agenda.getByRole("button", { name: "Show all 6 players" }).waitFor();
          const dayPanel = await agenda.boundingBox();
          const visible = agenda.locator(".home-calendar-player:visible");
          assert.equal(await visible.count(), 5);
          assert.equal(await visible.first().locator(".coach-home-avatar").count(), 1);
          if (role === "platform" || role === "club") {
            const requestedDay = requests.some(({ pathname, searchParams }) =>
              pathname === "/api/calendar" && searchParams.get("include") === "athletes" &&
              searchParams.get("kinds") === "planned" && searchParams.get("teamIds") === team &&
              searchParams.get("homePhotoDay") === date);
            assert.equal(requestedDay, role === "platform", "only Platform reads the selected day's team photos from Calendar");
            const avatar = visible.first().locator("img.coach-home-avatar");
            assert.equal(await avatar.count(), 1);
            assert.equal(await avatar.getAttribute("src"), "/icons/icon-192.png");
            await avatar.scrollIntoViewIfNeeded();
            assert.equal(await avatar.evaluate(async (img) => {
              await img.decode();
              return img.complete && img.naturalWidth > 0 && img.naturalHeight > 0;
            }), true, "the browser decodes the fixture photo");
          }
          await agenda.getByRole("button", { name: "Show all 6 players", expanded: false }).click();
          assert.equal(await visible.count(), 6);
          assert.equal(await page.getByRole("dialog").count(), 0);
          assert.ok((await agenda.boundingBox()).height > dayPanel.height);
          if (width === 390 || width === 1280) await page.screenshot({ path: join(artifacts, `club-home-players-${role}-${width}.png`) });
          await agenda.getByRole("button", { name: "Show fewer", expanded: true }).click();
          assert.equal(await visible.count(), 5);
          const matchDay = calendar.locator(`[data-date="${date}"]`);
          const markers = matchDay.locator("[data-mark]");
          const actual = await markers.evaluateAll((els) => els.map((el) => el.dataset.mark));
          assert.deepEqual(actual, load ? ["training", "match", "gps", "rpe", "wellness"] : ["training"]);
          assert.match(await matchDay.getAttribute("aria-label"), load ? /Training planned, Match recorded, GPS recorded, RPE recorded, Wellness recorded/ : /Training planned$/);
          assert.equal(await calendar.locator('[data-date="2026-12-05"] [data-mark="wellness"]').count(), 0);
          assert.equal(await calendar.locator('[data-date="2026-12-04"] [data-mark="wellness"]').count(), 0);
          assert.ok(await markers.evaluateAll((els) => els.every((el) => {
            const box = el.getBoundingClientRect(), parent = el.closest("button").getBoundingClientRect();
            return box.left >= parent.left && box.right <= parent.right && box.top >= parent.top && box.bottom <= parent.bottom;
          })));
          if (width === 320 || width === 390 || width === 1280) await page.screenshot({ path: join(artifacts, `club-home-date-marks-${role}-${width}.png`), fullPage: true });
          if (role === "club" && width === 320) {
            const loadRoute = "**/api/training-load/calendar?**";
            await page.route(loadRoute, (route) => route.fulfill({ status: 503, json: { error: "test_unavailable" } }));
            await visibility.getByRole("button", { name: "Training plan", exact: true }).click();
            await agenda.getByText(planName, { exact: true }).filter({ visible: true }).waitFor();
            const retry = calendar.getByRole("button", { name: "Retry indicators" });
            await retry.waitFor();
            assert.equal(await matchDay.locator('[data-mark="gps"]').count(), 0);
            assert.equal(await matchDay.locator('[data-mark="match"]').count(), 1);
            await page.screenshot({ path: join(artifacts, "club-home-date-marks-retry-320.png"), fullPage: true });
            await page.unroute(loadRoute);
            await retry.click();
            await matchDay.locator('[data-mark="gps"]').waitFor();
            assert.equal(await retry.count(), 0);
            await visibility.getByRole("button", { name: "Players", exact: true }).click();
            await agenda.locator(".home-calendar-player").first().waitFor();
          }
          const selectedPlayer = agenda.locator(".home-calendar-player").filter({ visible: true }).first();
          const playerName = await selectedPlayer.locator("strong").textContent();
          const weekly = page.waitForResponse((rsp) => rsp.url().includes("/program-data?program=__weekly__") && rsp.ok());
          await selectedPlayer.click();
          await weekly;
          await page.getByRole("heading", { name: playerName, exact: true }).waitFor();
          await navTo(page, '[data-action="brand-home"]');
          await visibility.getByRole("button", { name: "Training plan", exact: true }).click();
          await agenda.getByText(planName, { exact: true }).filter({visible:true}).waitFor();
          await agenda.getByRole("button", { name: "Show all 7 sessions" }).click();
          assert.equal(await agenda.locator(".home-calendar-entry").count(), 7);
          await agenda.getByRole("button", { name: "Show fewer", expanded: true }).click();
          assert.equal(await agenda.locator(".home-calendar-entry").count(), 5);
          assert.equal(await agenda.locator(".is-measured").count(), 0);
          if (role === "platform") assert.equal(await calendar.getByRole("button", { name: "New event", exact: true }).count(), 0);
          if (load) {
            await visibility.getByRole("button", { name: "Training load", exact: true }).click();
            await agenda.getByText(matchName, { exact: true }).waitFor();
            assert.equal(await agenda.locator(".is-planned").count(), 0);
            assert.deepEqual(await matchDay.locator("[data-mark]").evaluateAll((els) => els.map((el) => el.dataset.mark)),
              ["match", "gps", "rpe", "wellness"]);
            const rpeOnlyDay = calendar.locator('[data-date="2026-12-05"]');
            assert.deepEqual(await rpeOnlyDay.locator("[data-mark]").evaluateAll((els) => els.map((el) => el.dataset.mark)), ["rpe"]);
            const legend = calendar.locator(".home-calendar-legend");
            assert.deepEqual(await legend.locator("[data-mark]").evaluateAll((els) => els.map((el) => el.dataset.mark)),
              ["match", "gps", "rpe", "wellness"]);
            await page.screenshot({ path: join(artifacts, `club-home-load-markers-${role}-${width}.png`), fullPage: true });
            if (role === "club") {
              const newEvent = calendar.getByRole("button", { name: "New event", exact: true });
              assert.equal(await newEvent.locator("svg").count(), 1);
              await newEvent.click();
              const form = page.locator("[data-cc-event-form]");
              await form.waitFor();
              assert.equal(await form.locator('input[type="date"]').first().inputValue(), date);
              assert.match(await form.textContent(), /First team/);
              await form.getByRole("button", { name: "Close", exact: true }).click();
              await navTo(page, '[data-action="brand-home"]');
            }
            await visibility.getByRole("button", { name: "Training plan", exact: true }).click();
          } else {
            assert.equal(await visibility.getByRole("button", { name: "Training load", exact: true }).count(), 0);
            assert.equal(await calendar.getByRole("button", { name: /dashboard/i }).count(), 0);
            assert.equal(await agenda.locator(".is-measured").count(), 0);
            assert.equal(requests.filter(({ pathname }) => pathname.startsWith("/api/training-load/")).length, 0);
          }
          if (role === "club") {
            await page.locator('[data-coach-home-section="athletes"]').getByRole("button", { name: "Training load", exact: true }).waitFor();
            assert.equal(await page.locator('[data-coach-home-section="exercises"],[data-coach-home-section="programs"]').count(), 2);
          }
          await calendar.getByRole("button", { name: "Month", exact: true }).click();
          assert.ok(await calendar.locator(".home-calendar-dates button").count() > 7);
          await calendar.getByRole("button", { name: "Week", exact: true }).click();
          assert.equal(await calendar.locator(".home-calendar-dates button").count(), 7);
          if (phone) {
            const client = await context.newCDPSession(page);
            const grid = calendar.locator(".home-calendar-dates");
            const box = await grid.boundingBox();
            const x = Math.round(box.x + box.width * 0.76);
            const y = Math.round(box.y + box.height * 0.75);
            for (const [type, delta] of [["touchStart", 0], ["touchMove", -35], ["touchMove", -83], ["touchEnd", null]]) {
              await client.send("Input.dispatchTouchEvent", { type, touchPoints: delta === null ? [] : [{ x: x + delta, y }] });
            }
            await calendar.getByRole("button", { pressed: true, name: /^Sunday 13 December/ }).waitFor();
            await calendar.getByRole("button", { name: "Previous week" }).click();
          }
          await agenda.getByText(planName, { exact: true }).filter({visible:true}).waitFor();
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
          await page.screenshot({ path: join(artifacts, `club-home-${role}-${width}.png`), fullPage: true });
          if (load) {
            await visibility.getByRole("button", { name: "Training load", exact: true }).click();
            await agenda.getByRole("button", { name: "Open in dashboard", exact: true }).click();
            await page.getByRole("button", { name: /^Period:.*(Match|GPEXE)/ }).waitFor();
            const reportRequests = requests.filter(({ pathname }) => pathname.startsWith("/api/training-load/dashboards"));
            assert.ok(reportRequests.length > 0);
            await navTo(page, '[data-action="brand-home"]');
            await calendar.waitFor();
            const pickerRequest = page.waitForRequest((req) => {
              const url = new URL(req.url());
              return url.pathname === "/api/training-load/calendar" && url.searchParams.get("activityOrganizationOnly") === "true" && url.searchParams.get("teamIds") === team;
            });
            const dashboardButton = calendar.getByRole("button", { name: "Open dashboard", exact: true });
            assert.equal(await dashboardButton.locator("svg").count(), 1);
            await dashboardButton.click();
            await pickerRequest;
            await page.getByRole("button", { name: "Use this activity" }).waitFor();
            await page.locator('[data-action="training-load-analysis-cancel-choose-activity"]').click();
            await navTo(page, '[data-action="brand-home"]');
          }
          await visibility.getByRole("button", { name: "Training plan", exact: true }).click();
          await agenda.locator(".home-calendar-entry").filter({ hasText: planName, visible: true }).getByRole("button", { name: "View plan" }).click();
          await page.locator(".cc-panel-title").waitFor();
          assert.equal(await page.locator(".cc-panel-title").textContent(), planName);
          if (role === "club") {
            await page.locator(".cc-panel-close[data-action=central-calendar-close-panel]").click();
            await navTo(page, '[data-action="brand-home"]');
            await verifyHomeAthleteShortcut(page);
          }
          assert.deepEqual(errors, []);
          console.log(JSON.stringify({ homeCalendar: role, width, load, players: 6, swipe: phone }));
        } finally { await context.close(); }
      }
    }
  } finally { await browser.close(); }
}

async function verifyHomeAthleteShortcut(page) {
  const athletes = page.locator('[data-coach-home-section="athletes"]');
  await athletes.getByRole("button", { name: "Training load", exact: true }).click();
  const player = athletes.locator(".coach-home-strip-athlete").first();
  const id = await player.getAttribute("data-athlete-uuid");
  const name = await player.locator(".coach-home-strip-label").textContent();
  const workspace = await page.locator("#workspaceToggle").innerText();
  for (const fromSearch of [false, true]) {
    const query = page.waitForRequest((req) => {
      if (!/\/api\/training-load\/dashboards\/.*\/query$/.test(new URL(req.url()).pathname) || req.method() !== "POST") return false;
      return req.postDataJSON().shellFilter?.athleteIds?.[0] === id;
    });
    if (fromSearch) {
      await athletes.getByRole("button", { name: /Search athletes/ }).click();
      await page.getByRole("searchbox", { name: "Search athletes" }).fill(name);
      await page.getByRole("dialog").locator(`.coach-home-athlete-row[data-athlete-uuid="${id}"]`).click();
    } else await player.click();
    const body = (await query).postDataJSON();
    assert.deepEqual(body.shellFilter, { clubIds: [], teamIds: [], athleteIds: [id] });
    assert.equal(await page.locator("#workspaceToggle").innerText(), workspace);
    const filter = page.getByRole("button", { name: `Clear player filter: ${name}` });
    await filter.waitFor();
    assert.match(await page.locator(".tl-compact-dashboard-picker").innerText(), /Daily Report/);
    const cleared = page.waitForRequest((req) => /\/api\/training-load\/dashboards\/.*\/query$/.test(new URL(req.url()).pathname)
      && req.method() === "POST" && req.postDataJSON().shellFilter === null);
    await filter.click();
    await cleared;
    await filter.waitFor({ state: "hidden" });
    if (!fromSearch) await navTo(page, '[data-action="brand-home"]');
  }
}

export async function verifyHomeAthleteFallback(server, cookie) {
  const browser = await launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 850 }, isMobile: true, hasTouch: true });
    await ctx.addCookies([{ name: "optimove_session", value: cookie.slice("optimove_session=".length), url: server.base }]);
    const page = await ctx.newPage();
    const dashboardRequests = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.startsWith("/api/training-load/dashboards")) dashboardRequests.push(req.url());
    });
    await page.goto(server.base);
    const athletes = page.locator('[data-coach-home-section="athletes"]');
    await athletes.getByRole("button", { name: "Training load", exact: true }).click();
    const player = athletes.locator(".coach-home-strip-athlete").first();
    const id = await player.getAttribute("data-athlete-uuid");
    const results = page.waitForRequest((req) => {
      const url = new URL(req.url());
      return url.pathname === "/api/training-load/weekly" && url.searchParams.get("athleteIds") === id;
    });
    await player.click();
    await results;
    await page.locator(".training-load-results-overview, .training-load-results-athlete-detail").waitFor();
    assert.equal(await page.locator(".tl-dashboard-player-chip").count(), 0);
    assert.deepEqual(dashboardRequests, []);
    console.log(JSON.stringify({ homeAthleteShortcut: "results fallback", width: 390 }));
  } finally { await browser.close(); }
}
