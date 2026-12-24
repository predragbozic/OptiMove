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
    for(const field of ["Date of birth","Position","Team matches · last 6 months","Minutes played · last 6 months"])
      await app.getByLabel(field,{exact:true}).uncheck();
    await app.getByLabel("Source",{exact:true}).check();
    await click("Done");
    await click("Fitness · Ana Kostić");
    if (width===1280) {
      await app.getByLabel("Full training week (h)").fill("10");
      await app.getByLabel(/Average hours per week/).fill("9");
      await app.getByLabel("Team matches · Last 6 months").fill("0");
      await click("Use manual rating");
      await app.getByLabel("Save training changes with the rating").uncheck();
      await app.getByText(/Only the rating will be saved/).waitFor();
      await click("Estimate");
      await click("Enter total minutes · Last 6 months");
      await app.getByLabel(/Minutes played · Last 6/).fill("360");
      await app.getByLabel(/Team minutes · Last 6/).fill("1800");
      assert.ok(await action("Confirm estimate").isDisabled());
      await app.getByLabel("Team matches · Previous 6 months").fill("0");
      await app.getByText(/100% of match rhythm/).waitFor();
      await click("Enter total minutes · Previous 6 months");
      await app.getByLabel(/Minutes played · Previous 6/).fill("1080");
      await app.getByLabel(/Team minutes · Previous 6/).fill("1800");
      await app.getByLabel(/Regular seasons/).fill("4");
      await app.getByText("71.2 / 100",{exact:true}).waitFor();
      await shot("estimate");
      for (const purpose of ["press","control"]) {
        await app.getByLabel("Purpose",{exact:true}).selectOption(purpose);
        assert.equal(await action("Confirm estimate").count(),0);
        await click("Return to general");
      }
      await click("Confirm estimate");await click("Save changes");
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
    await click("Save manual rating");await click("Save changes");
    await app.getByText(String(80+width%11)+" / 100",{exact:true}).first().waitFor();
    await click("Group entry");await click("Apply to multiple");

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
      await click("Save for 2 athletes");
      await app.getByText(/Could not confirm/).waitFor();
      assert.equal(await app.locator(".af-delta").count(),2);
    }
    await click("Save for 2 athletes");
    await app.getByText(/Saved · 2/).waitFor();
    await action("Fitness · Ana Kostić").waitFor();
    await shot("roster");
    await app.getByPlaceholder("Name or ID").fill("Igor");
    await click("Group entry");await click("Apply to multiple");
    assert.equal(await app.locator("[data-af-row]").count(),1);
    await app.getByLabel("Field",{exact:true}).selectOption("usual");
    await app.getByLabel("Empty fields only").uncheck();
    await row("Igor Ilić").getByRole("checkbox").check();
    await app.getByLabel("Full training week (h) · Shared").fill(String(8+width%11));
    await click("Apply to 1");
    await click("Review changes");
    await click("Save for 1 athlete");
    await app.getByText(/Saved · 1/).waitFor();
    assert.deepEqual(pageErrors,[]);
  } catch (error) {
    console.log("Screen", (await page.locator("body").innerText()).slice(-960), pageErrors);
    throw error;
  } finally { await context.close(); }
});

