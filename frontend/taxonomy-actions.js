import { api } from "./api.js";
import { captureChangedFields } from "./form-keep.js";
import { validateFilterableSelects } from "./organization-select.js";
import { state } from "./state.js";
import { iconByKey, isLibraryKey, storedIconValue } from "./icon-render.js";

function presetIconKey(preset) {
  const value = preset?.icon_url;
  return typeof value === "string" && value.startsWith("icon:") ? iconByKey(value.slice(5))?.key || "" : "";
}

export const LIBRARY_FILTER_KINDS = ["domain", "category", "section", "tag", "attractor"];

export async function loadTaxonomyData({ force = false } = {}) {
  if (state.taxonomy.loaded && !force) return;
  try {
    const [nodePresetsResult, templateTagsResult, ...libraryResults] = await Promise.all([
      api("/api/taxonomy/node-presets"),
      api("/api/taxonomy/template-tags"),
      ...LIBRARY_FILTER_KINDS.map((kind) => api(`/api/taxonomy/library/${kind}`)),
    ]);
    state.taxonomy.nodePresets = nodePresetsResult.presets || [];
    state.taxonomy.templateTags = templateTagsResult.tags || [];
    LIBRARY_FILTER_KINDS.forEach((kind, index) => {
      state.taxonomy.libraryRows[kind] = libraryResults[index].rows || [];
    });
    state.taxonomy.error = "";
    state.taxonomy.loaded = true;
  } catch (error) {
    state.taxonomy.error = error.message || "Could not load presets.";
  }
}

export async function submitTaxonomyForm(form, { renderOrganizationPanel }) {
  const taxonomy = state.taxonomy;
  if (taxonomy.addSaving || !validateFilterableSelects(form)) return;
  const type = form.dataset.taxonomyForm;
  const dialog = form.closest("[data-taxonomy-dialog]");
  const button = dialog?.querySelector("button[type='submit']") || form.querySelector("button[type='submit']");
  const cancel = dialog?.querySelector("[data-taxonomy-cancel]");
  const kind = taxonomy.addOpenKind;
  const error = form.querySelector(".builder-error");
  if (error) error.textContent = "";
  if (button) button.disabled = true;
  if (cancel) cancel.disabled = true;
  const formData = new FormData(form);
  const payload = Object.fromEntries(formData.entries());
  if (type === "node-preset" && isLibraryKey(taxonomy.draftIconKey)) {
    payload.iconUrl = storedIconValue(taxonomy.draftIconKey);
  }
  const edit = type === "node-preset" ? taxonomy.editPreset : null;
  if (edit && !taxonomy.draftColor) delete payload.color;
  if (edit?.icon_url && !presetIconKey(edit) && !/^https?:/i.test(edit.icon_url) && !payload.iconUrl) delete payload.iconUrl;
  const endpoint = resolveTaxonomyEndpoint(type) + (edit ? `/${encodeURIComponent(edit.id)}` : "");
  taxonomy.addSaving = true;
  try {
    await api(endpoint, { method: edit ? "PATCH" : "POST", body: JSON.stringify(payload) });
    if (state.taxonomy !== taxonomy) return;
    taxonomy.addOpenKind = "";
    taxonomy.editPreset = null;
    taxonomy.draftColor = "";
    taxonomy.draftIconKey = "";
    await loadTaxonomyData({ force: true });
    if (state.activeTab === "organization") {
      await renderOrganizationPanel({ refresh: false });
      focusTaxonomyAdd(kind);
    }
  } catch (submitError) {
    const live = state.taxonomy === taxonomy && taxonomy.addOpenKind === kind
      ? form.ownerDocument.querySelector("[data-taxonomy-dialog] .builder-error") || error : null;
    if (live) live.textContent = submitError.message || "Could not save.";
  } finally {
    taxonomy.addSaving = false;
    if (button) button.disabled = false;
    if (cancel) cancel.disabled = false;
    if (state.taxonomy === taxonomy && taxonomy.addOpenKind === kind) {
      form.ownerDocument.querySelectorAll("[data-taxonomy-dialog] footer button").forEach(control => { control.disabled = false; });
    }
  }
}

function focusTaxonomyAdd(kind) {
  if (!kind) return;
  Array.from(document.querySelectorAll(".tag-chip-head [data-taxonomy-kind]"))
    .find(button => button.dataset.taxonomyKind === kind)?.focus({ preventScroll: true });
}

export function openTaxonomyDialog(root, renderOrganizationPanel) {
  const dialog = root.querySelector("[data-taxonomy-dialog]:not([hidden])");
  if (!dialog || dialog.closest("[hidden]")) return;
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    closeTaxonomyDialog(root, renderOrganizationPanel);
  });
  dialog.addEventListener("invalid", event => {
    if (event.target.name !== "iconUrl") return;
    const disclosure = event.target.closest(".preset-icon-link");
    if (disclosure) disclosure.open = true;
  }, true);
  dialog.showModal();
  const host = dialog.querySelector("[data-preset-icon-choice]");
  if (host) {
    const taxonomy = state.taxonomy;
    void import("./react-build/islands.js").then(({ mountIsland, PresetIconChoice }) => {
      if (!host.isConnected || !dialog.open || state.taxonomy !== taxonomy) return;
      mountIsland(host, PresetIconChoice, {
        initialKey: taxonomy.draftIconKey,
        onChange(key) {
          if (state.taxonomy !== taxonomy || !dialog.open) return;
          taxonomy.draftIconKey = key;
          const link = dialog.querySelector("input[name='iconUrl']");
          if (link) {
            link.disabled = Boolean(key);
            link.closest("details").hidden = Boolean(key);
          }
        },
      }, { name: "preset-icon-choice" });
    });
  }
}

