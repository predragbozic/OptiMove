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


for (const width of [1280,360]) test("Roster V7 · " + width,async()=>{
  const {context,page,pageErrors}=await openAs(browser,world,"coach",width);
  page.setDefaultTimeout(6500);
  const app=page.locator(".af");
  const click=name=>app.getByRole("button",{name,exact:true}).click();
  const check=async label=>{
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(process.env.FITNESS_EVIDENCE) await app.screenshot({path:process.env.FITNESS_EVIDENCE+"/roster-"+width+"-"+label+".png"});
  };
  const person=width===1280?"Ana Kostić":"Zoran Antić", other=width===1280?"Marko Šarić":"Igor Ilić";
  const birthday=width===1280?"2002-02-03":"2001-07-28";
  const id="ROSTER-"+width;
  const latest=async()=>(await env.call("coach")).body.rows;
  try{
    if(width===1280){
      const menu=page.locator("#athletesToggle");
      await page.locator("#athleteList .af-sidebar").waitFor({state:"attached"});
      await page.locator("body:not(.login-mode)").waitFor();
      if(await menu.getAttribute("aria-expanded")!=="true")await menu.click();
      await page.locator("#athleteList").getByRole("button",{name:"Edit roster",exact:true}).click();
    }else{
      await openSettings(page);
      if(!await app.count())await openSettingsSection(page,"athletes");
      await click("Edit roster");
    }
    await app.getByRole("button",{name:"Edit profile · "+person}).waitFor();
    await check("overview");
    if(width===1280)assert(await app.locator(".af-scroll").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await click("Edit profile · "+person);
    const birth=app.getByLabel("Date of birth",{exact:true});
    assert.equal(await birth.inputValue(),"2003-10-19");
    await birth.fill(birthday);
    await check("profile");
    await click("Review changes");
    await app.getByText(/including other clubs/).waitFor();
    await click("Save changes");
    await app.getByText(/Saved · 1/).waitFor();
    assert.equal((await latest()).find(p=>p.fullName===person).birthDate,birthday);
    await app.getByRole("button",{name:"Edit profile · "+person}).waitFor();
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.rosterId),(await latest()).find(p=>p.fullName===person).id);
    await click("Group entry");
    const row=name=>app.locator("[data-af-row]").filter({hasText:name});
    const r=row(person), second=row(other);
    const field=k=>r.locator('[data-key="'+k+'"]');
    await r.waitFor();
    assert.equal(await field("birthDate").locator("input").inputValue(),birthday);
    await check("entry");
    await click("Matches");
    if(width===1280){
      const duration=field("recentMax").getByLabel(/^Minutes per match/);
      await duration.evaluate(el=>{
        const clipboardData=new DataTransfer();
        clipboardData.setData("text/plain","90\n80");
        el.dispatchEvent(new ClipboardEvent("paste",{clipboardData,bubbles:true,cancelable:true}));
      });
      assert.equal(await duration.inputValue(),"90");
      assert.equal(await app.locator('[data-af-row="1"]').getByLabel(/^Minutes per match.*last 6 months/).inputValue(),"80");
      await click("Undo");
    }
    await field("recentMax").getByLabel(/^Team matches/).fill("10");
    assert.equal(await field("recentMax").getByLabel(/^Minutes per match/).inputValue(),"97");
    await field("recent").locator("input").fill("1200");
    await app.getByRole("button",{name:"Fix entry · "+person}).click();
    assert.equal(await r.getByRole("alert").evaluate(x=>x===document.activeElement),true);
    await field("recent").locator("input").fill("630");
    await field("oldMax").getByLabel(/^Team matches/).fill("6");
    await field("oldMax").getByLabel(/^Minutes per match/).fill("90");
    await field("old").locator("input").fill("320");
    await check("matches");
    await click("All fields");
    const expected=["birthDate","positionId","foot","fullName","externalId","imageUrl","recentMax","recent","oldMax","old","usual","total","group","individual","week","maximum","seasons","breakWeeks","participation","positionYears","league","topLeague","change","level"];
    assert.deepEqual(await r.locator("[data-key]").evaluateAll(cells=>cells.map(x=>x.dataset.key)),expected);
    assert.equal(await r.getByRole("button",{name:/Copy Date of birth/}).count(),0);
    const position=field("positionId").locator("select");
    const [positionId]=await position.selectOption({index:1});
    await field("foot").locator("select").selectOption("Left");
    const name=person+" Test",image="https://example.invalid/portrait-"+width+".png";
    await page.route("https://example.invalid/**",route=>route.fulfill({status:204}));
    const values={usual:8,total:6.5,week:5,maximum:10,seasons:3,breakWeeks:2,participation:70,positionYears:6,league:"D2",topLeague:"D1",change:"D1 to D2"};
    for(const [key,value] of Object.entries({fullName:name,imageUrl:image,externalId:id,...values})){
      await field(key).locator("input").fill(String(value));
    }
    await field("level").getByLabel("Value · "+person).fill("78.5");
    await second.locator('[data-key="birthDate"] input').fill("2004-12-31");
    await second.locator('[data-key="group"] input').fill("4");
    await second.locator('[data-key="individual"] input').fill("2.5");
    await click("Review changes");
    await app.getByText(/including other clubs/).waitFor();
    await check("review");
    await click("Save for 2 athletes");
    await app.getByText(/Saved · 2/).waitFor();
    const data=await latest(), saved=data.find(p=>p.externalId===id),secondSaved=data.find(p=>p.fullName===other);
    assert.equal(saved.fullName,name);assert.equal(saved.imageUrl,image);assert.equal(saved.positionId,positionId);
    assert.equal(saved.birthDate,birthday);
    assert.deepEqual(saved.inputs,{...values,recentGames:10,recentLength:97,recentMax:970,recent:630,oldGames:6,oldLength:90,oldMax:540,old:320,foot:"Left"});
    assert.equal(saved.history[0].level,78.5);
    assert.equal(secondSaved.birthDate,"2004-12-31");
    assert.deepEqual(secondSaved.inputs,{group:4,individual:2.5});
    await app.getByPlaceholder("Name or ID").fill(id);
    await click("Membership and permissions · "+name);
    const dialog=page.locator(".organization-edit-modal");
    assert.equal(await dialog.locator("input[name=athleteId]").inputValue(),id);
    await dialog.getByRole("button",{name:/Edit profile · Date of birth/}).click();
    assert.equal(await birth.inputValue(),birthday);
    assert.deepEqual(pageErrors,[]);
  }catch(e){
    console.error((await app.innerText({timeout:500}).catch(()=>"No roster")).slice(0,500),pageErrors);throw e;
  }finally{await context.close();}
});

