import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, until } from './authenticatedRoom.js';
import { INVENTORY_KEYS } from '../scripts/inventoryModel.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';
import { v2Examples } from '../scripts/worldWorkshop/draft.js';
import { naturalBlockId } from '../scripts/server/combatTerrain.js';

const caps = {arcadeV1:false,arcadeV2:false,arcadeP4:false,worldRulesV2:true,combatSupported:true};
const type = 'world_workshop';
const last = (p,action) => p.messages.findLast(m=>m.type===type && m.action===action);
const cards = n => parseLocal(v2Examples[n].text).cards;
const update = (p,pos,slot) => p.send({type:'player_update',isActive:true,isDead:false,...pos,
  combatVersion:p.init.combat.version,slot,heldItemKey:slot===3?'stone':null});
const batch = (sequence,edits,key='a') => ({type:'block_changes',writerId:key.repeat(32),sequence,edits});
const ack = (p,n) => until(()=>p.latest('block_changes_ack')?.sequence===n,'saved '+n);
const progress = p => last(p,'runtime')?.state.progress[0].count;
async function join(login,name) {
  const account = await login(name);
  return account.connect(await account.enter(),caps);
}

test('MW2-04 | three original iron cells produce one private drop, save, replay and stale inventory merge',async t=>{
  let rolls=0;
  const {login,world}=await fixture(t,{worldModes:'{"default":"freeplay"}',worldRuleRandom:()=>{rolls++;return .2;}});
  const a=await join(login,'dig_author'), b=await join(login,'dig_guest');
  const pos={x:160,y:4,z:161};
  update(a,pos,0); update(b,pos,0);
  a.send({type,action:'start',name:'矿脉寻宝',requestId:'mine',cards:cards(1)});
  const proposal=await until(()=>last(b,'room')?.proposal,'invite');
  b.send({type,action:'vote',proposalId:proposal.proposalId,requestId:'vote',agree:true});
  const {runId}=await until(()=>last(a,'room')?.ownRun,'run');
  const ore = [[160,2,160],[160,3,160],[160,2,161],[160,3,161]].map(([x,y,z])=>{
    assert.equal(naturalBlockId(x,y,z),5);
    return {x,y,z,blockId:0,workshop:{runId,action:'pickaxe'}};
  });
  const first=batch(1,ore.slice(0,2));
  a.send(first); a.send(first);
  await ack(a,1);
  await until(()=>progress(a)===2,'two ores');
  assert.equal(rolls,0);
  a.send(batch(2,[{...ore[0],blockId:5,workshop:undefined},ore[0],{...ore[3],workshop:undefined}]));
  await ack(a,2);
  assert.equal(progress(a),2);
  a.send(batch(3,[ore[2]]));
  await ack(a,3);
  const [drop]=await until(()=>last(a,'runtime')?.drops?.length && last(a,'runtime').drops,'private drop');
  assert.equal(progress(a),0);
  assert.equal(rolls,1);
  assert.equal(drop.amount,1);
  assert.equal(last(b,'runtime')?.drops,undefined);
  const inventory=Object.fromEntries(INVENTORY_KEYS.map(k=>[k,k==='iron'?8:0]));
  const request=p=>({type,action:'pickup',requestId:'pickup',runId,dropId:drop.id,inventory,salvageLedger:{},
    saveSession:p.init.saveSession,name:p.game.owner,saveSequence:1,position:pos});
  b.send(request(b));
  assert.equal((await until(()=>last(b,'pickup'),'guest cannot claim')).ok,false);
  a.send(request(a)); a.send(request(a));
  await until(()=>last(a,'pickup')?.duplicate,'retry');
  assert.equal(last(a,'pickup').salvageLedger.iron,1);
  assert.equal(world().profiles[a.game.owner].inventory.iron,9);
  a.save(2,10,{salvageLedger:{}});
  await until(()=>world().profiles[a.game.owner].inventory.iron===11,'concurrent mining preserved');
  b.send({type,action:'stop',runId,requestId:'stop'});
  await until(()=>last(a,'room')?.shared===null,'stop');
  assert.equal(world().profiles[a.game.owner].inventory.iron,11);
});

test('MW2-05 | two builders compete, net-zero or unpaid edits are ignored; ten confirmed cells trigger high jump',async t=>{
  const {login}=await fixture(t,{worldModes:'{"default":"survival"}'});
  const a=await join(login,'build_one'), b=await join(login,'build_two');
  const pos={x:162,y:26,z:161};
  for (const p of [a,b]) {
    update(p,pos,3);
    p.send({type,action:'start',name:'筑城能手',requestId:'build',cards:cards(2)});
    await until(()=>last(p,'room')?.ownRun,'run');
  }
  const place = (p,i) => ({x:160+i%5,y:25,z:160+Math.floor(i/5),blockId:3,
    workshop:{runId:last(p,'room').ownRun.runId,action:'place',stock:20-i,remaining:19-i}});
  a.send(batch(1,[place(a,0)]));
  await ack(a,1);
  await until(()=>progress(a)===1,'one stone');
  const unpaid = place(b,10);
  delete unpaid.workshop.stock;
  b.send(batch(1,[place(b,0),unpaid,{...place(b,0),y:0}],'b'));
  await ack(b,1);
  assert.equal(progress(b),0);
  a.send(batch(2,[{...place(a,0),blockId:0,workshop:undefined},place(a,0)]));
  await ack(a,2);
  assert.equal(progress(a),1);
  const edits=Array.from({length:9},(_,i)=>place(a,i+1));
  a.send(batch(3,edits)); a.send(batch(3,edits));
  await ack(a,3);
  const effect=await until(()=>last(a,'runtime').state.effects[0],'jump');
  assert.deepEqual(effect,{effect:'jump',percent:30,remaining:8});
  assert.equal(progress(a),0);
  assert.equal(progress(b),0);
});
