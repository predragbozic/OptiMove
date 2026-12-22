import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<main></main>", {url: "http://localhost/"});
for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "Event", "MutationObserver"]) {
  Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
}
const { templatePages, mountTemplateSchedule } = await import("../template-schedule.js");
const { renderTemplatePreviewModalHtml } = await import("../program-preview.js");
const day = index => ({kind: "template_week_day", index, name: "Week 1 - Day 1", note: "", sessions: []});
const days = count => Array.from({length: count * 7}, (_, i) => day(i + 1));
const session = i => ({amPm: "AM", bta: "B", name: "Primer", time: "09:30", itemIndexes: [i]});
test("day indexes are relative to assignment and preserve all empty days, including an empty middle week", () => {
  const templateDays = days(52);
  templateDays[7].note = "Recovery";
  const pages = templatePages({templateDays, rows: []});
  assert.equal(pages.length, 52);
  assert.deepEqual(pages[1].days.map(d => d.label), ["Day 8","Day 9","Day 10","Day 11","Day 12","Day 13","Day 14"]);
  assert.equal(pages[2].days[0].label, "Day 15");
  assert.equal(pages[1].days[0].note, "Recovery");
  assert.equal(pages[51].title, "Week 52");
  assert.equal(pages[51].days[6].label, "Day 364");
});
test("equal named blocks use the order supplied by Builder, even if the second is empty", () => {
  const templateDays = [3, 1, 2].map(index => ({ ...day(index), kind: "session", name: "Tempo", note: "Note " + index }));
  const [page] = templatePages({ templateDays });
  assert.equal(page.title, "");
  assert.deepEqual(page.days.map(d => [d.label,d.name,d.note]), [
    ["Block 1", "Tempo", "Note 3"],["Block 2", "Tempo", "Note 1"],["Block 3", "Tempo", "Note 2"],
  ]);
});
test("older microcycles keep each slot under its own day even with blank or identical free text", () => {
  for (const dayNote of ["", "Repeats"]) {
    const dayGroups = [1,4].map(i => ({dayNote:"Day " + i, slots:{AM:{B:[{ title:String(i), dayNote, amPm:"AM", bta:"B" }]}}}));
    const [page] = templatePages({mode:"microcycle", microcycles:[{name:"Week 1",dayGroups}]});
    assert.deepEqual(page.days.map(d => [d.label,d.sessions[0].items[0].title]), [["Day 1","1"],["Day 4","4"]]);
  }
  const legacy = [1,2].map(index => ({...day(index), kind:"week_day", name:"Block A - Day " + index + " - PM"}));
  assert.deepEqual(templatePages({templateDays:legacy})[0].days.map(d => d.label), ["Day 1 - PM","Day 2 - PM"]);
});
test("read-only schedule opens only the chosen section, keeps two same-slot sessions separate and escapes notes", async () => {
  const templateDays = days(1);
  templateDays[0].sessions = [session(0),session(1)];
  templateDays[1].note = "<script>test</script>";
  const rows = ["Squat","Jump"].map(title => ({title, section:"Warm-up", section_node_id:title}));
  const preview = {open:true,detail:{templateDays,rows}};
  const root = document.querySelector("main");
  root.innerHTML = renderTemplatePreviewModalHtml({preview,selected:{plan_id:"p",plan_name:"Test"},readOnly:true});
  let opened;
  await mountTemplateSchedule(root, preview, node => { opened = node; });
  assert.equal(root.querySelectorAll(".ts-session").length, 2);
  assert.equal(root.querySelectorAll("script, [data-action='template-assign'], [data-action='builder-edit-plan']").length,0);
  assert.equal(root.querySelector(".ts-note").textContent,templateDays[1].note);
  root.querySelectorAll(".ts-entry")[1].click();
  assert.equal(opened.items.length,1);
  assert.equal(opened.items[0].title,"Jump");
  assert.deepEqual(opened.templatePath,["Week 1","Day 1","09:30 · AM · Before training · Primer"]);
  root.replaceChildren();
});

test("a background library refresh restores only the current template and panel after remount", async () => {
  const templateDays = days(1);
  templateDays[6].sessions = [session(0)];
  const preview = {open:true, detail:{templateDays, rows:[{title:"Sprint", section:"Speed"}]}};
  const root = document.querySelector("main");
  const scroll = {planId:"p", panels:"|", modalTop:730, top:62};
  const paint = async (plan_id, saved) => {
    root.innerHTML = renderTemplatePreviewModalHtml({preview,selected:{plan_id,plan_name:"Test"},readOnly:true});
    await mountTemplateSchedule(root, preview, () => {}, {key:"6-0-0",scroll:saved});
    return [
      root.querySelector(".program-preview-modal").scrollTop,
      root.querySelector("[data-program-preview-scroll]").scrollTop,
      document.activeElement === root.querySelector(".ts-entry"),
    ];
  };
  assert.deepEqual(await paint("p", scroll), [730,62,true]);
  assert.deepEqual(await paint("other", scroll), [0,0,false]);
  assert.deepEqual(await paint("p", {...scroll, panels:"settings|"}), [0,0,false]);
  root.replaceChildren();
});