test("Club administrator · team roster opens the right team and updates shared birth date",async()=>{
  const {context,page,pageErrors}=await openAs(browser,world,"admin",1280);
  page.setDefaultTimeout(6500);
  try{
    await openSettings(page);
    const prior=(await env.call("coach")).body.rows.find(p=>p.id===env.ids[0]);
    await openSettingsSection(page,"teams");
    await page.locator('[data-action="organization-select-team"][data-team-id="'+env.youth+'"]').click();
    await page.getByRole("button",{name:"Edit roster",exact:true}).click();
    const app=page.locator(".af");
    const action=name=>app.getByRole("button",{name,exact:true});
    await app.getByRole("button",{name:/Edit profile · Ana/}).click();
    await app.getByLabel("Date of birth",{exact:true}).fill("2001-09-12");
    await action("Review changes").click();
    await action("Save changes").click();
    await app.getByText(/Saved · 1/).waitFor();
    assert.equal(await app.getByLabel("Fitness team").inputValue(),env.youth);
    const current=(await env.call("coach")).body.rows.find(p=>p.id===env.ids[0]);
    assert.equal(current.birthDate,"2001-09-12");
    assert.deepEqual(current.inputs,prior.inputs);
    assert.equal((await env.call("admin",env.youth)).body.rows[0].history.length,0);
    assert.deepEqual(pageErrors,[]);
  }finally{await context.close();}
});

