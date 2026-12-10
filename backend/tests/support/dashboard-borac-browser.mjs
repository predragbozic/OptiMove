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

async function verifyRecordedMetricsScroll(page, context, width, artifacts, recordedMetrics) {
  const table = page.locator(".tl-results-table");
  const toolbar = page.locator(".tl-recorded-context");
  const click = async locator => width < 600 ? locator.tap() : locator.click();
  await table.locator("tbody tr").nth(13).waitFor({ state:"attached" });
  await click(toolbar.getByRole("button",{name:"Choose metrics"}));
  const picker=page.locator(".tl-metric-picker");
  for (const {id} of recordedMetrics.slice(0,13)) {
    const checkbox=picker.locator(`[data-metric-id="${id}"]`);
    if (!await checkbox.isChecked()) await checkbox.check();
  }
  await click(picker.getByRole("button",{name:"Done",exact:true}));
  await click(toolbar.getByRole("button",{name:"I pol",exact:true}));
  const sort = table.locator("thead [data-column='athlete']");
  await sort.focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(()=>document.activeElement?.dataset.column==="athlete");
  await page.keyboard.press("Enter");
  const geometry = () => table.evaluate(node=>{
    const scroller = document.querySelector("#content");
    const bar = scroller.querySelector(".tl-recorded-context");
    const header = node.tHead.rows[0].cells[0].getBoundingClientRect();
    const sidebar = node.querySelector(".tl-sticky-col").getBoundingClientRect();
    const firstRow = [...node.tBodies[0].rows].find(row=>row.getBoundingClientRect().bottom>header.bottom+1);
    const firstMetric = [...node.tHead.querySelectorAll("[data-recorded-column]")]
      .find(column=>column.getBoundingClientRect().right>sidebar.right+1);
    return {viewportTop:scroller.getBoundingClientRect().top, viewportLeft:scroller.getBoundingClientRect().left,
      barTop:bar.getBoundingClientRect().top, barBottom:bar.getBoundingClientRect().bottom, barLeft:bar.getBoundingClientRect().left, headerTop:header.top,
      stickyHeadTop:node.tHead.rows[0].cells[0].getBoundingClientRect().top, athleteLeft:sidebar.left, top:scroller.scrollTop,
      left:scroller.scrollLeft, documentScroll:document.scrollingElement.scrollTop,
      athlete:firstRow?.dataset.recordedAthlete, metric:firstMetric?.dataset.recordedColumn};
  });
  if (width < 600) {
    const cdp=await context.newCDPSession(page);
    const swipe=async (axis, distance)=>{
      const view=await page.locator("#content").boundingBox();
      const start={x:Math.round(view.x+view.width-32), y:Math.min(670,Math.round(view.y+view.height-58))};
      await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[start]});
      for (let delta=25;delta<=distance;delta+=25) {
        const touch={...start,[axis]:start[axis]-delta};
        await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[touch]});
      }
      await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    };
    await swipe("y",350);
    await swipe("y",175);
    await page.waitForFunction(()=>document.querySelector("#content").scrollTop>220);
    await swipe("x",125);
    await page.waitForFunction(()=>document.querySelector("#content").scrollLeft>20);
    // A native tap during momentum only stops the fling. Wait for settled frames.
    await page.locator("#content").evaluate(element=>new Promise(resolve=>{
      let last = "", stable = 0;
      function frame() {
        const position = `${element.scrollTop}:${element.scrollLeft}`;
        stable = position === last ? stable + 1 : 0;
        last = position;
        if (stable === 5) resolve();
        else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }));
  } else {
    await page.locator("#content").evaluate(el=>{
      const bar = el.querySelector(".tl-recorded-context");
      el.scrollTop += bar.getBoundingClientRect().top - el.getBoundingClientRect().top + 54;
      el.scrollLeft = 150;
    });
  }
  // Sticky header cells can move independently of the original thead rectangle.
  const before = await geometry();
  assert.ok(Math.abs(before.barTop-before.viewportTop)<2, JSON.stringify(before));
  assert.ok(Math.abs(before.stickyHeadTop-before.barBottom)<2, JSON.stringify(before));
  assert.ok(Math.abs(before.athleteLeft-before.viewportLeft)<2, JSON.stringify(before));
  assert.ok(Math.abs(before.barLeft-before.viewportLeft)<2, JSON.stringify(before));
  assert.equal(before.documentScroll,0);
  const target = await toolbar.getByRole("button",{name:"II pol",exact:true}).boundingBox();
  const point = [target.x + target.width / 2, target.y + target.height / 2];
  // Use viewport coordinates, since locator actions can scroll sticky controls back to their flow position.
  await page.mouse.click(...point);
  await toolbar.getByRole("button",{name:"II pol",exact:true,pressed:true}).waitFor();
  const after = await geometry();
  assert.equal(after.athlete,before.athlete, JSON.stringify({before,after}));
  if (before.left > 20) assert.equal(after.metric,before.metric);
  assert.equal(await table.getByRole("button",{name:"RPE",exact:true}).count(),0);
  await page.screenshot({path:join(artifacts,`recorded-metrics-${width}.png`)});
  console.log(JSON.stringify({recordedMetrics:width,before,after}));
}
export async function verifyTrainingLoadCalendarInBrowser({server,cookie,matchDate,dashboardId,matchId,trainingId,recordedMetrics,artifacts}) {
  const world={baseUrl:server.base,accounts:[{role:"team",sessionToken:cookie.slice("optimove_session=".length)}]};
  await mkdir(artifacts,{recursive:true});
  const browser=await launch();
  try {
    for (const width of [1366,390,320]) {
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
        await verifyRecordedMetricsScroll(page, context, width, artifacts, recordedMetrics);
        await click(page.getByRole("button",{name:/All activities that day/}));
        await click(session(trainingId));
        await page.locator(`[data-recorded-activity="${trainingId}"]`).waitFor();
        assert.deepEqual(await page.locator("#content").evaluate(node=>[node.scrollTop,node.scrollLeft]),[0,0]);
        await click(page.getByRole("button",{name:/All activities that day/}));
        await click(session(matchId));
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

export async function approveLinkedBoracTemplateInBrowser({ server, cookie, dashboard, artifacts }) {
  const world = { baseUrl: server.base, accounts: [{ role: "club_admin", sessionToken: cookie.slice("optimove_session=".length) }] };
  const browser = await launch();
  try {
    const { page, context, pageErrors } = await openAs(browser, world, "club_admin", 390);
    try {
      await openTrainingLoad(page);
      await page.getByRole("tab", { name: "Data & Analysis" }).click();
      const dashboards = page.getByRole("tab", { name: "Dashboards", exact: true });
      if (await dashboards.isVisible()) await dashboards.click();
      await page.locator('[data-action="training-load-analysis-open-picker"]').first().click();
      await page.locator('[data-dashboard-id="' + dashboard.id + '"]').first().click();
      await page.getByRole("button", { name: "Link to club", exact: true }).tap();
      const approval = page.getByRole("form", { name: "Approve dashboard settings" });
      await approval.waitFor();
      assert.match(await approval.textContent(), /Reference: .*match reference/i);
      assert.equal(await approval.locator("details").evaluate(element => element.open), false);
      assert.equal(await approval.getByText("Metrics that need attention").count(), 0);
      await approval.evaluate(element => element.scrollIntoView({ block: "center" }));
      await approval.screenshot({ path: join(artifacts, "borac-recommended-settings-390.png") });
      const route = "/api/training-load/dashboards/" + dashboard.id + "/clone";
      let confirmations = 0;
      page.on("request", request => {
        if (request.method() === "POST" && new URL(request.url()).pathname === route && request.postDataJSON()?.metricConfirmation) confirmations++;
      });
      const confirmed = page.waitForResponse(response => new URL(response.url()).pathname === route && response.request().postDataJSON()?.metricConfirmation);
      await approval.getByRole("button", { name: "Approve recommended settings", exact: true }).tap();
      const response = await confirmed;
      assert.equal(response.status(), 201, await response.text());
      assert.equal(response.request().postDataJSON().clubReference, "system");
      assert.equal(response.request().postDataJSON().linkTemplate, true);
      const created = await response.json();
      await page.getByText("Linked to source", { exact: true }).waitFor();
      assert.equal(confirmations, 1);
      assert.deepEqual(pageErrors, []);
      return created.dashboard;
    } finally { await context.close(); }
  } finally { await browser.close(); }
}

export async function verifyLinkedBoracReportInBrowser({ server, cookie, dashboard, matchDate, activityId, artifacts, systemPreview = false, platform = false, componentPreview = false }) {
  const role = platform ? "platform_admin" : systemPreview ? "club_admin" : "team_coach";
  const world = { baseUrl: server.base, accounts: [{ role, sessionToken: cookie.slice("optimove_session=".length) }] };
  const browser = await launch();
  try {
    for (const width of [1280, 390]) {
      const { page, context, pageErrors } = await openAs(browser, world, role, width);
      try {
        await page.clock.setFixedTime(new Date(matchDate + "T12:00:00"));
        await openTrainingLoad(page);
        await page.getByRole("tab", { name: "Data & Analysis" }).click();
        const dashboards = page.getByRole("tab", { name: "Dashboards", exact: true });
        if (await dashboards.isVisible()) await dashboards.click();
        await page.locator('[data-action="training-load-analysis-open-picker"]').first().click();
        await page.locator('[data-dashboard-id="' + dashboard.id + '"]').first().click();
        await page.getByRole("button", { name: /^Period:/ }).click();
        await page.getByRole("button", { name: /^Calendar Choose an activity$/ }).click();
        await page.getByRole("button", { name: "Choose activity", exact: true }).click();
        await page.locator('[data-action="training-load-calendar-select-activity"][data-activity-id="' + activityId + '"]').first().click();
        const matchQuery = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/query") && response.request().postDataJSON()?.activityId === activityId);
        await page.getByRole("button", { name: "Use this activity", exact: true }).click();
        const matchResponse = await matchQuery;
        assert.equal(matchResponse.status(), 200);
        if (systemPreview || platform) {
          const request = matchResponse.request().postDataJSON();
          assert.deepEqual(request.shellFilter?.teamIds ?? [], [], "Calendar match works without selecting a team");
        }
        if (systemPreview) await page.getByRole("status").filter({ hasText: "Live preview" }).waitFor();
        if (componentPreview) {
          const component = page.getByRole("combobox", {name:"Analysis component filter"});
          const chart = page.locator(".tl-analysis-sizing-radar optimove-dashboard-chart").first();
          const rows = page.locator(".tl-analysis-widget table tbody tr");
          for (const [index,labels] of [["I pol","II pol"],["I pol"],["II pol"]].entries()) {
            if (index) {
              if (!await component.isVisible()) {
                await page.getByRole("button", {name:/^Period:/}).click();
                const calendar = page.getByRole("button", {name:/^Calendar Choose an activity$/});
                if (await calendar.isVisible()) await calendar.click();
              }
              const halfId = await component.locator("option").filter({hasText:new RegExp("^"+labels[0]+"$")}).getAttribute("value");
              const loaded=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith("/query")
                && response.request().postDataJSON()?.componentId===halfId);
              await component.selectOption(halfId);
              assert.equal((await loaded).status(),200);
            }
            await page.waitForFunction(expected=> {
              const element=document.querySelector(".tl-analysis-sizing-radar optimove-dashboard-chart");
              return element && JSON.parse(element.dataset.chart).option.series[0].data.slice(1).map(item=>item.name).join()===expected.join();
            },labels);
            assert.equal(await rows.count(), labels.length);
            assert.deepEqual(await rows.locator("th").allTextContents(),labels);
            const cells=await rows.locator("td").allTextContents();
            assert.equal(cells.length,7*labels.length);
            assert.ok(cells.every(cell=>cell.trim() && Number.isFinite(Number(cell.trim()))));
            const data=await chart.evaluate(element=>JSON.parse(element.dataset.chart));
            assert.equal(data.option.radar.indicator.length,7);
            assert.ok(data.option.series[0].data.every(item=>item.value.length===7 && item.value.every(Number.isFinite)));
            await chart.locator("canvas, svg").first().waitFor({state:"attached"});
            await page.screenshot({path:join(artifacts,"borac-component-"+width+"-"+index+".png"),fullPage:true});
          }
          assert.deepEqual(pageErrors,[]);
          continue;
        }
        const list = page.locator(".tl-analysis-widget table tbody").first();
        await list.locator("tr").nth(13).waitFor({ state: "attached" });
        assert.equal(await list.locator("tr").count(), 14);
        const chart = page.locator(".tl-analysis-sizing-radar optimove-dashboard-chart").first();
        await chart.waitFor({ state: "visible" });
        const chartData = await chart.evaluate(element => JSON.parse(element.dataset.chart));
        assert.ok(chartData.axes.length >= 3);
        assert.ok(chartData.axes.every(axis => axis.gameReference > 0 && Number.isFinite(axis.percentage)));
        await chart.locator("canvas, svg").first().waitFor({ state: "attached" });
        assert.match(await page.locator(".tl-analysis-sizing-radar figcaption").first().textContent(), /game reference \(100%\).*(match reference|Game Reference – Borac)/i);
        const prefix = platform ? "borac-platform" : systemPreview ? "borac-system-preview" : "borac-linked";
        await page.screenshot({ path: join(artifacts, prefix + "-report-" + width + ".png"), fullPage: true });
        await chart.screenshot({ path: join(artifacts, prefix + "-radar-" + width + ".png") });
        assert.deepEqual(pageErrors, []);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}

export function verifyBoracComponentPreviewInBrowser(options) {
  return verifyLinkedBoracReportInBrowser({...options,systemPreview:true,componentPreview:true});
}