// Drive the same visibility and page lifecycle events as an inactive browser tab.
// The previous editor must not be usable while any actor/team check is pending.
const visibility = (page,hidden) => page.evaluate(value=>{
  Object.defineProperty(document,"hidden",{value,configurable:true});
  document.dispatchEvent(new Event("visibilitychange"));
},hidden);
test("return to the roster rechecks identity and permissions before revealing any draft",async()=>{
  const { page, context, pageErrors }=await openAs(browser,world,"coach",1280);
  page.setDefaultTimeout(6000);
  try {
    await openSettings(page);
    const app=page.locator(".af"),host=page.locator("[data-fitness-host]");
    const click=name=>app.getByRole("button",{name,exact:true}).click();
    if (!(await app.count())) await openSettingsSection(page,"athletes");
    await click("Detailed"); await click("Fitness · Ana Kostić");
    await click("Enter manually");
    const draft=app.getByLabel("Value · Ana Kostić",{exact:true});
    await draft.fill("77.5");
    const hold=async (path)=>{
      let release,notify;
      const done=new Promise(r=>{release=r;});
      const started=new Promise(r=>{notify=r;});
      await page.route(path,async r=>{notify();await done;await r.continue().catch(()=>{});},{times:1});
      return {started,release};
    };
    const me=await hold("**/api/auth/me"),fresh=await hold("**/api/athlete-fitness/*");
    await visibility(page,true);
    assert.equal(await host.isVisible(),false);
    assert.equal(await host.evaluate(el=>el.inert),true);
    await visibility(page,false);
    await me.started;
    assert.equal(await draft.isVisible(),false);
    me.release();
    await fresh.started;
    assert.equal(await draft.isVisible(),false);
    fresh.release();
    await draft.waitFor();
    assert.equal(await draft.inputValue(),"77.5");
    await click("Cancel");await click("Discard");
    await click("Group entry");await click("Apply to multiple");
    await app.getByLabel("Empty fields only").uncheck();
    await app.getByLabel("Value · Ana Kostić",{exact:true}).fill("73");
    await click("Review changes");
    const old=await hold("**/api/athlete-fitness/*");
    await visibility(page,true);
    await visibility(page,false);await old.started;
    await visibility(page,true);
    const token=world.accounts.find(a=>a.role==="admin").sessionToken;
    await context.addCookies([{name:"optimove_session",value:token,url:world.baseUrl}]);
    const changed=await hold("**/api/auth/me");
    await visibility(page,false);await changed.started;
    old.release();
    assert.equal(await app.isVisible(),false);
    changed.release();
    await page.locator(".workspace-conflict").waitFor();
    assert.equal(await app.isVisible(),false);
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test("a filtered team never carries the unfiltered access action",async()=>{
  const {page,context,pageErrors}=await openAs(browser,world,"admin",1280);
  page.setDefaultTimeout(6000);
  try {
    await openSettings(page);
    const app=page.locator(".af");
    if (!(await app.count())) await openSettingsSection(page,"athletes");
    const access=page.locator('.organization-browser-head [data-action="organization-toggle-athlete-access"]');
    await app.getByText("Detailed",{exact:true}).click();
    await app.getByLabel("Fitness team").selectOption(env.youth);
    await app.getByRole("button",{name:"Fitness · Ana Kostić"}).waitFor();
    await app.getByPlaceholder("Name or ID").fill("Ana");
    await app.locator("select").last().selectOption("empty");
    assert.equal(await app.locator("tbody tr").count(),1);
    assert.equal(await access.isVisible(),false);
    assert.ok(await access.isDisabled());
    await app.getByText("Memberships & logins",{exact:true}).click();
    await access.click();
    await page.locator(".athlete-access-modal").getByText(/Applies to all 4 athletes/).waitFor();
    assert.equal((await page.locator("[data-organization-access-form]").getAttribute("data-athlete-ids")).split(",").length,4);
    await visibility(page,true);
    assert.equal(await page.locator(".athlete-access-modal").isVisible(),false);
    let resume;
    const delayed=new Promise(r=>{resume=r;});
    await page.route("**/api/auth/me",async r=>{await delayed;await r.continue();},{times:1});
    await visibility(page,false);
    assert.equal(await page.locator(".athlete-access-modal").isVisible(),false);
    resume();
    await page.locator(".athlete-access-modal").waitFor();
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

test("a slow initial list cannot replace the newly verified rating",async()=>{
  const {page,context,pageErrors}=await openAs(browser,world,"coach",1280);
  page.setDefaultTimeout(6000);
  try {
    await openSettings(page);
    const app=page.locator(".af");
    if (!(await app.count())) await openSettingsSection(page,"athletes");
    let release,notify,finished;
    const slow=new Promise(r=>{release=r;});
    const firstRead=new Promise(r=>{notify=r;});
    const done=new Promise(r=>{finished=r;});
    await page.route("**/api/athlete-fitness/*",async r=>{
      const reply=await r.fetch();
      notify(await reply.json());
      await slow;
      try {await r.fulfill({response:reply});} catch { /* already aborted on hide */ }
      finished();
    },{times:1});
    await app.getByText("Detailed",{exact:true}).click();
    const prior=await firstRead;
    await visibility(page,true);
    const person=prior.rows.find(p=>p.id===env.ids[0]);
    const response=await env.call("coach",env.team,{kind:"manual",requestId:crypto.randomUUID(),context:prior.context,
      // Use the same effective date as the latest rating, including after local midnight.
      date:person.history[0]?.date??new Date().toISOString().slice(0,10),rows:[{id:person.id,revision:person.revision,value:95.1}]});
    assert.equal(response.status,200,response.text);
    await visibility(page,false);
    await app.getByText("95.1 / 100",{exact:true}).waitFor();
    release();await done;
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.equal(await app.getByText("95.1 / 100",{exact:true}).count(),1);
    assert.deepEqual(pageErrors,[]);
  } finally {await context.close();}
});

for (const width of [1280,360,375,390]) test("Athletes V6 · "+width, async()=>{
  const {page,context,pageErrors}=await openAs(browser,world,"coach",width);
  page.setDefaultTimeout(5500);
  const app=page.locator(".af");
  const action=name=>app.getByRole("button",{name,exact:true});
  const hit=name=>width===1280?action(name).click():action(name).tap();
  const box=name=>app.getByLabel(name,{exact:true});
  const row=name=>app.locator("[data-af-row]").filter({hasText:name});
  const ana="Ana Kostić",igor="Igor Ilić",marko="Marko Šarić";
  const check=async label=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.deepEqual(await app.locator("input:visible, select:visible").evaluateAll(xs=>xs.filter(x=>parseFloat(getComputedStyle(x).fontSize)<16).map(x=>[x.type,x.getAttribute("aria-label"),getComputedStyle(x).fontSize])),[]);
    if(process.env.FITNESS_EVIDENCE)await app.screenshot({path:process.env.FITNESS_EVIDENCE+"/v6-"+width+"-"+label+".png"});
  };
  try{
    await openSettings(page);
    if(!(await app.count()))await openSettingsSection(page,"athletes");
    await hit("Detailed");
    await hit("Fitness · Zoran Antić");
    const recent=box("Minutes played · Last 6 months"), games=box("Team matches · Last 6 months");
    await games.fill("");await recent.fill("630");
    await app.getByText(/630 min entered/).first().waitFor();
    await box("Full training week (h)").fill("8");
    await app.getByLabel(/Average hours per week/).fill("6.5");
    await app.getByLabel(/Regular seasons/).fill("");
    await box("Team matches · Previous 6 months").fill("");
    await box("Minutes played · Previous 6 months").fill("");
    const duration=box("Minutes per match · Last 6 months");
    const existing=(await env.call("coach")).body.rows.find(p=>p.id===env.ids[3]).inputs.recentLength;
    assert.equal(await duration.inputValue(),String(existing??97));
    await duration.fill("97");
    await games.fill("10");await app.getByText("50.6–83 / 100",{exact:true}).waitFor();
    await app.getByText("This range reflects missing information and cannot be saved as a rating.",{exact:true}).waitFor();
    assert.ok(await action("Confirm estimate").isDisabled());
    assert.ok(await action("Review inputs only").isEnabled());
    await check("range");
    await hit("Add missing details");
    assert(await box("Team matches · Previous 6 months").evaluate(el=>el===document.activeElement));
    await hit("Review inputs only");await hit("Save changes");
    await app.getByText(/Saved · 1/).waitFor();
    await hit("Fitness · Zoran Antić");
    assert.equal(await games.inputValue(),"10");
    assert.equal(await recent.inputValue(),"630");
    await box("Minutes per match · Last 6 months").fill("80");
    await app.getByText(/630 of 800 min · 78.8%/).first().waitFor();
    await hit("Enter manually");await box("Value · Zoran Antić").fill("75.5");
    await hit("Save manual rating");await hit("Save changes");
    await app.getByText(/Saved · 1/).waitFor();
    await hit("Columns");await box("Minutes played · last 6 months").check();
    await box("Team matches · last 6 months").check();await hit("Done");
    const search=app.getByPlaceholder("Name or ID");
    await search.fill("Ana");await box("Select "+ana).check();
    await search.fill("Igor");await box("Select "+igor).check();
    await search.fill("");await box("Select "+marko).check();
    await hit("Group entry (3)");await hit("Apply to multiple");
    await box("Field").selectOption("recentMax");
    await box("Empty fields only").uncheck();
    const count=app.locator(".af-common").getByLabel(/^Team matches/);
    await count.fill(String(12+[1280,360,375,390].indexOf(width)));await hit("Apply to 3");
    await row(marko).getByRole("checkbox").uncheck();
    await row(igor).getByLabel(/^Minutes played/).fill(String(230+width%9));
    await check("group");
    await hit("Review changes");
    assert.equal(await app.locator(".af-delta").count(),2);
    assert.equal(await app.getByText(marko,{exact:true}).count(),0);
    await check("review");await hit("Save for 2 athletes");
    await app.getByText(/Saved · 2/).waitFor();
    await hit("Fitness · "+igor);
    assert.equal(await games.inputValue(),String(12+[1280,360,375,390].indexOf(width)));
    assert.equal(await recent.inputValue(),String(230+width%9));
    await hit("Membership and permissions · "+igor);
    const modal=page.locator(".organization-edit-modal");
    await modal.waitFor();
    assert.equal(await modal.locator(".athlete-access-form input[type=checkbox]").count(),17);
    await modal.getByRole("button",{name:"Close",exact:true}).first().click();
    await games.waitFor();
    assert.equal(await games.inputValue(),String(12+[1280,360,375,390].indexOf(width)));
    assert.deepEqual(pageErrors,[]);
  }catch(error){
    console.log("V6 screen",(await page.locator("body").innerText()).slice(-1000),pageErrors);
    throw error;
  }finally{await context.close();}
});

test("preserve direct totals and personal schedule edits when the selection changes",async()=>{
  const {page,context,pageErrors}=await openAs(browser,world,"coach",1280);
  page.setDefaultTimeout(5000);
  const app=page.locator(".af");
  const button=name=>app.getByRole("button",{name,exact:true});
  const hit=name=>button(name).click(), box=name=>app.getByLabel(name,{exact:true});
  const player="Marko Šarić", igor="Igor Ilić";
  try {
    await openSettings(page);
    if(!(await app.count()))await openSettingsSection(page,"athletes");
    await hit("Detailed");
    for(const n of ["700","850"]){
      await hit("Fitness · "+player);
      if(n==="700")await hit("Enter total minutes · Previous 6 months");
      await box("Team minutes · Previous 6 months").fill(n);
      await hit("Use match count · Previous 6 months");
      await hit("Review inputs only");
      assert.equal(await app.getByRole("heading",{name:/Review changes/}).evaluate(x=>document.activeElement===x),true);
      assert((await app.innerText()).includes("→ "+n));
      await hit("Back to editing");
      assert(await button("Review inputs only").evaluate(x=>document.activeElement===x));
      await hit("Review inputs only");await hit("Save changes");await app.getByText(/Saved · 1/).waitFor();
    }
    await hit("Columns");await box("Team matches · previous 6 months").check();await hit("Done");
    await box("Select "+player).check();await box("Select "+igor).check();
    await hit("Group entry (2)");await hit("Apply to multiple");await box("Field").selectOption("oldMax");
    const row=name=>app.locator("[data-af-row]").filter({hasText:name});
    const team=row(player), second=row(igor);
    assert.equal(await team.getByLabel(/^Team minutes/).inputValue(),"850");
    await team.getByRole("button",{name:/Use match count/}).click();
    await app.locator(".af-common").getByLabel(/^Team matches/).fill("10");
    assert(await button("Apply to 1").isEnabled());
    await hit("Apply to 1");
    assert.equal(await team.locator('[data-key="oldMax"]').getByLabel(/^Team matches/).inputValue(),"");
    await second.locator('[data-key="oldMax"]').getByLabel(/^Minutes per match/).fill("80");
    await second.getByRole("checkbox").uncheck();
    assert.equal(await second.locator('[data-key="oldMax"]').getByLabel(/^Team matches/).inputValue(),"");
    assert.equal(await second.locator('[data-key="oldMax"]').getByLabel(/^Minutes per match/).inputValue(),"80");
    assert(await button("Review changes").isDisabled());
    await box("Empty fields only").uncheck();
    await team.locator('[data-key="oldMax"]').getByLabel(/^Team matches/).fill("8");
    await hit("Apply to 1");
    assert.equal(await team.locator('[data-key="oldMax"]').getByLabel(/^Team matches/).inputValue(),"10");
    await team.locator('[data-key="oldMax"]').getByLabel(/^Minutes per match/).fill("80");
    await team.getByRole("checkbox").uncheck();
    assert.equal(await team.locator('[data-key="oldMax"]').getByLabel(/^Team matches/).inputValue(),"8");
    assert.equal(await team.locator('[data-key="oldMax"]').getByLabel(/^Minutes per match/).inputValue(),"80");
    await hit("Review changes");
    assert((await app.innerText()).includes("8 × 80 = 640 min"));
    assert.equal(await app.locator(".af-delta").count(),1);
    await hit("Save for 1 athlete");await app.getByText(/Saved · 1/).waitFor();
    await hit("Fitness · "+player);
    assert.equal(await box("Team matches · Previous 6 months").inputValue(),"8");
    assert.equal(await box("Minutes per match · Previous 6 months").inputValue(),"80");
    assert.deepEqual(pageErrors,[]);
  } catch(error) {
    console.log("Schedule screen",(await app.innerText()).slice(-1100));throw error;
  } finally {await context.close();}
});

test("changing group members replaces the filtered roster selection and keeps other edits",async()=>{
  const {page,context,pageErrors}=await openAs(browser,world,"coach",360);
  page.setDefaultTimeout(5500);
  const app=page.locator(".af");
  const tap=name=>app.getByRole("button",{name,exact:true}).tap();
  const box=name=>app.getByLabel(name,{exact:true});
  const ana="Ana Kostić",igor="Igor Ilić",marko="Marko Šarić";
  try {
    await openSettings(page);
    if(!(await app.count()))await openSettingsSection(page,"athletes");
    await tap("Detailed");
    const search=app.getByPlaceholder("Name or ID");
    await search.fill("Ana");await box("Select "+ana).check();
    await tap("Group entry (1)");await tap("Change athletes (1)");
    await box(ana).uncheck();await box(igor).check();await tap("Apply selection (1)");
    assert.equal(await app.locator("[data-af-row]").count(),1);
    assert(!(await app.innerText()).includes("Ana"));
    await tap("← Athletes");
    assert.equal(await search.inputValue(),"");
    assert(await box("Select "+igor).isChecked());
    assert(!(await box("Select "+ana).isChecked()));
    await tap("Group entry (1)");
    assert.equal(await app.locator("[data-af-row]").count(),1);
    await box("Value · "+igor).fill("66.4");
    await tap("Change athletes (1)");await box(marko).check();await tap("Apply selection (2)");
    assert.equal(await box("Value · "+igor).inputValue(),"66.4");
    await tap("Review changes");
    assert.equal(await app.locator(".af-delta").count(),1);
    assert((await app.innerText()).includes(igor));
    assert(!(await app.innerText()).includes(marko));
    assert.deepEqual(pageErrors,[]);
  }finally{await context.close();}
});

for (const width of [360,1280]) test("Basic resets the roster filter after changing members · "+width,async()=>{
  const {page,context,pageErrors}=await openAs(browser,world,"coach",width);
  page.setDefaultTimeout(5500);
  const app=page.locator(".af");
  const hit=name=>{
    const button=app.getByRole("button",{name,exact:true});
    return width===360?button.tap():button.click();
  };
  const box=name=>app.getByLabel(name,{exact:true});
  const search=page.locator('[data-athlete-filter="settings-athletes"]:visible');
  const visible=page.locator('[data-athlete-filter-row="settings-athletes"]:visible');
  const ana="Ana Kostić",igor="Igor Ilić";
  try {
    await openSettings(page);
    if(!(await app.count()))await openSettingsSection(page,"athletes");
    await search.waitFor();
    assert.equal(await visible.count(),4);
    await search.fill("Ana");
    assert.equal(await visible.count(),1);
    await hit("Group entry");await hit("Change athletes (1)");
    await box(ana).uncheck();await box(igor).check();await hit("Apply selection (1)");
    if(width===360){
      const before=(await env.call("coach")).body.rows;
      await box("Value · "+igor).fill("61.7");
      await hit("Review changes");await hit("Save for 1 athlete");
      await app.getByText(/Saved · 1/).waitFor();
      const after=(await env.call("coach")).body.rows;
      assert.equal(after.find(p=>p.id===env.ids[1]).history[0].level,61.7);
      assert.deepEqual(after.filter(p=>p.id!==env.ids[1]),before.filter(p=>p.id!==env.ids[1]));
    }else{
      await hit("← Athletes");await hit("Clear selection");
    }
    await search.waitFor();
    assert.equal(await search.inputValue(),"");
    assert.equal(await visible.count(),4);
    assert.deepEqual(pageErrors,[]);
  }finally{await context.close();}
});
