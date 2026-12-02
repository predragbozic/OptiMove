// Training Load -> Data configuration: the start screen (layout C, PR-1;
// docs/ai/data-configuration-visual-proposal.md section 4). Cards like the
// coach's Home - Variables, Domains, Categories and, for an administrator,
// Source fields - each with its count and its rows, opening its own screen.
// A card shows every row its read already holds, in a list about four and a
// half rows high that scrolls on its own (the owner's request of 2026-10-30).
// It replaces the two look-alike switches of before (Variables |
// Source fields above Variables | Domains & categories). The counts come from
// the reads the screens already make (the variables list, the one read of the
// domains and categories, the source fields list): no read of its own and no
// new API. Every name is escaped.
import { sourceFieldsContext, sourceFieldsState } from "./source-fields-data.js";
import { CHEVRON_HTML, fieldTileHtml, nodeTileHtml, variableTileHtml } from "./data-config-tiles.js";
import { currentRevision } from "./source-fields-data.js";
import { mappingsContext, mappingsState } from "./metric-mappings-data.js";
import { boardContext } from "./metric-board-data.js";
import { mappingsCardSummary } from "./metric-mappings-view.js";
import { escapeHtml } from "./utils.js";

// Up to four rows fit without scrolling; from the fifth on the list scrolls
// (the CSS height of .dc-card-rows is four and a half rows), and only then is
// it a keyboard stop of its own.
const VISIBLE_ROWS = 4;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function intro(ctx) {
  if (ctx.view === "coach") return "The variables of this team's club and how they are grouped.";
  if (ctx.owner === "system") return "OptiMove's own variables, how they are grouped, and the fields data sources deliver.";
  return `How ${escapeHtml(ctx.clubName || "this club")}'s training data is described: its variables, how they are grouped, and the fields its data sources deliver.`;
}

// One card: its head is the button that opens its screen (the keyboard's and
// the screen reader's way in); a click or a tap anywhere else on the card opens
// it too, through the card's own data-action. Its rows are a list of their own
// that scrolls inside the card: a browser sends no click after a scrolling
// drag, wheel or scrollbar, so scrolling never opens the screen.
function card({ attrs, tile, title, summary, rows = [] }) {
  const scrolls = rows.length > VISIBLE_ROWS;
  const list = rows.length
    ? `<ul class="dc-card-rows${scrolls ? " is-scrolling" : ""}" role="list" aria-label="${title} list"${scrolls ? ` tabindex="0"` : ""}>${rows.map((row) => `<li class="dc-card-row">${row}</li>`).join("")}</ul>`
    : "";
  return `
    <li class="dc-card" data-dc-search-item="${title}" ${attrs}>
      <button type="button" class="dc-card-open" ${attrs}>
        <span class="dc-card-head">
          ${tile}
          <span class="dc-card-title"><strong>${title}</strong><span class="muted">${summary}</span></span>
          ${CHEVRON_HTML}
        </span>
      </button>
      ${list}
    </li>`;
}

// The variables list counts only when it holds the default list: this
// workspace's own active variables, without a filter.
function variablesCard(s) {
  const list = s.list;
  const plain = s.scope === "own" && s.stateFilter === "active" && !s.filter;
  let summary = "Open the list";
  let rows = [];
  if (list.error) summary = "Could not be loaded. Open the list to try again.";
  else if (!list.loaded) summary = list.loading ? "Loading..." : "Open the list";
  else if (plain) {
    const n = list.items.length;
    summary = n ? `${list.nextCursor ? `More than ${n}` : n} active ${n === 1 && !list.nextCursor ? "variable" : "variables"}` : "No active variables yet";
    rows = list.items.map((item) => `${variableTileHtml(item, { size: "sm" })}<span>${escapeHtml(item.label || "")}</span>`);
  }
  return card({ attrs: `data-action="metric-classification-view" data-view="variables"`, tile: variableTileHtml({ icon: "chart-dots" }), title: "Variables", summary, rows });
}

function nodesCard(s, kind) {
  const c = s.classification;
  const nodes = c.tree ? c.tree[kind === "domain" ? "domains" : "categories"] || [] : [];
  const active = nodes.filter((n) => n.state === "active");
  const archived = nodes.length - active.length;
  const noun = kind === "domain" ? ["domain", "domains"] : ["category", "categories"];
  let summary = "Open";
  if (c.error && !c.tree) summary = "Could not be loaded. Open to try again.";
  else if (!c.tree) summary = c.loading ? "Loading..." : "Open";
  else summary = `${active.length ? plural(active.length, noun[0], noun[1]) : `No ${noun[1]} yet`}${archived ? ` · ${archived} archived` : ""}`;
  const rows = active.map((n) => `${nodeTileHtml(kind, n, { size: "sm" })}<span>${escapeHtml(n.name || "")}</span>`);
  return card({
    attrs: `data-action="metric-classification-view" data-view="${kind === "domain" ? "domains" : "categories"}"`,
    tile: nodeTileHtml(kind, null),
    title: kind === "domain" ? "Domains" : "Categories",
    summary,
    rows,
  });
}

