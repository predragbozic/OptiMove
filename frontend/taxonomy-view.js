import { renderStoredIconHtml } from "./icon-render.js";
import { renderImage } from "./media.js";
import { renderFilterableSelect } from "./organization-select.js";
import { renderPositionsSectionHtml } from "./positions-view.js";
import { renderSessionTypesPanelHtml } from "./session-types-view.js";
import { athleteFilterAttrs, renderAthleteFilter } from "./athlete-list-tools.js";
import { state } from "./state.js";
import { escapeAttr, escapeHtml } from "./utils.js";
import { viewModuleOpen } from "./view-modules.js";

const NODE_TYPE_LABELS = { domain: "Domain presets", category: "Category presets", section: "Section presets" };
const NODE_TYPES = ["domain", "category", "section"];

const LIBRARY_KIND_META = {
  domain: { label: "Purpose", showColor: true },
  category: { label: "Quality", showColor: true },
  section: { label: "Group", showColor: true },
  tag: { label: "Tag", showColor: false },
  attractor: { label: "Attractor", showColor: false },
};
const LIBRARY_FILTER_KINDS = ["domain", "category", "section", "tag", "attractor"];

export const PASTEL_COLORS = [
  "#FFD3D3",
  "#FFE3C2",
  "#FFF3B0",
  "#E2F3C2",
  "#C7EFCF",
  "#C2F0E6",
  "#C4E4FF",
  "#D6D6FF",
  "#EAD1FF",
  "#FBD1E6",
];

// Roles V-1: in a view workspace (club_view / team_view with presets.use) the panel only reads - no Add, no remove and
// no positions (their list is the Athletes module's); the server refuses every write there anyway.
export const taxonomyReadOnly = () => viewModuleOpen("presets");

export function renderTaxonomyPanelHtml(data) {
  const tags = state.taxonomy.templateTags || [];
  const readOnly = taxonomyReadOnly();
  const sessionTypes = renderSessionTypesPanelHtml();
  const categories = [
    ["builder", "Builder presets"],
    ["templates", "Template groups"],
    ["exercises", "Exercise filters"],
    ...(!readOnly ? [["positions", "Positions"]] : []),
    ...(sessionTypes ? [["sessions", "Session types"]] : []),
  ];
  const selected = categories.some(([key]) => key === state.taxonomy.settingsCategory) ? state.taxonomy.settingsCategory : "builder";
  const category = (key, body, rows) => `<div class="taxonomy-category" data-taxonomy-category="${key}"${rows ? " data-athlete-filter-scope" : ""}${key === selected ? "" : " hidden"}>
    ${rows?.length ? renderAthleteFilter(`settings-presets-${key}`, rows, { noun: "values", placeholder: "Search by name" }) : ""}
    ${body}
  </div>`;
  return `
    <section class="taxonomy-panel${readOnly ? " is-read-only" : ""}">
      <div class="panel taxonomy-category-picker">
        <label class="search-field"><span>Category</span><select aria-label="Category" data-taxonomy-category-picker>
          ${categories.map(([key, label]) => `<option value="${key}"${key === selected ? " selected" : ""}>${label}</option>`).join("")}
        </select></label>
      </div>
      ${state.taxonomy.error ? `<p class="builder-error">${escapeHtml(state.taxonomy.error)}</p>` : ""}
      ${readOnly ? `<p class="muted taxonomy-read-only-note">You can look at these tags and presets here; an administrator of the club adds and changes them.</p>` : ""}
      ${category("builder", `<div class="preset-types" role="group" aria-label="Builder preset types">
        ${NODE_TYPES.map(type => `<button type="button" class="plain-button" data-action="taxonomy-preset-type" data-preset-type="${type}" aria-pressed="${type === (state.taxonomy.presetType || "domain")}">${{domain:"Domains",category:"Categories",section:"Sections"}[type]}</button>`).join("")}
      </div>${NODE_TYPES.map(type => renderNodePresetSection(type, data)).join("")}`)}
      ${category("templates", `
      <section class="panel taxonomy-intro">
        <p class="eyebrow">Program library</p>
        <h3>Template groups</h3>
        <p class="muted">Shared labels for grouping templates, e.g. by phase or population.</p>
      </section>
      ${renderChipSection({
        title: "Template groups",
        rows: tags,
        kind: "template-tag",
        filterKey: "settings-presets-templates",
        showColor: false,
        addPlaceholder: "e.g. Pre-season",
        data,
      })}`, tags)}
      ${category("exercises", `
      <section class="panel taxonomy-intro">
        <p class="eyebrow">Exercise Library</p>
        <h3>Exercise filters</h3>
        <p class="muted">Purpose, Quality, Group, Tag and Attractor values shown as filters in the Exercise Library.</p>
      </section>
      ${LIBRARY_FILTER_KINDS.map((kind) => renderChipSection({
        title: LIBRARY_KIND_META[kind].label,
        rows: state.taxonomy.libraryRows[kind] || [],
        kind: `lib:${kind}`,
        filterKey: "settings-presets-exercises",
        showColor: LIBRARY_KIND_META[kind].showColor,
        addPlaceholder: `e.g. ${LIBRARY_KIND_META[kind].label}`,
        data,
      })).join("")}`, LIBRARY_FILTER_KINDS.flatMap(kind => state.taxonomy.libraryRows[kind] || []))}
      ${readOnly ? "" : category("positions", renderPositionsSectionHtml())}
      ${sessionTypes ? category("sessions", sessionTypes) : ""}
    </section>
  `;
}

