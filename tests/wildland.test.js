import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix4, Raycaster, Texture, TextureLoader, Vector3 } from 'three';
import { DataStore } from '../scripts/dataStore.js';
import { lineItem } from '../scripts/buildLine.js';
import { DEFAULT_HOTBAR, assignHotbarItem, normalizeHotbar } from '../scripts/inventoryModel.js';
import { naturalBlockId } from '../scripts/server/combatTerrain.js';
import { createTerrainParams, VoxelTerrain } from '../scripts/voxelTerrain.js';
import { wildlandHint } from '../scripts/wildland.js';

const load = TextureLoader.prototype.load;
TextureLoader.prototype.load = () => new Texture();
const { WorldChunk } = await import('../scripts/worldChunk.js');
const { blocks, getBlockDrops, PLACEABLE_ITEMS } = await import('../scripts/blocks.js');
const { isSpawnFloorBlock } = await import('../scripts/spawnTerrain.js');
TextureLoader.prototype.load = load;

const size = { width: 32, height: 32 };
function generate(x, z, store = new DataStore(), params = createTerrainParams()) {
  const chunk = new WorldChunk(size, params, store);
  chunk.position.set(x, 0, z);
  chunk.generate();
  chunk.updateMatrixWorld(true);
  return chunk;
}

test('harvesting yields reusable materials and only a natural fruit-bearing block drops a peach', () => {
  assert.deepEqual(getBlockDrops(blocks.ripePeach.id), ['peachLeaves', 'apple']);
  assert.deepEqual(getBlockDrops(blocks.ripePeach.id, { natural: false }), ['peachLeaves']);
  assert.equal(PLACEABLE_ITEMS.ripePeach, undefined);
  assert.equal(isSpawnFloorBlock(blocks.ripePeach.id), false);
  assert.equal(isSpawnFloorBlock(blocks.peachLeaves.id), false);
  assert.equal(isSpawnFloorBlock(blocks.glowstone.id), true);
  assert.match(wildlandHint(blocks.ripePeach), /仙桃/);
  for (const key of ['peachLeaves', 'glowstone']) {
    assert.equal(PLACEABLE_ITEMS[key].blockId, blocks[key].id);
    assert.equal(lineItem(key), key);
    assert.equal(normalizeHotbar(assignHotbarItem(DEFAULT_HOTBAR, 3, key))[2], key);
    assert.deepEqual(getBlockDrops(blocks[key].id), [key]);
    assert.deepEqual(getBlockDrops(blocks[key].id, { natural: false }), [key]);
  }
});

test('surface discoveries agree with the server on both sides of the origin and at chunk boundaries', () => {
  for (const [x, y, z, id, label] of [
    [47, 12, 47, 46, '萤石'], [-64, 10, 26, 46, '萤石'],
    [-33, 4, -10, 4, '煤矿'], [-32, 10, -48, 5, '铁矿']
  ]) {
    const ox = Math.floor(x / 32) * 32, oz = Math.floor(z / 32) * 32;
    const chunk = generate(ox, oz);
    assert.equal(naturalBlockId(x, y, z), id);
    assert.equal(chunk.getBlock(x - ox, y, z - oz).id, id);
    assert.ok(wildlandHint(chunk.getBlock(x - ox, y + 1, z - oz)).includes(label));
    const ray = new Raycaster(new Vector3(x, y + 3, z), new Vector3(0, -1, 0));
    const hit = ray.intersectObject(chunk)[0];
    assert.equal(hit.object.name, naturalBlockId(x, y + 1, z));
    assert.equal(hit.distance, 1.5);
    chunk.disposeInstances();
  }
  assert.equal(naturalBlockId(34, 19, 34), blocks.ripePeach.id);
});

