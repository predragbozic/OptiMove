import { useEffect, useRef, useState } from 'react';
import { referenceDisplays, referenceDisplay, setReferenceDisplay, zoneSymbol } from '../table-reference-display.js';
import { tablePresentationDefaults, tablePresentationLabels, tableSummaryLabels, renderConfiguredDashboardTable } from '../training-load-dashboard-table.js';
import { renderWidgetSeriesRow } from '../dashboard-widget-series-row.js';
import { renderIconSvg,renderStoredIconHtml } from '../icon-render.js';
import { radarLineStyles } from '../dashboard-radar-style.js';
import { tableWidgetLimits, dashboardRowStep, heightInPixels, heightInRows } from '../dashboard-widget-size.js';
import { ReportMetricTable, TableChecks } from './dashboard-table.jsx';

const titles={daily:'Last 7 days',matches:'My matches',radar:'Session intensity'};
const basics=['duration','total_distance','sprint_distance','maximal_running_speed'];
const icons={duration:'stopwatch',total_distance:'route',sprint_distance:'sprint-start',maximal_running_speed:'speed',
  hmld_sum:'speed-dial',high_metabolic_load_distance:'speed-dial',exp_distance:'explosive-burst',
  total_accelerations_decelerations:'wind',total_burst_brakes:'flame'};
export const metricIcon=metric=>metric.iconUrl?.startsWith('icon:')?metric.iconUrl:'icon:'+(icons[metric.key]??'speed-dial');
export function newWidget(kind,page,id) {
  const {names,icons,info,units,freezeColumns,widgetHidden}=tablePresentationDefaults;
  return {kind,page,id,title:titles[kind],width:12,height:8,metricIds:null,labels:{},summaries:[],
    comparison:'reference',radarStyles:{},tablePresentation:{names:kind==='radar'?false:names,icons,units,info,freezeColumns,freezeHeader:true,widgetHidden,zones:true}};
}
export const defaults=()=>[newWidget('daily','overview','week'),newWidget('radar','overview','session'),newWidget('matches','matches','games')];

export function orderedMetrics(widget,catalog) {
  const options=catalog.filter(item=>widget.kind!=='radar'||(item.radar??(item.key!=='duration'&&['m','count','km/h','m/min','count/min'].includes(item.unit))));
  if(widget.metricIds===null) {
    const rank=({key})=>basics.includes(key)?basics.indexOf(key):basics.length;
    return options.filter(item=>!item.duplicateAxis).sort((a,b)=>rank(a)-rank(b));
  }
  const byId=new Map(options.map(item=>[item.metricId,item]));
  return widget.metricIds.map(id=>byId.get(id)).filter(Boolean);
}

// Use the club table renderer, including its legend, units, summary, sorting and freeze behavior.
// One authorised athlete. No roster, athlete selector or staff data request.
export function ReportTable({widget,rows,columns,reference,onSelect}) {
  // Date buttons change only this athlete's selection.
  const matches=widget.kind==='matches';
  const metrics=orderedMetrics(widget,columns);
  const options=widget.tablePresentation;
  const series=metrics.map(metric=>({
    definition:{metric_definition_id:metric.metricId,analytical_aggregation:metric.aggregation==='ratio'?'ratio':'sum',metric},
    rateMean:metric.rateMeans?.[widget.kind],
    status:'ready',
    current:rows.map(row=>{
      const cell=row.metrics[metric.key];
      const comparison=cell?.comparison;
      const fixedReference=comparison?{...comparison,table:reference,status:'matched',
        zone:options.zones?comparison.zone:null,bands:options.zones?comparison.bands:[]}:null;
      return {identity:{athleteId:null,bucketKey:matches?row.id:row.date,unit:cell?.unit??metric.unit},
        value:cell?.value,status:cell?'value':'missing',raw:{activity:row,fixedReference}};
    }),
  }));
  const html=rows.length&&series.length?renderConfiguredDashboardTable(
    {series,groupBy:matches?'session':'day',config:{effective:{numberFormat:{maximumFractionDigits:1}}}},[],
    [{key:'date',position:0},...(matches?[{key:'activity',position:1}]:[])],
    ({metric})=>({metric:{...metric,label:metric.fullLabel||metric.label},label:widget.labels[metric.metricId]||metric.label,
      unit:metric.unit,icon:renderStoredIconHtml(metricIcon(metric),{size:16,className:'tl-metric-icon'})}),
    {presentation:{...options,zoneChips:options.zoneChips??true,dateActions:true},summaries:{table:widget.summaries}}):'';
  if(!html)return <p className="muted">{rows.length?'No matching measurements.':'No recorded activities in this period.'}</p>;
  return <ReportMetricTable html={html} onClick={event=>{
    const key=event.target.closest('[data-report-date]')?.dataset.reportDate;
    const row=key&&rows.find(row=>(matches?row.id:row.date)===key);
    if(row)onSelect(row);
  }}/>;
}

