import assert from "node:assert/strict";
import test from "node:test";
import { assessment, inputError, validLevel } from "../athlete-fitness-model.js";

const active = {usual:10,group:8,individual:2,recent:1440,recentMax:1800,old:1440,oldMax:1800,seasons:1};
const veteran = {...active,group:7,recent:360,old:1080,seasons:4};

test("training, match minutes, experience and purpose match the reference examples",()=>{
  assert.equal(assessment(active).level,75.3);
  assert.equal(assessment(veteran).level,71.2);
  assert.ok(assessment({...veteran,recent:1440}).level > assessment(active).level);
  assert.ok(assessment(active,"press").level > assessment(active,"control").level);
  assert.equal(assessment({...active,individual:6}).level,assessment(active).level);
});
test("missing inputs, no schedule, zero and an incomplete range are distinct",()=>{
  assert.equal(assessment({}).level,undefined);
  const {old,seasons,...partial}=active;
  assert.equal(assessment(partial).level,null);
  assert.ok(assessment(partial).low < assessment(partial).high);
  assert.equal(assessment({...partial,oldMax:0,seasons}).level,75.3);
  assert.equal(assessment({...active,group:0,individual:0,recent:0}).level,undefined);
  assert.ok(assessment({...active,recent:0}).level>0);
  assert.equal(assessment({...active,recent:0,recentMax:0}).level,undefined);
  assert.match(assessment({recentMax:0}).reason,/manual rating/);
  assert.equal(assessment({...active,individual:null}).level,undefined);
});
test("only known fields and consistent numbers are accepted",()=>{
  for(const d of [{recent:200,recentMax:100},{seasons:4.1},{usual:0},{individual:20,group:150},{total:1,week:20},
    {positionYears:-1},{foot:"other"},{userId:1},{group:1,total:1},{individual:null},{total:NaN},{total:1.234}]) assert.ok(inputError(d));
  assert.equal(inputError({...active,week:10,maximum:12,league:"First",foot:"Right"}),"");
  assert.deepEqual([0,83.6,100,101,83.61,null,""].map(validLevel),[true,true,true,false,false,false,false]);
});

test("97-minute schedule keeps incomplete values separate from a confirmed score",()=>{
  const base={usual:8,total:6.5,recent:630,recentMax:970,recentGames:10,recentLength:97};
  assert.equal(inputError(base),"");
  for (const change of [{recentMax:900},{recentLength:0},{recentGames:1.5},{recentGames:null}]) {
    assert.ok(inputError({...base,...change}));
  }
  const {low,high,level}=assessment(base);
  assert.deepEqual([low,high,level],[50.6,83,null]);
  assert.equal(assessment({...base,old:300,oldMax:450,seasons:1}).level,62.4);
  assert.equal(inputError({oldGames:0,oldLength:97,oldMax:0}),"");
});
