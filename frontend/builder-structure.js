import { sessionFormValues, sessionNameIssue } from "./builder-session-name.js";
import { builderIconGlyph } from "./builder-helpers.js";
import { renderStoredIconHtml } from "./icon-render.js";
import { renderExerciseThumb } from "./exercise-view-modes.js";
import { planItemText } from "./exercise-text.js";
import { renderPastelSwatches } from "./taxonomy-view.js";
import { autogrowRows } from "./textarea-autosize.js";
import { formatDate, weekDayName, escapeAttr, escapeHtml, NO_REFERRER } from "./utils.js";

export const ICON_CHECK = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M4 12l5 5L20 6"></path></svg>`;
export const ICON_X = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>`;
// A door frame (open on the right) with an arrow passing through it - the
// standard "log out"/exit glyph, used for the workspace toolbar's Exit
// button instead of a plain X, matching the coach's reference image.
export const ICON_DOOR_EXIT = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><path d="M16 17l5-5-5-5"></path><path d="M21 12H9"></path></svg>`;
// Copy, ClipboardPaste, Eye and Trash2 follow the Lucide 1.17.0 Builder sketch.
const ICON_COPY = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path></svg>`;
export const ICON_TRASH = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path><path d="M3 6h18"></path><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`;
// Clipboard with an arrow, shared by the Builder's paste controls.
const ICON_PASTE = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M11 14h10"></path><path d="M16 4h2a2 2 0 0 1 2 2v1.344"></path><path d="m17 18 4-4-4-4"></path><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 1.793-1.113"></path><rect x="8" y="2" width="8" height="4" rx="1"></rect></svg>`;
const ICON_PENCIL = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M4 20l1-4.5L15.5 5 19 8.5 8.5 19 4 20z"></path><path d="M13 7l4 4"></path></svg>`;
const ICON_IMPORT = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M12 3v11"></path><path d="M8 10l4 4 4-4"></path><path d="M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"></path></svg>`;
// Two curved arrows forming a loop - "apply/sync these settings", used by
// the Training load panel's own bulk-apply action below.
const ICON_SYNC = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M4 12a8 8 0 0 1 13.66-5.66L20 8"></path><path d="M20 4v4h-4"></path><path d="M20 12a8 8 0 0 1-13.66 5.66L4 16"></path><path d="M4 20v-4h4"></path></svg>`;
// A plain circle-minus - "turn this off in bulk", shared by both of the
// Training load panel's own bulk turn-off actions below (never the
// tracking/RPE toggle dot's own accent-colored ON state - this is neutral
// line art, matching every other icon in this file).
const ICON_MINUS_CIRCLE = `<svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><circle cx="12" cy="12" r="8.5"></circle><path d="M8 12h8"></path></svg>`;

function renderConfirmIconButton({ type = "submit", action = "", dataAttrs = "", label = "Add" } = {}) {
  return `<button class="plain-button builder-icon-action builder-confirm-icon" type="${type}" ${action ? `data-action="${escapeAttr(action)}"` : ""} ${dataAttrs} aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}">${ICON_CHECK}</button>`;
}

function renderCancelIconButton({ action, dataAttrs = "", label = "Cancel" }) {
  return `<button class="plain-button builder-icon-action builder-cancel-icon" type="button" data-action="${escapeAttr(action)}" ${dataAttrs} aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}">${ICON_X}</button>`;
}

export function renderCopyNodeIconButton(nodeId, label) {
  return `<button class="plain-button builder-icon-action builder-copy-icon" type="button" data-action="builder-copy-node" data-node-id="${escapeAttr(nodeId)}" aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}">${ICON_COPY}</button>`;
}

function renderCopyBlockIconButton(blockId) {
  return `<button class="plain-button builder-icon-action builder-copy-icon" type="button" data-action="builder-copy-block" data-block-id="${escapeAttr(blockId)}" aria-label="Copy block" title="Copy block">${ICON_COPY}</button>`;
}

function renderCopyDayIconButton(dayId) {
  return `<button class="plain-button builder-icon-action builder-copy-icon" type="button" data-action="builder-copy-day" data-day-id="${escapeAttr(dayId)}" aria-label="Copy day" title="Copy day">${ICON_COPY}</button>`;
}

// Phase 2: opens the "pick a block from another plan" picker
// (builder-modals.js's renderBlockPickerModal) - once a block is chosen
// there it sets the clipboard the exact same way Copy day does, so the
// SAME renderPasteDayIconButton/builder-paste-day flow below handles it.
// Rendered ONCE at the outline panel's own header (frontend/builder-view.js),
// not per-day - unlike Copy/Paste day, this isn't tied to any one day, so
// showing it 7 times (once per weekly day) would just be 7 identical
// buttons doing the exact same thing.
export function renderImportBlockIconButton(showLabel = false) {
  if (showLabel) return `<button class="plain-button compact-button builder-template-copy" type="button" data-action="builder-open-block-picker">${ICON_IMPORT}<span>Copy from another plan</span></button>`;
  return `<button class="plain-button builder-icon-action builder-copy-icon" type="button" data-action="builder-open-block-picker" aria-label="Copy from another plan" title="Copy from another plan">${ICON_IMPORT}</button>`;
}