test("Group entry protects individual lengths and blocks ambiguous paste in either period",async()=>{
  const {context,page,pageErrors}=await openAs(browser,world,"coach",1280);
  page.setDefaultTimeout(5500);
  const app=page.locator(".af"), hit=name=>app.getByRole("button",{name,exact:true}).click();
  try{
    await openSettings(page);if(!await app.count())await openSettingsSection(page,"athletes");
    await hit("Edit roster");
    const igor="Igor Ilić", marko="Marko Šarić";
    for(const name of [igor,marko])await app.getByLabel("Select "+name,{exact:true}).check();
    await hit("Group entry (2)");await hit("Matches");
    const row=name=>app.locator("[data-af-row]").filter({hasText:name});
    const cell=(name,k)=>row(name).locator('[data-key="'+k+'"]');
    const games=(name,k="recentMax")=>cell(name,k).getByLabel(/^Team matches/);
    const duration=(name,k="recentMax")=>cell(name,k).getByLabel(/^Minutes per match/);
    async function reject(input,txt){
      assert.equal(await input.evaluate((el,text)=>{
        const clipboardData=new DataTransfer();clipboardData.setData("text/plain",text);
        return el.dispatchEvent(new ClipboardEvent("paste",{clipboardData,bubbles:true,cancelable:true}));
      },txt),false);
      await app.getByText("Paste one column at a time. Nothing was pasted.").waitFor();
    }
    for(const k of ["recentMax","oldMax"]){
      await reject(games(igor,k),"10\t90\t630");
      await reject(duration(igor,k),"10\t\t630\n6\t90\t0");
      assert.equal(await games(igor,k).inputValue(),"");
      assert.equal(await duration(igor,k).inputValue(),"97");
      await cell(igor,k).getByRole("button",{name:/Enter total minutes/}).click();
      await reject(cell(igor,k).getByLabel(/^Team minutes/),"970\t");
      await cell(igor,k).getByRole("button",{name:/Use match count/}).click();
    }
    await hit("Reset");
    await hit("Apply to multiple");await app.getByLabel("Field",{exact:true}).selectOption("recentMax");
    await app.locator(".af-common").getByLabel(/Select all/).check();
    await duration(igor).fill("80");
    assert.equal(await app.getByLabel("Empty fields only").isChecked(),true);
    await app.locator(".af-common").getByLabel(/^Team matches/).fill("10");
    await hit("Apply to 1");
    assert.equal(await games(igor).inputValue(),"");
    assert.equal(await duration(igor).inputValue(),"80");
    assert.equal(await games(marko).inputValue(),"10");
    const check=row(marko).getByRole("checkbox");
    await check.uncheck();assert.equal(await games(marko).inputValue(),"");
    await check.check();await hit("Apply to 1");
    await hit("Undo");assert.equal(await games(marko).inputValue(),"");
    await hit("Apply to 1");await hit("Apply to multiple");
    const handle=cell(marko,"recentMax").getByRole("button",{name:/^Copy Team matches/});
    await handle.dragTo(games(igor));
    assert.equal(await games(igor).inputValue(),"");
    assert.equal(await duration(igor).inputValue(),"80");
    await games(igor).fill("10");await hit("Review changes");
    const text=await app.innerText();
    assert.match(text,/10 × 80 = 800 min/);assert.match(text,/10 × 97 = 970 min/);
    await hit("Save for 2 athletes");await app.getByText(/Saved · 2/).waitFor();
    const rows=(await env.call("coach")).body.rows;
    for(const [name,n] of [[igor,800],[marko,970]]) {
      const {inputs}=rows.find(p=>p.fullName===name);
      assert.equal(inputs.recentMax,n);assert.equal(inputs.oldMax,undefined);
    }
    assert.deepEqual(pageErrors,[]);
  }finally{await context.close();}
});

test("Access refreshes name, ID, and photo in Detailed without discarding open training data",async()=>{
  const {context,page,pageErrors}=await openAs(browser,world,"coach",1280);
  page.setDefaultTimeout(5500);
  const app=page.locator(".af"),hit=name=>app.getByRole("button",{name,exact:true}).click();
  try{
    await page.route("https://example.invalid/**",route=>route.fulfill({status:204}));
    await openSettings(page);if(!await app.count())await openSettingsSection(page,"athletes");
    await hit("Edit roster");
    const name="Igor Ilić", newer="Igor Updated",id="CHECK-42",url="https://example.invalid/q.jpg";
    const form=page.locator('[data-organization-form="edit-athlete"]');
    async function access(from,to){
      await hit("Membership and permissions · "+from);
      await form.locator('[name="fullName"]').fill(to);
      await form.locator('[name="athleteId"]').fill(id);
      await form.locator('[name="imageUrl"]').fill(url);
      await form.locator("button[type=submit]").click();
      await form.waitFor({state:"hidden"});
    }
    await access(name,newer);
    await app.getByPlaceholder("Name or ID").fill(id);
    await hit("Edit profile · "+newer);
    await app.locator("summary").filter({hasText:/Name, external ID/}).click();
    assert.equal(await app.getByLabel("Image URL",{exact:true}).inputValue(),url);
    await app.getByLabel("Minutes played · Last 6 months",{exact:true}).fill("611");
    await access(newer,"Igor Second");
    assert.equal(await app.getByLabel("Minutes played · Last 6 months",{exact:true}).inputValue(),"611");
    await hit("← Athletes");await hit("Discard");
    await app.getByRole("button",{name:"Edit profile · Igor Second"}).waitFor();
    await hit("Group entry");await hit("Profile");
    const row=app.locator("[data-af-row]").filter({hasText:"Igor Second"});
    for(const [key,val] of [["fullName","Igor Second"],["externalId",id],["imageUrl",url]])
      assert.equal(await row.locator('[data-key="'+key+'"] input').inputValue(),val);
    assert.deepEqual(pageErrors,[]);
  }finally{await context.close();}
});
