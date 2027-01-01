import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrops,saveSoloDrop } from '../scripts/worldWorkshop/drops.js';
import { WorldRules } from '../scripts/worldWorkshop/runtime.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const ore = {kind:'mine',target:'ironOre',source:'natural',x:0,y:10,z:1};
const reward = {item:'iron',amount:1,chance:50};
const snapshot = {health:80,maxHealth:100,night:false};

test('third real ore rolls once, hit and miss both reset, no rewards for replay or a fake source',()=>{
  let attempts = 0;
  const drops = createDrops({runId:'a',limits:{},random:()=>[.5,.49][attempts++]});
  const rules = new WorldRules({apply:drops.roll});
  assert.ok(rules.start(parseLocal('每挖 3 块天然铁矿，有 50% 概率额外掉落 1 个铁矿。').cards,snapshot));
  for(let id=1;id<=6;id++) {
    rules.event({...ore,id},snapshot);
    rules.event({...ore,id},snapshot);
    assert.equal(rules.state().progress[0].count,id%3);
    assert.equal(attempts,Math.floor(id/3));
    assert.equal(drops.list().length,id===6?1:0);
  }
  assert.equal(drops.roll(reward,{...ore,source:'workshop'}).ok,false);
  assert.equal(drops.roll({...reward,item:'diamond'},ore).ok,false);
});

test('author only, distance checked, failed commit retried once, 30s expiry',()=>{
  let time=0,credits=0;
  const make = runId => createDrops({runId,limits:{},now:()=>time,random:()=>0});
  const a=make('a'), b=make('b');
  for (const d of [a,a,b]) d.roll(reward,ore);
  const [one,two] = a.list();
  const collect = d=>{ credits+=d.amount; return {ok:true}; };
  assert.equal(b.pickup(one.id,ore,collect).ok,false);
  assert.equal(a.pickup(one.id,{...ore,x:3},collect).ok,false);
  a.pickup(one.id,ore,()=>({ok:false}));
  assert.equal(a.list().length,2);
  a.pickup(one.id,ore,collect);
  a.pickup(one.id,ore,collect);
  time=30000;
  a.pickup(two.id,ore,collect);
  assert.equal(credits,1);
  assert.deepEqual(a.list(),[]);
});

test('rolling caps span works and reconnect; over-budget stack is not split',()=>{
  for (const [amount,n] of [[1,12],[3,8]]) {
    let time=0;
    const limits={};
    const roll = ()=>createDrops({limits,runId:String(time),now:()=>time,random:()=>0}).roll({...reward,amount},ore);
    for(let i=0;i<n;i++) assert.ok(roll().ok);
    time=59999;
    assert.equal(roll().ok,false);
    time++;
    assert.ok(roll().ok);
  }
});

test('solo shows inventory change only after world and profile commit together',()=>{
  const player={inventory:{iron:2},addResource(k,n){this.inventory[k]+=n;}};
  const mp={offlineProfile:()=>({payload:{inventory:{...player.inventory}}}),saveLocalCastleWorld:()=>false};
  assert.equal(saveSoloDrop(mp,player,reward).ok,false);
  assert.equal(player.inventory.iron,2);
  mp.saveLocalCastleWorld=(_,profile)=>profile.payload.inventory.iron===3;
  assert.equal(saveSoloDrop(mp,player,reward).ok,true);
  assert.equal(player.inventory.iron,3);
});