function renderProgramPaste(block, context, allowDay = false) {
  const samePlan = context.clipboard?.type === "day";
  if (samePlan && (!allowDay || block.id === context.clipboard.dayId)) return "";
  const session = context.clipboard?.type === "cross-plan-session";
  if (!samePlan && !session && context.clipboard?.type !== "cross-plan-block") return "";
  if (context.editSwitch) return "";
  const label = session ? "Add session" : "Paste";
  return `<button class="plain-button compact-button builder-template-copy" type="button"
    data-action="${session ? "builder-paste-session" : "builder-paste-day"}" data-day-id="${escapeAttr(block.id)}"
    aria-label="${label} · ${escapeAttr(block.name)}">${ICON_PASTE}<span>${label}</span></button>`;
}

// Only rendered on days OTHER than the one currently in the clipboard when
// the clipboard holds a same-plan day (pasting a day onto itself is
// meaningless, and the backend already rejects it) - a cross-plan-block
// clipboard has no such self-collision (its id belongs to a different
// plan entirely), so it shows on every weekly day.
// `crossPlanOnly`: published programs accept only weekly imports.
function renderPasteDayIconButton(dayId, context, { crossPlanOnly = false } = {}) {
  const clipboard = context.clipboard;
  if (clipboard?.type === "day" && !crossPlanOnly) {
    if (clipboard.dayId === dayId) return "";
  } else if (clipboard?.type !== "cross-plan-block") {
    return "";
  }
  if (crossPlanOnly && clipboard.sourcePlanType !== "weekly") return "";
  const title = `Paste "${clipboard.name || "day"}"`;
  return `<button class="plain-button builder-icon-action builder-paste-icon" type="button" data-action="builder-paste-day" data-day-id="${escapeAttr(dayId)}" aria-label="${escapeAttr(title)}" title="${escapeAttr(title)}">${ICON_PASTE}</button>`;
}

// Phase F2: "Copy this whole session" (block picker) sets a new
// "cross-plan-session" clipboard type - no same-plan equivalent exists to
// piggyback on (a session has only ever been created one at a time), so
// this is its own button appending a new session to the target day rather
// than overwriting anything, unlike Paste day.
function renderPasteSessionIconButton(dayId, context, { weeklySourceOnly = false } = {}) {
  const clipboard = context.clipboard;
  if (clipboard?.type !== "cross-plan-session") return "";
  if (weeklySourceOnly && clipboard.sourcePlanType !== "weekly") return "";
  const title = `Paste session "${clipboard.name || "Session"}"`;
  return `<button class="plain-button builder-icon-action builder-paste-icon" type="button" data-action="builder-paste-session" data-day-id="${escapeAttr(dayId)}" aria-label="${escapeAttr(title)}" title="${escapeAttr(title)}">${ICON_PASTE}</button>`;
}

export function renderDeleteIconButton(action, dataAttrs, label) {
  return `<button class="plain-button builder-icon-action builder-delete-icon" type="button" data-action="${escapeAttr(action)}" ${dataAttrs} aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}">${ICON_TRASH}</button>`;
}

const SESSION_TIME_PICKS = [
  { label: "AM", value: "AM" },
  { label: "PM", value: "PM" },
];
const SESSION_PHASE_PICKS = [
  { label: "Before training", value: "B" },
  { label: "Training", value: "T" },
  { label: "After training", value: "A" },
];

// AM/PM + training phase, editable on an EXISTING session, not just at
// creation time (renderSessionQuickAdd below already offered these as
// chips when first adding a session, but the session's own update-session
// autosave form - name/time only - had no way to change them afterward).
// Plain <select>s reusing the exact same SESSION_TIME_PICKS/SESSION_PHASE_PICKS
// values/labels the create-flow's chips use, inside the SAME autosave form
// as name/time - one blur/change saves all four fields together, same
// pattern as every other multi-field update-* autosave form in this file.
function renderSessionEditPhaseSelects(session) {
  return `
    <select name="amPm" class="builder-text-input builder-session-select" aria-label="Time of day (AM/PM)" title="Time of day (AM/PM)">
      <option value="">Time of day</option>
      ${SESSION_TIME_PICKS.map((pick) => `<option value="${escapeAttr(pick.value)}" ${session.amPm === pick.value ? "selected" : ""}>${escapeHtml(pick.label)}</option>`).join("")}
    </select>
    <select name="bta" class="builder-text-input builder-session-select" aria-label="Training phase" title="Training phase">
      <option value="">Training phase</option>
      ${SESSION_PHASE_PICKS.map((pick) => `<option value="${escapeAttr(pick.value)}" ${session.bta === pick.value ? "selected" : ""}>${escapeHtml(pick.label)}</option>`).join("")}
    </select>
  `;
}