function WidgetSettings({initial,page,catalog,onApply,onCancel}) {
  const dialog=useRef(null);
  const [widget,setWidget]=useState(initial);
  const [active,setActive]=useState(null);
  const [picker,setPicker]=useState(false);
  const [search,setSearch]=useState('');
  const searchField=useRef(null);
  const dragged=useRef(null);
  useEffect(()=>{if(picker)searchField.current?.focus();},[picker]);
  const patch=changes=>setWidget(previous=>({...previous,...changes}));
  useEffect(()=>{
    const element=dialog.current;
    const prior=document.activeElement;
    if(element.showModal)element.showModal();else element.open=true;
    return ()=>{element.close?.();prior?.focus?.();};
  },[]);
  const radar=widget?.kind==='radar';
  const options=widget?.tablePresentation;
  const appearance=changes=>patch({tablePresentation:{...options,...changes}});
  const available=widget?orderedMetrics({...widget,metricIds:null},catalog):[];
  const selected=widget?orderedMetrics(widget,catalog):[];
  const current=selected.find(item=>item.metricId===active);
  const ids=selected.map(item=>item.metricId);
  const missing=widget?.metricIds?.filter(id=>!ids.includes(id))??[];
  const min=radar?3:1;
  const filtered=available.filter(item=>
    [item.label,item.fullLabel,item.unit].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  function moveColumn(event,id) {
    const from=ids.indexOf(dragged.current), to=ids.indexOf(id);
    if(from<0||to<0||from===to)return;
    event.preventDefault();
    dragged.current=null;
    ids.splice(to,0,...ids.splice(from,1));
    changeIds(ids);
  }
  function changeIds(metricIds) {
    patch({metricIds,labels:Object.fromEntries(Object.entries(widget.labels).filter(([id])=>metricIds.includes(id)))});
  }
  function editRow(event) {
    const button=event.target.closest('[data-widget-command]');
    if(!button)return;
    const {widgetCommand,seriesKey:id}=button.dataset;
    const index=ids.indexOf(id);
    if(index<0)return;
    if(widgetCommand.endsWith('select-series')){setPicker(false);return setActive(id===active?null:id);}
    if(widgetCommand.endsWith('delete-series'))return changeIds(ids.filter(key=>key!==id));
    const to=index+(widgetCommand.endsWith('up')?-1:1);
    if(to<0||to>=ids.length)return;
    [ids[index],ids[to]]=[ids[to],ids[index]];
    changeIds(ids);
  }
  function rename(id,label){
    const labels={...widget.labels};
    if(label.trim())labels[id]=label;else delete labels[id];
    patch({labels});
  }
  function choose(item) {
    if(ids.includes(item.metricId))return;
    const next=[...ids];
    if(picker==='replace'&&current)next[ids.indexOf(active)]=item.metricId;
    else next.push(item.metricId);
    changeIds(next);
    setActive(picker==='replace'?item.metricId:null);
    setPicker(false);setSearch('');
  }
  const colors=!options?.zones?'off':referenceDisplay(options,true);
  const valid=widget&&widget.title.trim()&&(!missing.length)&&selected.length>=min&&(options.icons||options.names);
  return <dialog ref={dialog} className="ar-settings tl-analysis-table-settings tl-analysis-editor" aria-label={widget?'Widget settings':'Add widget'}
    onCancel={event=>{event.preventDefault();onCancel();}}>
    <header className="ar-line"><div><h2>{widget?'Widget settings':'Add widget'}</h2>
      {widget&&<p className="muted">{radar?'Radar':'Table'} · Changes apply to your draft only.</p>}</div>
      <button type="button" className="plain-button icon-button" onClick={onCancel} aria-label="Close">×</button></header>
    {!widget?<div className="ar-gallery">{Object.entries(titles).map(([kind,title])=>
      <button type="button" className="plain-button" key={kind} onClick={()=>setWidget(newWidget(kind,page,crypto.randomUUID()))}>
        <span dangerouslySetInnerHTML={{__html:renderIconSvg(kind==='radar'?'speed-dial':kind==='matches'?'flame':'stopwatch')}}/>
        <span><strong>{kind==='radar'?'Radar':'Table'} · {title}</strong><small>{kind==='radar'?'Compare intensity by component':kind==='matches'?'One row per match':'One row per date'}</small></span>
      </button>)}</div>:<>
      <div className="ar-content">
        <div className="tl-analysis-editor-grid ar-type-row"><label>Title<input maxLength={120} value={widget.title} onChange={event=>patch({title:event.target.value})}/></label>
          <div className="tl-display-setting"><span>Display type</span>
            <div className="ar-display-kind"><span aria-hidden="true" dangerouslySetInnerHTML={{__html:renderIconSvg(radar?'chart-radar':'table')}}/>{radar?'Radar':'Table'}</div>
          </div>
          {radar?<label>Default comparison<select value={widget.comparison} onChange={event=>patch({comparison:event.target.value})}>
            <option value="reference">Report reference</option><option value="game">Game reference</option><option value="team">Team average · if enabled by club</option></select></label>
            :<label>Table rows<select value={widget.kind} onChange={event=>{
              const kind=event.target.value;
              patch({kind,title:widget.title===titles[widget.kind]?titles[kind]:widget.title});
            }}><option value="daily">Last 7 days</option><option value="matches">Matches</option></select></label>}
        </div>
        <div className="tl-editor-variable-workspace ar-metric-workspace">
          <section className="tl-analysis-series-editor">
            <div className="ar-line"><h4>{radar?'Radar axes':'Table columns'} · {selected.length}</h4>
              <button type="button" className="plain-button compact-button ar-mobile-add" aria-expanded={!!picker}
                onClick={()=>{setPicker(picker?false:'add');setSearch('');}}>{picker?'Close list':'+ Add metric'}</button>
            </div>
            <div className="ar-line"><small>{widget.metricIds===null?'All eligible metrics':'Custom selection'}</small>
              {widget.metricIds!==null&&<button type="button" className="plain-button compact-button" onClick={()=>patch({metricIds:null,labels:{}})}>Use all metrics</button>}</div>
            {missing.length>0&&<p role="alert">{missing.length} unavailable. <button type="button" onClick={()=>changeIds(ids)}>Remove unavailable</button></p>}

            <div className="tl-analysis-series-list ar-series" onClick={editRow}>
              {selected.map((item,index)=><div key={item.metricId} onDragOver={event=>{if(dragged.current)event.preventDefault();}} onDrop={event=>moveColumn(event,item.metricId)}>
                <div className="ar-move-row">
                <span className="tl-table-metric-grip" aria-hidden="true" draggable onDragStart={event=>{dragged.current=item.metricId;event.dataTransfer.setData('text/plain',item.metricId);}}
                  onDragEnd={()=>{dragged.current=null;}}>⠿</span>
                <div dangerouslySetInnerHTML={{__html:renderWidgetSeriesRow({
                item:{key:item.metricId},metric:{...item,iconUrl:metricIcon(item)},label:widget.labels[item.metricId]||item.label,
                table:true,entry:{key:active},saving:false,off:'',index,count:selected.length,
                subtitle:radar&&['m','count'].includes(item.unit)?item.unit+'/min':item.unit||'',local:true})}}/></div>
                {current===item&&<div className="ar-fields ar-column-detail"><label>{radar?'Axis name':'Column name'}
                  <input maxLength={120} value={widget.labels[active]??''} placeholder={current.label} onChange={event=>rename(active,event.target.value)}/></label>
                  <button type="button" className="plain-button" onClick={()=>{setPicker('replace');setSearch('');}}>Replace metric</button></div>}
              </div>)}
            </div>
            {selected.length<min&&<p role="alert">Choose at least {min} {radar?'axes':'metric'}.</p>}
          </section>
          <section className={'tl-analysis-metric-picker ar-metric-picker'+(picker?' is-open':'')}>
            <div className="ar-line"><h4>{picker==='replace'&&current?'Replace '+(widget.labels[active]||current.label):'Available metrics'}</h4>
              {picker&&<button type="button" className="plain-button icon-button" aria-label="Close metric list" onClick={()=>{setPicker(false);setSearch('');}}>×</button>}
            </div>
            <label>Search metrics<input ref={searchField} type="search" placeholder="Metric name or unit" value={search} onChange={event=>setSearch(event.target.value)}/></label>
            <div className="tl-editor-catalog-results ar-options">
              {filtered.map(item=>{
                const included=ids.includes(item.metricId);
                return <button type="button" className="tl-analysis-metric-option" key={item.metricId} disabled={included}
                  aria-label={(included?'Included: ':picker==='replace'?'Replace with: ':'Add metric: ')+item.label} onClick={()=>choose(item)}>
                  <span aria-hidden="true" dangerouslySetInnerHTML={{__html:renderStoredIconHtml(metricIcon(item),{size:16,className:'tl-metric-icon'})}}/>
                  <span>{item.fullLabel||item.label}</span><small>{item.unit}</small><strong aria-hidden="true">{included?'✓':'+'}</strong>
                </button>;
              })}
              {!filtered.length&&<p>{search?'No matching metrics.':'No available metrics.'}</p>}
            </div>
          </section>
        </div>
        <details className="tl-table-group-disclosure"><summary>{radar?'Radar':'Table'} appearance</summary>
          {!radar&&<div className="tl-zone-display">
            <label>Reference display<select value={colors} onChange={event=>{
              const mode=event.target.value;
              patch({tablePresentation:{...setReferenceDisplay(options,mode,true),zones:mode!=='off'}});
            }}>{referenceDisplays.map(([mode,label])=><option key={mode} value={mode}>{label}</option>)}<option value="off">Off</option></select></label>
            <span aria-hidden="true" className="tl-zone-sample"><span className={colors==='badge'?'athlete-report-zone-value':colors==='cell'?'tl-fixed-criteria-cell':'tl-zone-reading'} data-tone="high">
              {options?.zoneMarker && <span dangerouslySetInnerHTML={{__html:zoneSymbol(colors,4,6)}}/>}76.7
            </span></span>
          </div>}
          <div className="ar-checks"><TableChecks choices={['names','icons','units','info',...(radar?[]:['freezeHeader']),'widgetHidden']
            .map(key=>({key,label:tablePresentationLabels[key]??'Freeze header rows',checked:options[key]}))}
            onToggle={(key,checked)=>appearance({[key]:checked})}/></div>
          {!options.icons&&!options.names&&<p role="alert">Keep icons or variable names visible.</p>}
          {!radar&&<label>Freeze columns<select value={options.freezeColumns} onChange={event=>appearance({freezeColumns:Number(event.target.value)})}>
            {[0,1,2].map(n=><option key={n}>{n}</option>)}</select></label>}
        </details>
        {radar?<details className="tl-table-group-disclosure"><summary>Line styles</summary>{['reference','team'].map(key=>{
          const style=widget.radarStyles[key]??(key==='reference'?{color:'#3566bd',lineStyle:'dashed'}:{color:'#bb591d',lineStyle:'solid'});
          const update=changes=>patch({radarStyles:{...widget.radarStyles,[key]:{...style,...changes}}});
          return <div className="ar-fields" key={key}><label>{key==='team'?'Athlete':'100% reference'}<input type="color" value={style.color} onChange={event=>update({color:event.target.value})}/></label>
            <label>Line<select value={style.lineStyle} onChange={event=>update({lineStyle:event.target.value})}>{radarLineStyles.map(line=><option key={line}>{line}</option>)}</select></label></div>;
        })}</details>:<fieldset className="tl-table-description-options tl-table-summary-settings"><legend>Table summary</legend><div className="ar-checks">
          <TableChecks choices={Object.entries(tableSummaryLabels).map(([key,label])=>({key,label,checked:widget.summaries.includes(key)}))}
            onToggle={(key,checked)=>patch({summaries:checked?[...widget.summaries,key]:widget.summaries.filter(i=>i!==key)})}/>
        </div></fieldset>}
        <details className="tl-table-group-disclosure"><summary>Page <span>{widget.page==='overview'?'Overview':'Matches'}</span></summary>
          <label>Page<select value={widget.page} onChange={event=>patch({page:event.target.value})}>
            <option value="overview">Overview</option><option value="matches">Matches</option></select></label>
        </details>
      </div>
      <footer><button type="button" className="plain-button" onClick={onCancel}>Cancel</button>
        <button type="button" className="plain-button tl-analysis-primary" disabled={!valid} onClick={()=>onApply({...widget,title:widget.title.trim()})}>Apply to draft</button></footer>
    </>}
  </dialog>;
}

function WidgetActions({widget,actions}) {
  const [open,setOpen]=useState(false);
  const trigger=useRef(null);
  const menu=useRef(null);
  function close() {
    setOpen(false);
    trigger.current?.focus({preventScroll:true});
  }
  useEffect(()=>{
    if(!open)return;
    const root=trigger.current.parentElement;
    const dismiss=event=>{if(!root.contains(event.target))setOpen(false);};
    document.addEventListener('pointerdown',dismiss);
    document.addEventListener('focusin',dismiss);
    menu.current.querySelector('button:enabled')?.focus({preventScroll:true});
    return ()=>{
      document.removeEventListener('pointerdown',dismiss);
      document.removeEventListener('focusin',dismiss);
    };
  },[open]);
  function navigate(event) {
    if(!open&&event.key==='ArrowDown'){event.preventDefault();setOpen(true);return;}
    if(!open)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return;}
    const choices=Array.from(menu.current.querySelectorAll('button:enabled'));
    const index=choices.indexOf(event.target);
    const next={ArrowDown:index+1,ArrowUp:index-1,Home:0,End:choices.length-1}[event.key];
    if(typeof next!=='number')return;
    event.preventDefault();
    choices[(next+choices.length)%choices.length]?.focus();
  }
  return <div className={'ar-actions tl-popover-anchor'+(open?' is-open':'')} onKeyDown={navigate}>
    <button ref={trigger} type="button" className={'plain-button icon-button tl-menu-trigger'+(open?' is-open':'')}
      aria-label={'Widget actions: '+widget.title} title="Widget actions" aria-haspopup="menu" aria-expanded={open}
      onClick={()=>setOpen(!open)}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{[5,12,19].map(x=><circle key={x} cx={x} cy="12" r="1.8"/>)}</svg>
    </button>
    {open&&<>
      <div className="ar-menu-shade" aria-hidden="true" onClick={close}/>
      <div ref={menu} role="menu" aria-label={'Actions for '+widget.title} className="tl-popover tl-menu tl-popover-align-end">
        {actions.map(item=><button key={item.name} type="button" role="menuitem" disabled={item.disabled}
          className={'tl-menu-item'+(item.danger?' is-danger':'')} onClick={()=>{close();item.run();}}>{item.name}</button>)}
      </div>
    </>}
  </div>;
}

