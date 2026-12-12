import { memo, useMemo, useState } from 'react';
import { compareCells, tableCellValue } from '../dashboard-table-sort.js';
import { DashboardTableScroll } from './dashboard-controls.jsx';

export function TableChecks({choices,onToggle}) {
  return choices.map(({key,label,checked,attributes},index)=>
    <label key={key} className={onToggle?undefined:'tl-table-description-choice'}>
      <input type="checkbox" {...attributes} {...(onToggle?
        {checked,onChange:event=>onToggle(key,event.target.checked)}:{defaultChecked:checked})}/>
      <span>{label}</span>
    </label>);
}

// Capture only markup produced by renderConfiguredDashboardTable. Both the plain
// shell and athlete report pass that renderer's escaped cells, never API markup.
function snapshotRows(section) {
  return Array.from(section?.rows ?? [], (row,index)=>({
    index, className: row.className, summary: row.classList.contains('tl-table-summary-row'),
    cells: Array.from(row.cells, cell=>({
      heading:cell.tagName==='TH', value:tableCellValue(cell),
      text:cell.textContent.trim(), content:{__html:cell.innerHTML},
      props:{className:cell.className||undefined, scope:cell.scope||undefined,
        colSpan:cell.colSpan>1?cell.colSpan:undefined,
        ...Object.fromEntries(Array.from(cell.attributes).filter(a=>/^(data-|aria-)/.test(a.name)).map(a=>[a.name,a.value]))},
    })),
  }));
}

export function readConfiguredTable(table) {
  return {caption:table.caption?.textContent,head:snapshotRows(table.tHead),
    rows:snapshotRows(table.tBodies[0]), foot:snapshotRows(table.tFoot)};
}

function orderedRows(rows,sort) {
  if(!sort)return rows;
  const compare=(a,b)=>compareCells(a.cells[sort.index]?.value??null,b.cells[sort.index]?.value??null,sort.direction);
  const groups=[];
  for(const row of rows) {
    if(!groups.length||(!row.summary&&groups.at(-1).summary.length))groups.push({items:[],summary:[]});
    groups.at(-1)[row.summary?'summary':'items'].push(row);
  }
  for(const group of groups)group.items.sort(compare);
  if(groups.length>1)groups.sort((a,b)=>compare(a.items[0],b.items[0]));
  return groups.flatMap(group=>[...group.items,...group.summary]);
}

const MetricRow=memo(function MetricRow({row}){
  return <tr className={row.className||undefined}>{row.cells.map((cell,i)=>{
    const Tag=cell.heading?'th':'td';
    return <Tag key={i} {...cell.props} dangerouslySetInnerHTML={cell.content}/>;
  })}</tr>;
});

export function ConfiguredTable({model}) {
  const [sort,setSort]=useState(null);
  const headings=model.head.at(-1);
  const current=sort?.identity===headings?.cells[sort?.index]?.content.__html?sort:null;
  const rows=useMemo(()=>orderedRows(model.rows,current),[model,current]);
  const toggle=(index,cell)=>{
    const numeric=model.rows.some(row=>!row.summary&&typeof row.cells[index]?.value==='number');
    const ascending=current?.index===index?current.direction==='descending':!numeric;
    setSort({index,identity:cell.content.__html,direction:ascending?'ascending':'descending'});
  };
  return <>
    {model.caption&&<caption>{model.caption}</caption>}
    <thead>{model.head.slice(0,-1).map(row=><MetricRow key={row.index} row={row}/>)}
      <tr>{headings?.cells.map((cell,i)=>
        <th key={i} {...cell.props} aria-sort={current?.index===i?current.direction:undefined}>
          <button type="button" className="tl-table-sort-button" aria-label={cell.props['aria-label']||cell.text||undefined} onClick={()=>toggle(i,cell)}>
            <span className="tl-heading-contents" dangerouslySetInnerHTML={cell.content}/>
            <span className="tl-table-sort-indicator" aria-hidden="true"/>
          </button>
        </th>)}</tr>
    </thead>
    <tbody>{rows.map(row=><MetricRow key={row.index} row={row}/>)}</tbody>
    {!!model.foot.length&&<tfoot>{model.foot.map(row=><MetricRow key={row.index} row={row}/>)}</tfoot>}
  </>;
}

export function ReportMetricTable({html, onClick}) {
  const [scroller,setScroller]=useState(null);
  const content=useMemo(()=>{
    const template=document.createElement('template');
    template.innerHTML=html;
    const shell=template.content.querySelector('.tl-dashboard-table-shell');
    const table=shell?.querySelector('table.tl-configured-dashboard-table');
    if(!table)return {info:{__html:html}};
    const model=readConfiguredTable(table);
    shell.remove();
    return {info:{__html:template.innerHTML},model,columns:shell.dataset.freezeColumns,
      freeze:shell.hasAttribute('data-freeze-header'),className:table.className};
  },[html]);
  return <div className="ar-table" onClick={onClick}>
    <div dangerouslySetInnerHTML={content.info}/>
    {content.model&&<div className="tl-dashboard-table-shell" data-freeze-columns={content.columns} data-freeze-header={content.freeze?'':undefined}>
      <div className="tl-dashboard-table-scroll">{scroller&&<DashboardTableScroll scroller={scroller} touchMetrics model={content}/>}</div>
      <div ref={setScroller} className="tl-analysis-table-wrap" role="region" aria-label="Metric values" tabIndex={0}>
        <table className={content.className} data-react-table=""><ConfiguredTable model={content.model}/></table>
      </div>
    </div>}
  </div>;
}
