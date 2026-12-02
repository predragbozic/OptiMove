import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";

// Live bug report: a domain/category/section preset's icon showed correctly
// everywhere it's actually used (the Builder's own preset picker, the plan
// tree/Calendar once placed) but not in Settings > Tags & Presets, where the
// preset itself is managed - the icon appeared to just be missing there.
// Confirmed with the reporting coach that the real-world case is a pasted
// Google Drive share link (same as exercise images elsewhere in the app) -
// renderTaxonomyIcon used to build a bare <img src="${iconUrl}">, which
// does not work for a Drive "view" link; the plan tree/Calendar render this
// exact same node.iconUrl value through renderImage (media.js), which
// converts a Drive link into its real thumbnail URL with a multi-source
// fallback chain. Separately (a real but rarer case), a preset set via the
// Builder's older icon:<name> glyph codes (not a URL at all) also rendered
// nothing here, while the Builder's own rendering already had a glyph
// fallback for those.
//
// taxonomy-view.js has a clean, document-free import chain (media.js,
// organization-select.js, state.js, utils.js only) so it's imported
// directly here, unlike most of this suite's app.js/builder-*.js-adjacent
// tests.

const { renderTaxonomyPanelHtml, selectTaxonomyCategory } = await import("../taxonomy-view.js");
const { state } = await import("../state.js");
const { renderCalendarEventHtml, renderNodeButtonHtml } = await import("../program-view.js");

function emptyOrgData() {
  return { clubs: [], teams: [], canCreateClub: false };
}

beforeEach(() => {
  state.taxonomy = {
    loaded: true,
    error: "",
    nodePresets: [],
    templateTags: [],
    libraryRows: { domain: [], category: [], section: [], tag: [], attractor: [] },
    addOpenKind: "",
  };
});

test("switching the Settings category leaves the current preset draft in place", async () => {
  const { JSDOM } = await import("jsdom");
  state.taxonomy.addOpenKind = "node-preset:domain";
  const { window } = new JSDOM(renderTaxonomyPanelHtml(emptyOrgData()));
  try {
    const picker = window.document.querySelector("[data-taxonomy-category-picker]");
    const builder = window.document.querySelector('[data-taxonomy-category="builder"]');
    const templates = window.document.querySelector('[data-taxonomy-category="templates"]');
    const field = builder.querySelector('input[name="name"]');
    field.value = "Unsaved preset";
    picker.value = "templates";
    assert.equal(selectTaxonomyCategory(picker), true);
    assert.equal(builder.hidden, true);
    assert.equal(templates.hidden, false);
    assert.equal(state.taxonomy.settingsCategory, "templates");
    assert.match(renderTaxonomyPanelHtml(emptyOrgData()), /value="templates" selected/);
    picker.value = "builder";
    selectTaxonomyCategory(picker);
    assert.equal(field.value, "Unsaved preset");
  } finally {
    window.close();
  }
});

test("opening another preset form asks before replacing a typed draft", async () => {
  const { JSDOM } = await import("jsdom");
  const { handleTaxonomyAction } = await import("../taxonomy-actions.js");
  state.taxonomy.addOpenKind = "node-preset:domain";
  const { window } = new JSDOM(renderTaxonomyPanelHtml(emptyOrgData()));
  const previousWindow = globalThis.window;
  try {
    window.document.querySelector('[data-taxonomy-form="node-preset"] input[name="name"]').value = "Draft";
    const another = window.document.querySelector('[data-taxonomy-kind="template-tag"]');
    globalThis.window = { confirm: () => false };
    await handleTaxonomyAction(another, { renderOrganizationPanel() {} });
    assert.equal(state.taxonomy.addOpenKind, "node-preset:domain");
    globalThis.window = { confirm: () => true };
    await handleTaxonomyAction(another, { renderOrganizationPanel() {} });
    assert.equal(state.taxonomy.addOpenKind, "template-tag");
  } finally {
    globalThis.window = previousWindow;
    window.close();
  }
});

