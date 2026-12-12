import { state } from "./state.js";
import { adoptAnalysisDashboard, reviewExistingAnalysisMetrics, analysisPeriodPresetKey, analysisDateFilterLabel, ANALYSIS_PERIOD_PRESETS } from "./training-load-analysis-data.js";
import { reportHandlerError } from "./app-errors-capture.js";
import { currentUserWorkspaceContextParts, dashboardOrganizationFilterLabel } from "./access.js";
let islandsPromise;
let islands;
let mounted = [];
let observer;
let context;
let open = false;
let dateMode = "menu";
let renderRoot;
let generation = 0;
let repaint;
let pageMenuOpen=false;
let pageMenuContext;
let metricReviewContext;
let templateApprovalFlow = {};
let metricReviewFlow;
const hostSelector = "[data-dashboard-controls]";
function releaseDisconnected() {
  const detached = mounted.filter(node => !node.isConnected);
  detached.forEach(node => islands?.unmountIsland(node));
  mounted = mounted.filter(node => node.isConnected);
  if (!mounted.length) { observer?.disconnect(); observer=null; }
}
export function disposeDashboardControls() {
  generation++;
  mounted.forEach(node => islands?.unmountIsland(node)); mounted=[];
  observer?.disconnect(); observer=null;
}
function setOpen(value,{ focus=false }={}) {
  open=value;
  dateMode="menu";
  const a=state.trainingLoad.analysis;
  if(value && (a.menu || a.picker?.open)) {
    a.menu=""; if(a.picker) a.picker.open=false;
    repaint?.(); return;
  }
  if (!renderRoot?.isConnected) return;
  paint(renderRoot);
  if (focus) renderRoot.querySelector(value ? '[aria-label="Close period and activity"]' : '.tl-compact-period')?.focus();
}
function paint(root) {
  const a=state.trainingLoad.analysis;
  const panel=root.querySelector("#dashboard-period-panel");
  if(panel) panel.hidden=!open;
  const calendarPanel=panel?.querySelector(".tl-compact-activity-filter");
  if(calendarPanel) calendarPanel.hidden=dateMode!=="calendar";
  const selected=analysisPeriodPresetKey();
  const label=analysisDateFilterLabel(a);
  const busy=Boolean(a.saving||a.pageLoading||a.pageSaving||a.pagePending);
  const nextPageContext=JSON.stringify([context,a.selectedPageId]);
  if(pageMenuContext!==nextPageContext){pageMenuOpen=false;pageMenuContext=nextPageContext;}
  if (metricReviewContext !== context) {
    metricReviewContext = context;
    metricReviewFlow = {};
    templateApprovalFlow = {};
  }
  const flow = metricReviewFlow;
  const approvalFlow = templateApprovalFlow;
  const props={
    metricReview:[islands.ExistingClubMetricReview,{
      busy, flow, onReview:body=>reviewExistingAnalysisMetrics(a.dashboard.id,body,repaint),
      onUpdate:()=>{ if (flow === metricReviewFlow && renderRoot?.isConnected) paint(renderRoot); },
    }],
    template:[islands.DashboardTemplateDestination,{destinations:a.templateDestinations??[],busy,approvalFlow,
      onApprovalUpdate:()=>{if(approvalFlow===templateApprovalFlow&&renderRoot?.isConnected) paint(renderRoot);},onAdopt:(destination,options)=>adoptAnalysisDashboard(a.dashboard.id,destination,repaint,options)}],
    "organization-trigger":[islands.DashboardOrganizationButton,{
      label: dashboardOrganizationFilterLabel(),
      count: a.organizationFilter.clubIds.length + a.organizationFilter.teamIds.length,
      open: state.trainingLoad.filterPicker.open,
    }],
    "organization-filter":[islands.DashboardOrganizationFilter,{workspace:state.currentUser?.activeWorkspace,orgData:state.trainingLoad.orgPickerData,filter:a.organizationFilterDraft}],
    period:[islands.DashboardPeriodButton,{label,open,activeFilter:Boolean(a.runtimeFilter?.activityId),onToggle:()=>setOpen(!open,{focus:true})}],
    fields:[islands.DashboardPeriodFields,{presets:ANALYSIS_PERIOD_PRESETS,selected,dateFrom:a.period.dateFrom,dateTo:a.period.dateTo,onClose:()=>setOpen(false,{focus:true}),mode:dateMode,onModeChange:mode=>{
      dateMode=mode;
      paint(root);
      panel?.querySelector(mode==="menu" ? ".tl-dashboard-date-choices button" : '[aria-label="Back to date filter"]')?.focus();
    }}],
    pages:[islands.DashboardPageStrip,{pages:a.pages??[],selectedPageId:a.selectedPageId,page:a.page,busy,canManage:a.pageCanManage,menuOpen:pageMenuOpen,onMenuOpenChange:value=>{pageMenuOpen=value;}}],
  };
  for(const node of root.querySelectorAll(hostSelector)) {
    const kind = node.dataset.dashboardControls;
    if (kind === 'table-scroll') {
      const table=node.nextElementSibling?.querySelector?.('table.tl-configured-dashboard-table');
      if(table && !islands.isIslandMounted(table) && table.tHead && table.tBodies?.length===1) {
        const model=islands.readConfiguredTable(table);
        const fallback=table.innerHTML;
        table.setAttribute('data-react-table','');
        islands.mountIsland(table,islands.ConfiguredTable,{model},{name:'dashboard_table',onError:()=>{
          table.removeAttribute('data-react-table');
          table.innerHTML=fallback;
        }});
        mounted.push(table);
      }
    }
    if(kind==='table-checks') {
      if(islands.isIslandMounted(node)) continue;
      const choices=Array.from(node.querySelectorAll('input'),input=>({
        key:input.dataset.method??input.dataset.option, checked:input.checked,
        label:input.closest('label').textContent.trim(),
        attributes:{disabled:input.disabled,...Object.fromEntries(Array.from(input.attributes)
          .filter(attr=>attr.name.startsWith('data-')).map(attr=>[attr.name,attr.value]))},
      }));
      islands.mountIsland(node,islands.TableChecks,{choices},{name:'table_settings'});
      mounted.push(node);
      continue;
    }
    const [Component,model] = kind === "table-scroll"
      ? [islands.DashboardTableScroll, { scroller: node.nextElementSibling }]
      : props[kind] ?? [];
    if(!Component) continue;
    const input = kind === "template" ? {...model,copyTemplateId:node.dataset.copyTemplateId} : model;
    islands.mountIsland(node,Component,input,{name:"dashboard_controls"});
    if(!mounted.includes(node)) mounted.push(node);
  }
}
export async function mountDashboardControls(root, render) {
  repaint=render;
  const token=++generation;
  if(!root?.querySelector(hostSelector)) { disposeDashboardControls(); open=false; return; }
  renderRoot=root;
  const nextContext=JSON.stringify([...currentUserWorkspaceContextParts(),state.trainingLoad.analysis.selectedDashboardId]);
  if(context!==nextContext){open=false;dateMode="menu";context=nextContext;}
  try {
    islandsPromise??=import("./react-build/islands.js");
    islands=await islandsPromise;
    if(token!==generation||!root.isConnected||!root.querySelector(hostSelector)) return;
    releaseDisconnected();paint(root);
    observer??=new MutationObserver(releaseDisconnected);
    observer.observe(root.ownerDocument.body,{childList:true,subtree:true});
  } catch(error){islandsPromise=null;reportHandlerError(error,"dashboard_controls");}
}
// Bound once by app.js. Only the local disclosure closes: existing actions,
// navigation, fetch/auth and dashboard state remain the application's own.
export function closeDashboardControlPanel(event) {
  if(!open||!renderRoot?.isConnected) return false;
  if(event.type==="keydown"&&event.key==="Escape") {event.preventDefault();event.stopPropagation();setOpen(false,{focus:true});return true;}
  if(event.type==="pointerdown"&&!event.target.closest?.("#dashboard-period-panel, [data-dashboard-controls='period']")) {setOpen(false);return true;}
  return false;
}