test('mining, building and reloading clear only affected hints and keep player changes', () => {
  const store = new DataStore();
  const chunk = generate(32, 32, store);
  const hint = (c, x) => wildlandHint(c.getBlock(x, 13, 15));
  for (const x of [15, 16, 17]) assert.match(hint(chunk, x), /萤石/);
  chunk.removeBlock(15, 12, 15);
  chunk.addBlock(16, 14, 15, blocks.peachLeaves.id);
  chunk.removeBlock(16, 14, 15);
  chunk.addBlock(2, 19, 2, blocks.glowstone.id);
  assert.equal(hint(chunk, 15), null);
  assert.equal(hint(chunk, 16), null);
  assert.match(hint(chunk, 17), /萤石/);
  chunk.disposeInstances();
  const reload = generate(32, 32, store);
  assert.equal(reload.getBlock(15, 12, 15).id, 0);
  assert.equal(reload.getBlock(2, 19, 2).id, blocks.glowstone.id);
  assert.equal(hint(reload, 15), null);
  assert.equal(hint(reload, 16), null);
  assert.match(hint(reload, 17), /萤石/);
  reload.removeBlock(17, 13, 15);
  assert.equal(hint(reload, 17), null);
  reload.disposeInstances();
});

test('shallow river plants do not change the sand bed or obstruct building on water', () => {
  const params = createTerrainParams();
  params.terrain.offset = params.terrain.waterOffset - 1;
  params.terrain.magnitude = 0;
  const chunk = generate(-32, 0, new DataStore(), params);
  const plants = chunk.getObjectByName('wildScenery');
  assert.ok(plants.count > 0);
  const m = new Matrix4();
  plants.getMatrixAt(0, m);
  const [x, , z] = new Vector3().setFromMatrixPosition(m).toArray().map(Math.round);
  for (let y = 0; y <= 3; y++) assert.equal(chunk.getBlock(x, y, z).id, blocks.sand.id);
  assert.equal(chunk.getBlock(x, 4, z).id, 0);
  chunk.addBlock(x, 5, z, blocks.stone.id);
  plants.getMatrixAt(0, m);
  assert.equal(m.determinant(), 0);
  chunk.disposeInstances();
});

test('a mined column at the lowest water setting reloads without a new surface or plants', () => {
  const params = createTerrainParams();
  Object.assign(params.terrain, { offset: 0, magnitude: 0, waterOffset: 0 });
  const store = new DataStore();
  store.set(0, 0, 0, 0, 0, 0);
  const chunk = generate(0, 0, store, params);
  assert.equal(chunk.getBlock(0, 0, 0).id, 0);
  assert.equal(chunk.getBlock(0, -1, 0).id, blocks.stone.id);
  chunk.disposeInstances();
});

test('different seeds preserve reproducible groves, shallow deposits and mineral cover', () => {
  const make = seed => new VoxelTerrain(size, { ...createTerrainParams(), seed }, { x: 32, y: 0, z: 32 })
    .generate().flat(2).map(c => c.id);
  const first = make(0);
  assert.ok(first.includes(blocks.glowstone.id) && first.includes(blocks.ripePeach.id));
  assert.deepEqual(make(0), first);
  assert.notDeepEqual(make(42), first);
});

test('the peach at spawn is discoverable through gaps in its canopy but a harvested trunk is not', () => {
  const store = new DataStore();
  const chunk = generate(32, 32, store);
  const key = 1 * size.width + 4;
  assert.deepEqual(chunk.natureSites.get(key), { type: 'peach', x: 33, y: 16.25, z: 36, top: 20 });
  assert.equal(chunk.getBlock(1, 23, 4).id, 0);
  chunk.removeBlock(1, 16, 4);
  assert.equal(chunk.natureSites.has(key), false);
  chunk.disposeInstances();
  const reload = generate(32, 32, store);
  assert.equal(reload.natureSites.has(key), false);
  reload.disposeInstances();
});

test('snow boughs do not add solids, yield to adjacent builds and remain gone on reload', () => {
  const store = new DataStore();
  const chunk = generate(-64, -32, store);
  const key = 19 * size.width + 27;
  assert.deepEqual(chunk.natureSites.get(key), { type:'pine', x:-45, y:8.25, z:-5, top:12 });
  for (let y=5; y<16; y++) {
    assert.equal(chunk.getBlock(19,y,27).id, naturalBlockId(-45,y,-5));
    assert.equal(chunk.getBlock(20,y,27).id, naturalBlockId(-44,y,-5));
  }
  chunk.addBlock(20,11,27,blocks.stone.id);
  assert.equal(chunk.natureSites.has(key),false);
  chunk.disposeInstances();
  const reload = generate(-64, -32, store);
  assert.equal(reload.getBlock(20,11,27).id,blocks.stone.id);
  assert.equal(reload.natureSites.has(key),false);
  reload.disposeInstances();
});

