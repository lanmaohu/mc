import test from 'node:test';
import assert from 'node:assert/strict';
import { naturalWonders, naturalBlockId } from '../scripts/server/combatTerrain.js';
import { createTerrainParams, VoxelTerrain } from '../scripts/voxelTerrain.js';
import { preserveChunks } from '../scripts/wonders/terrain.js';
import { available, book, collect, intact } from '../scripts/wonders/rules.js';
import { WeatherSchedule } from '../scripts/weatherSchedule.js';
import { RoomBlocks } from '../scripts/server/roomBlocks.js';
import { QuestWorld } from '../scripts/questWorld.js';

const at=(x,z)=>naturalWonders(x,z);
function build(x,z,blocked) {
  const terrain=new VoxelTerrain({width:32,height:32},{...createTerrainParams(),wildPreserve:blocked},
    {x:32*Math.floor(x/32),y:0,z:32*Math.floor(z/32)});
  terrain.generate();
  return terrain;
}
const pos=[[-48,-12],[-16,80],[19,78],[27,-14],[-29,-22],[56,44],[-18,13]];
test('eight wild discoveries have identical origins, supports and walkable spaces on both peers',()=>{
  const found=new Set();
  for(const [x,z] of pos) {
    const t=build(x,z);
    assert.deepEqual(t.wonders,at(x,z));
    for(const site of t.wonders) {
      if(book[site.kind] && intact(site,naturalBlockId)) found.add(site.kind);
    }
    for(let y=0;y<32;y++) assert.equal(t.getBlock(x-t.position.x,y,z-t.position.z).id,naturalBlockId(x,y,z));
  }
  assert.ok(Object.keys(book).slice(0,8).every(k=>found.has(k)));
});
test('walk from the plunge pool through the falls and reach hidden peaches, dig from fragments to amethyst',()=>{
  for(let z=-12;z>=-18;z--) for(const y of [11,12]) assert.equal(naturalBlockId(-48,y,z),0);
  assert.equal(naturalBlockId(-46,11,-17),45);
  assert.equal(naturalBlockId(-16,5,80),47);
  assert.equal(naturalBlockId(-16,7,80),0);
  assert.equal(at(-16,80).find(s=>s.kind==='shard').y,11);
});
test('legacy shafts and builds lock the old footprint once across reload, combat cache and copied maps',()=>{
  const changes=new RoomBlocks([['a',{x:-48,y:14,z:-12}]]);
  changes.wildPreserve=preserveChunks(null,changes);
  assert.deepEqual(changes.wildPreserve,['-64,-32']);
  assert.deepEqual(preserveChunks(null,{'-64,-32,16,14,20':0},true),changes.wildPreserve);
  const after=new RoomBlocks(changes);
  after.set('b',{x:-16,z:80,y:9});
  assert.deepEqual(preserveChunks(after.wildPreserve,after),changes.wildPreserve);
  const t=build(-48,-12,after.wildPreserve);
  assert.ok(!t.wonders.some(p=>p.kind==='falls'));
  assert.equal(naturalBlockId(-48,17,-14),3);
  assert.equal(naturalBlockId(-48,17,-14,after.wildPreserve),t.getBlock(16,17,18).id);
  assert.notEqual(t.getBlock(16,17,18).id,3);
  assert.equal(naturalBlockId(-16,5,80,after.wildPreserve),47);
});
test('storm clearing can create a timed rainbow and meteors land only on the right night',()=>{
  for(const r of [.1,.9]) {
    const w=new WeatherSchedule({random:()=>r});
    for(let j=0;j<106;j++) w.advance(1000,()=>null);
    assert.equal(w.rainbowMs>0,r<.64);
    w.advance(40000,()=>null);
    assert.equal(w.rainbowMs,0);
  }
  for(const dayCount of [1,2,3]) for(const timeOfDay of [.35,.8])
    assert.equal(available({kind:'meteor'},{timeOfDay,dayCount}),dayCount%2===1 && timeOfDay>=.6);
});
test('proximity, intact support, persistence, failure and replay checked before issuing a personal relic',()=>{
  let saved, ok=false;
  const q=new QuestWorld({clock:{dayCount:1,timeOfDay:.3},persist:next=>ok && (saved=next),read:naturalBlockId});
  q.sites=at;
  const p={x:27,y:13.25,z:-14,alive:true},msg={kind:'fox',x:27,z:-14};
  q.actors=new Map([['A',p]]);
  assert.equal(collect(q,'A',msg),'save_failed');
  assert.equal(q.record('A').finds,undefined);
  ok=true;
  assert.equal(collect(q,'A',{...msg,x:32}),'not_ready');
  assert.equal(collect(q,'A',{...msg,kind:'beetle'}),'not_ready');
  q.read=()=>0;
  assert.equal(collect(q,'A',msg),'not_ready');
  q.read=naturalBlockId;
  assert.equal(collect(q,'A',msg),'');
  const revision=q.revision;
  assert.equal(collect(q,'A',msg),'');
  assert.equal(q.revision,revision);
  assert.equal(new QuestWorld({clock:{},data:saved}).record('A').finds.fox,'狐狸宝匣');
});
