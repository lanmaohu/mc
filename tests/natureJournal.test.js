import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from 'three';
import { NatureJournal, scenicDistance } from '../scripts/natureJournal.js';
import { NatureEffects } from '../scripts/natureEffects.js';
import { selectTarget, followTarget } from '../scripts/returnTarget.js';
import { questPage } from '../scripts/questPrompts.js';

const origin = {x:0,y:12,z:0};
const pond = {type:'pond',x:3,y:12,z:0};
const peach = {type:'peach',x:10,y:12,z:0,top:17};
function worldWithSites() {
  const chunk = {loaded:true, size:{width:32}, natureSites:new Map([[96,pond],[320,peach]])};
  return {
    params:{seed:0}, children:[chunk], getChunk:()=>chunk,
    worldToChunkCoords:(x,y,z)=>({chunk:{x:0,z:0},block:{x,y,z}})
  };
}

test('discoveries require a live visit at the right height and persist per profile and world', t => {
  const saved = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>saved.get(key)??null, setItem:(key,value)=>saved.set(key,value)
  }});
  t.after(()=>{ if (previous) Object.defineProperty(globalThis,'localStorage',previous); else delete globalThis.localStorage; });
  const journal = new NatureJournal(), world = worldWithSites();
  assert.deepEqual(journal.scan(world,origin,'room-A',false),[]);
  assert.deepEqual(journal.scan(world,{...origin,y:6},'room-A',true),[]);
  assert.deepEqual(journal.scan(world,{...origin,x:-.01},'room-A',true),[]);
  assert.equal(scenicDistance({...origin,z:1},pond),4);
  assert.equal(scenicDistance(origin,pond),3);
  assert.deepEqual(journal.scan(world,origin,'room-A',true),['pond']);
  assert.deepEqual(journal.scan(world,origin,'room-A',true),[]);
  assert.deepEqual([...saved.values()],['["pond"]']);
  journal.reset();
  journal.scan(world,origin,'room-A',false);
  assert.ok(journal.seen.has('pond'));
  journal.scan(world,origin,'room-B',false);
  assert.equal(journal.seen.size,0);
  world.params.seed = 1;
  journal.scan(world,origin,'room-A',false);
  assert.equal(journal.seen.size,0);
});

test('a scenic route stays fixed and stops when its source is removed, without overriding quest priority', () => {
  const journal = new NatureJournal(), world = worldWithSites();
  journal.scan(world,origin,'A',false);
  const goal = selectTarget('nature',{nature:{...journal.nearest.get('pond'),id:'pond'}});
  const guide = () => followTarget(goal,{nature:journal.resolve(world,goal)},origin,0);
  assert.equal(guide().distance,3);
  const chunk = world.getChunk();
  chunk.natureSites.set(32,{...pond,x:1});
  journal.scan(world,origin,'A',false);
  assert.equal(journal.nearest.get('pond').x,1);
  assert.equal(guide().distance,3);
  chunk.loaded = false;
  assert.equal(guide().distance,3);
  chunk.natureSites.delete(96);
  chunk.loaded = true;
  assert.equal(guide(),null);
  assert.equal(questPage({},'nature'),'nature');
  assert.equal(questPage({active:true,joined:true},'nature'),'siege');
});

test('petals and fireflies have bounded draw counts and respond to time and leaving the area', () => {
  const fx = new NatureEffects(new Scene());
  const sites = Array(30).fill([peach,pond]).flat();
  fx.update(.1,.23,sites);
  assert.equal(fx.petals.count,64);
  assert.equal(fx.flies.visible,false);
  const before = fx.petals.instanceMatrix.array.slice();
  fx.update(.1,.72,sites);
  assert.notDeepEqual(fx.petals.instanceMatrix.array,before);
  assert.equal(fx.flies.visible,true);
  assert.equal(fx.flies.geometry.drawRange.count,64);
  fx.update(.1,.72,[]);
  assert.equal(fx.flies.visible,false);
  assert.equal(fx.petals.visible,false);
});

test('remote visits are restored before spawn, genuine new visits are saved once and scoped to their owner',t=>{
  const saved=new Map();
  let writes=0;
  const before=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>saved.get(key)??null, setItem:(key,value)=>{writes++;saved.set(key,value);}
  }});
  t.after(()=>{ if(before) Object.defineProperty(globalThis,'localStorage',before);else delete globalThis.localStorage; });
  const world=worldWithSites(), journal=new NatureJournal();
  world.getChunk().natureSites.set(32,{...peach,x:1});
  const remote=['pond','pine','__proto__',null];
  assert.deepEqual(journal.scan(world,origin,'account-A',true,remote),['peach']);
  assert.deepEqual(journal.missing(remote),['peach']);
  assert.deepEqual(journal.scan(world,origin,'account-A',true,remote),[]);
  assert.equal(writes,1);
  assert.deepEqual(JSON.parse(saved.get(journal.key)),['pond','pine','peach']);
  assert.deepEqual(journal.scan(world,origin,'account-B',true,['peach']),['pond']);
  assert.ok(!journal.seen.has('pine'));
  assert.equal(writes,2);
});

test('a nearby reachable site wins over one far overhead, and a streaming target stays unconfirmed',()=>{
  const world=worldWithSites(),journal=new NatureJournal();
  world.getChunk().natureSites.set(0,{...pond,x:0,y:22});
  journal.scan(world,origin,'room',false);
  assert.equal(journal.nearest.get('pond'),pond);
  const target=selectTarget('nature',{nature:{...pond,id:'pond'}});
  assert.equal(journal.resolve(world,target).loaded,true);
  world.getChunk().loaded=false;
  assert.equal(journal.resolve(world,target).loaded,false);
  assert.deepEqual(journal.scan(world,origin,'room',true),[]);
  world.getChunk().loaded=true;
  world.getChunk().natureSites.delete(96);
  assert.equal(journal.resolve(world,target),null);
});