test('lily and mineral destinations disappear with their supports, even at negative coordinates', () => {
  for (const [x,z,y,type] of [[-14,-7,3,'pond'],[47,47,13,'vein']]) {
    const ox = Math.floor(x/32)*32, oz = Math.floor(z/32)*32;
    const chunk = generate(ox, oz);
    const key = (x-ox)*32 + z-oz;
    assert.equal(chunk.natureSites.get(key).type,type);
    chunk.removeBlock(x-ox,y,z-oz);
    assert.equal(chunk.natureSites.has(key), false);
    chunk.disposeInstances();
  }
});

test('natural lucky blocks yield one material, thunderwood can be mined and put back',t=>{
  for(const [i,key] of ['glowstone','iron','coal','peachLeaves'].entries()){
    const rng=t.mock.method(Math,'random',()=>(i+.5)/4);
    assert.deepEqual(getBlockDrops(blocks.lucky.id),[key]);
    rng.mock.restore();
  }
  assert.deepEqual(getBlockDrops(blocks.lucky.id,{natural:false}),[]);
  assert.match(wildlandHint(blocks.lucky),/随机/);
  assert.match(wildlandHint(blocks.thunderwood),/雷击木/);
  assert.equal(PLACEABLE_ITEMS.thunderwood.blockId,52);
  assert.equal(normalizeHotbar(assignHotbarItem(DEFAULT_HOTBAR,2,'thunderwood'))[1],'thunderwood');
  for(const natural of [true,false]) assert.deepEqual(getBlockDrops(52,{natural}),['thunderwood']);
});
test('meadow stems and petals share a fixed root and traveling phase, editing removes the flower',()=>{
  const chunk=generate(0,64);
  const plants=chunk.getObjectByName('wildScenery');
  const roots=plants.geometry.attributes.flowerRoot;
  assert.ok(chunk.meadowFlowers.size>5);
  const phases=new Set();
  for(let i=0;i<roots.count;i++) if(roots.getX(i)>0) phases.add(roots.getY(i));
  assert.ok(phases.size>4);
  const shader={vertexShader:'#include <begin_vertex>',uniforms:{}};
  plants.material.onBeforeCompile(shader);
  assert.ok(shader.uniforms.windTime);
  assert.match(shader.vertexShader,/flowerRoot/);
  const [key,f]=chunk.meadowFlowers.entries().next().value;
  chunk.removeBlock(Math.round(f.x),Math.floor(f.y-1),Math.round(f.z)-64);
  assert.ok(!chunk.meadowFlowers.has(key));
  chunk.disposeInstances();
});

test('sparse edits preserve the old save shape, including mined air, underground layers and chunk borders',()=>{
  const store=new DataStore();
  const original={
    '-32,32,0,-4,0':0, '-32,32,0,-3,0':0, '-32,32,31,31,31':6,
    '-32,32,7,0,29':0, '-32,32,4,8,2':46, '-32,32,04,8,2':5,
    '-32,32,4.5,8,2':1, '-32,32,4,8,2,3':1,
    '0,32,0,-3,0':3, '-32,0,0,-3,0':2
  };
  store.data=JSON.parse(JSON.stringify(original));
  store.set(-32,32,4,8,2,3);
  store.set(-32,32,4,8,2,46);
  assert.deepEqual(store.data,original);
  store.set(-32,32,3.5,8,2,46);
  assert.equal([...store.editsInChunk(-32,32)].length,5);
  const chunk=generate(-32,32,store);
  assert.equal(chunk.getBlock(0,-4,0).id,43);
  assert.equal(chunk.getBlock(0,-3,0).id,0);
  assert.equal(chunk.getBlock(31,31,31).id,6);
  assert.equal(chunk.getBlock(7,0,29).id,0);
  assert.equal(chunk.getBlock(4,8,2).id,46);
  chunk.disposeInstances();
  store.data={'0,32,0,0,0':7};
  assert.deepEqual([...store.editsInChunk(-32,32)],[]);
  assert.deepEqual([...store.editsInChunk(0,32)],[{x:0,y:0,z:0,id:7}]);
  store.clear();
  assert.deepEqual([...store.editsInChunk(0,32)],[]);
});

