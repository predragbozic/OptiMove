import { validRadarStyles } from '../../frontend/dashboard-radar-style.js';
import { validZoneDisplay } from '../../frontend/table-reference-display.js';
import { validReportSize } from '../../frontend/dashboard-widget-size.js';

const fields = ['id','title','kind','page','width','height','metricIds','labels','tablePresentation','summaries','comparison','radarStyles'];
const flags = ['names','units','icons','info','freezeHeader','widgetHidden','zones'];
const plain = value => !!value && Object.getPrototypeOf(value) === Object.prototype;
const exact = (value,keys) => plain(value) && Object.keys(value).every(key=>keys.includes(key));
const text = value => typeof value==='string' && value.length<=120 && !!value.trim() && !/[\u0000-\u001f]/.test(value);
const unique = list => Array.isArray(list) && new Set(list).size===list.length;

export function radarMetric({unit,aggregation}) {
  return (['m','count'].includes(unit) && aggregation==='sum') || (unit==='km/h' && aggregation==='max')
    || (['m/min','count/min'].includes(unit) && ['avg','min','max','last'].includes(aggregation));
}

// Only presentation and approved system IDs cross this boundary. Never accept a staff query,
// athlete/team selector, reference policy, SQL expression, or a client-provided series value.
export function validAthleteWidgets(widgets,columns,{publish=false}={}) {
  if(!Array.isArray(widgets)||widgets.length>16)return false;
  const catalog = new Map(columns.map(item=>[item.metricId,item]));
  const ids = new Set();
  for(const item of widgets) {
    if(!exact(item,fields)||typeof item.id!=='string'||!/^[a-z0-9-]{1,64}$/.test(item.id)||ids.has(item.id)
      ||!text(item.title)||!['overview','matches'].includes(item.page)||!['daily','matches','radar'].includes(item.kind)
      ||!validReportSize(item)
      ||!['reference','game','team'].includes(item.comparison))return false;
    ids.add(item.id);
    const options=item.tablePresentation;
    if(!exact(options,[...flags,'freezeColumns','zoneChips','zoneMarker'])||!validZoneDisplay(options)
      ||(item.kind==='radar' && 'zoneMarker' in options)||!flags.every(key=>typeof options[key]==='boolean')
      ||('zoneChips' in options&&typeof options.zoneChips!=='boolean')
      ||(!options.names&&!options.icons)||![0,1,2].includes(options.freezeColumns))return false;
    const eligible=id=>catalog.has(id)&&(item.kind!=='radar'||radarMetric(catalog.get(id)));
    const selected=item.metricIds;
    if(selected!==null&&(!unique(selected)||selected.length>512||selected.length<(item.kind==='radar'?3:1)
      ||!selected.every(eligible)))return false;
    if(!plain(item.labels)||!Object.entries(item.labels).every(([id,value])=>eligible(id)
      &&(selected===null||selected.includes(id))&&text(value)))return false;
    if(!unique(item.summaries)||!item.summaries.every(method=>['sum','avg','min','max'].includes(method)))return false;
    if(!exact(item.radarStyles,['team','reference'])||!validRadarStyles(item.radarStyles)
      ||Object.values(item.radarStyles).some(style=>!exact(style,['color','lineStyle'])))return false;
  }
  return !publish || widgets.some(item=>item.page==='overview'&&!item.tablePresentation.widgetHidden);
}

// Project the published snapshot only, after own-athlete/team membership and measurement checks.
export function applyAthleteWidgets(report, widgets) {
  if (!report || widgets==null) return report;
  const visible=widgets.filter(widget=>!widget.tablePresentation.widgetHidden);
  function allowed(kind,id) {
    return visible.some(widget=>widget.kind===kind&&(widget.metricIds===null||widget.metricIds.includes(id)));
  }
  const project = (list,kind) => list.map(row=>({...row, metrics:Object.fromEntries(
    Object.entries(row.metrics).filter(([,metric])=>allowed(kind,metric.metricId)))}));
  const columns=report.columns.filter(column=>allowed('daily',column.metricId)||allowed('matches',column.metricId))
    .map(column=>column.rateMeans?{...column,rateMeans:Object.fromEntries(
      Object.entries(column.rateMeans).filter(([kind])=>allowed(kind,column.metricId))
    )}:column);
  const parts=project(report.parts,'radar');
  const available={
    table:new Set(columns.map(column=>column.metricId)),
    radar:new Set(parts.flatMap(part=>Object.values(part.metrics).map(metric=>metric.metricId))),
  };
  const safeWidgets=visible.map(widget=>{
    const ids=widget.kind==='radar'?available.radar:available.table;
    return {...widget,metricIds:widget.metricIds===null?null:widget.metricIds.filter(id=>ids.has(id)),
      labels:Object.fromEntries(Object.entries(widget.labels).filter(([id])=>ids.has(id)))};
  });
  return {...report,widgets:safeWidgets,columns,daily:project(report.daily,'daily'),matches:project(report.matches,'matches'),parts};
}