const {minWidth,maxWidth,minHeight,maxHeight}=tableWidgetLimits;
const between=(value,min,max)=>Math.min(max,Math.max(min,value));

function LayoutTools({widget,index,count,patch,move}) {
  const width=widget.width, height=heightInRows(widget.height);
  const gesture=useRef(null);
  function start(event) {
    if(event.button!==0||!event.isPrimary)return;
    const handle=event.currentTarget;
    const grid=handle.closest('.ar-grid');
    const step=(grid.clientWidth+parseFloat(getComputedStyle(grid).columnGap))/maxWidth;
    handle.setPointerCapture(event.pointerId);
    gesture.current={x:event.clientX,y:event.clientY,id:event.pointerId,step,width,height:widget.height};
    event.preventDefault();
  }
  function resize(event) {
    const drag=gesture.current;
    if(!drag||event.pointerId!==drag.id)return;
    const dx=Math.round((event.clientX-drag.x)/drag.step);
    const dy=Math.round((event.clientY-drag.y)/dashboardRowStep);
    const nextWidth=between(drag.width+dx,minWidth,maxWidth);
    const nextHeight=dy?between(heightInRows(drag.height)+dy,minHeight,maxHeight):drag.height;
    if(nextWidth!==width||nextHeight!==widget.height)patch({width:nextWidth,height:nextHeight});
  }
  function finish(event,cancel) {
    const drag=gesture.current;
    if(!drag||event.pointerId!==drag.id)return;
    gesture.current=null;
    if(cancel)patch({width:drag.width,height:drag.height});
  }
  function tool(label,glyph,disabled,run) {
    return <button type="button" className="plain-button icon-button tl-layout-tool" disabled={disabled}
      title={label} aria-label={label} onClick={run}>{glyph}</button>;
  }
  return <>
    <div className="ar-layout-tools" role="group" aria-label={'Layout of '+widget.title}>
      <div>{tool('Move up','↑',index===0,()=>move(index-1))}{tool('Move down','↓',index===count-1,()=>move(index+1))}</div>
      <div className="ar-desktop-size">
        {tool('Narrower','−',width<=minWidth,()=>patch({width:width-1}))}
        <span aria-live="polite">{width} / 12</span>
        {tool('Wider','+',width>=maxWidth,()=>patch({width:width+1}))}
      </div>
      <div className="ar-desktop-size">
        {tool('Shorter','−',height<=minHeight,()=>patch({height:height-1}))}
        <span aria-live="polite">↕ {height}</span>
        {tool('Taller','+',height>=maxHeight,()=>patch({height:height+1}))}
      </div>
      <small className="ar-small-size">Desktop · {width} × {height}</small>
    </div>
    <div className="tl-analysis-resize-handle ar-resize" aria-hidden="true"
      onPointerDown={start} onPointerMove={resize} onPointerUp={e=>finish(e,false)}
      onPointerCancel={e=>finish(e,true)} onLostPointerCapture={e=>finish(e,true)}>
      <svg viewBox="0 0 24 24"><path d="M8 20h12V8M13 20l7-7M18 20l2-2"/></svg>
    </div>
  </>;
}