export function selectTaxonomyCategory(input) {
  if (!input.matches?.("[data-taxonomy-category-picker]")) return false;
  state.taxonomy.settingsCategory = input.value;
  for (const panel of input.closest(".taxonomy-panel").querySelectorAll("[data-taxonomy-category]")) {
    panel.hidden = panel.dataset.taxonomyCategory !== input.value;
  }
  return true;
}

function renderChipSection({ title, rows, kind, filterKey, showColor, addPlaceholder, data }) {
  const readOnly = taxonomyReadOnly();
  const isAddOpen = !readOnly && state.taxonomy.addOpenKind === kind;
  return `
    <section class="panel tag-chip-section">
      <div class="tag-chip-head">
        <p class="eyebrow">${escapeHtml(title)}</p>
        ${readOnly ? "" : taxonomyAddButton(kind, title)}
      </div>
      ${isAddOpen ? renderTaxonomyDialog(kind, title, renderChipAddForm(kind, addPlaceholder, showColor, data)) : ""}
      <div class="tag-chip-row tag-scroll-list" tabindex="0" role="region" aria-label="${escapeAttr(title)}">
        ${rows.length ? rows.map((row) => renderChip(kind, row, showColor, readOnly, filterKey)).join("") : `<span class="muted">Nothing yet.</span>`}
      </div>
    </section>
  `;
}

function renderChip(kind, row, showColor, readOnly, filterKey) {
  const style = showColor ? ` style="background:${escapeAttr(row.color || PASTEL_COLORS[0])}"` : "";
  return `
    <span class="tag-chip"${style} ${athleteFilterAttrs(row, filterKey)}>
      ${escapeHtml(row.name)}
      ${readOnly ? "" : `<button class="tag-chip-remove" type="button" data-action="taxonomy-remove" data-taxonomy-kind="${escapeAttr(kind)}" data-taxonomy-id="${escapeAttr(row.id)}" aria-label="Remove ${escapeAttr(row.name)}">&times;</button>`}
    </span>
  `;
}

function taxonomyAddButton(kind, title) {
  return `<button class="plain-button compact-button" type="button" aria-haspopup="dialog" aria-label="Add to ${escapeAttr(title)}" data-action="taxonomy-toggle-add" data-taxonomy-kind="${escapeAttr(kind)}">Add</button>`;
}

function renderTaxonomyDialog(kind, title, form, editing = false) {
  const disabled = state.taxonomy.addSaving ? " disabled" : "";
  return `<dialog class="settings-taxonomy-dialog" aria-labelledby="settings-taxonomy-dialog-title" data-taxonomy-dialog>
    <header><h3 id="settings-taxonomy-dialog-title">${editing ? "Edit preset" : `Add to ${escapeHtml(title)}`}</h3></header>
    ${form}
    <footer>
      <button class="plain-button" type="button" data-action="taxonomy-toggle-add" data-taxonomy-kind="${escapeAttr(kind)}" data-taxonomy-cancel${disabled}>Cancel</button>
      <button class="plain-button data-sources-primary" type="submit" form="settings-taxonomy-form"${disabled}>${editing ? "Save changes" : "Add"}</button>
    </footer>
  </dialog>`;
}

