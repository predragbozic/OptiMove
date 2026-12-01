import assert from 'node:assert/strict';
import {test} from 'node:test';
import {calculateDistanceHistory, validDistanceHistory} from '../src/dashboardReferences/distanceHistory.js';

const rule = {
  activityTypes:['match'],
  window:{kind:'count',value:2},
  minimum:{kind:'percent',value:70},
  minimumSessions:2,
};
const session = (activityId,date,overrides={}) => ({
  activityId,date,athleteId:'a',activityType:'match',distance:8400,minutes:80,duration:100,confirmed:true,...overrides,
});

test('uses earlier confirmed valid sessions for the same athlete, then limits the sample',()=>{
  const current=session('current','2026-11-29',{minutes:72});
  const observations=[
    current,
    session('future','2026-11-30'),
    session('same-date-without-time','2026-11-29'),
    session('short','2026-11-28',{minutes:69}),
    session('other','2026-11-28',{athleteId:'b'}),
    session('training','2026-11-28',{activityType:'training_session'}),
    session('provisional','2026-11-27',{confirmed:false}),
    session('border','2026-11-26',{minutes:70,distance:7700}),
    session('earlier','2026-11-24',{minutes:85,distance:8500}),
    session('older','2026-11-21'),
  ];
  const result=calculateDistanceHistory(rule,current,observations);
  assert.equal(result.status,'available');
  assert.deepEqual(result.included.map(row=>row.activityId),['border','earlier']);
  assert.equal(result.metersPerMinute,16200/155);
  assert.equal(result.target,16200/155*72);
});

test('rejects ambiguous duplicates, unavailable data and an impossible minimum sample',()=>{
  const current=session('current','2026-11-29');
  const duplicate=session('dup','2026-11-28');
  const result=calculateDistanceHistory(rule,current,[duplicate,duplicate,session('only','2026-11-25')]);
  assert.equal(result.status,'insufficientHistory');
  assert.equal(result.included.length,1);
  assert.equal(validDistanceHistory({...rule,minimumSessions:3}),false);
  assert.equal(validDistanceHistory(rule),true);
});

test('M-3 uses the next local match day and separates four and seven day cycles',()=>{
  const dates=['2026-11-01','2026-11-05','2026-11-12','2026-11-16'];
  const current=session('current','2026-11-20');
  const observed=[
    session('four-a','2026-11-02'),
    session('seven','2026-11-09'),
    session('not-m3','2026-11-10'),
    session('match-day','2026-11-05'),
    session('four-b','2026-11-13'),
  ];
  const history={...rule,window:{kind:'days',value:30},minimumSessions:1};
  for(const [length,expected] of [[4,['four-b','four-a']],[7,['seven']],[null,['four-b','seven','four-a']]]){
    const selected={...history,matchCycle:{length}};
    assert.equal(validDistanceHistory(selected),true);
    assert.deepEqual(calculateDistanceHistory(selected,current,observed,dates).included.map(row=>row.activityId),expected);
  }
  assert.equal(validDistanceHistory({...history,matchCycle:{daysBefore:5,length:4}}),false);
  const missingPrevious={...history,matchCycle:{length:null}};
  assert.equal(calculateDistanceHistory(missingPrevious,current,[session('unknown','2026-10-29')],dates).included[0].matchCycle.length,null);
});

test('M−5 requires a cycle longer than five days and excludes the preceding match day',()=>{
  const history={...rule,minimumSessions:1,matchCycle:{daysBefore:5,length:7}};
  const dates=['2026-11-01','2026-11-05','2026-11-12'];
  const current=session('current','2026-11-20');
  const result=calculateDistanceHistory(history,current,[session('m5','2026-11-07'),session('m3','2026-11-09')],dates);
  assert.equal(validDistanceHistory(history),true);
  assert.deepEqual(result.included.map(item=>item.matchCycle),[{day:'M-5',length:7}]);
  for(const length of [4,5])assert.equal(validDistanceHistory({...history,matchCycle:{daysBefore:5,length}}),false);
  assert.equal(validDistanceHistory({...history,matchCycle:{daysBefore:null,length:7}}),false);
});