function sourceFieldsCard() {
  const list = sourceFieldsState().list;
  let summary = "Open";
  let rows = [];
  if (list.error) summary = "Could not be loaded. Open to try again.";
  else if (!list.loaded) summary = list.loading ? "Loading..." : "Open";
  else {
    summary = list.items.length ? plural(list.items.length, "field", "fields") : "No source fields yet";
    rows = list.items.map((field) => `${fieldTileHtml(currentRevision(field), { size: "sm" })}<span>${escapeHtml(field.label || field.key || "")}</span>`);
  }
  return card({ attrs: `data-action="training-load-section" data-section="source-fields"`, tile: fieldTileHtml({ valueShape: "number" }), title: "Source fields", summary, rows });
}

// Mappings (phase 8, J16 3): the first page of the section's own list.
function mappingsCard() {
  const list = mappingsState().list;
  const rows = list.loaded ? list.items.map((m) => `${fieldTileHtml({ valueShape: "number" }, { size: "sm" })}<span>${escapeHtml(m.target?.label || m.target?.key || "")}</span>`) : [];
  return card({ attrs: `data-action="training-load-section" data-section="mappings"`, tile: fieldTileHtml({ valueShape: "number" }), title: "Mappings", summary: escapeHtml(mappingsCardSummary(list)), rows });
}

// Map by drag and drop (J18): in a club workspace beside Mappings; in the platform workspace onto OptiMove's variables (S).
function boardCard() {
  return card({ attrs: `data-action="training-load-section" data-section="board"`, tile: fieldTileHtml({ valueShape: "number" }), title: "Map by drag and drop",
    summary: boardContext()?.platform ? "Drag a GPEXE column onto an OptiMove variable, for any linked team, and compare two athletes." : "Drag a GPEXE column onto your variable and compare two athletes.", rows: [] });
}


let searchHost;
let searchIsland;

export function disposeDataConfigSearch() {
  if (searchHost && searchIsland) searchIsland.unmountIsland(searchHost);
  searchHost = null;
}

export async function mountDataConfigSearch(container) {
  const host = container.querySelector("[data-dc-search]");
  if (!host) return;
  searchHost = host;
  searchIsland ??= await import("./react-build/islands.js");
  if (searchHost !== host || !host.isConnected) return;
  const home = host.closest(".dc-home");
  const groups = [...home.querySelectorAll("[data-dc-group]")];
  searchIsland.mountIsland(host, searchIsland.DataConfigSearch, {
    onSearch(query) {
      const words = query.trim().toLowerCase().split(/\s+/);
      let matches = 0;
      for (const group of groups) {
        const cards = [...group.querySelectorAll("[data-dc-search-item]")];
        for (const card of cards) {
          card.hidden = !words.every((word) => card.dataset.dcSearchItem.toLowerCase().includes(word));
          if (!card.hidden && (!card.hasAttribute("data-reference-island") || card.querySelector("button"))) matches++;
        }
        group.hidden = cards.every((card) => card.hidden);
      }
      home.querySelector("[data-dc-no-results]").hidden = matches > 0;
    },
  }, { name: "data_config_search" });
}

export function renderDataConfigHomeHtml(s, ctx) {
  const sources = [
    sourceFieldsContext() ? sourceFieldsCard() : "",
    mappingsContext() ? mappingsCard() : "",
    boardContext() ? boardCard() : "",
  ].filter(Boolean);
  return `<div class="dc-home">
    <div class="metric-variables-head"><div>
      <h2 id="metric-variables-title" tabindex="-1">Data configuration</h2>
      <p class="muted">${intro(ctx)}</p>
    </div></div>
    ${s.notice ? `<p class="metric-variables-notice" role="status">${escapeHtml(s.notice)}</p>` : ""}
    <div data-dc-search></div>
    <div class="dc-home-reference" data-dc-group>
      <div data-dc-search-item="Reference tables targets zones" data-reference-island="entry"></div>
    </div>
    <section data-dc-group aria-labelledby="dc-metrics-heading">
      <h3 id="dc-metrics-heading">Variables and classification</h3>
      <ul class="dc-home-grid">${variablesCard(s)}${nodesCard(s, "domain")}${nodesCard(s, "category")}</ul>
    </section>
    ${sources.length ? `<section data-dc-group aria-labelledby="dc-sources-heading">
      <h3 id="dc-sources-heading">Sources and mappings</h3>
      <ul class="dc-home-grid">${sources.join("")}</ul>
    </section>` : ""}
    <p data-dc-no-results class="muted" role="status" hidden>No matching sections.</p>
  </div>`;
}
