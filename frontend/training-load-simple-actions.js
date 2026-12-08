import { api } from './api.js';
import { state } from './state.js';
import { currentUserWorkspaceContextParts } from './access.js';
import { analysisRuntimeFilterPayload, effectiveAnalysisPeriod, loadDashboardDetail, queryAnalysisDashboard, openAnalysisWidgetEditor } from './training-load-analysis-data.js';
import { createSimpleEditorController } from './training-load-simple-controller.js';
import { loadTrainingLoadOrgPickerData } from './training-load-data.js';

let render = () => {};
let refreshingAfterClose;
let returnFocus = null, previousModel = null, previousStep = null;
const analysis = () => state.trainingLoad.analysis;
function paint(model) {
  analysis().simpleEditor = model;
  const active = globalThis.document?.activeElement;
  const action = active?.dataset?.action;
  const id = active?.dataset?.id;
  const value = active?.value, choice = ['radio', 'checkbox'].includes(active?.type);
  const start = active?.selectionStart, end = active?.selectionEnd;
  if (model && model !== previousModel) returnFocus = active;
  render();
  if (action?.startsWith('training-load-simple-')) {
    const candidates = globalThis.document?.querySelectorAll?.(`[data-action="${action}"]`) ?? [];
    const next = [...candidates].find(item => (!id || item.dataset.id === id) && (!choice || item.value === value));
    next?.focus?.();
    if (typeof start === 'number' && ['text', 'search'].includes(next?.type)) next.setSelectionRange?.(start, end);
  } else if (model && (model !== previousModel || model.step !== previousStep)) {
    globalThis.document?.querySelector?.('.tl-simple-editor')?.focus?.();
  }
  if (!model) {
    const candidates = globalThis.document?.querySelectorAll?.('[data-action]') ?? [];
    const replacement = [...candidates].find(item => returnFocus?.dataset?.action && item.dataset.action === returnFocus.dataset.action && item.dataset.widgetId === returnFocus.dataset.widgetId);
    (returnFocus?.isConnected ? returnFocus : replacement)?.focus?.();
  }
  previousModel = model; previousStep = model?.step;
}
async function refreshDashboard(dashboardId) {
  const a = analysis();
  if (a.dashboard?.id !== dashboardId) return;
  await loadDashboardDetail(dashboardId, render, { force: true });
  if (a.dashboard?.id !== dashboardId || a.detailError) throw new Error('Dashboard refresh failed');
  await queryAnalysisDashboard(render, { force: true });
  if (a.queryError) throw new Error('Dashboard query refresh failed');
}

function closeAndRefresh(model, options) {
  if (!simpleEditor.close(options)) return false;
  const a = analysis();
  refreshingAfterClose = refreshDashboard(model.context.dashboardId).catch(() => {
    if (analysis() !== a || a.dashboard?.id !== model.context.dashboardId) return;
    a.notice = 'Reload the page to see the latest dashboard.';
    render();
  }).finally(() => { refreshingAfterClose = undefined; });
  return true;
}

export const simpleEditor = createSimpleEditorController({ request: api, paint,
  getContext: () => ({ identity: currentUserWorkspaceContextParts(), dashboardId: analysis().dashboard?.id,
    ...(analysis().pagesAvailable && analysis().selectedPageId ? { pageId: analysis().selectedPageId, pageDefaultsRevision: analysis().page?.defaults_revision } : {}),
    period: { ...effectiveAnalysisPeriod(), timeZone: analysis().period.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' },
    shellFilter: analysisRuntimeFilterPayload().shellFilter,
    runtimeFilter: Object.fromEntries(Object.entries(analysisRuntimeFilterPayload()).filter(([key]) => key !== 'shellFilter')), inheritedAthleteIds: analysisRuntimeFilterPayload().athleteIds ?? analysis().dashboard?.default_filter?.athleteIds ?? null,
    athletes: state.trainingLoad.orgPickerData?.athletes ?? [] }),
  saved: async (receipt, target) => {
    const a = analysis();
    await refreshDashboard(target.context.dashboardId);
    a.editMode = false;
    a.layoutDraft = null;
    a.notice = 'Widget saved.';
    if (simpleEditor.model === target) simpleEditor.close();
  },
});

export async function openSimpleEditor(widget, onRender) {
  render = onRender;
  if (refreshingAfterClose) {
    await refreshingAfterClose;
    if (widget) {
      widget = analysis().widgets.find(row => row.id === widget.id);
      if (!widget) return true;
    }
  }
  await simpleEditor.open(widget);
  if (simpleEditor.model?.unavailable) { simpleEditor.close(); return false; }
  const target = simpleEditor.model;
  if (target?.draft && !target.error) {
    target.rosterLoading = true; paint(target);
    try {
      const roster = await loadTrainingLoadOrgPickerData();
      if (simpleEditor.model === target) target.athletes = roster?.athletes ?? [];
    } catch { if (simpleEditor.model === target) target.rosterError = 'Athlete names could not be loaded. Reopen the editor to try again.'; }
    finally { if (simpleEditor.model === target) { target.rosterLoading = false; paint(target); } }
  }
  return true;
}

globalThis.document?.addEventListener?.('keydown', event => {
  if (event.key !== 'Tab' || !simpleEditor.model) return;
  const dialog = document.querySelector('.tl-simple-editor');
  const items = [...(dialog?.querySelectorAll('button, input, select, textarea, [tabindex="0"]') ?? [])].filter(item => !item.disabled && !item.closest('fieldset[disabled]'));
  if (!items.length) { event.preventDefault(); dialog?.focus(); return; }
  const index = items.indexOf(document.activeElement);
  if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1).focus(); }
  else if (!event.shiftKey && (index === items.length - 1 || index < 0)) { event.preventDefault(); items[0].focus(); }
});

