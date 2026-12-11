import test from 'node:test';
import assert from 'node:assert/strict';
import { athleteHistoryMetric, evaluateAthleteMetricSample, fillHistoricSums } from '../src/dashboardReferences/metricHistory.js';

const rules={activityTypes:['match'],window:{kind:'count',value:5},minimum:{kind:'percent',value:70},minimumSessions:3};
const metrics=[
  ['duration','min','sum',80],
  ['total_distance','m','sum',8000],['sprint_distance','m','sum',80],['hmld_sum','m','sum',800],
  ['exp_distance','m','sum',400],['total_accelerations_decelerations','count','sum',80],['total_burst_brakes','count','sum',160],
  ['maximal_running_speed','km/h','max',29],
  ['distance_per_minute','m/min','ratio',100],['hmld_per_minute','m/min','ratio',10],
  ['explosive_distance_per_minute','m/min','ratio',5],['sprint_distance_per_minute','m/min','ratio',1],
  ['total_acc_dec_per_minute','count/min','ratio',1],['total_burst_brake_per_minute','count/min','ratio',2],
];
const asRaw = (key,minutes,peak=29)=>{
  const rate={total_distance:100,sprint_distance:1,hmld_sum:10,exp_distance:5,
    total_accelerations_decelerations:1,total_burst_brakes:2};
  return key==='maximal_running_speed'?peak:key==='duration'?minutes:rate[key]*minutes;
};
function fixture(){
  const athleteId='athlete';
  const specs=new Map(metrics.map(([key,unit,aggregation])=>{
    const spec=athleteHistoryMetric(key,unit,aggregation);
    return [key,{...spec,inputId:spec.input,inputUnit:spec.mode==='rate'?unit.split('/')[0]:unit}];
  }));
  const make=(day,minutes,peak)=>{
    const fields=new Map([...specs.values()].map(spec=>[spec.inputId,{unit:spec.inputUnit,value:asRaw(spec.inputId,minutes,peak)}]));
    return {activityId:day,date:day,athleteId,activityType:'match',confirmed:true,duration:100,minutes,fields};
  };
  const selected={id:'2026-12-06',date:'2026-12-06'};
  const records=[make('2026-12-06',80,30),make('2026-12-04',90,30),make('2026-12-02',75,29),
    make('2026-12-01',80,31),make('2026-11-28',85,27),make('2026-11-26',70,28),make('2026-11-20',80,45)];
  return {athleteId,records,context:{selected,scope:{dataWorkspaceType:'team',dataWorkspaceScopeId:'team'},
    specs,byAthlete:new Map([[athleteId,records]]),days:new Map(),includeDescriptions:false}};
}
test('all fourteen GPS metrics use the correct units and calculation independently',()=>{
  const {context,athleteId}=fixture();
  for(const [key,unit,aggregation,expected] of metrics){
    assert.ok(athleteHistoryMetric(key,unit,aggregation),key);
    const value=aggregation==='sum'?asRaw(key,80):aggregation==='max'?30:expected;
    const actual=evaluateAthleteMetricSample(rules,context,key,{athleteId,value,rawCount:1});
    assert.equal(actual.status,'available',key);
    assert.equal(actual.unit,unit,key);
    assert.equal(actual.target,expected,key);
    assert.equal(actual.included.length,5,key);
    assert.ok(actual.included.every(item=>item.activityId!=='2026-11-20'),key);
  }
});
test('missing values count independently within the same five qualifying matches',()=>{
  const {context,athleteId,records}=fixture();
  for(const item of records.slice(1,4))item.fields.delete('sprint_distance');
  const unavailable=evaluateAthleteMetricSample(rules,context,'sprint_distance',{athleteId,value:80,rawCount:1});
  assert.equal(unavailable.status,'insufficientHistory');
  assert.equal(unavailable.included.length,2);
  assert.equal(evaluateAthleteMetricSample(rules,context,'sprint_distance_per_minute',{athleteId,value:1,rawCount:1}).included.length,2);
  assert.equal(evaluateAthleteMetricSample(rules,context,'hmld_sum',{athleteId,value:800,rawCount:1}).target,800);
  assert.equal(evaluateAthleteMetricSample(rules,{...context,scope:null},'hmld_sum',{athleteId,value:800,rawCount:1}).status,'historyScopeUnavailable');
});
import { cloneSystemAthleteHistoryDraft } from '../src/dashboardReferences/systemCatalog.js';
import { resolveDistanceHistoryContext } from '../src/dashboardReferences/historyAccess.js';
import { randomUUID } from 'node:crypto';

