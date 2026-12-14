import { api } from './api.js';
import { state } from './state.js';
import { viewModuleOpen } from './view-modules.js';

export const athleteDraftPath = '/api/training-load/athlete-reports/system-drafts';

export function platformAuthor() {
  return state.currentUser?.activeWorkspace?.type === 'platform' && !viewModuleOpen('dashboards');
}

export function canOpenAthleteTemplate() {
  const a = state.trainingLoad.analysis;
  return platformAuthor() && !a.editMode && !a.saving && !a.dashboardForm?.submitting
    && !(a.pagesAvailable && (a.pageLoading || a.pageSaving || a.pagePending));
}

// Never add these IDs to the staff data query, template copy or assignment paths.
export function ownAthleteDrafts() {
  const list = state.trainingLoad.analysis.athleteDraftList;
  return platformAuthor() && list && list.owner === state.currentUser.id ? list.rows : [];
}

export function beginAthleteEditor(entry={}) {
  const a = state.trainingLoad.analysis;
  if (!canOpenAthleteTemplate() || (entry.initial && !a.canCreateDashboard)) return false;
  if (entry.draftId && !ownAthleteDrafts().some(row => row.id === entry.draftId)) return false;
  a.athleteEditor = {...entry,owner:state.currentUser.id,search:a.picker.search,
    navigation:{dirty:Boolean(entry.initial),busy:false}};
  a.dashboardForm = null;
  a.picker.open = false;
  return true;
}

function currentEditor(a,entry) {
  return Boolean(entry && state.trainingLoad.analysis === a && a.athleteEditor === entry
    && platformAuthor() && entry.owner === state.currentUser.id);
}

// Keep the same session object across POST and subsequent PUTs. A late completion
// from a closed editor must never change the selection of a later session.
export function athleteEditorProps(a) {
  const entry = a.athleteEditor;
  return {
    entry,
    onEditorStatus: status => { if (currentEditor(a,entry)) entry.navigation = status; },
    onDraftSaved: row => savedAthleteDraft(a,row,entry),
  };
}

export function athleteManagerProps(analysis) {
  const manager = {};
  analysis.athleteManager = manager;
  return {onEditorStatus(status) {
    if (state.activeTab === 'athlete-report-manager' && state.trainingLoad.analysis === analysis
        && analysis.athleteManager === manager) manager.navigation = status;
  }};
}

export function athleteEditorPending() {
  const analysis = state.trainingLoad.analysis;
  const status = state.activeTab === 'athlete-report-manager' ? analysis?.athleteManager?.navigation
    : state.activeTab === 'athlete-system-template' ? analysis?.athleteEditor?.navigation : null;
  return Boolean(status && (status.busy || status.dirty || document.querySelector('.ar-builder .ar-settings[open]')));
}

export function leaveAthleteEditor(discard) {
  const a = state.trainingLoad.analysis;
  const key = state.activeTab === 'athlete-report-manager' ? 'athleteManager' : 'athleteEditor';
  if (a[key]?.navigation?.busy) return false;
  if (athleteEditorPending() && !window.confirm('Discard unsaved changes to this athlete dashboard?')) return false;
  if (discard) a[key] = null;
  return true;
}

export function savedAthleteDraft(a,{id,name,description,revision,publishedRevision},entry=a.athleteEditor) {
  if (!currentEditor(a,entry)) return;
  const search = a.athleteEditor.search;
  const matches = (name+' '+description+' athletes draft').toLowerCase().includes(search.trim().toLowerCase());
  entry.draftId = id;
  entry.search = matches ? search : "";
  delete entry.initial;
  a.athleteDraftList = {owner:state.currentUser.id,rows:[
    {id,name,description,...(revision?{revision,publishedRevision:publishedRevision??ownAthleteDrafts().find(d=>d.id===id)?.publishedRevision}: {})}, ...ownAthleteDrafts().filter(row=>row.id!==id),
  ]};
}

export function returnFromAthleteEditor(a,entry=a.athleteEditor) {
  if (!currentEditor(a,entry) || entry.navigation.busy) return false;
  const {search,draftId,initial} = a.athleteEditor;
  a.picker.search = search;
  a.picker.returnedAthleteId = draftId || (initial ? null : 'system');
  a.athleteEditor = null;
  a.picker.open = true;
  return true;
}

export async function loadAthleteDraftList(onPainted) {
  if (!platformAuthor()) return;
  const a = state.trainingLoad.analysis;
  const list = { owner: state.currentUser.id, rows: ownAthleteDrafts(), loading: true };
  a.athleteDraftList = list;
  const current = () => state.trainingLoad.analysis === a && a.athleteDraftList === list
    && platformAuthor() && state.currentUser.id === list.owner;
  try {
    const data = await api(athleteDraftPath);
    if (current()) list.rows = data.drafts ?? [];
  } catch {
    if (current()) { list.rows = []; list.failed = true; }
  }
  if (!current()) return;
  list.loading = false;
  if (!a.picker.open) return;
  const input = document.activeElement;
  const caret = input?.dataset?.tlAnalysisSearch === 'picker' ? input.selectionStart : null;
  onPainted?.();
  if (caret != null) {
    const search = document.querySelector('[data-tl-analysis-search="picker"]');
    search?.focus();
    search?.setSelectionRange(caret, caret);
  }
}
