import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../state.js';
import { referenceAction, referenceState } from '../dashboard-references.js';

const payload = (id, revision=1) => ({
  table:{id,revision,archived:false},columns:[],rows:[],valueKinds:[],cells:[],fixedThresholds:{},
});
const user = (id='person',type='club',scopeId='a-club') => ({id,activeWorkspace:{type,scopeId}});
const table = (id,revision=1) => ({id,revision,archived:false,published_version_id:id+'-v1'});
const respond = data => new Response(JSON.stringify(data),{status:200});
test('repeat switches reuse a revision-scoped snapshot and keep unsaved draft separate', async t => {
  const oldFetch=globalThis.fetch, oldUser=state.currentUser, oldState=state.trainingLoad.references;
  t.after(()=>{globalThis.fetch=oldFetch;state.currentUser=oldUser;state.trainingLoad.references=oldState;});
  const requests=[];
  globalThis.fetch=async url=>{
    const id=url.split('/').at(-1);
    requests.push(id);
    return respond(payload(id,id==='a'&&requests.length>2?2:1));
  };
  state.currentUser=user();
  const s=referenceState();
  s.tables=[table('a'),table('b')];
  await referenceAction('open','a');
  s.draft.fixedThresholds.extra={};
  await referenceAction('open','b');
  await referenceAction('open','a');
  assert.deepEqual(requests,['a','b']);
  assert.deepEqual(s.draft.fixedThresholds,{});
  s.tables[0]=table('a',2);
  await referenceAction('open','a');
  assert.deepEqual(requests,['a','b','a']);
  assert.equal(s.detail.table.revision,2);
  state.currentUser=user('person','team','a-team');
  const next=referenceState();
  assert.equal(next.detail,null);
  next.tables=[table('a',2)];
  await referenceAction('open','a');
  assert.deepEqual(requests,['a','b','a','a']);
});

test('the newest selection wins even if a superseded fetch resolves late or a workspace changes', async t => {
  const oldFetch=globalThis.fetch, oldUser=state.currentUser,oldState=state.trainingLoad.references;
  t.after(()=>{globalThis.fetch=oldFetch;state.currentUser=oldUser;state.trainingLoad.references=oldState;});
  const deferred=[];
  globalThis.fetch=(url,{signal})=>new Promise(resolve=>deferred.push({signal,resolve}));
  state.currentUser=user();
  const s=referenceState();
  s.tables=[table('a'),table('b')];
  const first=referenceAction('open','a');
  assert.equal(s.tableRequest.id,'a');
  const second=referenceAction('open','b');
  assert.equal(deferred[0].signal.aborted,true);
  deferred[1].resolve(respond(payload('b')));
  await second;
  deferred[0].resolve(respond(payload('a')));
  await first;
  assert.equal(s.detail.table.id,'b');
  const old=referenceAction('open','a');
  state.currentUser=user('new-person');
  assert.equal(referenceState().detail,null);
  assert.equal(deferred[2].signal.aborted,true);
  deferred[2].resolve(respond(payload('a')));
  await old;
  assert.equal(referenceState().detail,null);
});