test("a preset with a plain (non-Drive) http(s) icon_url still renders as a direct <img>", () => {
  state.taxonomy.nodePresets = [{ id: "p1", node_type: "domain", name: "Strength", color: "#C2F0E6", icon_url: "https://example.com/strength.png" }];

  const html = renderTaxonomyPanelHtml(emptyOrgData());

  assert.match(html, /<img class="taxonomy-icon" src="https:\/\/example\.com\/strength\.png" alt="" referrerpolicy="no-referrer">/);
});

test("a preset with a Google Drive share link renders through the same Drive-aware renderImage() the plan tree/Calendar already use for this exact value - converted to a real thumbnail URL, with fallback sources", () => {
  state.taxonomy.nodePresets = [{ id: "pd", node_type: "domain", name: "Strength", color: "#C2F0E6", icon_url: "https://drive.google.com/file/d/ABC123XYZ/view?usp=sharing" }];

  const html = renderTaxonomyPanelHtml(emptyOrgData());

  assert.match(html, /<img class="taxonomy-icon" src="https:\/\/drive\.google\.com\/thumbnail\?id=ABC123XYZ&amp;sz=w1000" alt=""/, "a bare <img src> pointed straight at the Drive 'view' link never rendered anything - it must be converted to the real thumbnail URL first");
  assert.match(html, /data-fallbacks="[^"]*lh3\.googleusercontent\.com/, "the same multi-source fallback chain used everywhere else (media.js) must carry over here too, for when the primary thumbnail URL fails");
});

test("a preset with an older strength alias renders the shared library icon", () => {
  state.taxonomy.nodePresets = [{ id: "p2", node_type: "domain", name: "Strength", color: "#C2F0E6", icon_url: "icon:dumbbell" }];

  const html = renderTaxonomyPanelHtml(emptyOrgData());

  assert.match(html, /<svg class="om-icon taxonomy-icon"/);
  assert.doesNotMatch(html, /<img class="taxonomy-icon"/);
});

test("a preset with no icon_url at all renders no icon markup (not an empty glyph box)", () => {
  state.taxonomy.nodePresets = [{ id: "p3", node_type: "domain", name: "Strength", color: "#C2F0E6", icon_url: "" }];

  const html = renderTaxonomyPanelHtml(emptyOrgData());

  assert.doesNotMatch(html, /taxonomy-icon-glyph/);
  assert.doesNotMatch(html, /<img class="taxonomy-icon"/);
});

test("existing Builder icon keys and new sport icons render as distinct library icons", () => {
  state.taxonomy.nodePresets = [
    { id: "a", node_type: "category", name: "Target preset", color: "#FFD3D3", icon_url: "icon:target" },
    { id: "b", node_type: "category", name: "Bolt preset", color: "#FFE3C2", icon_url: "icon:bolt" },
    { id: "c", node_type: "category", name: "Calendar preset", color: "#FFF3B0", icon_url: "icon:calendar" },
    { id: "d", node_type: "category", name: "Heart preset", color: "#E2F3C2", icon_url: "icon:heart" },
    { id: "e", node_type: "category", name: "Handball preset", color: "#E2F3C2", icon_url: "icon:handball" },
  ];

  const html = renderTaxonomyPanelHtml(emptyOrgData());

  const icons = [...html.matchAll(/<svg class="om-icon taxonomy-icon"[^>]*>(.*?)<\/svg>/g)];
  assert.equal(icons.length, 5);
  assert.equal(new Set(icons.map(icon => icon[1])).size, 5);
});

test("a saved preset icon renders as SVG in both published program layouts", () => {
  const node = { id: "n1", icon: "icon:handball", label: "Handball", items: [{}] };
  assert.match(renderCalendarEventHtml(node), /<svg class="om-icon calendar-event-icon"/);
  assert.match(renderNodeButtonHtml(node), /<svg class="om-icon node-icon"/);
});
