import assert from 'node:assert/strict';
import test from 'node:test';
import { athleteComparison,dailyRate,selectAthleteAssignments,systemPreviewTargets } from '../src/athleteTrainingReport.js';
import { applyAthleteWidgets } from '../src/athleteReportWidgets.js';

test('weekly rate is per valid pair, and a daily-only widget never returns a matches mean',()=>{
  const sample=(id,minutes,volume)=>({metrics:{
    duration:{value:minutes,occasionId:id},hmld_sum:{value:volume,occasionId:id},
    hmld_per_minute:{value:volume/minutes,occasionId:id},
  }});
  const daily=dailyRate([sample('1',10,100),sample('2',30,null),sample('3',20,400)],'hmld_per_minute','m/min');
  assert.equal(daily,500/30);
  const rate={duration:{value:30,occasionId:'a'},brake:{value:15,occasionId:'a'},
    brake_per_minute:{value:0.5,occasionId:'a'}};
  assert.equal(dailyRate([{metrics:rate}],'brake_per_minute','count/min',{input:'brake',scale:1}),0.5);
  assert.equal(dailyRate([{metrics:rate}],'brake_per_minute','count/min',null),null);
  const report={columns:[{metricId:'rate',rateMeans:{daily,matches:42}}],daily:[],matches:[],parts:[]};
  const widget={kind:'daily',metricIds:['rate'],labels:{},tablePresentation:{}};
  assert.deepEqual(applyAthleteWidgets(report,[widget]).columns,[{metricId:'rate',rateMeans:{daily}}]);
});

const policy={targets:[
  {name:'game_reference',when:{},baseline:9700},
  {name:'athlete_history',when:{},history:{window:{kind:'count',value:5},minimum:{kind:'percent',value:70},
    minimumSessions:3,activityTypes:['match'],fallbackTargetName:'game_reference'}},
]};
const past=(id,date,duration,minutes,distance)=>({id,date,duration,metrics:{duration:{value:minutes},total_distance:{value:distance}}});

test('athlete comparison uses actual prior match duration and falls back per metric',()=>{
  const base={policy,key:'total_distance',value:6000,minutes:60,date:'2026-12-06'};
  const eligible=[past('a','2026-11-29',90,66,6600),past('b','2026-11-20',90,80,8000),past('c','2026-11-13',90,75,7500)];
  assert.deepEqual(athleteComparison({...base,matches:eligible}),{baseline:6000,percent:100,source:'history'});
  const insufficient=[...eligible.slice(0,2),past('x','2026-11-15',110,68,9000)];
  assert.deepEqual(athleteComparison({...base,matches:insufficient}),{baseline:9700,percent:6000/9700*100,source:'fixed'});
  assert.deepEqual(athleteComparison({...base,value:100,rate:true,matches:[]}),{baseline:100,percent:100,source:'fixed'});
});

test('table uses only the assigned position, after personal history and before the general fallback',()=>{
  const target={name:'game_reference',when:{positionId:'forward'},baseline:8500,
    zones:[{lower:0,upper:100,tone:'low',label:'Below'},{lower:100,upper:null,tone:'high',label:'Above'}]};
  const input={policy:{targets:[...policy.targets,target]},key:'total_distance',value:9000,minutes:60,
    date:'2026-12-06',matches:[],positionId:'forward'};
  const matched=athleteComparison(input);
  assert.equal(matched.baseline,8500);
  assert.equal(matched.byPosition,true);
  assert.equal(matched.zone.tone,'high');
  assert.equal(Object.hasOwn(matched,'positionId'),false);
  for(const positionId of [null,undefined,'defender']) {
    const general=athleteComparison({...input,positionId});
    assert.equal(general.baseline,9700);
    assert.equal(general.byPosition,undefined);
    assert.equal(athleteComparison({...input,positionId,policy:{targets:[target]}}),null);
  }
  const valid=[past('a','2026-11-29',90,66,6600),past('b','2026-11-20',90,80,8000),past('c','2026-11-13',90,75,7500)];
  const history=athleteComparison({...input,matches:valid});
  assert.equal(history.source,'history');
  assert.equal(history.baseline,6000);
  assert.equal(history.byPosition,undefined);
});

test('a restriction for one team does not remove a report from another team',()=>{
  const team={teamId:'a',systemReferenceId:'fixed',clubReferenceVersionId:null};
  const personal={...team,direct:true,systemReferenceId:'history'};
  const other={...team,teamId:'b'};
  assert.deepEqual(selectAthleteAssignments([team,personal,other]),[team,personal,other]);
  assert.deepEqual(selectAthleteAssignments([team,personal,other,{teamId:'a',excluded:true}]),[other]);
});

test('report excludes inaccessible metric IDs and aliases, including from the layout',()=>{
  const shared={tablePresentation:{widgetHidden:false},metricIds:['a','b','hidden'],labels:{hidden:'Secret',a:'A',b:'B'}};
  const data=applyAthleteWidgets({columns:[{metricId:'a'}],daily:[],matches:[],
    parts:[{metrics:{b:{metricId:'b'}}}]},[{...shared,kind:'daily'},{...shared,kind:'radar'}]);
  assert.deepEqual(data.widgets.map(w=>w.metricIds),[['a'],['b']]);
  assert.deepEqual(data.widgets.map(w=>w.labels),[{a:'A'},{b:'B'}]);
});

test('history and daily ratios weight by time and exclude mismatched measurements',()=>{
  const matches=[['a',65,650],['b',80,1200],['c',75,900]].map(([id,minutes,amount],i)=>({
    id,date:'2026-11-2'+i,duration:90,metrics:{duration:{occasionId:id,value:minutes},hmld_sum:{occasionId:id,value:amount},
      hmld_per_minute:{occasionId:id,value:amount/minutes}}}));
  const extra={metrics:{duration:{occasionId:'bad',value:30},hmld_sum:{occasionId:'different',value:6000},
    hmld_per_minute:{occasionId:'bad',value:200}}};
  assert.equal(dailyRate([...matches,extra],'hmld_per_minute','m/min'),12.5);
  assert.equal(dailyRate([extra],'hmld_per_minute','m/min'),null);
  const input={policy,matches,minutes:60,date:'2026-12-06'};
  assert.equal(athleteComparison({...input,key:'hmld_per_minute',unit:'m/min',aggregation:'ratio',value:12}).baseline,12.5);
  assert.equal(athleteComparison({...input,key:'hmld_sum',unit:'m',aggregation:'sum',value:750}).baseline,750);
});

test('preview uses the selected explicit intensity target instead of deriving it from game distance',async()=>{
  const columns=[['t','duration','min'],['d','total_distance','m'],['r','distance_per_minute','m/min']]
    .map(([metricId,key,unit])=>({metricId,key,unit}));
  const fixed=baseline=>({targets:[{name:'game_reference',when:{},baseline}]});
  const run=async sql=>({rows:sql.includes('dashboard_reference_system_templates')?
    [{id:'g',columns:columns.map(c=>({definitionId:c.metricId,unit:c.unit})),policies:{t:fixed(97),d:fixed(10500),r:fixed(115)}}]
    :[{id:'r',key:'distance_per_minute',unit:'m/min',calculation:{kind:'ratio',scale:1,inputs:['d','t']}}]});
  const targets=await systemPreviewTargets(run,[{kind:'system',id:'g'}],columns);
  assert.equal(targets.g.d.baseline,10500);
  assert.equal(targets.g.d.radarBaseline,115);
});
