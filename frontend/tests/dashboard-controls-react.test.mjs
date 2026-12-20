import { before, after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
let dom,islands;
const hosts=[];
before(async()=>{
  dom=new JSDOM('<!doctype html><body></body>',{url:'http://localhost/',pretendToBeVisual:true});
  for(const key of ['window','document','navigator','HTMLElement','Node','Event','MouseEvent','MutationObserver']) Object.defineProperty(globalThis,key,{value:key==='window'?dom.window:dom.window[key],configurable:true,writable:true});
  islands=await import('../react-build/islands.js');
});
afterEach(()=>{for(const host of hosts.splice(0)){islands.unmountIsland(host);host.remove();}});
after(()=>dom.window.close());
test('Today clears the GPS selection without switching the assigned report',async()=>{
  const original=globalThis.fetch, requests=[];
  const base='/api/training-load/athlete-reports/self';
  const answer=body=>new Response(JSON.stringify(body));
  globalThis.fetch=async url=>{
    if(url===base)return answer({reports:[{id:'first',teamName:'First'},{id:'second',teamName:'Second'}]});
    const request=new URL(url,'http://localhost');
    requests.push(request);
    return answer({widgets:[],reference:'Own report',day:request.searchParams.get('day')});
  };
  try{
    const day=new Date(Date.now()-10*86400000).toISOString().slice(0,10);
    const host=mount('AthleteTrainingReport',{initialReportId:'second',initialSelection:{day,activityId:'game-b'}});
    const today=()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Today');
    const wait=async check=>{
      for(let i=0;i<100&&!check();i++)await new Promise(resolve=>setTimeout(resolve,10));
      assert.ok(check());
    };
    await wait(()=>today()&&host.textContent.includes('Own report'));
    assert.equal(requests[0].searchParams.get('activityId'),'game-b');
    today().click();
    await wait(()=>requests.length===2&&!today()&&host.textContent.includes('Own report'));
    assert.equal(requests[1].pathname,base+'/second');
    assert.equal(requests[1].searchParams.get('day'),requests[0].searchParams.get('today'));
    assert.equal(requests[1].searchParams.has('activityId'),false);
    assert.equal(host.querySelector('select').value,'second');
  } finally {globalThis.fetch=original;}
});
test('calendar GPS opens only its assignment and rechecks the player before restoring a report',async()=>{
  const original=globalThis.fetch, calls=[];
  const base='/api/training-load/athlete-reports/self';
  const selection={day:'2026-12-13',activityId:'game-b'};
  const viewerScope=JSON.stringify(['athlete','a','own']);
  const user={id:'a',activeWorkspace:{type:'athlete',scopeId:'own'}};
  const answer=body=>new Response(JSON.stringify(body));
  const reports=[{id:'first',teamName:'First'},{id:'second',teamName:'Second'}];
  const waitFor=async check=>{
    for(let i=0;i<80&&!check();i++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.ok(check());
  };
  let verify,failed=true;
  globalThis.fetch=async url=>{
    calls.push(url);
    if(url==='/api/auth/me')return new Promise(resolve=>{verify=resolve;});
    if(url===base)return answer({reports});
    if(failed){failed=false;throw new Error('offline');}
    return answer({widgets:[],reference:'Own report',day:selection.day});
  };
  const hide=()=>window.dispatchEvent(new Event('pagehide'));
  const resume=async()=>{
    verify=null;
    window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
    await waitFor(()=>verify);
  };
  try {
    const host=mount('AthleteTrainingReport',{initialReportId:'second',initialSelection:selection,viewerScope});
    const retry=()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Try again');
    const visible=()=>host.textContent.includes('Own report');
    const details=()=>calls.filter(url=>url.startsWith(base+'/'));
    await waitFor(retry);
    retry().click();
    await waitFor(visible);
    assert.equal(host.querySelector('select').value,'second');
    assert.match(host.textContent,/Back to calendar/);
    hide();assert.ok(!visible());
    await resume();
    assert.ok(!visible());
    verify(new Response('{}',{status:401}));
    await waitFor(retry);
    assert.ok(!visible());
    verify=null;
    retry().click();
    await waitFor(()=>verify);
    verify(answer({user}));
    await waitFor(visible);
    assert.equal(details().length,3);
    for(const url of details()){
      const request=new URL(url,'http://localhost');
      assert.equal(request.pathname,base+'/second');
      assert.equal(request.searchParams.get('day'),selection.day);
      assert.equal(request.searchParams.get('activityId'),selection.activityId);
    }
    hide();await resume();
    verify(answer({user:{...user,id:'b'}}));
    await waitFor(()=>host.textContent.includes('workspace changed'));
    assert.ok(!visible());
    reports.pop();
    hide();await resume();
    verify(answer({user}));
    await waitFor(()=>host.textContent.includes('no longer assigned'));
    assert.equal(details().length,3,'no fallback to a different team or stale data');
  }finally{globalThis.fetch=original;}
});
test('an athlete sees only available pages during loading and after a new publication',async()=>{
  const original=globalThis.fetch;
  const user={id:'player',activeWorkspace:{type:'athlete',scopeId:'member'}};
  const answer=body=>new Response(JSON.stringify(body));
  const waitFor=async check=>{
    for(let i=0;i<100&&!check();i++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.ok(check());
  };
  let finish;
  globalThis.fetch=async url=>{
    if(url==='/api/auth/me')return answer({user});
    if(url.endsWith('/self'))return answer({reports:[{id:'one',name:'Report'}]});
    return new Promise(resolve=>{finish=resolve;});
  };
  const widget={id:'week',page:'overview',kind:'daily',title:'Week',metricIds:null,labels:{},
    width:12,height:8,summaries:[],tablePresentation:{widgetHidden:false}};
  const report={columns:[],daily:[],matches:[],widgets:[widget]};
  try{
    const host=mount('AthleteTrainingReport',{viewerScope:JSON.stringify(['athlete','player','member'])});
    const tab=name=>[...host.querySelectorAll('.athlete-report-tabs button')].find(b=>b.textContent===name);
    await waitFor(()=>finish);
    assert.ok(!tab('Matches'));
    finish(answer({...report,widgets:[widget,{...widget,id:'matches',page:'matches',kind:'matches',title:'Games'}]}));
    await waitFor(()=>tab('Matches'));
    tab('Matches').click();
    await waitFor(()=>host.querySelector('h2')?.textContent==='Games');
    finish=null;
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
    await waitFor(()=>finish);
    assert.ok(!tab('Matches'));
    finish(answer(report));
    await waitFor(()=>host.querySelector('h2')?.textContent==='Week');
    assert.equal(tab('Overview').getAttribute('aria-pressed'),'true');
    assert.ok(!tab('Matches'));
  }finally{globalThis.fetch=original;}
});
test('system editor preserves hidden axes at publication and weights preview rates even with colors off',async()=>{
  const fetch=globalThis.fetch;
  const writes=[];
  const widget={id:'week',kind:'daily',page:'overview',title:'Last 7 days',metricIds:null,labels:{},
    comparison:'reference',width:12,height:8,summaries:['avg'],radarStyles:{},
    tablePresentation:{info:true,names:true,icons:true,units:true,freezeColumns:1,freezeHeader:true,widgetHidden:false,zones:false}};
  const metricColumns=['duration','total_distance','distance_per_minute','maximal_running_speed','sprint_distance','hmld_sum'].map((key,i)=>({
    key,metricId:key,unit:['min','m','m/min','km/h','m','m'][i],label:key,aggregation:['none','sum','ratio','max','sum','sum'][i],
    radar:i!==0&&i!==2,
  }));
  const settings={draftReferenceId:'ref',revision:4,draftHiddenMetricIds:['hmld_sum'],
    draftWidgets:[widget,{...widget,id:'session',title:'Session intensity',kind:'radar'}]};
  globalThis.fetch=async(url,options)=>{
    if(options.method==='PUT')writes.push(JSON.parse(options.body));
    return new Response(JSON.stringify({settings,references:[{id:'ref',name:'Test'}],metricColumns}));
  };
  try{
    const host=mount('AthleteSystemTemplate',{onBack:()=>{}});
    const tick=()=>new Promise(resolve=>setTimeout(resolve,12));
    for(let i=0;i<50&&!host.querySelector('tfoot');i++)await tick();
    const headings=Array.from(host.querySelectorAll('thead th'),item=>item.textContent);
    const index=headings.findIndex(text=>text.startsWith('distance_per_minute'));
    assert.ok(index>0);assert.equal(headings.length,6);
    assert.equal(host.querySelector('tfoot tr').cells[index].textContent,'88.3');
    assert.match(host.querySelector('.tl-table-history-summary').textContent,/Fixed game reference/);
    assert.equal(host.querySelector('td .athlete-report-zone-value'),null);
    assert.doesNotMatch(host.querySelector('optimove-dashboard-chart').getAttribute('data-chart'),/hmld_sum/);
    const date=host.querySelector('input[type=date]');
    assert.equal(Date.parse(date.max)-Date.parse(date.min),180*86400000);
    for(const label of ['Publish for club review','Confirm publication']){
      Array.from(host.querySelectorAll('button')).find(b=>b.textContent===label).click();await tick();
    }
    assert.deepEqual(writes[0].hiddenMetricIds,['hmld_sum']);
  }finally{globalThis.fetch=fetch;}
});
test('private layout copies keep hidden columns and axes out after saving and reopening',async()=>{
  const priorFetch=globalThis.fetch;
  const metricColumns=['duration','total_distance','sprint_distance','maximal_running_speed','hmld_sum'].map((key,i)=>({
    key,metricId:key,unit:['min','m','m','km/h','m'][i],label:key,aggregation:i===3?'max':'sum',radar:i!==0,
  }));
  const widget={id:'week',kind:'daily',page:'overview',title:'Last 7 days',metricIds:null,
    labels:{hmld_sum:'Hidden metric',total_distance:'Distance'},comparison:'reference',width:12,height:8,summaries:[],radarStyles:{},
    tablePresentation:{info:true,names:true,icons:true,units:true,freezeColumns:1,freezeHeader:true,widgetHidden:false,zones:true}};
  const source={revision:4,draftReferenceId:'ref',draftHiddenMetricIds:['hmld_sum'],draftWidgets:[
    widget,{...widget,id:'session',title:'Intensity',kind:'radar'},
    {...widget,id:'games',kind:'matches',page:'matches',metricIds:['sprint_distance','hmld_sum','total_distance']},
  ]};
  const original=structuredClone(source);
  const writes=[];
  let saved;
  globalThis.fetch=async(url,options)=>{
    if(options.method==='POST'){
      const body=JSON.parse(options.body);
      writes.push([url,body]);
      saved={id:'personal',revision:1,name:body.name,draftReferenceId:body.referenceId,draftWidgets:body.widgets};
    }
    const settings=url.includes('/system-drafts')?saved:source;
    return new Response(JSON.stringify({settings,metricColumns,references:[{id:'ref',name:'Reference'}]}));
  };
  try{
    const waitFor=async check=>{
      for(let i=0;i<80&&!check();i++)await new Promise(resolve=>setTimeout(resolve,10));
      assert.ok(check());
    };
    const create=()=>mount('AthleteSystemTemplate',{entry:{initial:{starter:'template',name:'Private copy'}}});
    const view=host=>[...host.querySelectorAll('thead th')].map(th=>th.textContent)
      .concat(JSON.parse(host.querySelector('optimove-dashboard-chart').getAttribute('data-chart')).radarTooltipLabels);
    const copy=create();
    await waitFor(()=>copy.querySelector('optimove-dashboard-chart'));
    const expected=view(copy);
    assert.doesNotMatch(expected.join('|'),/Hidden metric/);
    [...copy.querySelectorAll('button')].find(b=>b.textContent==='Save draft').click();
    await waitFor(()=>saved&&copy.querySelector('.ar-badge')?.textContent==='Private draft');
    assert.deepEqual(source,original);
    source.draftHiddenMetricIds=[];
    const reopened=mount('AthleteSystemTemplate',{entry:{draftId:'personal'}});
    await waitFor(()=>reopened.querySelector('optimove-dashboard-chart'));
    assert.deepEqual(view(reopened),expected);
    assert.equal(writes.length,1);
    assert.match(writes[0][0],/\/system-drafts$/);
    assert.deepEqual(saved.draftWidgets.map(w=>w.metricIds),[
      ['duration','total_distance','sprint_distance','maximal_running_speed'],
      ['total_distance','sprint_distance','maximal_running_speed'],['sprint_distance','total_distance'],
    ]);
    for(const w of saved.draftWidgets)assert.deepEqual(w.labels,{total_distance:'Distance'});
    // A future edit to the template cannot change the stored selection.
    const unfiltered=create();
    await waitFor(()=>unfiltered.querySelector('optimove-dashboard-chart'));
    assert.match(view(unfiltered).join('|'),/Hidden metric/);
    assert.deepEqual(view(reopened),expected);
    source.draftHiddenMetricIds=['sprint_distance','hmld_sum'];
    const insufficient=create();
    await waitFor(()=>insufficient.querySelector('.ar-badge'));
    assert.match(insufficient.querySelector('p[role=alert]').textContent,/Intensity.*three axes/);
    const save=[...insufficient.querySelectorAll('button')].find(b=>b.textContent==='Save draft');
    assert.equal(save.disabled,true);
    save.click();
    assert.equal(writes.length,1);
    assert.equal(insufficient.querySelector('optimove-dashboard-chart'),null);
  }finally{globalThis.fetch=priorFetch;}
});
test('staff uses the shared React table, preserves grouped summaries and the original delegated setting', async()=>{
 const {state,emptyTrainingLoadState}=await import('../state.js');
 const bridge=await import('../dashboard-controls.js');
 state.trainingLoad=emptyTrainingLoadState();
 state.currentUser={id:'test-user',activeWorkspace:{type:'club',scopeId:'test-club'}};
 const root=document.createElement('div');
 document.body.append(root);
 try {
  root.innerHTML='<div data-dashboard-controls="table-checks"><label><input type="checkbox" data-method="avg" data-action="summary" checked>Average</label></div>'
   +'<div data-dashboard-controls="table-scroll"></div><div><table class="tl-configured-dashboard-table"><thead><tr><th>Day</th><th>Load</th></tr></thead>'
   +'<tbody><tr><td>A</td><td>2</td></tr><tr class="tl-table-summary-row"><td>A total</td><td>2</td></tr>'
   +'<tr><td>B</td><td>10</td></tr><tr class="tl-table-summary-row"><td>B total</td><td>10</td></tr></tbody><tfoot><tr><td>Total</td><td>12</td></tr></tfoot></table></div>';
  await bridge.mountDashboardControls(root);
  assert.ok(islands.isIslandMounted(root.querySelector('table')));
  const header=root.querySelector('thead th:last-child button');
  header.click();await new Promise(resolve=>setTimeout(resolve,10));
  const text=()=>Array.from(root.querySelectorAll('tbody tr, tfoot tr'),row=>row.cells[0].textContent);
  assert.deepEqual(text(),['B','B total','A','A total','Total']);
  await bridge.mountDashboardControls(root);
  header.click();await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(text(),['A','A total','B','B total','Total']);
  let sent;
  root.addEventListener('change',event=>{sent=event.target.dataset.method;});
  const check=root.querySelector('[data-action="summary"]');
  assert.ok(check.checked);check.click();assert.equal(sent,'avg');
 } finally {bridge.disposeDashboardControls();root.remove();}
});
function mount(name,props){const host=document.createElement('div');document.body.append(host);hosts.push(host);islands.mountIsland(host,islands[name],props,{name:'dashboard_controls'});return host;}
test('platform athlete template previews seven dated rows, matches and the selected session radar',async()=>{
 const fetch=globalThis.fetch;
 const calls=[];
 globalThis.fetch=async (url,options)=>{
   calls.push([url,options.method??'GET']);
   return new Response(JSON.stringify({settings:{revision:1},references:[],metricColumns:[
     {metricId:'one',key:'duration',label:'Minutes'},
     {metricId:'two',key:'total_distance',label:'Distance'},
     {metricId:'three',key:'sprint_distance',label:'Sprint'},
     {metricId:'four',key:'maximal_running_speed',label:'Top speed'},
     {metricId:'five',key:'walking_distance',label:'Walking distance',unit:'m'},
   ]}),{status:200});
 };
 try {
   const host=mount('AthleteSystemTemplate',{onBack:()=>{}});
   const tick=async()=>new Promise(resolve=>setTimeout(resolve,10));
   for(let i=0;i<50&&!host.querySelector('tbody');i++)await tick();
   const preview=host.querySelector('[aria-label="Athlete view preview"]');
   assert.match(preview.textContent,/Sample data/);
   assert.equal(preview.querySelectorAll('thead th').length,6);
   assert.ok(preview.querySelector('thead th svg'));
   assert.equal(preview.querySelectorAll('tbody tr').length,7);
   assert.ok(preview.querySelector('optimove-dashboard-chart'));
   assert.ok(preview.querySelector('td .athlete-report-zone-value[data-tone]'));
   assert.equal(preview.querySelector('td[data-tone]'),null);
   assert.match(preview.querySelector('.tl-table-legend').textContent,/Sample game reference/);
   assert.doesNotMatch(preview.querySelector('tbody').textContent,/%|Fixed/);
   await new Promise(resolve=>setTimeout(resolve,20));
   const visibleLabels=()=>[...preview.querySelectorAll('thead th')].map(cell=>cell.textContent.split(' (')[0]);
   assert.ok(visibleLabels().includes('Walking distance'));
   assert.match(preview.querySelector('tbody tr').lastElementChild.textContent,/\d/);
   const team=[...preview.querySelectorAll('select')].find(select=>select.options[1]?.textContent==='Team average');
   team.value='team';
   team.dispatchEvent(new window.Event('change',{bubbles:true}));
   await new Promise(resolve=>setTimeout(resolve,0));
   const plot=JSON.parse(preview.querySelector('optimove-dashboard-chart').getAttribute('data-chart'));
   assert.equal(plot.option.series[0].data[0].name,'Team average (100%)');
   assert.ok(plot.radarTooltipLabels.includes('Walking distance'));
   const press=async label=>{[...host.querySelectorAll('button')].find(button=>button.textContent===label).click();await tick();};
   const openSettings=async()=>{
     const trigger=host.querySelector('button[aria-label="Widget actions: Last 7 days"]');
     assert.equal(host.querySelector('[role="menu"]'),null);
     trigger.click();await tick();
     assert.equal(host.querySelector('[role="menuitem"]').textContent,'Settings');
     await press('Settings');
     assert.ok(host.querySelector('dialog'));
     assert.equal(host.querySelector('[role="menu"]'),null);
   };
   const editLayout=async()=>{
     host.querySelector('button[aria-label="Widget actions: Last 7 days"]').click();await tick();
     await press('Edit layout');
   };
   const first=()=>preview.querySelector('.ar-card');
   const nudge=async label=>{first().querySelector('[aria-label="'+label+'"]').click();await tick();};
   await editLayout();
   await nudge('Narrower');
   await nudge('Taller');
   assert.equal(first().style.getPropertyValue('--ar-width'),'11');
   assert.equal(first().style.getPropertyValue('--ar-height'),'476px');
   await press('Cancel');
   assert.equal(first().style.getPropertyValue('--ar-width'),'12');
   assert.equal(first().style.getPropertyValue('--ar-height'),'420px');
   for(const mode of ['icons','arrows','off','badge']){
     await openSettings();
     const select=host.querySelector('dialog .tl-zone-display select');
     select.value=mode;
     select.dispatchEvent(new window.Event('change',{bubbles:true}));
     await tick();
     assert.equal(select.value,mode);
     await press('Apply to draft');
     assert.equal(!!first().querySelector('td .tl-zone-symbol'),['icons','arrows'].includes(mode));
     assert.equal(!!first().querySelector('td .athlete-report-zone-value'),mode==='badge');
   }
   await editLayout();
   await nudge('Narrower');
   await press('Apply to draft');
   await openSettings();
   assert.equal(host.querySelectorAll('.ar-metric-picker .ar-options button:disabled').length,5);
   host.querySelector('[aria-label="Remove variable: Walking distance"]').click();
   await tick();
   await press('Apply to draft');
   assert.ok(!visibleLabels().includes('Walking distance'));
   assert.equal(first().style.getPropertyValue('--ar-width'),'11');
   assert.ok(JSON.parse(preview.querySelector('optimove-dashboard-chart').getAttribute('data-chart')).radarTooltipLabels.includes('Walking distance'));
   await openSettings();
   await press('+ Add metric');
   host.querySelector('.ar-options button[aria-label="Add metric: Walking distance"]').click();
   await tick();
   await press('Apply to draft');
   assert.ok(visibleLabels().includes('Walking distance'));
   [...preview.querySelectorAll('button')].find(button=>button.textContent==='Matches').click();
   await tick();
   assert.equal(preview.querySelectorAll('tbody tr').length,1);
   assert.match(preview.querySelector('tbody tr').textContent,/League match/);
   preview.querySelector('tbody button').click();
   await tick();
   assert.equal(preview.querySelector('select').selectedOptions[0].textContent,'First half');
   assert.deepEqual(calls,[['/api/training-load/athlete-reports/system-template?refresh=0','GET']]);
 } finally {globalThis.fetch=fetch;}
});
test('a reference with intensity only keeps the volume cells neutral and the radar usable',async()=>{
 const fetch=globalThis.fetch;
 const metricColumns=['total_distance','sprint_distance','hmld_sum'].map((key,i)=>({metricId:String(i),key,label:key,unit:'m',radar:true}));
 const targets={game:Object.fromEntries(metricColumns.map(({metricId})=>[metricId,{radarBaseline:100}]))};
 globalThis.fetch=async()=>new Response(JSON.stringify({settings:{revision:1},references:[{id:'game',name:'Rate only'}],targets,metricColumns}),{status:200});
 try {
   const host=mount('AthleteSystemTemplate',{onBack:()=>{}});
   for(let i=0;i<50&&!host.querySelector('tbody');i++)await new Promise(resolve=>setTimeout(resolve,10));
   assert.equal(host.querySelectorAll('tbody tr').length,7);
   assert.equal(host.querySelectorAll('td .athlete-report-zone-value[data-tone]').length,0);
   const chart=JSON.parse(host.querySelector('optimove-dashboard-chart').getAttribute('data-chart'));
   assert.equal(chart.radarTooltipLabels.length,3);
 } finally {globalThis.fetch=fetch;}
});
const home={id:'home',name:'Home',is_home:true,position:0};
const pageProps={pages:[home,{id:'second',name:'Performance',position:1}],selectedPageId:'home',page:home,busy:false,canManage:true};
test('page tabs retain selected state and renamed Home identity without duplicating Home',()=>{
 const host=mount('DashboardPageStrip',pageProps);
 assert.equal(host.querySelector('[aria-current="page"]').textContent,'Home');
 assert.equal(host.textContent.includes('Home · Home'),false);
 islands.mountIsland(host,islands.DashboardPageStrip,{...pageProps,pages:[{...home,name:'Overview'}]});
 assert.equal(host.querySelector('nav').textContent,'Overview · Home');
});
test('page mutations are absent for viewers and disabled while a write is unknown',()=>{
 const host=mount('DashboardPageStrip',{...pageProps,canManage:false});
 assert.equal(host.querySelectorAll('nav button').length,2);
 assert.equal(host.querySelector('details'),null);
 assert.equal(host.querySelector('[data-action="training-load-pages-create"]'),null);
 islands.mountIsland(host,islands.DashboardPageStrip,{...pageProps,busy:true});
 assert.equal(host.querySelectorAll('button:not(:disabled)').length,0);
 assert.equal(host.querySelector('summary').getAttribute('aria-disabled'),'true');
});
test('Home cannot be deleted or reordered; secondary actions are inside the disclosure',()=>{
 const host=mount('DashboardPageStrip',pageProps);
 assert.equal(host.querySelector('[data-action="training-load-pages-delete"]'),null);
 assert.equal(host.querySelector('[data-action="training-load-pages-up"]'),null);
 assert.equal(host.querySelector('details').open,false);
 assert.ok(host.querySelector('details [data-action="training-load-pages-defaults"]'));
 islands.mountIsland(host,islands.DashboardPageStrip,{...pageProps,page:pageProps.pages[1],selectedPageId:'second'});
});
test('period button exposes a single compact accessible trigger and activity indicator',()=>{
 let toggled=0;
 const host=mount('DashboardPeriodButton',{label:'Last 28 days',open:false,activeFilter:true,onToggle:()=>toggled++});
 const button=host.querySelector('button');button.click();
 assert.equal(toggled,1);
 assert.equal(button.getAttribute('aria-expanded'),'false');
 assert.match(button.getAttribute('aria-label'),/activity selected/);
 assert.equal(host.querySelector('input'),null);
});
test('period panel retains existing date and preset actions and explicit close',()=>{
 let closed=0;
 const host=mount('DashboardPeriodFields',{mode:"period",presets:[{key:'28d',label:'Last 28 days'},{key:'7d',label:'Last 7 days'}],selected:'7d',dateFrom:'2026-11-01',dateTo:'2026-11-07',onClose:()=>closed++});
 assert.equal(host.querySelector('[aria-pressed="true"]').dataset.preset,'7d');
 assert.equal(host.querySelector('[data-action="training-load-analysis-period-from"]').value,'2026-11-01');
 assert.equal(host.querySelector('[data-action="training-load-analysis-period-to"]').value,'2026-11-07');
 host.querySelector('[aria-label="Close period and activity"]').click();assert.equal(closed,1);
});

test('the bridge preserves an open filter across query repaints, closes on Escape, and releases detached roots', async()=>{
 const {state,emptyTrainingLoadState}=await import('../state.js');
 const {renderTrainingLoadAnalysisHtml}=await import('../training-load-analysis-view.js');
 const bridge=await import('../dashboard-controls.js');
 state.trainingLoad=emptyTrainingLoadState();
 state.currentUser={id:'test-user',activeWorkspace:{type:'club',scopeId:'test-club'}};
 const a=state.trainingLoad.analysis;
 a.selectedDashboardId='dashboard';a.dashboard={id:'dashboard',name:'Proba2',status:'active',is_template:false};
 a.pagesAvailable=true;a.pages=[home];a.page=home;a.pageCanManage=true;a.selectedPageId='home';
 a.period={dateFrom:'2026-11-01',dateTo:'2026-11-07'};
 const root=document.createElement('div');document.body.append(root);
 try{
   root.innerHTML=renderTrainingLoadAnalysisHtml();await bridge.mountDashboardControls(root);
   assert.equal(root.querySelector('#dashboard-period-panel').hidden,true);
   root.querySelector('.tl-compact-period').click();
   assert.equal(root.querySelector('#dashboard-period-panel').hidden,false);
   const choices = root.querySelectorAll('.tl-dashboard-date-choices button');
   assert.deepEqual([...choices].map(button => button.querySelector('strong').textContent), ['Calendar', 'Period']);
   assert.equal(root.querySelector('.tl-compact-activity-filter').hidden, true);
   assert.equal(root.querySelector('[data-dashboard-period-content]'), null);
   choices[0].click();
   assert.equal(root.querySelector('.tl-compact-activity-filter').hidden, false);
   assert.equal(root.querySelector('[data-dashboard-period-content]'), null);
   root.querySelector('[aria-label="Back to date filter"]').click();
   root.querySelectorAll('.tl-dashboard-date-choices button')[1].click();
   assert.equal(root.querySelector('.tl-compact-activity-filter').hidden, true);
   assert.ok(root.querySelector('[data-dashboard-period-content]'));
   bridge.disposeDashboardControls();root.innerHTML=renderTrainingLoadAnalysisHtml();await bridge.mountDashboardControls(root);
   assert.equal(root.querySelector('#dashboard-period-panel').hidden,false,'query repaint does not close the date panel');
   bridge.closeDashboardControlPanel({type:'keydown',key:'Escape',preventDefault(){},stopPropagation(){}});
   assert.equal(root.querySelector('#dashboard-period-panel').hidden,true);
   assert.equal(document.activeElement,root.querySelector('.tl-compact-period'));
   root.querySelector('.tl-compact-page-menu summary').click();
   assert.equal(root.querySelector('.tl-compact-page-menu').open,true);
   bridge.disposeDashboardControls();root.innerHTML=renderTrainingLoadAnalysisHtml();await bridge.mountDashboardControls(root);
   assert.equal(root.querySelector('.tl-compact-page-menu').open,true,'finishing a query must not close the action menu');
   const tab=root.querySelector('[data-dashboard-controls="pages"]');
   root.remove();await new Promise(resolve=>setTimeout(resolve,0));
   assert.equal(islands.isIslandMounted(tab),false);
 }finally{bridge.disposeDashboardControls();root.remove();}
});

test("club adoption reviews every metric before sending one confirmation", async () => {
  const club = { id: "club", scope: "club", name: "Borac" };
  const calls = [];
  const dialogPrototype = window.HTMLDialogElement.prototype;
  dialogPrototype.showModal ??= function () { this.open = true; };
  dialogPrototype.close ??= function () { this.open = false; };
  const host = mount("DashboardTemplateDestination", {
    destinations: [club], busy: false,
    onAdopt: async (destination, options) => {
      calls.push({ destination, options });
      if (options.preview) return { metricReview: { revision: "review", columns: [
        { seriesId: "distance", widget: "Daily Report", label: "Distance", scopeLevel: "session",
          suggestedId: "local", options: [{ id: "local", label: "Distance", unit: "m", ownerScope: "club" }] },
        { seriesId: "speed", widget: "Daily Report", label: "Speed", scopeLevel: "session",
          suggestedId: null, options: [] },
      ] } };
    },
  });
  host.querySelector("button").click();
  await new Promise(resolve => setTimeout(resolve, 20));
  const form = host.querySelector("form");
  assert.ok(form);
  assert.equal(host.querySelector("dialog"), null);
  assert.match(form.textContent, /1 metric ready/);
  assert.match(form.textContent, /No compatible metric found/);
  assert.match(form.textContent, /Approve partial settings/);
  assert.equal(form.querySelector("details").open, false);
  assert.equal(calls.length, 1);
  form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  assert.deepEqual(calls, [
    { destination: club, options: { preview: true } },
    { destination: club, options: { metricConfirmation: { revision: "review", selections: [
      { seriesId: "distance", metricDefinitionId: "local" },
      { seriesId: "speed", metricDefinitionId: null },
    ] } } },
  ]);
});

test("existing report review keeps current values as the default and submits one explicit fallback", async () => {
  const calls = [];
  const host = mount("ExistingClubMetricReview", {
    busy: false,
    onReview: async body => {
      calls.push(body);
      if (body.previewMetrics) return { metricReview: { revision: "existing-1", columns: [
        { seriesId: "distance", currentId: "local", suggestedId: "local", widget: "Daily Report", label: "Distance",
          scopeLevel: "session", options: [
            { id: "local", label: "Distance", unit: "m", ownerScope: "club" },
            { id: "system", label: "Total distance", unit: "m", ownerScope: "system", selectedActivityFallback: true },
          ] },
      ] } };
      return { confirmed: true, changedCount: 1 };
    },
  });
  host.querySelector("button").click();
  await new Promise(resolve => setTimeout(resolve, 20));
  const dialog = host.querySelector("dialog");
  const select = dialog.querySelector("select");
  assert.equal(select.value, "local");
  assert.match(select.options[3].textContent, /Selected activity/);
  select.value = "system";
  select.dispatchEvent(new window.Event("change", { bubbles: true }));
  await new Promise(resolve => setImmediate(resolve));
  dialog.querySelector("form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  assert.deepEqual(calls, [
    { previewMetrics: true },
    { metricConfirmation: { revision: "existing-1", selections: [{ seriesId: "distance", metricDefinitionId: "system" }] } },
  ]);
});

test("existing metric review and its selections survive a dashboard repaint", async () => {
  const flow = {};
  const column = {
    seriesId: "distance", widget: "Daily Report", label: "Distance", scopeLevel: "session",
    suggestedId: "local", options: [{ id: "local", label: "Club distance", ownerScope: "club" },
      { id: "system", label: "System distance", ownerScope: "system", selectedActivityFallback: true }],
  };
  let respond;
  let host;
  const props = {
    busy: false, flow,
    onReview: () => new Promise(resolve => { respond = resolve; }),
    onUpdate: () => islands.mountIsland(host, islands.ExistingClubMetricReview, props),
  };
  const repaint = () => {
    if (host) { islands.unmountIsland(host); host.remove(); }
    host = mount("ExistingClubMetricReview", props);
  };
  repaint();
  host.querySelector("button").click();
  repaint();
  respond({ metricReview: { revision: "after-repaint", columns: [column] } });
  await new Promise(resolve => setImmediate(resolve));
  const picker = host.querySelector("dialog select");
  assert.equal(picker.value, "local");
  picker.value = "system";
  picker.dispatchEvent(new window.Event("change", { bubbles: true }));
  repaint();
  assert.equal(host.querySelector("dialog select").value, "system");
});

test('organization controls show only teams of the selected or active club', async () => {
  const orgData = {
    clubs: [{ id: 'borac', name: 'Borac' }, { id: 'other', name: 'Other' }],
    teams: [{ id: 'first', club_id: 'borac', name: 'First team' }, { id: 'foreign', club_id: 'other', name: 'Foreign team' }],
  };
  const newFilter = () => ({ clubIds: [], teamIds: [], athleteIds: [] });
  const filter = newFilter();
  const platform = mount('DashboardOrganizationFilter', { orgData, filter, workspace: { type: 'platform' } });
  const [club, team] = platform.querySelectorAll('select');
  assert.equal(team.disabled, true);
  club.value = 'borac';
  club.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual([...team.options].map(option => option.value), ['', 'first']);
  team.value = 'first';
  team.dispatchEvent(new Event('change', { bubbles: true }));
  assert.deepEqual(filter.teamIds, ['first']);
  const scoped = mount('DashboardOrganizationFilter', { orgData, filter: newFilter(), workspace: { type: 'club', scopeId: 'borac' } });
  assert.equal(scoped.querySelectorAll('select').length, 1);
  assert.deepEqual([...scoped.querySelector('select').options].map(option => option.value), ['', 'first']);
});

test('dashboard table headers sort text and numeric values, preserving totals and missing values', async () => {
  const { mountDashboardTableSorting } = await import('../dashboard-table-sort.js');
  const host = document.createElement('div');
  host.innerHTML = '<table><thead><tr><th>Athlete</th><th>Position</th><th>Distance</th></tr></thead><tbody>'
    + '<tr><td>Cara</td><td>Forward</td><td data-sort-value="20">20 <details>Criteria</details></td></tr>'
    + '<tr><td>Ana</td><td>Back</td><td>3</td></tr><tr><td>Bojan</td><td>—</td><td>—</td></tr>'
    + '</tbody><tfoot><tr><td>Total</td><td></td><td>23</td></tr></tfoot></table>';
  const table = host.querySelector('table');
  const cleanup = mountDashboardTableSorting(table);
  const order = () => [...table.tBodies[0].rows].map(row => row.cells[0].textContent);
  const [athlete, position, distance] = table.querySelectorAll('thead button');
  athlete.click();
  assert.deepEqual(order(), ['Ana', 'Bojan', 'Cara']);
  position.click();
  assert.deepEqual(order(), ['Ana', 'Cara', 'Bojan']);
  distance.click();
  assert.deepEqual(order(), ['Cara', 'Ana', 'Bojan']);
  distance.click();
  assert.deepEqual(order(), ['Ana', 'Cara', 'Bojan']);
  assert.equal(distance.parentElement.getAttribute('aria-sort'), 'ascending');
  assert.equal(table.tFoot.rows[0].cells[2].textContent, '23');
  cleanup();
  assert.equal(table.querySelector('button'), null);
});

test("organization trigger uses the workspace label and existing dialog action", () => {
  const host = mount("DashboardOrganizationButton", { label: "Clubs & Teams", count: 2, open: false });
  const button = host.querySelector("button");
  assert.equal(button.textContent.trim(), "Clubs & Teams (2)");
  assert.equal(button.dataset.action, "training-load-filter-open");
  assert.equal(button.getAttribute("aria-haspopup"), "dialog");
  islands.mountIsland(host, islands.DashboardOrganizationButton, { label: "Teams", count: 0, open: true });
  assert.equal(button.textContent.trim(), "Teams");
  assert.equal(button.getAttribute("aria-expanded"), "true");
});

test("Borac assignment defaults to the club reference and offers First team’s own table", () => {
  const first = { id: "first", scope: "team", name: "First team", referenceTables: [{ id: "team-table", name: "First team reference" }] };
  const sibling = { id: "academy", scope: "team", name: "Academy", referenceTables: [] };
  const calls = [];
  const host = mount("DashboardTemplateDestination", {
    destinations: [first, sibling], busy: false,
    onAdopt: (destination, options) => calls.push([destination.id, options.referenceTableId]),
  });
  const choose = (select, value) => {
    select.value = value;
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  };
  choose(host.querySelector("select"), first.id);
  assert.equal(host.querySelectorAll("select")[1].selectedOptions[0].textContent, "Use club reference");
  host.querySelector("button").click();
  choose(host.querySelectorAll("select")[1], "team-table");
  host.querySelector("button").click();
  choose(host.querySelector("select"), sibling.id);
  assert.equal(host.querySelectorAll("select").length, 1);
  host.querySelector("button").click();
  assert.deepEqual(calls, [[first.id, undefined], [first.id, "team-table"], [sibling.id, undefined]]);
});

test("linking to the published system layout remains distinct from an independent copy", async () => {
  const club = { id: "club", scope: "club", name: "Borac", linkingAvailable: true, added: true };
  const calls = [];
  const host = mount("DashboardTemplateDestination", {
    destinations: [club], busy: false,
    onAdopt: async (destination, options) => {
      calls.push({ destination, options });
      if (options.preview) return { metricReview: { revision: "linked-review", columns: [] } };
    },
  });
  const buttons = Array.from(host.querySelectorAll("button"));
  assert.equal(host.querySelector(".tl-club-template-status").textContent, "Club copy added");
  assert.deepEqual(buttons.map(button => button.textContent), ["Link to club"]);
  buttons.find(button => button.textContent === "Link to club").click();
  await new Promise(resolve => setTimeout(resolve, 20));
  host.querySelector("form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  assert.deepEqual(calls.map(call => call.options), [
    { preview: true, linkTemplate: true },
    { metricConfirmation: { revision: "linked-review", selections: [] }, linkTemplate: true },
  ]);
});

test("Copy dashboard groups both destinations and keeps the club link separate", async () => {
  const calls = [];
  const club = { id: "club", scope: "club", name: "Borac", linkingAvailable: true };
  const host = mount("DashboardTemplateDestination", {
    destinations: [club], busy: false, copyTemplateId: "system-dashboard",
    onAdopt: async (destination, options) => { calls.push({destination,options}); },
  });
  const buttons = [...host.querySelectorAll("button")];
  assert.deepEqual(buttons.map(button => button.textContent), ["Copy dashboard","Link to club"]);
  assert.ok(buttons.every(button => button.querySelector("svg[aria-hidden=true]")));
  buttons[0].click();
  await new Promise(resolve => setTimeout(resolve, 0));
  const options = [...host.querySelectorAll("[aria-label='Copy dashboard to'] button")];
  assert.deepEqual(options.map(button => button.textContent), ["My dashboards","Club templates"]);
  assert.equal(options[0].dataset.action, "training-load-analysis-clone-template");
  assert.equal(options[0].dataset.templateId, "system-dashboard");
  options[1].click();
  assert.deepEqual(calls, [{destination:club,options:{preview:true}}]);
});

test("completed club template actions become one status while a missing copy stays actionable", () => {
  const club = { id: "club", scope: "club", name: "Borac", linkingAvailable: true, linkedAdded: true };
  const onAdopt = () => {};
  const linked = mount("DashboardTemplateDestination", { destinations: [club], busy: false, onAdopt });
  assert.equal(linked.querySelector("[role=status]").textContent, "Linked to club");
  assert.deepEqual(Array.from(linked.querySelectorAll("button"), button => button.textContent),
    ["Make a club copy"]);
  const both = mount("DashboardTemplateDestination", {
    destinations: [{ ...club, added: true }], busy: false, onAdopt,
  });
  assert.equal(both.querySelector("[role=status]").getAttribute("aria-label"),
    "Club templates: linked and independent copy added");
  assert.equal(both.querySelector("[role=status]").textContent, "Linked · Copy added");
  assert.equal(both.querySelectorAll("button").length, 0);
});

test("approval keeps a compatible manual choice after stale settings and leaves optional reference unset", async () => {
  const revisions = ["prior", "latest"];
  const submitted = [];
  const option = id => ({ id, sourceId: id, label: id, unit: "m", ownerScope: "club" });
  const host = mount("DashboardTemplateDestination", {
    destinations: [{ id: "club", scope: "club", linkingAvailable: true, name: "Borac" }],
    busy: false,
    onAdopt: async (_club, options) => {
      if (options.preview) return { metricReview: {
        revision: revisions.shift(),
        referenceOffer: { name: "GPEXE" },
        referenceChoices: [{ id: "club-reference", name: "Borac reference" }],
        columns: [{ seriesId: "distance", widget: "Daily Report", label: "Distance", scopeLevel: "session",
          options: [option("map-A"), option("map-B")] }],
      } };
      submitted.push(options);
      return submitted.length === 1 ? { ok: false, stale: true } : { ok: true };
    },
  });
  Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Link to club").click();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.match(host.textContent, /Metrics that need attention/);
  assert.match(host.textContent, /Reference comparison is off/);
  assert.equal(host.querySelector("details").open, false);
  Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Choose reference").click();
  assert.equal(host.querySelector("details").open, true);
  assert.equal(document.activeElement, host.querySelector("details select"));
  assert.match(host.textContent, /Approve without reference/);
  const list = host.querySelector("fieldset > div select");
  list.value = "map-B";
  list.dispatchEvent(new window.Event("change", { bubbles: true }));
  host.querySelector("form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.match(host.textContent, /Available settings changed/);
  assert.equal(host.querySelector("fieldset > div select").value, "map-B");
  host.querySelector("form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(submitted.map(({ metricConfirmation }) => metricConfirmation), [
    { revision: "prior", selections: [{ seriesId: "distance", metricDefinitionId: "map-B" }] },
    { revision: "latest", selections: [{ seriesId: "distance", metricDefinitionId: "map-B" }] },
  ]);
  assert.ok(submitted.every(options => options.clubReference === undefined));
  assert.equal(host.querySelector("form"), null);
});

test("club adoption warns only about named metrics with a confirmed zone difference", async () => {
  const column = (seriesId,label,zoneMismatch) => ({seriesId,label,widget:"Daily Report",scopeLevel:"session",options:[],zoneMismatch});
  const host = mount("DashboardTemplateDestination", {
    destinations:[{id:"club",scope:"club",name:"Borac",linkingAvailable:true}],
    busy:false, onAdopt:async()=>({metricReview:{revision:"thresholds",columns:[
      column("exp","Explosive Distance",true),column("radar-exp","Explosive Distance",true),
      column("sprint","Sprint Distance",undefined),
    ]}}),
  });
  Array.from(host.querySelectorAll("button")).find(button=>button.textContent==="Link to club").click();
  await new Promise(resolve=>setTimeout(resolve,20));
  const warning=host.querySelector("form [role=status]");
  assert.match(warning.textContent,/differ for Explosive Distance./);
  assert.doesNotMatch(warning.textContent,/Sprint Distance/);
  assert.equal(warning.textContent.match(/Explosive Distance/g).length,1);
});
