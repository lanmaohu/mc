import assert from 'node:assert/strict';
import test from 'node:test';
import { DataStore } from '../scripts/dataStore.js';
import { readOfflineWorld, saveOfflineWorld } from '../scripts/offlineWorld.js';

function storage(t,initial) {
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const stub={
    json:JSON.stringify(initial), reads:0, fail:false,
    getItem(){this.reads++;return this.json},
    setItem(key,value){if(this.fail) throw new Error('quota');this.json=value}
  };
  Object.defineProperty(globalThis,'localStorage',{value:stub,configurable:true});
  t.after(()=>{
    if(original) Object.defineProperty(globalThis,'localStorage',original);
    else delete globalThis.localStorage;
  });
  return stub;
}

function scene() {
  const dataStore=new DataStore();
  dataStore.set(-32,0,31,5,1,52);
  return {
    dataStore, params:{seed:0}, chunkSize:{width:32}, strikes:new Set(['-1,5,1','-2,5,1']),
    worldToChunkCoords(x,y,z){
      const u=Math.floor(x/32),v=Math.floor(z/32);
      return {chunk:{x:u,z:v},block:{x:x-u*32,y,z:z-v*32}};
    }
  };
}

test('one fallback read preserves all unloaded subsystems and only persists staged edits on success',t=>{
  const retained={
    largeCastle:{generated:true}, arena:{round:4}, beds:[{owner:'A'}],
    monsterBlocks:[{x:1}], notice:{text:'旧留言'}, quests:{records:[['A',{finds:{turtle:'玄龟甲片'}}]]}
  };
  const previous={data:{'-32,0,31,5,1':52},...retained};
  const store=storage(t,previous),world=scene();
  const edits=[{x:-1,y:5,z:1,id:0},{x:-33,y:-2,z:32,blockId:3},{x:-33,y:-2,z:32,id:0}];
  store.fail=true;
  assert.equal(saveOfflineWorld(world,null,edits),false);
  assert.equal(store.reads,1);
  assert.deepEqual(JSON.parse(store.json),previous);
  assert.deepEqual(world.dataStore.data,previous.data);
  assert.ok(world.strikes.has('-1,5,1'));
  store.fail=false;
  assert.equal(saveOfflineWorld(world,null,edits),true);
  assert.equal(store.reads,2);
  const saved=readOfflineWorld();
  for(const key of Object.keys(retained)) assert.deepEqual(saved[key],retained[key]);
  assert.deepEqual(saved.data,{'-32,0,31,5,1':0,'-64,32,31,-2,0':0});
  assert.deepEqual(saved.strikes,['-2,5,1']);
  assert.deepEqual(world.dataStore.data,previous.data);
  assert.equal([...world.dataStore.editsInChunk(-32,0)][0].id,52);
});

test('an already-read snapshot or fully initialized world needs no extra storage reads',t=>{
  const previous={data:{},notice:{text:'上次保存'}};
  const store=storage(t,previous),world=scene();
  assert.equal(saveOfflineWorld(world,null,[],previous),true);
  assert.equal(store.reads,0);
  assert.deepEqual(JSON.parse(store.json).notice,previous.notice);
  Object.assign(world,{offlineLargeCastle:null,offlineArena:null,offlineBeds:[],offlineMonsterBlocks:[],
    offlineQuests:{records:[]},offlineNotice:{text:'当前留言'}});
  assert.equal(saveOfflineWorld(world,null),true);
  assert.equal(store.reads,0);
  assert.deepEqual(JSON.parse(store.json).notice,world.offlineNotice);
});

test('a full device preserves the entire solo save, staged edits, and other characters', t=>{
  const previous={data:{},profiles:{A:{inventory:{stone:5}},B:{inventory:{stone:2}}}};
  const store=storage(t,previous), world=scene();
  world.offlineProfiles=previous.profiles;
  const edits=[{x:1,y:6,z:3,blockId:3}];
  const profile={key:'A',payload:{inventory:{stone:4}}};
  store.fail=true;
  assert.equal(saveOfflineWorld(world,null,edits,undefined,profile),false);
  assert.deepEqual(readOfflineWorld(),previous);
  assert.equal(world.offlineProfiles.A.inventory.stone,5);
  store.fail=false;
  assert.equal(saveOfflineWorld(world,null,edits,undefined,profile),true);
  assert.equal(readOfflineWorld().data['0,0,1,6,3'],3);
  assert.equal(readOfflineWorld().profiles.A.inventory.stone,4);
  assert.equal(readOfflineWorld().profiles.B.inventory.stone,2);
  saveOfflineWorld(world,null);
  assert.equal(readOfflineWorld().profiles.A.inventory.stone,4);
});
