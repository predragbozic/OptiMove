import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { fitnessWorld } from "../../backend/tests/support/fitness-world.mjs";
import { launch, openAs, openSettings, openSettingsSection } from "../lib/browser.mjs";

let env, world, browser;
before(async () => {
  env = await fitnessWorld();
  world = { baseUrl:env.http.base, accounts:Object.entries(env.cookies).map(([role,value])=>({role,sessionToken:value.split("=")[1]})) };
  browser = await launch();
});
after(async()=>{ await browser?.close(); await env?.close(); });

for (const width of [1280,360,375,390]) test("Athletes · " + width,async()=>{
  const { context, page, pageErrors } = await openAs(browser, world, "coach", width);
  page.setDefaultTimeout(6500);
  const app = page.locator(".af");
  const action = name=>app.getByRole("button",{name,exact:true});
  const click = name=>width<600?action(name).tap():action(name).click();
  const overflow = async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
  const shot = async label => {
    if (process.env.FITNESS_EVIDENCE) await app.screenshot({path:process.env.FITNESS_EVIDENCE+"/fitness-"+width+"-"+label+".png"});
  };
  try {
    await openSettings(page);
    if (!(await app.count())) await openSettingsSection(page,"athletes");
    await click("Detailed");
    await action("Fitness · Ana Kostić").waitFor();
    await overflow();
    if (width===1280) {
      await click("Basic");
      let release;
      const hold=new Promise(resolve=>{release=resolve;});
      await page.route("**/api/athlete-fitness/*",async route=>{await hold;await route.continue();},{times:1});
      await click("Detailed");
      try {
        await app.getByText("Loading team…").waitFor();
        assert.equal(await action("Fitness · Ana Kostić").count(),0);
      } finally { release(); }
      await action("Fitness · Ana Kostić").waitFor();
    }
    await click("Columns");
    await app.getByLabel("Source",{exact:true}).check();
    await click("Done");
    await click("Fitness · Ana Kostić");
    if (width===1280) {
      await app.getByLabel("Full training week (h)").fill("10");
      await app.getByLabel(/Average hours per week/).fill("9");
      await app.getByLabel(/Possible · last 6/).fill("0");
      await click("Use manual rating");
      await app.getByText(/Only the rating will be saved/).waitFor();
      await click("Estimate");
      await app.getByLabel(/Played · last 6/).fill("360");
      await app.getByLabel(/Possible · last 6/).fill("1800");
      assert.ok(await action("Confirm estimate").isDisabled());
      await app.getByLabel(/Played · 7–12/).fill("1080");
      await app.getByLabel(/Possible · 7–12/).fill("1800");
      await app.getByLabel(/Regular seasons/).fill("4");
      await app.getByText("71.2 / 100",{exact:true}).waitFor();
      await shot("estimate");
      for (const purpose of ["press","control"]) {
        await app.locator(".af-edit select").first().selectOption(purpose);
        assert.equal(await action("Confirm estimate").count(),0);
        await click("Return to general");
      }
      await click("Confirm estimate");
      await app.getByText("71.2 / 100",{exact:true}).waitFor();
      await click("Fitness · Ana Kostić");
    }
    await click("Enter manually");
    const input = app.getByLabel("Value · Ana Kostić");
    await input.fill("82,5");
    const slider=app.getByLabel("Slider · Ana Kostić");
    assert.equal(await slider.inputValue(),"82.5");
    await slider.press("End");
    assert.equal(await input.inputValue(),"100");
    await input.fill("82,5");
    await overflow();await shot("manual");
    await input.fill(String(80+width%11));
    await click("Save manual rating");
    await app.getByText(String(80+width%11)+" / 100",{exact:true}).first().waitFor();
    await click("Group entry");

    const row = name=>app.locator("[data-af-row]").filter({hasText:name});
    const empty=app.getByLabel("Empty fields only");
    assert.ok(await row("Ana Kostić").getByRole("checkbox").isDisabled());
    await empty.uncheck();
    await row("Igor Ilić").getByRole("checkbox").check();
    await row("Zoran Antić").getByRole("checkbox").check();
    await app.getByLabel("Value · Shared").fill(String(70+width%9));
    await click("Apply to 2");
    await overflow();await shot("group");
    await click("Review changes");
    assert.equal(await app.locator(".af-delta").count(),2);
    await click("Back to editing");
    await click("Reset");
    await row("Igor Ilić").evaluate(el=>el.scrollIntoView({block:"center"}));
    const a=await row("Ana Kostić").locator(".af-pull").boundingBox();
    const b=await row("Marko Šarić").locator(".af-pull").boundingBox();
    if(width<600){
      const cdp=await context.newCDPSession(page);
      const send=(type,y)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:a.x+20,y}]});
      await send("touchStart",a.y+20);
      for(let i=1;i<=12;i++)await send("touchMove",a.y+20+(b.y-a.y)*i/12);
      await send("touchEnd");
    } else {
      await page.mouse.move(a.x+20,a.y+20);await page.mouse.down();await page.mouse.move(b.x+20,b.y+20,{steps:12});await page.mouse.up();
    }
    assert.equal(await row("Marko Šarić").locator('input[type=text]').inputValue(),String(80+width%11));
    await click("Review changes");
    assert.equal(await app.locator(".af-delta").count(),2);
    if (width===360) {
      await page.route("**/api/athlete-fitness/*",route=>route.abort(),{times:1});
      await click("Confirm changes (2)");
      await app.getByText(/Could not confirm/).waitFor();
      assert.equal(await app.locator(".af-delta").count(),2);
    }
    await click("Confirm changes (2)");
    await app.getByText(/Saved · 2/).waitFor();
    await action("Fitness · Ana Kostić").waitFor();
    await shot("roster");
    await app.getByPlaceholder("Name or ID").fill("Igor");
    await click("Group entry");
    assert.equal(await app.locator("[data-af-row]").count(),1);
    await app.getByLabel("Field",{exact:true}).selectOption("usual");
    await app.getByLabel("Empty fields only").uncheck();
    await row("Igor Ilić").getByRole("checkbox").check();
    await app.getByLabel("Value · Shared").fill(String(8+width%11));
    await click("Apply to 1");
    await click("Review changes");
    await click("Confirm changes (1)");
    await app.getByText(/Saved · 1/).waitFor();
    assert.deepEqual(pageErrors,[]);
  } catch (error) {
    console.log("Screen", (await page.locator("body").innerText()).slice(-960), pageErrors);
    throw error;
  } finally { await context.close(); }
});
