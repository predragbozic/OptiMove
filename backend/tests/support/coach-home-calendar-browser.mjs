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
          await agenda.getByRole("button", { name: "Show all 6 players" }).click();
          const players = page.getByRole("dialog", { name: /6 players/ });
          assert.equal(await players.locator(".home-calendar-player").count(), 6);
          assert.equal(await agenda.locator(".home-calendar-player").filter({ visible: true }).count(), 11);
          assert.equal((await agenda.boundingBox()).height, dayPanel.height);
          if (width === 390 || width === 1280) await page.screenshot({ path: join(artifacts, `club-home-players-${role}-${width}.png`) });
          await page.keyboard.press("Escape");
          await players.waitFor({ state: "hidden" });
          assert.equal(await agenda.getByRole("button", { name: "Show all 6 players" }).evaluate((button) => document.activeElement === button), true);
          assert.equal(await agenda.locator(".home-calendar-player").filter({ visible: true }).count(), 5);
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
          await page.getByRole("dialog", { name: /7 sessions/ }).getByRole("button", { name: "Close" }).click();
          assert.equal(await agenda.locator(".is-measured").count(), 0);
          if (role === "platform") assert.equal(await calendar.getByRole("button", { name: "New event", exact: true }).count(), 0);
          if (load) {
            await visibility.getByRole("button", { name: "Training load", exact: true }).click();
            await agenda.getByText(matchName, { exact: true }).waitFor();
            assert.equal(await agenda.locator(".is-planned").count(), 0);
            if (role === "club") {
              await calendar.getByRole("button", { name: "New event", exact: true }).click();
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
            await calendar.getByRole("button", { name: "Open dashboard", exact: true }).click();
            await pickerRequest;
            await page.getByRole("button", { name: "Use this activity" }).waitFor();
            await page.locator('[data-action="training-load-analysis-cancel-choose-activity"]').click();
            await navTo(page, '[data-action="brand-home"]');
          }
          await visibility.getByRole("button", { name: "Training plan", exact: true }).click();
          await agenda.locator(".home-calendar-entry").filter({ hasText: planName, visible: true }).getByRole("button", { name: "View plan" }).click();
          await page.locator(".cc-panel-title").waitFor();
          assert.equal(await page.locator(".cc-panel-title").textContent(), planName);
          assert.deepEqual(errors, []);
          console.log(JSON.stringify({ homeCalendar: role, width, load, players: 6, swipe: phone }));
        } finally { await context.close(); }
      }
    }
  } finally { await browser.close(); }
}