function renderSessionQuickAdd(block, context) {
  const quickAdd = context.sessionQuickAdd || {};
  const isOpen = quickAdd.blockId === block.id;
  if (!isOpen) {
    return `<button class="builder-add-session-trigger" type="button" data-action="builder-toggle-session-quick-add" data-block-id="${escapeAttr(block.id)}" aria-label="Add session"><span aria-hidden="true">+</span></button>`;
  }
  const renderGroup = (picks, field) => picks.map((pick) => {
    const isActive = quickAdd[field] === pick.value;
    return `
      <button class="chip ${isActive ? "is-active" : ""}" type="button" data-action="builder-pick-session-${field === "amPm" ? "am-pm" : "bta"}" data-block-id="${escapeAttr(block.id)}" data-value="${escapeAttr(pick.value)}">
        ${isActive ? `<span class="builder-chip-check" aria-hidden="true">&#10003;</span>` : ""}${escapeHtml(pick.label)}
      </button>
    `;
  }).join("");
  return `
    <div class="builder-session-quick-add">
      <p class="builder-quick-add-title">New session - pick what applies</p>
      <div class="builder-session-quick-add-group">
        <span class="builder-quick-add-label">Time of day</span>
        <div class="builder-session-quick-add-row">${renderGroup(SESSION_TIME_PICKS, "amPm")}</div>
      </div>
      <div class="builder-session-quick-add-group">
        <span class="builder-quick-add-label">Training phase</span>
        <div class="builder-session-quick-add-row">${renderGroup(SESSION_PHASE_PICKS, "bta")}</div>
      </div>
      <div class="builder-session-quick-add-group">
        <span class="builder-quick-add-label">Specific time (optional)</span>
        <input class="builder-text-input builder-quick-add-time" type="time" value="${escapeAttr(quickAdd.time || "")}" data-builder-quick-add-time aria-label="Specific session time (optional)">
      </div>
      <div class="builder-session-quick-add-actions">
        ${renderConfirmIconButton({ type: "button", action: "builder-quick-add-session", dataAttrs: `data-block-id="${escapeAttr(block.id)}"`, label: "Add session" })}
        ${renderCancelIconButton({ action: "builder-toggle-session-quick-add", dataAttrs: `data-block-id="${escapeAttr(block.id)}"`, label: "Cancel" })}
      </div>
    </div>
  `;
}

export function renderBuilderStructureModal(session, selectedNode, context) {
  return `
    <div class="builder-modal-overlay">
      <button class="builder-modal-backdrop" type="button" data-action="builder-close-structure-modal" aria-label="Close session parts"></button>
      <section class="panel builder-structure-modal" role="dialog" aria-modal="true" aria-label="Add session parts">
        <div class="builder-modal-head"><div><p class="eyebrow">${escapeHtml(context.sessionLabel(session))}</p><h3>Add session parts</h3><p class="muted">Build a path with Exercise domain, Exercise category, and Exercise section. An Exercise section can also be added directly.</p></div><button class="plain-button icon-button" type="button" data-action="builder-close-structure-modal" aria-label="Close"><span class="button-icon">x</span></button></div>
        ${renderBuilderStructureEditor(session, selectedNode, context)}
      </section>
    </div>
  `;
}

const ALL_NODE_TYPES = ["domain", "category", "section"];

function validChildTypes(parentType) {
  if (parentType === "domain") return ["category", "section"];
  if (parentType === "category") return ["section"];
  if (parentType === "section") return [];
  return ALL_NODE_TYPES;
}

function renderBuilderAddTriggers(session, parentId, validTypes, context) {
  if (!validTypes.length) return "";
  return `
    <div class="builder-add-node-triggers" role="group" aria-label="Add to ${escapeAttr(context.sessionLabel(session))}">
      ${validTypes.map((type) => `
        <button class="builder-add-node-trigger" type="button" data-action="builder-start-inline-add" data-session-id="${escapeAttr(session.id)}" data-parent-id="${escapeAttr(parentId)}" data-node-type="${type}" title="Add ${escapeAttr(context.exerciseNodeLabel(type))}" aria-label="Add ${escapeAttr(context.exerciseNodeLabel(type))}">
          <span class="builder-node-level builder-node-level-${type}">
            <i class="builder-pyramid-top ${type === "section" ? "is-active" : ""}"></i>
            <i class="builder-pyramid-middle ${type === "category" ? "is-active" : ""}"></i>
            <i class="builder-pyramid-base ${type === "domain" ? "is-active" : ""}"></i>
          </span>
          <span class="builder-add-node-plus" aria-hidden="true">+</span>
        </button>
      `).join("")}
    </div>
  `;
}

function renderBuilderInlineAddForm(session, parentId, context) {
  const type = ALL_NODE_TYPES.includes(context.inlineAddType) ? context.inlineAddType : "domain";
  const label = context.exerciseNodeLabel(type);
  const presets = context.builderNodePresets || [];
  return `
    <form class="builder-node-form builder-inline-add-form" data-builder-form="add-node" data-session-id="${escapeAttr(session.id)}">
      <div class="builder-node-form-head"><strong>Add ${escapeHtml(label)}</strong></div>
      <input type="hidden" name="parentId" value="${escapeAttr(parentId)}">
      <input type="hidden" name="nodeType" value="${escapeAttr(type)}">
      <input class="builder-text-input" name="name" placeholder="${escapeAttr(label)} name" required autocomplete="off" data-builder-preset-name-input>
      ${renderPresetPicker(type, presets)}
      ${renderPastelSwatches("color", "", { allowCustom: true, collapsed: true })}
      <input class="builder-text-input" name="iconUrl" type="url" placeholder="Icon URL (optional)" aria-label="Node icon URL">
      <input class="builder-text-input" name="shortNote" maxlength="60" placeholder="Short note (optional, shown on the calendar)" aria-label="Short note">
      <textarea class="builder-text-input" name="note" rows="2" placeholder="Note (optional, shown when you open this ${escapeAttr(label.toLowerCase())})" aria-label="Note"></textarea>
      <p class="builder-error" aria-live="polite"></p>
      <div class="builder-inline-add-actions">
        ${renderConfirmIconButton({ label: `Add ${label}` })}
        ${renderCancelIconButton({ action: "builder-cancel-inline-add", label: "Cancel" })}
      </div>
    </form>
  `;
}

function renderBuilderNodeIcon(iconUrl, context) {
  if (iconUrl && /^https?:\/\//i.test(iconUrl)) {
    return `<img class="builder-node-icon-image" src="${escapeAttr(iconUrl)}" alt="" ${NO_REFERRER}>`;
  }
  return renderStoredIconHtml(iconUrl, { size: 18 }) || context.builderIconGlyph(iconUrl);
}

// Replaces the plain-text <datalist> presets used to have (no way to show an
// icon in a native datalist option) with a small collapsible list, each row
// showing the same icon (renderBuilderNodeIcon) the preset will render as
// once it's actually placed in the tree/seen in the Calendar - same
// collapsed-until-clicked interaction as the pastel color picker
// (.pastel-palette-collapsed, taxonomy-view.js) right next to it in these
// same forms. Picking a row sets the name/color/icon fields directly from
// the preset's own data (not by re-matching typed text), so it works
// identically whether this is the add-node form or the edit-node form (the
// edit form has never had a nodeType hidden field for the older
// text-match-based applyBuilderNodePresetMatch to key off of).
function renderPresetPickerIcon(iconUrl) {
  if (iconUrl && /^https?:\/\//i.test(iconUrl)) {
    return `<img class="builder-node-icon-image" src="${escapeAttr(iconUrl)}" alt="" ${NO_REFERRER}>`;
  }
  return renderStoredIconHtml(iconUrl, { size: 18 }) || builderIconGlyph(iconUrl);
}

// data-preset-name-lower powers filterBuilderPresetPicker (app.js) - typing
// in the name field above filters these rows live and auto-opens the list,
// the same "type to narrow it down" behavior the native <datalist> this
// replaced used to give for free, restored here without losing the icons a
// datalist option can't show. "Pick from presets" stays as the manual
// open/close trigger for browsing without typing anything yet.
function renderPresetPicker(nodeType, presets) {
  const typePresets = (presets || []).filter((preset) => preset.node_type === nodeType);
  if (!typePresets.length) return "";
  return `
    <div class="builder-preset-picker">
      <button type="button" class="text-action builder-preset-picker-trigger" data-action="builder-toggle-preset-picker">Pick from presets</button>
      <div class="builder-preset-picker-list">
        ${typePresets.map((preset) => `
          <button type="button" class="builder-preset-picker-option" data-action="builder-pick-preset" data-name="${escapeAttr(preset.name)}" data-preset-name-lower="${escapeAttr(preset.name.trim().toLowerCase())}" data-color="${escapeAttr(preset.color || "")}" data-icon-url="${escapeAttr(preset.icon_url || "")}">
            <span class="builder-node-icon">${renderPresetPickerIcon(preset.icon_url)}</span>
            <span>${escapeHtml(preset.name)}</span>
          </button>
        `).join("")}
      </div>
    </div>
  `;
}

function isInlineAddHere(session, parentId, context) {
  return context.inlineAddOpen && context.inlineAddSessionId === session.id && context.inlineAddParentId === parentId;
}

// Training Activity Integration 2A: "Track this session in Training Load"
// and "Request RPE from athletes" are two separate decisions - Weekly
// plans only (Program/Template sessions never collect RPE or Training
// Load data at all, so this whole control is meaningless there). Both are
// discrete toggle buttons, not checkboxes in the autosave form - see
// builder-actions.js's own comment on why a checkbox can't express
// "explicitly turned off" through FormData's own omit-when-unchecked
// behavior. Neutral styling (no large colored surface) - the accent color
// is used only as a small dot/indicator for the ON state, matching the
// rest of the app's own restrained use of it. RPE can never be requested
// while tracking is off (same invariant the backend's own CHECK
// constraint enforces) - the RPE button is rendered disabled, with a
// short explanation replacing it, so the session stays visibly IN the
// plan without looking like it silently expects a Training Load result.
function renderSessionTrainingLoadControls(session, canEdit) {
  const trackingOn = session.trackingEnabled === true;
  const rpeOn = trackingOn && (session.rpeRequested ?? session.rpeEnabled) !== false;
  if (!canEdit) return `<p class="builder-session-tracking-hint muted">Tracking ${trackingOn ? "on" : "off"} · RPE ${rpeOn ? "requested" : "off"}</p>`;
  return `
    <div class="builder-session-training-load-controls">
      <button type="button" class="plain-button compact-button builder-session-rpe-toggle builder-session-tracking-toggle ${trackingOn ? "is-on" : "is-off"}" data-action="builder-toggle-session-tracking" data-session-id="${escapeAttr(session.id)}" aria-pressed="${trackingOn ? "true" : "false"}" title="${trackingOn ? "This session is tracked in Training Load - click to turn it off" : "This session is not tracked in Training Load - click to turn it on"}">
        <span class="builder-session-rpe-toggle-dot" aria-hidden="true"></span>Track this session
      </button>
      <button type="button" class="plain-button compact-button builder-session-rpe-toggle ${rpeOn ? "is-on" : "is-off"}" data-action="builder-toggle-session-rpe" data-session-id="${escapeAttr(session.id)}" aria-pressed="${rpeOn ? "true" : "false"}" ${trackingOn ? "" : "disabled"} title="${trackingOn ? (rpeOn ? "RPE is on. Apply the plan to save changes. Click to turn off." : "Request a rating on the athlete’s Home and in notifications when you apply this plan.") : "Turn on tracking first to request RPE"}">
        <span class="builder-session-rpe-toggle-dot" aria-hidden="true"></span>${rpeOn && session.rpeRequested ? "RPE on" : "Request RPE"}
      </button>
      ${trackingOn ? "" : `<span class="builder-session-tracking-hint muted">Stays in the plan - won't automatically expect Training Load data or RPE</span>`}
    </div>
  `;
}

// Training Activity Integration 2A: the Weekly plan's own compact
// "Training load" settings section - two plan-level defaults (applied
// only to a session created AFTER they're saved, never retroactively -
// see routes/builder.js's own POST /blocks/:blockId/sessions) plus three
// explicit bulk actions that DO retroactively change the current draft's
// existing sessions, each doing exactly what its own label says and
// nothing more. Neutral panel styling, matching the rest of this app -
// no large colored surface, the accent color only ever marks the ON dot.
//
// UX correction round: a bulk action that would touch ZERO sessions is
// simply not rendered at all - a coach should never see a live control
// with no real effect. Counts are computed from the draft's own current
// session state, matching EXACTLY what each backend bulk route itself
// targets (routes/builder.js): apply-to-training-sessions only ever
// touches bta='T' sessions whose current trackingEnabled/rpeEnabled
// differ from the plan's own selected defaults; turn-off-before-after
// only ever touches bta in ('B','A'); turn-off-all-rpe only ever touches
// any session with rpeEnabled=true. None of this changes what a click
// actually sends - see builder-actions.js, unchanged.
function countBuilderTrainingLoadBulkTargets(draft, trackOn, rpeOn) {
  const sessions = (draft.blocks || []).flatMap((block) => block.sessions || []);
  const applyCount = sessions.filter((session) => session.bta === "T" && (Boolean(session.trackingEnabled) !== trackOn || Boolean(session.rpeEnabled) !== rpeOn)).length;
  const beforeAfterOnCount = sessions.filter((session) => (session.bta === "B" || session.bta === "A") && (session.trackingEnabled || session.rpeEnabled)).length;
  const rpeOnCount = sessions.filter((session) => session.rpeEnabled).length;
  return { applyCount, beforeAfterOnCount, rpeOnCount };
}

export function renderBuilderTrainingLoadSettings(draft) {
  const trackOn = draft.plan.trackTrainingLoadDefault === true;
  const rpeOn = trackOn && draft.plan.requestRpeDefault === true;
  if (draft.plan.canEditRpeSettings !== true) return `
    <section class="panel builder-training-load-settings">
      <h3>New session defaults</h3>
      <p>Tracking ${trackOn ? "on" : "off"} · RPE ${rpeOn ? "requested" : "off"}.</p>
      <p class="muted">Ask your administrator to change the Training Load settings.</p>
    </section>`;
  const { applyCount, beforeAfterOnCount, rpeOnCount } = countBuilderTrainingLoadBulkTargets(draft, trackOn, rpeOn);
  const hasBulkActions = applyCount > 0 || beforeAfterOnCount > 0 || rpeOnCount > 0;
  return `
    <section class="panel builder-training-load-settings">
      <div class="section-heading">
        <div><p class="eyebrow">Training load</p><h3>New session defaults</h3><p class="muted">Applies only to sessions added from now on - use the actions below to change sessions already in this plan.</p></div>
      </div>
      <div class="builder-training-load-defaults-row">
        <button type="button" class="plain-button compact-button builder-session-rpe-toggle ${trackOn ? "is-on" : "is-off"}" data-action="builder-toggle-plan-track-default" aria-pressed="${trackOn ? "true" : "false"}" title="Default for a new main Training session">
          <span class="builder-session-rpe-toggle-dot" aria-hidden="true"></span>Include main Training sessions in Training Load
        </button>
        <button type="button" class="plain-button compact-button builder-session-rpe-toggle ${rpeOn ? "is-on" : "is-off"}" data-action="builder-toggle-plan-rpe-default" aria-pressed="${rpeOn ? "true" : "false"}" ${trackOn ? "" : "disabled"} title="${trackOn ? "Default for a new main Training session" : "Include sessions in Training Load first"}">
          <span class="builder-session-rpe-toggle-dot" aria-hidden="true"></span>Request RPE from athletes
        </button>
      </div>
      ${trackOn ? "" : `<span class="builder-session-tracking-hint muted">Include sessions in Training Load first</span>`}
      <p class="muted builder-training-load-note">Including a session in Training Load does not automatically request GPS or other metrics. Request RPE on a session to notify the athlete on the training day after you apply the plan.</p>
      ${hasBulkActions ? `
      <div class="builder-training-load-bulk">
        <p class="eyebrow builder-training-load-bulk-label">Existing sessions</p>
        <div class="builder-training-load-bulk-row">
          ${applyCount > 0 ? `<button type="button" class="plain-button compact-button icon-button builder-training-load-bulk-button" data-action="builder-bulk-apply-training-sessions">${ICON_SYNC}<span>Apply these settings to existing Training sessions</span></button>` : ""}
          ${beforeAfterOnCount > 0 ? `<button type="button" class="plain-button compact-button icon-button builder-training-load-bulk-button" data-action="builder-bulk-turn-off-before-after">${ICON_MINUS_CIRCLE}<span>Exclude existing Before/After sessions (${beforeAfterOnCount})</span></button>` : ""}
          ${rpeOnCount > 0 ? `<button type="button" class="plain-button compact-button icon-button builder-training-load-bulk-button" data-action="builder-bulk-turn-off-all-rpe">${ICON_MINUS_CIRCLE}<span>Turn off RPE for all existing sessions (${rpeOnCount})</span></button>` : ""}
        </div>
      </div>` : ""}
    </section>
  `;
}

function renderSessionForm(session, weekBusy) {
  const values = sessionFormValues(session);
  const issue = values.nameIssue || sessionNameIssue(values.name);
  const errorId = `session-name-error-${escapeAttr(session.id)}`;
  return `<form class="builder-session-time-inline" data-builder-form="update-session" data-builder-autosave data-session-id="${escapeAttr(session.id)}"${weekBusy ? " inert" : ""}>
    <input type="text" name="name" class="builder-text-input builder-session-name-input" value="${escapeAttr(values.name || "")}" placeholder="Session name (optional)" aria-label="Session name (optional)" aria-invalid="${Boolean(issue)}" aria-describedby="${errorId}" title="Session name (optional) - up to 120 characters">
    ${renderSessionEditPhaseSelects(values)}
    <input type="time" name="time" class="builder-text-input builder-session-time-input" value="${escapeAttr(values.time || "")}" aria-label="Specific session time (optional)" title="Specific session time (optional)">
    <span id="${errorId}" class="builder-error" data-session-name-error role="alert">${escapeHtml(issue)}</span>
  </form>`;
}

export function renderBuilderBlock(block, selectedSessionId, selectedNodeId, isWeekly = false, context) {
  // A weekly program template's day (docs/ai/weekly-program-template-plan.md):
  // "Day N" of its template week, no rename and no single-day delete.
  const templateDay = context.templateDayOf?.(block) || 0;
  const defaultDayName = isWeekly ? weekDayName(block.date) : "";
  const kicker = templateDay ? `Day ${templateDay}` : isWeekly ? defaultDayName : `Block ${block.index}`;
  const secondary = isWeekly ? (block.date ? formatDate(block.date) : "") : (block.note || "");
  const namePlaceholder = isWeekly ? "e.g. MD-1, Match day" : `Block ${block.index}`;
  const nameLabel = isWeekly ? "Day label" : "Block name";
  return `
    <article class="builder-block${context.k3InEvent?.(block) ? " is-k3-day" : ""}">
      <div class="builder-block-head">
        <div class="builder-block-head-text">
          ${kicker ? `<span class="builder-block-kicker">${escapeHtml(kicker)}</span>` : ""}${context.k3DayMark?.(block) || ""}
          ${templateDay ? "" : `<form class="builder-day-label-inline" data-builder-form="update-block" data-builder-autosave data-block-id="${escapeAttr(block.id)}"><input name="name" class="builder-block-title-input" value="${escapeAttr(block.name || "")}" placeholder="${escapeAttr(namePlaceholder)}" aria-label="${escapeAttr(nameLabel)}"></form>`}
          ${secondary ? `<span class="builder-block-secondary">${escapeHtml(secondary)}</span>` : ""}
        </div>
        ${templateDay ? `<div class="builder-block-head-actions">${block.sessions.length ? renderCopyDayIconButton(block.id) : ""}${renderProgramPaste(block, context, true)}</div>` : isWeekly
          ? `<div class="builder-block-head-actions">${renderCopyDayIconButton(block.id)}${renderPasteDayIconButton(block.id, context)}${renderPasteSessionIconButton(block.id, context)}</div>`
          : `<div class="builder-block-head-actions">${renderCopyBlockIconButton(block.id)}${context.programDraft ? renderProgramPaste(block, context) : renderPasteDayIconButton(block.id, context, { crossPlanOnly: true }) + renderPasteSessionIconButton(block.id, context, { weeklySourceOnly: true })}${renderDeleteIconButton("builder-delete-block", `data-block-id="${escapeAttr(block.id)}"`, "Delete block")}</div>`}
      </div>
      ${templateDay ? `<span role="status" data-builder-paste-result="${escapeAttr(block.id)}" hidden></span>` : ""}
      ${isWeekly ? context.eventsRow?.(block) || "" : ""}
      <div class="builder-sessions">
        ${block.sessions.length ? block.sessions.map((session) => `
          <div class="builder-session-row"><button class="builder-session ${session.id === selectedSessionId ? "is-active" : ""}" data-action="builder-select-session" data-session-id="${escapeAttr(session.id)}">
            ${session.name ? `<strong class="builder-session-name">${escapeHtml(session.name)}</strong>` : ""}
            <span class="builder-session-badge-row"><span>${escapeHtml(context.sessionLabel(session))}</span><span>${session.nodes.reduce((total, node) => total + node.items.length, 0)} exercises</span></span>
          </button><div class="builder-session-actions">${renderSessionForm(session, context.templateWeekBusy)}${isWeekly ? renderSessionTrainingLoadControls(session, context.canEditRpeSettings) : ""}${renderBuilderAddTriggers(session, "", ALL_NODE_TYPES, context)}${renderDeleteIconButton("builder-delete-session", `data-session-id="${escapeAttr(session.id)}"`, "Delete session")}${renderNodePasteButton(session.id, "", "session", context)}</div>${isWeekly ? context.k3Session?.(block, session) || "" : ""}${isWeekly ? context.sessionEvent?.(block, session) || "" : ""}</div>
          ${isWeekly ? context.k3SessionNote?.(block, session) || "" : ""}
          ${isWeekly ? context.sessionEventNote?.(block, session) || "" : ""}
          ${isInlineAddHere(session, "", context) ? renderBuilderInlineAddForm(session, "", context) : ""}
          ${renderBuilderNodeTree(session, "", selectedNodeId, context)}
        `).join("") : `<p class="muted">No sessions yet.</p>`}
      </div>
      ${renderSessionQuickAdd(block, context)}
    </article>
  `;
}

export function renderBuilderAddBlockCard(context) {
  if (!context.blockAddOpen) {
    return `
      <button class="builder-add-block-card" type="button" data-action="builder-toggle-add-block" aria-label="Add block">
        <span class="builder-add-block-plus" aria-hidden="true">+</span>
        <span>Add block</span>
      </button>
      ${context.clipboard?.type === "block" ? `
        <button class="builder-add-block-card builder-paste-block-card" type="button" data-action="builder-paste-block" aria-label="Paste block: ${escapeAttr(context.clipboard.name || "Block")}">
          ${ICON_PASTE}
          <span>Paste "${escapeHtml(context.clipboard.name || "Block")}"</span>
        </button>
      ` : ""}
    `;
  }
  return `
    <form class="builder-add-block-card is-open" data-builder-form="add-block">
      <div class="builder-block-head-text">
        <span class="builder-block-kicker">New block</span>
        <input class="builder-text-input" name="name" placeholder="Day 1, MD-2, or Block name" autofocus>
      </div>
      <p class="builder-error" aria-live="polite"></p>
      <div class="builder-add-block-actions">
        ${renderConfirmIconButton({ label: "Add block" })}
        ${renderCancelIconButton({ action: "builder-toggle-add-block", label: "Cancel" })}
      </div>
    </form>
  `;
}

function renderSectionPreviewTrigger(node, context) {
  const isOpen = context.previewSectionId === node.id;
  return `
    <button class="builder-section-preview-trigger" type="button" data-action="builder-toggle-section-preview" data-node-id="${escapeAttr(node.id)}" aria-label="Preview exercises in ${escapeAttr(node.name)}" aria-expanded="${isOpen ? "true" : "false"}">
      <svg viewBox="0 0 24 24" class="builder-icon-svg" aria-hidden="true"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"></path><circle cx="12" cy="12" r="3"></circle></svg>
    </button>
  `;
}

function renderSectionPreviewPopover(node, context) {
  const isOpen = context.previewSectionId === node.id;
  const items = node.items || [];
  return `
    <div class="builder-section-preview-popover ${isOpen ? "is-open" : ""}">
      ${items.length ? items.slice(0, 8).map((item) => `
        <span class="builder-section-preview-thumb" title="${escapeAttr(planItemText(item, "title") || "Exercise")}">
          ${renderExerciseThumb(item, "builder-section-preview-image", { name: planItemText(item, "title") })}
        </span>
      `).join("") : `<span class="muted builder-section-preview-empty">No exercises yet</span>`}
    </div>
  `;
}

function renderBuilderNodeTree(session, parentId, selectedNodeId, context) {
  const nodes = session.nodes.filter((node) => node.parentId === parentId);
  const parentType = parentId ? (session.nodes.find((candidate) => candidate.id === parentId)?.type || "session") : "session";
  return nodes.map((node) => {
    const compactActions = node.type !== "domain";
    const structureActions = renderBuilderAddTriggers(session, node.id, validChildTypes(node.type), context)
      + renderBuilderNodeMoveActions(node, true, session.id, context);
    const marker = context.builderNodeMarker(node.type);
    return `
    <div class="builder-node builder-node-${escapeAttr(node.type)}">
      ${compactActions ? '<div class="builder-node-with-actions">' : ""}
      <div class="builder-node-row">
        <button class="builder-node-button ${node.id === selectedNodeId ? "is-active" : ""}" data-action="builder-select-node" data-node-id="${escapeAttr(node.id)}" data-session-id="${escapeAttr(session.id)}" style="${node.color ? `--builder-node-color:${escapeAttr(node.color)}` : ""}">
          <span class="builder-node-name">${node.iconUrl ? `<span class="builder-node-icon">${renderBuilderNodeIcon(node.iconUrl, context)}</span>` : ""}<span class="builder-node-name-text">${escapeHtml(node.name)}</span>${marker}</span>
          ${node.type === "section" ? `<small>${context.builderExerciseCountDots(node.items.length)}</small>` : ""}
        </button>
      </div>
      <div class="builder-node-row-actions">
          ${compactActions ? "" : structureActions}
          ${node.type === "section" ? renderSectionPreviewTrigger(node, context) : ""}
          ${renderCopyNodeIconButton(node.id, `Copy ${node.type}`)}
          ${node.type === "section"
            ? renderNodePasteButton(session.id, parentId, parentType, context, "Paste as sibling here")
            : renderNodePasteButton(session.id, node.id, node.type, context)}
          ${renderDeleteIconButton("builder-delete-node", `data-node-id="${escapeAttr(node.id)}"`, `Delete ${node.type}`)}
      </div>
      ${compactActions ? `</div><div class="builder-node-row-actions builder-node-structure-actions">${structureActions}</div>` : ""}
      ${node.type === "section" ? renderSectionPreviewPopover(node, context) : ""}
      ${isInlineAddHere(session, node.id, context) ? renderBuilderInlineAddForm(session, node.id, context) : ""}
      ${renderBuilderNodeTree(session, node.id, selectedNodeId, context)}
    </div>
  `;
  }).join("");
}

export function renderNodeEditForm(node, label, isOpen = false, presets = []) {
  const toggleButton = `<button class="plain-button builder-icon-action" type="button" data-action="builder-toggle-node-edit" data-node-id="${escapeAttr(node.id)}" aria-label="${isOpen ? "Done editing" : `Edit ${escapeAttr(label)} name, color and icon`}" title="${isOpen ? "Done" : "Edit name, color, icon"}">${isOpen ? ICON_CHECK : ICON_PENCIL}</button>`;
  if (!isOpen) {
    return `<div class="builder-node-edit-heading"><span class="builder-node-edit-name">${escapeHtml(node.name)}</span>${toggleButton}</div>`;
  }
  return `
    <form class="builder-node-form builder-node-edit-form" data-builder-form="update-node" data-builder-autosave data-node-id="${escapeAttr(node.id)}">
      <div class="builder-node-form-head"><strong>Editing ${escapeHtml(label)}</strong>${toggleButton}</div>
      <input class="builder-text-input" name="name" value="${escapeAttr(node.name || "")}" placeholder="Name" aria-label="${escapeAttr(label)} name" autocomplete="off">
      ${renderPresetPicker(node.type, presets)}
      ${renderPastelSwatches("color", node.color || "", { allowCustom: true, collapsed: true })}
      <input class="builder-text-input" name="iconUrl" type="url" value="${escapeAttr(node.iconUrl || "")}" placeholder="Icon URL (optional)" aria-label="${escapeAttr(label)} icon URL">
      <input class="builder-text-input" name="shortNote" maxlength="60" value="${escapeAttr(node.shortNote || "")}" placeholder="Short note (optional, shown on the calendar)" aria-label="${escapeAttr(label)} short note">
      <textarea class="builder-text-input" name="note" rows="${autogrowRows(node.note)}" data-autogrow placeholder="Note (optional, shown when you open this ${escapeAttr(label.toLowerCase())})" aria-label="${escapeAttr(label)} note">${escapeHtml(node.note || "")}</textarea>
    </form>
  `;
}

function renderBuilderStructureEditor(session, selectedNode, context) {
  const presets = context.builderNodePresets || [];
  if (!selectedNode) {
    return `<div class="empty">Use the + buttons in the tree to add a domain, category, or section.</div>`;
  }
  const isSection = selectedNode.type === "section";
  const label = context.exerciseNodeLabel(selectedNode.type);
  const hint = isSection
    ? "Sections contain exercises and cannot contain another structural level."
    : selectedNode.type === "domain"
      ? "Use the + buttons in the tree to add a category or section below this domain."
      : "Use the + buttons in the tree to add a section below this category.";
  return `
    <div class="builder-selected-section">
      <div>
        <p class="eyebrow">Selected ${escapeHtml(label)}</p>
        ${renderNodeEditForm(selectedNode, label, context.editNodeOpen === selectedNode.id, presets)}
        ${context.editNodeOpen !== selectedNode.id && selectedNode.note ? `<p class="builder-node-note">${escapeHtml(selectedNode.note)}</p>` : ""}
        <p class="muted">${escapeHtml(hint)}</p>
      </div>
      <div class="builder-section-editor-actions">${renderBuilderNodeMoveActions(selectedNode, false, "", context)}${renderCopyNodeIconButton(selectedNode.id, `Copy ${selectedNode.type}`)}${renderNodePasteButton(session.id, selectedNode.id, selectedNode.type, context)}${renderDeleteIconButton("builder-delete-node", `data-node-id="${escapeAttr(selectedNode.id)}"`, `Delete ${selectedNode.type}`)}</div>
    </div>
    ${isSection ? `<button class="plain-button builder-open-section" type="button" data-action="builder-open-section-panel">Open section exercise editor</button>` : ""}
  `;
}

function renderNodePasteButton(sessionId, parentId, parentType, context, label) {
  const clipboard = context.clipboard;
  if (!clipboard?.type || !context.canPasteNodeType(clipboard.type, parentType)) return "";
  const title = label || `Paste ${clipboard.type}`;
  return `<button class="plain-button builder-icon-action builder-paste-icon" type="button" data-action="builder-paste-node" data-session-id="${escapeAttr(sessionId)}" data-parent-id="${escapeAttr(parentId)}" aria-label="${escapeAttr(title)}" title="${escapeAttr(title)}">${ICON_PASTE}</button>`;
}

function renderBuilderNodeMoveActions(node, compact = false, sessionId = "", context) {
  const session = context.findBuilderSession(sessionId || context.selectedSessionId);
  const siblings = (session?.nodes || [])
    .filter((candidate) => candidate.parentId === node.parentId)
    .sort((left, right) => left.order - right.order);
  const index = siblings.findIndex((candidate) => candidate.id === node.id);
  const buttonClass = compact ? "plain-button builder-node-move-icon" : "text-action";
  const upLabel = compact ? "&uarr;" : "Move up";
  const downLabel = compact ? "&darr;" : "Move down";
  return `<span class="builder-node-move-actions ${compact ? "is-compact" : ""}"><button class="${buttonClass}" type="button" data-action="builder-move-node" data-node-id="${escapeAttr(node.id)}" data-direction="up" aria-label="Move ${escapeAttr(node.type)} up" title="Move up" ${index <= 0 ? "disabled" : ""}>${upLabel}</button><button class="${buttonClass}" type="button" data-action="builder-move-node" data-node-id="${escapeAttr(node.id)}" data-direction="down" aria-label="Move ${escapeAttr(node.type)} down" title="Move down" ${index < 0 || index >= siblings.length - 1 ? "disabled" : ""}>${downLabel}</button></span>`;
}
