import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { openAs, openTrainingLoad, launch } from "../../../e2e/lib/browser.mjs";

export async function verifyBoracMetricReviewInBrowser({ server, cookie, matchDate, activityId, freshReport, artifacts }) {
  const world = { baseUrl: server.base, accounts: [{ role: "club_admin", sessionToken: cookie.slice("optimove_session=".length) }] };
  await mkdir(artifacts, { recursive: true });
  const browser = await launch();
  try {
    for (const width of [1280, 390]) {
      const { dashboard, widget } = await freshReport();
      const { page, context, pageErrors } = await openAs(browser, world, "club_admin", width);
      page.setDefaultTimeout(12_000);
      try {
        // Align the UI calendar to the replay date, independently of when the browser test runs.
        await page.clock.setFixedTime(new Date(matchDate + "T12:00:00"));
        await openTrainingLoad(page);
        await page.getByRole("tab", { name: "Data & Analysis" }).click();
        const dashboards = page.getByRole("tab", { name: "Dashboards" });
        if (await dashboards.isVisible()) await dashboards.click();
        await page.locator('[data-action="training-load-analysis-open-picker"]').first().click();
        await page.locator('[data-dashboard-id="' + dashboard.id + '"]').first().click();
        await page.getByRole("button", { name: /^Period:/ }).click();
        await page.getByRole("button", { name: "Choose activity", exact: true }).click();
        await page.locator('[data-action="training-load-calendar-select-activity"][data-activity-id="' + activityId + '"]').first().click();
        const matchQuery = page.waitForResponse(response =>
          new URL(response.url()).pathname.endsWith("/query") && response.request().method() === "POST" &&
          response.request().postDataJSON()?.activityId === activityId);
        await page.getByRole("button", { name: "Analyze this activity", exact: true }).click();
        assert.equal((await matchQuery).status(), 200);
        const initialWidget = page.locator('[data-analysis-widget-id="' + widget.id + '"]').first();
        await initialWidget.locator("table tbody tr").nth(13).waitFor({ state: "attached" });

        const route = "/api/training-load/dashboards/" + dashboard.id + "/metric-review";
        let confirmPosts = 0;
        page.on("request", request => {
          if (request.method() === "POST" && new URL(request.url()).pathname === route && request.postDataJSON()?.metricConfirmation) confirmPosts++;
        });
        const reviewResponse = page.waitForResponse(response => new URL(response.url()).pathname === route && response.request().postDataJSON()?.previewMetrics === true);
        const reviewButton = page.getByRole("button", { name: "Review metrics", exact: true });
        if (width < 600) await reviewButton.tap(); else await reviewButton.click();
        const reviewReply = await reviewResponse;
        assert.equal(reviewReply.status(), 200, await reviewReply.text());
        const review = (await reviewReply.json()).metricReview;
        const dialog = page.getByRole("dialog", { name: "Review club metrics", exact: true });
        await dialog.waitFor({ state: "visible" });
        assert.equal(await dialog.locator("select").count(), review.columns.length);
        assert.equal(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, "dialog must fit the viewport");
        for (const key of ["total_distance", "hmld_sum", "duration"]) {
          const index = review.columns.findIndex(column => column.options.some(option => option.key === key && option.selectedActivityFallback));
          assert.ok(index >= 0, key + " needs selectable fallback");
          const column = review.columns[index];
          const option = column.options.find(candidate => candidate.key === key && candidate.selectedActivityFallback);
          const picker = dialog.locator("select").nth(index);
          assert.equal(await picker.inputValue(), column.suggestedId, " current setting is preselected for " + key);
          await picker.selectOption(option.id);
          assert.equal(await picker.inputValue(), option.id);
        }
        await dialog.screenshot({ path: join(artifacts, "borac-review-" + width + ".png") });
        const confirmation = page.waitForResponse(response => new URL(response.url()).pathname === route && response.request().postDataJSON()?.metricConfirmation);
        const refreshed = page.waitForResponse(response => {
          const request = response.request();
          const pathname = new URL(response.url()).pathname;
          return pathname.startsWith("/api/training-load/dashboards/" + dashboard.id + "/") &&
            pathname.endsWith("/query") && request.method() === "POST" && request.postDataJSON()?.activityId === activityId;
        });
        const confirmButton = dialog.getByRole("button", { name: "Confirm metrics", exact: true });
        if (width < 600) await confirmButton.tap(); else await confirmButton.click();
        const confirmationReply = await confirmation;
        assert.equal(confirmationReply.status(), 200, await confirmationReply.text());
        assert.equal((await confirmationReply.json()).changedCount >= 3, true);
        await dialog.waitFor({ state: "hidden" });
        const refreshedReply = await refreshed;
        assert.equal(refreshedReply.status(), 200, await refreshedReply.text());
        const refreshedData = await refreshedReply.json();
        const resultWidget = refreshedData.widgets.find(item => item.widgetId === widget.id);
        assert.equal(resultWidget.series.filter(item => item.data?.current?.length === 14).length, 9);
        await page.getByText("Dashboard metrics confirmed.", { exact: true }).waitFor();
        const widgetOnScreen = page.locator('[data-analysis-widget-id="' + widget.id + '"]').first();
        await widgetOnScreen.locator("table tbody tr").nth(13).waitFor({ state: "attached" });
        const displayed = await widgetOnScreen.locator("table").first().evaluate(table => {
          const headings = [...table.querySelectorAll("thead th")].map(cell => cell.textContent);
          const columns = ["Duration", "TotDist", "m/min", "HMLD", "ACC+DEC", "SprintDist", "ExpDist", "Burst & Brakes", "SpeedMax"].map(label => headings.findIndex(heading => heading.includes(label)));
          const rows = [...table.querySelectorAll("tbody tr")];
          return { columns, rowCount: rows.length, numericCounts: columns.map(index =>
            rows.filter(row => /\d/.test(row.children[index]?.textContent ?? "")).length) };
        });
        assert.ok(displayed.columns.every(index => index >= 0), JSON.stringify(displayed));
        assert.equal(displayed.rowCount, 14);
        assert.deepEqual(displayed.numericCounts, Array(9).fill(14));
        await page.screenshot({ path: join(artifacts, "borac-report-" + width + ".png") });
        assert.equal(confirmPosts, 1);
        assert.deepEqual(pageErrors, []);
        console.log(JSON.stringify({ browser: browser.version(), viewport: width, confirmPosts, metricsWith14Values: 9, renderedRows: displayed.rowCount, numericCounts: displayed.numericCounts }));
      } catch (error) {
        await page.screenshot({ path: join(artifacts, "borac-failure-" + width + ".png") }).catch(() => {});
        console.error(JSON.stringify({ viewport: width, pageErrors, dashboardStatus: await page.locator('[role="alert"]').allTextContents(), dialogCount: await page.locator("dialog").count() }));
        throw error;
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
export async function verifyPlatformSystemReferenceInBrowser({server,platformCookie,sourceVersionId,artifacts}) {
  const world={baseUrl:server.base,accounts:[{role:'platform_admin',sessionToken:platformCookie.slice('optimove_session='.length)}]};
  await mkdir(artifacts,{recursive:true});
  const browser=await launch();
  try {
    for(const width of [1280,390]){
      const {page,context,pageErrors}=await openAs(browser,world,'platform_admin',width);
      page.setDefaultTimeout(12_000);
      try {
        await openTrainingLoad(page);
        await page.getByRole('tab',{name:'Data configuration',exact:true}).click();
        await page.getByRole('button',{name:'Reference tables →',exact:true}).click();
        await page.getByRole('heading',{name:'System reference tables'}).waitFor();
        await page.getByRole('button',{name:'Add reference table'}).click();
        const name='GPEXE starter browser '+width;
        await page.getByLabel('Table name',{exact:true}).fill(name);
        await page.getByLabel('GPS system',{exact:true}).selectOption('gpexe');
        await page.getByLabel('Starting values',{exact:true}).selectOption(sourceVersionId);
        const created=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/training-load/reference-tables' && response.request().method()==='POST');
        const create=page.getByRole('button',{name:'Create table',exact:true});
        if(width<600) await create.tap(); else await create.click();
        const createdReply=await created;
        assert.equal(createdReply.status(),201,await createdReply.text());
        await page.getByRole('heading',{name,exact:true}).waitFor();
        await page.getByText('Numeric values by position',{exact:true}).click();
        await page.getByRole('region',{name:'Reference values'}).getByRole('spinbutton',{name:'Target',exact:true}).first().waitFor();
        const publish=page.getByRole('button',{name:'Publish version',exact:true});
        if(width<600) await publish.tap(); else await publish.click();
        await page.getByText(/Published.*Version 1/).waitFor();
        await page.screenshot({path:join(artifacts,'system-reference-'+width+'.png')});
        assert.deepEqual(pageErrors,[]);
        console.log(JSON.stringify({browser:browser.version(),viewport:width,systemReferencePublished:name}));
      } catch (error) {
        await page.screenshot({path:join(artifacts,'system-reference-failed-'+width+'.png')}).catch(()=>{});
        throw error;
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