test('loading a dense edited area reads only its edits and matches direct lookups for every cell',()=>{
  const store=new DataStore();
  for(let i=0;i<2500;i++) {
    store.set(-32,-64,i%32,Math.floor(i/1024)-2,Math.floor(i/32)%32,i%3===0?0:3);
    store.set(-32,64,i%32,Math.floor(i/1024)-2,Math.floor(i/32)%32,5);
  }
  const chunk=new WorldChunk(size,createTerrainParams(),store);
  chunk.position.set(-32,0,-64);
  chunk.generateTerrainData();
  const base=chunk.data.map(plane=>plane.map(row=>row.map(cell=>cell.id)));
  store.contains=()=>assert.fail('loadPlayerChanges must not scan all possible edit keys');
  chunk.loadPlayerChanges();
  for(let x=0;x<size.width;x++) for(let z=0;z<size.width;z++) for(let y=-3;y<size.height;y++) {
    const id=store.get(-32,-64,x,y,z)??(y<0?3:base[x][y][z]);
    assert.equal(chunk.getBlock(x,y,z).id,id);
  }
});

test('placing a ceiling removes only tall meadow flowers that would protrude into the block',()=>{
  const store=new DataStore();
  const chunk=generate(0,64,store);
  const [key,tip]=[...chunk.meadowFlowers].find(([,p])=>p.y%1>.5);
  const x=Math.floor(key/32),z=key%32;
  const roof=Math.floor(tip.y)+1;
  assert.equal(chunk.getBlock(x,roof,z).id,0);
  const before=chunk.meadowFlowers.size;
  chunk.addBlock(x,roof,z,3);
  assert.equal(chunk.meadowFlowers.size,before-1);
  assert.ok(!chunk.meadowFlowers.has(key));
  chunk.disposeInstances();
  const restored=generate(0,64,store);
  assert.equal(restored.getBlock(x,roof,z).id,3);
  assert.ok(!restored.meadowFlowers.has(key));
  restored.disposeInstances();
});

test('batched terrain edits keep moved instances targetable and refresh their bounds once on demand',t=>{
  const chunk=generate(0,0);
  const place=x=>chunk.addBlock(x,27,1,blocks.thunderwood.id);
  const remove=x=>chunk.removeBlock(x,27,1);
  place(1);
  chunk.updateMatrixWorld(true);
  const mesh=chunk.children.find(m=>m.name===blocks.thunderwood.id);
  const bounds=t.mock.method(mesh,'computeBoundingSphere');
  const hits=x=>new Raycaster(new Vector3(x,30,1),new Vector3(0,-1,0),0,5).intersectObject(mesh);
  assert.ok(hits(1).length);
  assert.equal(bounds.mock.callCount(),1);
  mesh.instanceMatrix.updateRange.count=-1;
  for(const x of [2,3,4,30]) place(x);
  assert.equal(bounds.mock.callCount(),1);
  assert.deepEqual(mesh.instanceMatrix.updateRange,{offset:16,count:64});
  assert.ok(hits(30).length,'new block outside the original bounds is immediately targetable');
  assert.equal(bounds.mock.callCount(),2);
  mesh.instanceMatrix.updateRange.count=-1;
  remove(3);
  remove(1);
  assert.equal(mesh.count,3);
  assert.deepEqual(mesh.instanceMatrix.updateRange,{offset:0,count:48});
  assert.equal(chunk.getBlock(30,27,1).instanceId,2);
  assert.equal(chunk.getBlock(4,27,1).instanceId,0);
  assert.equal(hits(3).length,0);
  assert.equal(hits(1).length,0);
  assert.ok(hits(4).length && hits(30).length);
  assert.equal(bounds.mock.callCount(),3);
  mesh.instanceMatrix.updateRange.count=-1;
  remove(30);
  assert.equal(mesh.instanceMatrix.updateRange.count,-1,'removal of the last slot needs no upload');
  assert.equal(hits(30).length,0);
  chunk.disposeInstances();
});