test('creates a separate history rule for all fourteen columns while retaining the original position thresholds',async()=>{
  const positionId=randomUUID();
  const ids=metrics.map(()=>randomUUID());
  const columns=metrics.map(([,unit,aggregation],i)=>({definitionId:ids[i],unit,aggregation,dataLevel:'session',order:i}));
  const zones=[{label:'Complete',tone:'neutral',lower:0,upper:null}];
  const original={columns,rows:[{positionId,order:0}],valueKinds:[{key:'target',name:'Target',order:0}],
    cells:[],fixedThresholds:Object.fromEntries(ids.map(id=>[id,{sharedZones:zones,targets:[
      {name:'game_reference',baseline:100,when:{},zones:null},
      {name:'game_reference',baseline:85,when:{positionId},zones:null},
    ]}]))};
  const untouched=structuredClone(original);
  const defs=metrics.map(([key,unit,aggregation],i)=>({id:ids[i],key,unit,scopes:['session'],
    calculation_kind:aggregation==='ratio'?'ratio':null}));
  let calls=0;
  const query=async sql=>{
    calls++;
    if(sql.includes('join training_load.dashboard_reference_system_templates s'))return {rows:[{structure:original}]};
    if(sql.includes('training_load.metric_definitions'))return {rows:defs};
    if(sql.includes('public.sport_positions'))return {rows:[{id:positionId}]};
    throw Error(sql);
  };
  const copy=await cloneSystemAthleteHistoryDraft(query,randomUUID(),'gpexe');
  assert.equal(calls,4);
  assert.deepEqual(original,untouched);
  assert.deepEqual(copy.columns,original.columns);
  assert.equal(Object.keys(copy.fixedThresholds).length,14);
  for(const id of ids){
    assert.deepEqual(copy.fixedThresholds[id].targets.slice(0,2),original.fixedThresholds[id].targets);
    assert.deepEqual(copy.fixedThresholds[id].targets[2].history,{...rules,fallbackTargetName:'game_reference'});
    assert.deepEqual(copy.fixedThresholds[id].sharedZones,zones);
  }
});

test('compares a rate using weighted playing time and volume using the current playing time',()=>{
  const {context,athleteId,records}=fixture();
  records[1].fields.get('total_distance').value=9000;
  records[2].fields.get('total_distance').value=6000;
  records[3].fields.get('total_distance').value=8400;
  records[4].fields.get('total_distance').value=8800;
  records[5].fields.get('total_distance').value=5500;
  const weighted=(9000+6000+8400+8800+5500)/(90+75+80+85+70);
  assert.equal(evaluateAthleteMetricSample(rules,context,'distance_per_minute',{athleteId,value:100,rawCount:1}).target,weighted);
  assert.equal(evaluateAthleteMetricSample(rules,context,'total_distance',{athleteId,value:8000,rawCount:1}).target,weighted*80);
});

test('a selected activity in a different club or outside the team filter never opens history scope',async()=>{
  const query=async()=>({rows:[{id:'foreign-match',type:'team',club_id:'foreign-club',team_id:'foreign-team',
    date:'2026-12-06'}]});
  assert.equal(await resolveDistanceHistoryContext(query,{dataWorkspaceType:'club',dataWorkspaceScopeId:'our-club'},
    {req:{},activityId:'foreign-match'}),null);
  assert.equal(await resolveDistanceHistoryContext(query,{dataWorkspaceType:'platform'},
    {req:{},activityId:'foreign-match',shellFilter:{teamIds:['other-team']}}),null);
});

test('reconstructs only complete canonical tuples and does not replace ambiguous stored sums', () => {
  const sums = new Map([['hmld', { unit: 'm', inputs: ['zone1', 'zone2'] }]]);
  const fields = new Map([['zone1', { value: 10, unit: 'm' }]]);
  fillHistoricSums(fields, sums);
  assert.equal(fields.has('hmld'), false);
  fields.set('zone2', { value: 20, unit: 'count' });
  fillHistoricSums(fields, sums);
  assert.equal(fields.has('hmld'), false);
  fields.set('zone2', { value: 20, unit: 'm' });
  fillHistoricSums(fields, sums);
  assert.deepEqual(fields.get('hmld'), { value: 30, unit: 'm' });
  fields.set('hmld', null);
  fillHistoricSums(fields, sums);
  assert.equal(fields.get('hmld'), null);
});
