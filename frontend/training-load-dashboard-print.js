import {prepareReportSvg} from './training-load-dashboard-svg.js';
const PRINT_CSS=`@page{size:A4;margin:12mm}*{box-sizing:border-box}body{margin:0;color:#14233b;background:white;font:11pt Arial,sans-serif}h1{font-size:20pt}h2{font-size:14pt}p{margin:4mm 0}.report-widget{break-inside:avoid;margin:0 0 7mm}.report-widget figure{margin:3mm 0}.report-legend{list-style:none;display:flex;flex-wrap:wrap;gap:2mm 4mm;padding:0;margin:2mm 0;font-size:9pt}.report-legend li{display:flex;align-items:center;gap:2mm;break-inside:avoid}.report-legend span{display:inline-block;width:5mm;height:2mm}h2{break-after:avoid}.report-widget svg{display:block;width:100%;height:auto;max-height:145mm}.report-values{break-before:page;break-after:page;break-inside:avoid;margin:0 0 7mm}.report-values.is-long{break-inside:auto}table{border-collapse:collapse;width:100%;font-size:9pt;table-layout:auto}th,td{border-bottom:1px solid #cbd5e1;padding:2mm;text-align:left;overflow-wrap:anywhere}thead{display:table-header-group}tr{break-inside:avoid}caption{text-align:left;font-weight:bold;padding:2mm 0}.muted{color:#475569}.tl-analysis-kpi-value{font-size:26pt}button,input,select,textarea,summary{display:none!important}@media screen{body{max-width:186mm;margin:12mm auto}}`;
// The report document is standalone. Keep the displayed color and heading
// before removing sort controls and all application data attributes.
function preparePrintedTable(original,copy) {
 const cells=original.querySelectorAll('td.tl-fixed-criteria-cell');
 copy.querySelectorAll('td.tl-fixed-criteria-cell').forEach((cell,index)=>{
  const style=original.ownerDocument.defaultView?.getComputedStyle(cells[index]);
  if(style){cell.style.backgroundColor=style.backgroundColor;cell.style.color=style.color;}
 });
 const badges=original.querySelectorAll('td .athlete-report-zone-value');
 copy.querySelectorAll('td .athlete-report-zone-value').forEach((badge,index)=>{
  const style=original.ownerDocument.defaultView?.getComputedStyle(badges[index]);
  const color=style?.getPropertyValue('--athlete-zone').trim();
  if(/^#[0-9a-f]{6}$/i.test(color))badge.style.setProperty('--report-tone',color);
 });
 copy.querySelectorAll('th button.tl-table-sort-button').forEach(button=>{
  button.replaceWith(button.getAttribute('aria-label')||button.textContent);
 });
}
const numbers=(node,key)=>Number(node.style.getPropertyValue(key))||0;
export function orderedReportWidgets(root){
 return [...root.querySelectorAll('.tl-analysis-widget[data-analysis-widget-id]')].map((node,index)=>({node,index,rect:node.getBoundingClientRect()}))
  .sort((a,b)=>a.rect.top-b.rect.top||a.rect.left-b.rect.left||numbers(a.node,'--tl-y')-numbers(b.node,'--tl-y')||numbers(a.node,'--tl-x')-numbers(b.node,'--tl-x')||a.index-b.index).map(x=>x.node);
}
function scrub(node){
 for(const item of [node,...node.querySelectorAll('*')])for(const attr of [...item.attributes])if(attr.name.startsWith('data-')||attr.name.startsWith('on')||attr.name==='tabindex'||attr.name==='id'&&item.namespaceURI!=='http://www.w3.org/2000/svg')item.removeAttribute(attr.name);
 node.querySelectorAll('script,style,button,input,select,textarea,pre,code,[hidden]').forEach(n=>n.remove());
 return node;
}
export function buildDashboardReport(source,target,{title='Dashboard',subtitle=''}={}){
 target.head.innerHTML='';target.body.innerHTML='';target.title=title;
 const style=target.createElement('style');style.textContent=PRINT_CSS+`
 .tl-zone-reading,.tl-zone-symbol{display:inline-flex;align-items:center;white-space:nowrap;vertical-align:middle}
 .tl-zone-reading{gap:.22em}.report-values .tl-zone-symbol svg{width:1em;height:1em}
 .report-values .tl-fixed-criteria-cell{print-color-adjust:exact}
 .report-values .tl-game-load-legend{font-size:9pt;break-inside:avoid;margin-top:3mm}
 .report-values .tl-game-load-legend ul{list-style:none;display:flex;gap:2mm 4mm;flex-wrap:wrap;padding:0}
 .report-values .tl-game-load-legend li{display:flex;align-items:center;gap:1mm}
 .athlete-report-zone-value{display:inline-block;padding:.14em .46em;border-radius:1em;white-space:nowrap;print-color-adjust:exact;background:color-mix(in srgb,var(--report-tone,#adb6bd) 22%,#fff)}
 .athlete-report-zone-value:before{content:"";display:inline-block;background:var(--report-tone,#75828c);width:.55em;height:.55em;border-radius:50%;margin-right:.3em}`;target.head.append(style);
 const h1=target.createElement('h1');h1.textContent=title;target.body.append(h1);
 const sub=target.createElement('p');sub.textContent=subtitle;target.body.append(sub);
 for(const widget of orderedReportWidgets(source)){
  const copy=widget.cloneNode(true);
  preparePrintedTable(widget,copy);
  copy.querySelectorAll('details:not([open]),[hidden],pre,code').forEach(n=>n.remove());
  copy.querySelectorAll('button,input,select,textarea,.tl-analysis-widget-tools,.tl-analysis-widget-move,.tl-popover-anchor,.tl-analysis-series-summary').forEach(n=>n.remove());
  const section=target.createElement('section');section.className='report-widget';
  const heading=target.createElement('h2');heading.textContent=widget.querySelector('h3')?.textContent??'Chart';section.append(heading);
  const originalCharts=[...widget.querySelectorAll('optimove-dashboard-chart')];
  for(const [index,host]of [...copy.querySelectorAll('optimove-dashboard-chart')].entries()){
   const original=originalCharts[index];let svg=original?.printSvg?.();
   if(!svg&&original?.querySelector('svg'))svg=original.querySelector('svg').outerHTML;
   if(!svg)throw Error('Charts are still loading. Try PDF again.');
   const drawing=prepareReportSvg(svg,target);
   if(!drawing.hasAttribute('viewBox'))drawing.setAttribute('viewBox',`0 0 ${drawing.getAttribute('width')||600} ${drawing.getAttribute('height')||300}`);
   drawing.removeAttribute('width');drawing.removeAttribute('height');
   const names=original.printLegend?.()??[],legend=target.createElement('ul');legend.className='report-legend';
   for(const item of names){const entry=target.createElement('li'),swatch=target.createElement('span');if(item.lineStyle)swatch.style.borderTop='2px '+item.lineStyle+' '+item.color;else swatch.style.backgroundColor=item.color;entry.append(swatch,target.createTextNode(item.name));legend.append(entry);}
   host.replaceWith(...(names.length?[legend,drawing]:[drawing]));
  }
  const tables=[...copy.querySelectorAll('table')];tables.forEach(n=>n.remove());
  for(const node of [...copy.querySelectorAll('.tl-analysis-plot,.tl-analysis-kpi,p[role="status"],.builder-error')]){
   if(node.parentElement?.closest('.tl-analysis-plot,.tl-analysis-kpi'))continue;
   section.append(scrub(node));
  }
  if(section.children.length>1)target.body.append(section);
  for(const table of tables){
   const values=target.createElement('section');values.className='report-values';
   const label=target.createElement('h2');label.textContent=heading.textContent+' — values';
   values.append(label,scrub(table));
   if(table.querySelector('.tl-zone-symbol')) for(const legend of copy.querySelectorAll('.tl-game-load-legend')){
    values.append(scrub(legend.cloneNode(true)));
   }
   target.body.append(values);
  }
 }
 return target;
}
export async function printDashboardPage(root,options={},scope=globalThis.window){
 if(!root||!orderedReportWidgets(root).length)throw Error('There are no widgets to export. Add a widget first.');
 const popup=scope.open('','_blank');if(!popup)throw Error('The report window was blocked. Allow pop-ups and try PDF again.');
 try{
  popup.opener=null;buildDashboardReport(root,popup.document,options);
  await popup.document.fonts?.ready;
  const pageHeight=1030;for(const table of popup.document.querySelectorAll('.report-values'))if(table.getBoundingClientRect().height>pageHeight)table.classList.add('is-long');
  popup.focus();popup.print();return popup;
 }catch(error){popup.close();throw error}
}
