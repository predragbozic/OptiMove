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
        await page.getByRole("button", { name: /^Calendar Choose an activity$/ }).click();
        await page.getByRole("button", { name: "Choose activity", exact: true }).click();
        await page.locator('[data-action="training-load-calendar-select-activity"][data-activity-id="' + activityId + '"]').first().click();
        const matchQuery = page.waitForResponse(response =>
          new URL(response.url()).pathname.endsWith("/query") && response.request().method() === "POST" &&
          response.request().postDataJSON()?.activityId === activityId);
        await page.getByRole("button", { name: "Use this activity", exact: true }).click();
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

export async function verifyTrainingLoadCalendarInBrowser({server,cookie,matchDate,dashboardId,matchId,trainingId,artifacts}) {
  const world={baseUrl:server.base,accounts:[{role:"team",sessionToken:cookie.slice("optimove_session=".length)}]};
  await mkdir(artifacts,{recursive:true});
  const browser=await launch();
  try {
    for (const width of [1280,390]) {
      const {page,context,pageErrors}=await openAs(browser,world,"team",width);
      page.setDefaultTimeout(10_000);
      const click=async locator=>width<600?locator.tap():locator.click();
      const tab=section=>page.locator(`[data-action="training-load-section"][data-section="${section}"]:visible`).last();
      const choose=async()=>{
        await click(page.getByRole("button",{name:/^Period:/}));
        await click(page.getByRole("button",{name:/Calendar.*Choose an activity/}));
        await click(page.getByRole("button",{name:"Choose activity",exact:true}));
      };
      const session=id=>page.locator(`[data-action="training-load-calendar-select-activity"][data-activity-id="${id}"]`);
      const waitForQuery=id=>page.waitForResponse(response=>{
        const request=response.request();
        const path=new URL(response.url()).pathname;
        return request.method()==="POST" && path.startsWith("/api/training-load/dashboards/"+dashboardId)
          && path.endsWith("/query") && request.postDataJSON()?.activityId===id;
      });
      try {
        await page.clock.setFixedTime(new Date(matchDate+"T12:00:00"));
        await openTrainingLoad(page);
        await click(tab("today"));
        await click(page.getByRole("button",{name:"Month",exact:true}));
        await page.locator(".tl-calendar-month-grid").waitFor();
        if (width<600) {
          const grid=page.locator(".tl-calendar-month-grid");
          await page.locator(".tl-calendar-loading").waitFor({state:"hidden"});
          await grid.scrollIntoViewIfNeeded();
          const body=await grid.boundingBox();
          const at={x:Math.round(body.x+body.width-60),y:Math.max(160,Math.round(body.y+55))};
          const cdp=await context.newCDPSession(page);
          await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[at]});
          for(const dx of [25,50,90,125])await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:at.x-dx,y:at.y}]});
          await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
          await page.locator(".tl-calendar-nav").getByText("January 2027",{exact:true}).waitFor();
          await click(page.getByRole("button",{name:"Previous month"}));
        }
        await click(page.getByRole("button",{name:"Week",exact:true}));
        await session(matchId).waitFor();
        const day=page.locator(`[data-date="${matchDate}"][data-action="training-load-calendar-select-day"]`);
        await day.focus();
        await page.keyboard.press("Enter");
        await page.waitForFunction(date=>document.activeElement?.dataset.date===date,matchDate);
        const next=page.getByRole("button",{name:"Next week"});
        await next.focus();
        await page.keyboard.press("Enter");
        await page.locator(".tl-calendar-nav").getByText("07.12.2026 - 13.12.2026",{exact:true}).waitFor();
        assert.equal(await next.evaluate(node=>node===document.activeElement),true);
        await click(page.getByRole("button",{name:"Previous week"}));
        await session(matchId).waitFor();
        await click(tab("analysis"));
        await click(page.locator('[data-action="training-load-analysis-open-picker"]:visible').first());
        await click(page.locator(`[data-dashboard-id="${dashboardId}"]:visible`).first());
        await choose();
        assert.match(await session(matchId).innerText(),/Match/);
        assert.match(await session(trainingId).innerText(),/Second session/);
        await click(session(matchId));
        assert.equal(await session(matchId).getAttribute("aria-pressed"),"true");
        const matchQuery=waitForQuery(matchId);
        await click(page.getByRole("button",{name:"Use this activity",exact:true}));
        await page.getByRole("button",{name:/Period:.*Match/}).waitFor();
        assert.equal((await matchQuery).status(),200);
        await choose();
        assert.equal(await session(matchId).getAttribute("aria-pressed"),"true");
        await click(session(trainingId));
        await click(page.getByRole("button",{name:"Back to report",exact:true}));
        await page.getByRole("button",{name:/Period:.*Match/}).waitFor();
        await choose();
        assert.equal(await session(matchId).getAttribute("aria-pressed"),"true");
        await click(session(trainingId));
        const previousRect=await page.getByRole("button",{name:"Previous week"}).boundingBox();
        const nextRect=await page.getByRole("button",{name:"Next week"}).boundingBox();
        assert.ok(Math.abs(previousRect.y-nextRect.y)<2,"calendar arrows share one row");
        await page.screenshot({path:join(artifacts,`training-load-calendar-${width}.png`)});
        const trainingQuery=waitForQuery(trainingId);
        await click(page.getByRole("button",{name:"Use this activity",exact:true}));
        await page.getByRole("button",{name:/Period:.*Training/}).waitFor();
        assert.equal((await trainingQuery).status(),200);
        await click(tab("today"));
        await click(session(matchId));
        await page.getByRole("button",{name:"Edit activity",exact:true}).focus();
        await page.keyboard.press("Enter");
        await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==="Close activity settings");
        const editor=page.getByRole("region",{name:"Activity settings"});
        await editor.locator("[data-roster-session-type]").waitFor();
        await editor.getByRole("heading",{name:"Roster",exact:true}).waitFor();
        await editor.getByRole("heading",{name:"Components",exact:true}).waitFor();
        const rosterActions=editor.getByText(/Group attendance/);
        if(await rosterActions.count()){
          await click(rosterActions);
          assert.equal(await rosterActions.evaluate(node=>node.parentElement.open),true);
        }
        await click(page.getByRole("button",{name:"Close activity settings",exact:true}));
        await click(page.getByRole("button",{name:"Show in reports",exact:true}));
        await page.getByRole("button",{name:/Period:.*Match/}).waitFor();
        assert.equal(await page.locator(`[data-analysis-widget-id]:visible`).count()>0,true);
        assert.deepEqual(pageErrors,[]);
        console.log(JSON.stringify({viewport:width,calendar:"First team Week/Month, match/training, Cancel, Apply, Show in reports",touch:width<600}));
      } catch(error) {
        await page.screenshot({path:join(artifacts,`training-load-calendar-failed-${width}.png`)}).catch(()=>{});
        console.error(JSON.stringify({viewport:width,pageErrors,text:(await page.locator("body").innerText()).slice(-1500)}));
        throw error;
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
