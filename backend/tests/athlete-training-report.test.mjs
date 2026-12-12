import assert from 'node:assert/strict';
import test from 'node:test';
import { athleteComparison,selectAthleteAssignments } from '../src/athleteTrainingReport.js';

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

test('a restriction for one team does not remove a report from another team',()=>{
  const team={teamId:'a',systemReferenceId:'fixed',clubReferenceVersionId:null};
  const personal={...team,direct:true,systemReferenceId:'history'};
  const other={...team,teamId:'b'};
  assert.deepEqual(selectAthleteAssignments([team,personal,other]),[team,personal,other]);
  assert.deepEqual(selectAthleteAssignments([team,personal,other,{teamId:'a',excluded:true}]),[other]);
});