function renderChipAddForm(kind, placeholder, showColor, data) {
  const { clubOptions, teamOptions, scopeOptions } = renderScopeOptions(data);
  return `
    <form class="tag-chip-add-form" id="settings-taxonomy-form" data-taxonomy-form="${escapeAttr(kind)}">
      <div class="tag-chip-add-row">
        <label class="search-field"><span>Name</span><input name="name" placeholder="${escapeAttr(placeholder)}" required autofocus></label>
        <label class="search-field"><span>Available to</span><select name="scope" aria-label="Available to" data-taxonomy-scope-select>${scopeOptions.map(([value, label], index) => `<option value="${value}"${index === 0 ? " selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select></label>
        ${teamOptions.length ? renderFilterableSelect({ name: "teamId", label: "Team", options: teamOptions, value: teamOptions.length === 1 ? teamOptions[0].value : "", placeholder: "Type team name" }) : ""}
        ${clubOptions.length ? renderFilterableSelect({ name: "clubId", label: "Club", options: clubOptions, value: clubOptions.length === 1 ? clubOptions[0].value : "", placeholder: "Type club name" }) : ""}
      </div>
      ${showColor ? renderPastelSwatches("color", state.taxonomy.draftColor || PASTEL_COLORS[0], { allowCustom: true }) : ""}
      <p class="builder-error" aria-live="polite"></p>
    </form>
  `;
}

export function renderPastelSwatches(name, selected, { allowCustom = false, collapsed = false } = {}) {
  const value = selected || "";
  const isCustom = Boolean(value) && allowCustom && !PASTEL_COLORS.some((color) => color.toLowerCase() === value.toLowerCase());
  const options = `
    <div class="pastel-palette-options">
      ${PASTEL_COLORS.map((color) => `
        <button type="button" class="pastel-swatch ${!isCustom && value && color.toLowerCase() === value.toLowerCase() ? "is-selected" : ""}" style="background:${color}" data-action="taxonomy-pick-color" data-color="${color}" aria-label="Pick color ${color}"></button>
      `).join("")}
      ${allowCustom ? `
        <label class="pastel-swatch pastel-swatch-custom ${isCustom ? "is-selected" : ""}" style="${isCustom ? `background:${escapeAttr(value)}` : ""}" title="Custom color">
          <input type="color" value="${escapeAttr(isCustom ? value : "#287e77")}" data-pastel-custom-color aria-label="Pick a custom color">
        </label>
      ` : ""}
    </div>
  `;
  if (!collapsed) {
    return `
      <div class="pastel-palette" data-pastel-target="${escapeAttr(name)}">
        <input type="hidden" name="${escapeAttr(name)}" value="${escapeAttr(value)}">
        ${options}
      </div>
    `;
  }
  return `
    <div class="pastel-palette pastel-palette-collapsed" data-pastel-target="${escapeAttr(name)}">
      <input type="hidden" name="${escapeAttr(name)}" value="${escapeAttr(value)}">
      <button type="button" class="pastel-current-swatch ${value ? "" : "is-empty"}" style="${value ? `background:${escapeAttr(value)}` : ""}" data-action="taxonomy-toggle-palette" aria-label="${value ? "Change color" : "Choose a color"}" title="${value ? "Change color" : "Choose a color"}"></button>
      ${options}
    </div>
  `;
}

function renderNodePresetSection(type, data) {
  const kind = `node-preset:${type}`;
  const rows = (state.taxonomy.nodePresets || []).filter((preset) => preset.node_type === type);
  const readOnly = taxonomyReadOnly();
  const isAddOpen = !readOnly && state.taxonomy.addOpenKind === kind;
  const edit = rows.find(row => row.id === state.taxonomy.editPreset?.id);
  const filterKey = `settings-presets-builder-${type}`;
  return `
    <section class="panel tag-chip-section preset-section" data-preset-section="${type}" data-athlete-filter-scope${type === (state.taxonomy.presetType || "domain") ? "" : " hidden"}>
      <div class="tag-chip-head">
        <p class="eyebrow">${escapeHtml(NODE_TYPE_LABELS[type])}</p>
        ${readOnly ? "" : taxonomyAddButton(kind, NODE_TYPE_LABELS[type])}
      </div>
      ${isAddOpen ? renderTaxonomyDialog(kind, NODE_TYPE_LABELS[type], renderNodePresetAddForm(type, data, edit), Boolean(edit)) : ""}
      ${renderAthleteFilter(filterKey, rows, { noun: "presets", placeholder: "Search by name" })}
      <div class="tag-chip-row preset-scroll-list" tabindex="0" aria-label="${NODE_TYPE_LABELS[type]}">
        ${rows.length ? rows.map((preset) => renderNodePresetChip(preset, readOnly, filterKey)).join("") : `<span class="muted">Nothing yet.</span>`}
      </div>
    </section>
  `;
}

function renderNodePresetChip(preset, readOnly, filterKey) {
  const editable = !readOnly && preset.can_manage === true;
  return `
    <span class="tag-chip" style="background:${escapeAttr(preset.color || PASTEL_COLORS[0])}" ${athleteFilterAttrs(preset, filterKey)}>
      ${renderTaxonomyIcon(preset.icon_url)}
      ${editable ? `<button class="preset-edit-name" type="button" data-action="taxonomy-edit-preset" data-taxonomy-id="${escapeAttr(preset.id)}" aria-haspopup="dialog">${escapeHtml(preset.name)}</button>` : escapeHtml(preset.name)}
      ${readOnly ? "" : `<button class="tag-chip-remove" type="button" data-action="taxonomy-remove" data-taxonomy-kind="node-preset" data-taxonomy-id="${escapeAttr(preset.id)}" aria-label="Remove ${escapeAttr(preset.name)}">&times;</button>`}
    </span>
  `;
}

function renderNodePresetAddForm(type, data, edit) {
  const { clubOptions, teamOptions, scopeOptions } = renderScopeOptions(data);
  return `
    <form class="tag-chip-add-form" id="settings-taxonomy-form" data-taxonomy-form="node-preset">
      <input type="hidden" name="nodeType" value="${escapeAttr(type)}">
      <div class="tag-chip-add-row">
        <label class="search-field"><span>Name</span><input name="name" value="${escapeAttr(edit?.name || "")}" placeholder="e.g. ${escapeAttr(NODE_TYPE_LABELS[type])}" required autofocus></label>
        <div data-preset-icon-choice></div>
        <details class="preset-icon-link"${state.taxonomy.draftIconKey ? " hidden" : /^https?:/i.test(edit?.icon_url || "") ? " open" : ""}><summary>Use an image URL</summary>
          <label class="search-field"><span>Icon URL (optional)</span><input name="iconUrl" type="url" value="${escapeAttr(/^https?:/i.test(edit?.icon_url || "") ? edit.icon_url : "")}"${state.taxonomy.draftIconKey ? " disabled" : ""}></label>
        </details>
        ${edit ? "" : `<label class="search-field"><span>Available to</span><select name="scope" aria-label="Available to" data-taxonomy-scope-select>${scopeOptions.map(([value, label], index) => `<option value="${value}"${index === 0 ? " selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select></label>
        ${teamOptions.length ? renderFilterableSelect({ name: "teamId", label: "Team", options: teamOptions, value: teamOptions.length === 1 ? teamOptions[0].value : "", placeholder: "Type team name" }) : ""}
        ${clubOptions.length ? renderFilterableSelect({ name: "clubId", label: "Club", options: clubOptions, value: clubOptions.length === 1 ? clubOptions[0].value : "", placeholder: "Type club name" }) : ""}`}
      </div>
      ${renderPastelSwatches("color", state.taxonomy.draftColor || edit?.color || PASTEL_COLORS[0], { allowCustom: true })}
      <p class="builder-error" aria-live="polite"></p>
    </form>
  `;
}

// Two distinct root causes fixed here for the same live bug report (a
// preset's icon showed correctly everywhere it's actually used - the
// Builder's preset picker, the plan tree/Calendar - but never in this
// Settings list where the preset itself is managed):
// 1. A coach-pasted icon URL is very often a Google Drive share link (same
//    as exercise images elsewhere in the app), which does NOT work as a
//    bare <img src>. renderImage (media.js) is what the plan tree/Calendar
//    already use to render this exact same node.iconUrl value - it converts
//    a Drive link into its real thumbnail URL with a multi-source fallback
//    chain the existing global image-error handler (app.js) walks through
//    on load failure. A plain <img src="..."> here (the previous version)
//    never got any of that conversion.
// 2. Built-in icons and older aliases share the same renderer as the Builder.
function renderTaxonomyIcon(iconUrl) {
  if (!iconUrl) return "";
  if (/^https?:\/\//i.test(iconUrl)) return renderImage(iconUrl, "taxonomy-icon");
  return renderStoredIconHtml(iconUrl, { size: 18, className: "taxonomy-icon" });
}

function renderScopeOptions(data) {
  const clubOptions = (data.clubs || []).map((club) => ({ value: club.id, label: club.name }));
  const teamOptions = (data.teams || []).map((team) => ({ value: team.id, label: `${team.name}${team.club_name ? ` - ${team.club_name}` : ""}` }));
  const scopeOptions = [["user", "Just me"]];
  if (teamOptions.length) scopeOptions.push(["team", "My team"]);
  if (clubOptions.length) scopeOptions.push(["club", "My club"]);
  if (data.canCreateClub) scopeOptions.push(["system", "Shared with everyone"]);
  return { clubOptions, teamOptions, scopeOptions };
}
