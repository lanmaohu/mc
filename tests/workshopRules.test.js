import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_RULES as standard, FIELDS, checkRules, changedRules, chestTimes, workshopStages, rulesFor} from '../scripts/sky/workshopRules.js';

test('SKY-02 all fields have inclusive bounds, exact steps and no coercion', () => {
  assert.equal(Object.keys(FIELDS).length,6);
  for (const [key,{min,max,step}] of Object.entries(FIELDS)) {
    for(let n=min;n<=max;n+=step) {
      const input={...standard,[key]:n}, copy=checkRules(input);
      assert.deepEqual(copy,input);
      assert.notEqual(copy,input);
      assert.deepEqual(changedRules(standard,copy),n===standard[key]?{}:{[key]:n});
    }
    for(const bad of [NaN, Infinity, null, true, [], {}, String(min), min-step, min+step/2, max+step])
      assert.equal(checkRules({...standard,[key]:bad}),null);
    const missing={...standard}; delete missing[key];
    assert.equal(checkRules(missing),null);
  }
  for (const bad of [null, [], 'rules', Object.create(standard), {...standard,code:'evil'}, {...standard,['__proto__']:{}}, {...standard,constructor:0}])
    assert.equal(checkRules(bad),null);
});

test('SKY-02/04 isolated rules and three independent chest windows',()=>{
  const fast={...standard,bedMinute:5,firstChestSec:60,chestIntervalSec:60,towerDamage:16};
  assert.equal(Object.keys(changedRules(standard,fast)).length,4);
  assert.deepEqual(changedRules(fast,{...fast,towerDamage:12}),{towerDamage:12});
  assert.deepEqual(chestTimes(rulesFor({})),[100,280,460]);
  assert.deepEqual(chestTimes(rulesFor({workshop:{rules:fast}})),[60,120,180]);
  assert.deepEqual(chestTimes({...standard,bedMinute:5,firstChestSec:120}),[120,300,480]);
  assert.throws(()=>standard.bedMinute=5);
  assert.throws(()=>workshopStages(fast)[0][1]='x');
});

test('SKY-04 stable stage ordering even when the bed shares a timestamp',()=>{
  for(let bedMinute=5;bedMinute<=12;bedMinute++) {
    const stages=workshopStages({...standard,bedMinute}), bed=bedMinute*60000;
    assert.equal(stages.length,6);
    assert.deepEqual(stages.map(x=>x[0]),[180000,360000,bed-30000,bed,720000,840000].sort((a,b)=>a-b));
    assert.equal(stages.find(x=>x[2]==='warning')[0],bed-30000);
    assert.deepEqual(stages.filter(x=>x[0]===bed).map(x=>x[2]),['bed',...(bedMinute===6?['emerald']:bedMinute===12?['storm']:[])]);
  }
});