export function WidgetCanvas({widgets,page,setPage,renderBody,editor}) {
  const [editing,setEditing]=useState(null);
  const layout=editor?.layout;
  const shown=layout??widgets;
  const visible=shown.filter(widget=>widget.page===page&&(editor||!widget.tablePresentation.widgetHidden));
  const change=layout?editor.setLayout:editor?.change;
  const modify=(id,patch)=>change(shown.map(item=>item.id===id?{...item,...patch}:item));
  function move(item,index){
    const result=[...shown],from=result.indexOf(item),to=result.indexOf(visible[index]);
    if(to<0)return;
    [result[from],result[to]]=[result[to],result[from]];
    change(result);
  }
  const dirty=layout&&layout.some((item,i)=>item.id!==widgets[i].id||item.width!==widgets[i].width||item.height!==widgets[i].height);
  function endLayout(apply) {
    if(apply&&dirty)editor.change(layout);
    editor.setLayout(null);
  }
  return <div className="ar-canvas">
    {editor&&(layout?<div className="ar-line ar-layout-bar">
      <div><strong>Edit layout</strong>
        <small className="ar-desktop-size">Drag a corner to resize. Use the arrows to reorder.</small>
        <small className="ar-small-size">Full width here. Your desktop sizes are preserved.</small>
      </div>
      <div className="ar-line">
        <button type="button" className="plain-button compact-button" onClick={()=>endLayout(false)}>Cancel</button>
        <button type="button" className="plain-button compact-button tl-analysis-primary" onClick={()=>endLayout(true)}>{dirty?'Apply to draft':'Done'}</button>
      </div>
    </div>:<div className="ar-line">
      <strong>{visible.length} {visible.length===1?'widget':'widgets'}</strong>
      <button type="button" className="plain-button" disabled={widgets.length>=16} onClick={()=>setEditing('new')}>{widgets.length>=16?'16 widget limit':'+ Add widget'}</button>
    </div>)}
    <div className={'ar-grid'+(layout?' ar-arranging':'')}>
      {visible.map((widget,index)=>{
        const hidden=widget.tablePresentation.widgetHidden;
        return <section key={widget.id} className="panel athlete-report-panel ar-card"
          style={{'--ar-width':widget.width,'--ar-height':heightInPixels(widget.height)+'px'}}>
          <div className="ar-line"><div><small>{widget.kind==='radar'?'RADAR':'TABLE'}{hidden?' · Hidden':''}</small><h2>{widget.title}</h2></div>
            {editor&&!layout&&<WidgetActions widget={widget} actions={[
              {name:'Settings',run:()=>setEditing(widget)},
              {name:'Edit layout',run:()=>editor.setLayout(widgets)},
              {name:hidden?'Show widget':'Hide widget',run:()=>modify(widget.id,{tablePresentation:{...widget.tablePresentation,widgetHidden:!hidden}})},
              {name:'Remove from draft',danger:true,run:()=>editor.change(widgets.filter(item=>item.id!==widget.id))},
            ]}/>}
          </div>
          {layout&&<LayoutTools widget={widget} index={index} count={visible.length} patch={changes=>modify(widget.id,changes)} move={to=>move(widget,to)}/>}
          {!hidden&&<div className="ar-body" inert={!!layout}>{renderBody(widget)}</div>}
        </section>;
      })}
    </div>
    {!visible.length&&<p className="muted">{editor?'Add a table or radar to get started.':'No widgets on this page.'}</p>}
    {editor&&editing&&<WidgetSettings initial={editing==='new'?null:editing} page={page} catalog={editor.catalog}
      onCancel={()=>setEditing(null)} onApply={item=>{
        if(editing==='new')editor.change([...widgets,item]);else modify(item.id,item);
        setEditing(null);setPage(item.page);
      }}/>}
  </div>;
}