export function leaveSimpleEditor({ discard = true, confirm = message => window.confirm(message) } = {}) {
  const model = simpleEditor.model;
  if (!model) return true;
  if (model.saveState === 'saving' || model.checkingStatus) {
    model.saveError = 'Wait until the save is confirmed.';
    paint(model);
    return false;
  }
  if (model.saveState === 'unknown') {
    if (!discard) { model.saveError = 'Check again or cancel the editor before leaving.'; paint(model); return false; }
    return confirm('Close the editor? Your widget may or may not be on the dashboard.') && closeAndRefresh(model, { allowUnconfirmed: true });
  }
  if (simpleEditor.dirty && !model.stale && !confirm('Discard your unsaved widget changes?')) return false;
  return !discard || (model.stale ? closeAndRefresh(model) : simpleEditor.close());
}

export async function handleSimpleEditorAction(action, onRender) {
  render = onRender;
  const type = action.dataset.action?.replace('training-load-simple-', '');
  const model = simpleEditor.model;
  if (!model) return true;
  if (type === 'close') { leaveSimpleEditor(); await refreshingAfterClose; return true; }
  if (type === 'retry') { await simpleEditor.save(true); return true; }
  if (type === 'status') { await simpleEditor.status(); return true; }
  if (simpleEditor.pending || model.saveState === 'recorded') return true;
  if (type === 'advanced') {
    const widget = analysis().widgets.find(row => row.id === model.widgetId);
    if (model.widgetId && leaveSimpleEditor()) { openAnalysisWidgetEditor(widget); render(); }
    else if (!model.widgetId && leaveSimpleEditor()) {
      analysis().simpleAdvancedCreate = true;
      return false;
    }
  } else if (type === 'next') simpleEditor.next();
  else if (type === 'back') simpleEditor.back();
  else if (type === 'preview') { if (!model.stale) await simpleEditor.preview(); }
  else if (type === 'save') { if (!model.stale) await simpleEditor.save(); }
  else if (type === 'metric') simpleEditor.selectMetric(action.dataset.kind, action.dataset.id);
  else if (type === 'search') simpleEditor.search(action.value ?? '');
  else if (type === 'more' || type === 'reload') await simpleEditor.metrics(type === 'more');
  else if (type === 'title') simpleEditor.change(draft => { draft.title = action.value ?? ''; });
  else if (type === 'view' && !model.widgetId) simpleEditor.change(draft => { draft.view.type = action.value || action.dataset.value; });
  else if (type === 'choose-athletes') { simpleEditor.change(draft => { draft.athleteSelection = { mode: 'selected', athleteIds: [] }; }); model.step = 2; paint(model); }
  else if(type==='chart-kind') simpleEditor.change(draft=>{draft.view.chartKind=action.value;if(['heatmap','boxplot'].includes(action.value)){draft.view.analyticalAggregation='none';if(!['day','week'].includes(draft.view.groupBy))draft.view.groupBy='day';}});
  else if (type === 'group') simpleEditor.change(draft => { draft.view.groupBy = action.value; });
  else if (type === 'scope') simpleEditor.change(draft => { if (action.value) draft.view.dataScopeLevel = action.value; else delete draft.view.dataScopeLevel; });
  else if (type === 'aggregation') simpleEditor.change(draft => { if (action.value) draft.view.analyticalAggregation = action.value; else delete draft.view.analyticalAggregation; });
  else if (type === 'athlete-mode') simpleEditor.change(draft => { draft.athleteSelection = action.value === 'selected' ? { mode: 'selected', athleteIds: [] } : { mode: action.value }; });
  else if (type === 'athlete') simpleEditor.change(draft => { const selected = new Set(draft.athleteSelection.athleteIds ?? []); if (action.checked) selected.add(action.dataset.id); else selected.delete(action.dataset.id); draft.athleteSelection = { mode: 'selected', athleteIds: [...selected] }; });

  return true;
}