export function closeTaxonomyDialog(root, renderOrganizationPanel) {
  const dialog = root.querySelector("[data-taxonomy-dialog][open]");
  if (!dialog) return null;
  if (state.taxonomy.addSaving ||
      ((state.taxonomy.draftColor || (state.taxonomy.draftIconKey || "") !== presetIconKey(state.taxonomy.editPreset) || captureChangedFields(dialog).length) && !window.confirm("Discard these unsaved changes?"))) return false;
  const kind = state.taxonomy.addOpenKind;
  state.taxonomy.addOpenKind = "";
  state.taxonomy.editPreset = null;
  state.taxonomy.draftColor = "";
  state.taxonomy.draftIconKey = "";
  dialog.close();
  void Promise.resolve(renderOrganizationPanel({ refresh: false })).then(() => focusTaxonomyAdd(kind));
  return true;
}

function resolveTaxonomyEndpoint(type) {
  if (type === "node-preset") return "/api/taxonomy/node-presets";
  if (type === "template-tag") return "/api/taxonomy/template-tags";
  if (type.startsWith("lib:")) return `/api/taxonomy/library/${type.slice(4)}`;
  return "";
}

export async function handleTaxonomyAction(action, { renderOrganizationPanel }) {
  const type = action.dataset.action;
  if (!type?.startsWith("taxonomy-")) return false;
  if (type === "taxonomy-preset-type") {
    const panel = action.closest(".taxonomy-category");
    state.taxonomy.presetType = action.dataset.presetType;
    for (const section of panel.querySelectorAll("[data-preset-section]")) {
      section.hidden = section.dataset.presetSection !== state.taxonomy.presetType;
    }
    for (const button of panel.querySelectorAll("[data-preset-type]")) {
      button.setAttribute("aria-pressed", String(button === action));
    }
    return true;
  }
  if (type === "taxonomy-edit-preset") {
    const taxonomy = state.taxonomy;
    const preset = taxonomy.nodePresets.find(row => row.id === action.dataset.taxonomyId);
    if (!preset || taxonomy.addSaving) return true;
    taxonomy.editPreset = preset;
    taxonomy.addOpenKind = `node-preset:${preset.node_type}`;
    taxonomy.draftColor = "";
    taxonomy.draftIconKey = presetIconKey(preset);
    await renderOrganizationPanel({ refresh: false });
    return true;
  }
  if (type === "taxonomy-toggle-add") {
    const kind = action.dataset.taxonomyKind || "";
    const taxonomy = state.taxonomy;
    if (action.hasAttribute("data-taxonomy-cancel")) {
      closeTaxonomyDialog(action.ownerDocument, renderOrganizationPanel);
      return true;
    }
    if (taxonomy.addSaving) {
      window.alert("Wait for the preset to finish saving.");
      return true;
    }
    if (taxonomy.addOpenKind &&
        (taxonomy.draftColor || taxonomy.draftIconKey || captureChangedFields(action.closest?.(".taxonomy-panel")).some(field => field.form.includes("data-taxonomy-form="))) &&
        !window.confirm("Discard these unsaved changes?")) return true;
    taxonomy.addOpenKind = taxonomy.addOpenKind === kind ? "" : kind;
    taxonomy.editPreset = null;
    taxonomy.draftColor = "";
    taxonomy.draftIconKey = "";
    await renderOrganizationPanel({ refresh: false });
    if (!taxonomy.addOpenKind) focusTaxonomyAdd(kind);
    return true;
  }
  if (type === "taxonomy-toggle-palette") {
    action.closest(".pastel-palette-collapsed")?.classList.toggle("is-open");
    return true;
  }
  if (type === "taxonomy-pick-color") {
    const palette = action.closest("[data-pastel-target]");
    const hidden = palette?.querySelector('input[type="hidden"]');
    const color = action.dataset.color || "";
    if (hidden) {
      hidden.value = color;
      hidden.dispatchEvent(new Event("change", { bubbles: true }));
    }
    palette?.querySelectorAll(".pastel-swatch").forEach((swatch) => {
      swatch.classList.toggle("is-selected", swatch === action);
    });
    const currentSwatch = palette?.querySelector(".pastel-current-swatch");
    if (currentSwatch) {
      currentSwatch.style.background = color;
      currentSwatch.classList.toggle("is-empty", !color);
    }
    palette?.classList.remove("is-open");
    return true;
  }
  if (type === "taxonomy-remove") {
    if (action.dataset.taxonomyKind === "node-preset") {
      const preset = state.taxonomy.nodePresets.find(row => row.id === action.dataset.taxonomyId);
      if (!preset || !window.confirm(`Remove “${preset.name}” from the preset list?`)) return true;
    }
    try {
      await removeTaxonomyRow(action.dataset.taxonomyKind, action.dataset.taxonomyId);
      await loadTaxonomyData({ force: true });
    } catch (error) {
      state.taxonomy.error = error.message || "Could not remove this preset.";
    }
    void renderOrganizationPanel({ refresh: false });
    return true;
  }
  return false;
}

async function removeTaxonomyRow(kind, id) {
  if (!id) return;
  if (kind.startsWith("lib:")) {
    await api(`/api/taxonomy/library/${kind.slice(4)}/${encodeURIComponent(id)}`, { method: "DELETE" });
    return;
  }
  const path = kind === "node-preset" ? "node-presets" : "template-tags";
  await api(`/api/taxonomy/${path}/${encodeURIComponent(id)}`, { method: "DELETE" });
}
