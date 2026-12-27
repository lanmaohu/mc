import assert from 'node:assert/strict';
import test from 'node:test';
import {Scene,Vector3} from 'three';
import {naturalBlockId,naturalWonders} from '../scripts/server/combatTerrain.js';
import {VoxelTerrain,createTerrainParams} from '../scripts/voxelTerrain.js';
import {preserveLayout} from '../scripts/wonders/terrain.js';
import {arcLight,falls,landscape} from '../scripts/wonders/landscape.js';
import {WonderField} from '../scripts/wonders/field.js';
import {drawScene} from '../scripts/wonders/models.js';

function frame(kind,x,z,time=1,phase=.72) {
  const p=naturalWonders(x,z).find(p=>p.kind===kind);
  const cubes=[],lights=[],gems=[];
  const read=(i,j,k)=>naturalBlockId(x+i,p.y+j,z+k);
  landscape(p,time,{timeOfDay:phase},{read,box:(...v)=>cubes.push(v),
    glow:(...v)=>lights.push(v),facet:(...v)=>gems.push(v)});
  return {cubes,lights,gems};
}
test('water columns vary in width and time, spray and rising mist move independently',()=>{
  const take=t=>{
    const water=[],fog=[];
    falls((...v)=>water.push(v),t,(...v)=>fog.push(v));
    return {water,fog};
  };
  const {water,fog}=take(0);
  assert.ok(new Set(water.filter(v=>v[4]===1.65).map(v=>v[3])).size>5);
  assert.equal(water.filter(v=>v[3]===.115).length,44);
  assert.equal(fog.length,7);
  assert.notDeepEqual(take(.5).fog,fog);
  assert.notDeepEqual(take(.5).water,water);
});
test('rainbow rises, drifts with sun and easing weather, fades and leaves its cache fixed',()=>{
  const lights=[38000,37000,18000,2000,0].map(ms=>arcLight(.25,ms));
  const a=lights.map(v=>v.alpha);
  assert.ok(a[0]===0&&a[1]>0&&a[2]>a[1]&&a[2]>a[3]&&a[3]>0&&a[4]===0);
  assert.notEqual(lights[0].yaw,lights[4].yaw);
  assert.notEqual(arcLight(.45,18000).yaw,lights[2].yaw);
  const draw=phase=>{
    const out=[];
    drawScene((...v)=>out.push(v),{kind:'bow',prize:true},1,{timeOfDay:phase},false,{sky:{rainbowRemaining:20000}});
    return out;
  };
  assert.notDeepEqual(draw(.15)[171],draw(.4)[171]);
  assert.deepEqual(draw(.15).slice(-5),draw(.4).slice(-5));
});
test('mushroom light pools are ground aligned, multicolored and only appear at night',()=>{
  const {lights,cubes}=frame('cap',-16,-80);
  assert.ok(new Set(lights.filter(l=>l[6]).map(l=>l[4])).size>1);
  assert.equal(frame('cap',-16,-80,1,.25).lights.length,0);
  assert.notDeepEqual(frame('cap',-16,-80,3).cubes,cubes);
});
test('the elder tree leaves the stair entrance open, opposite branches have hanging vines and roots',()=>{
  const {cubes}=frame('elder',111,-15);
  for(const s of [-1,1]) {
    const side=cubes.filter(([x])=>(x-1)*s>3);
    assert.ok(side.some(c=>c[1]<-10));
    assert.ok(side.some(c=>c[1]>-4&&c[3]>1));
    assert.ok(side.some(c=>c[1]<-4&&c[3]<.1));
  }
  assert.ok(!cubes.some(([x,y,z,w,h])=>Math.abs(x-1)<1+w/2&&y-h/2<-8.4&&z>1));
});
test('geode has different height faceted floor and ceiling spikes and pulsing halos',()=>{
  const {gems,lights}=frame('geode',-16,80);
  assert.ok(gems.length>12 && new Set(gems.map(v=>v[4])).size>5);
  assert.ok(gems.some(v=>v[1]>2) && gems.some(v=>v[1]<1));
  assert.notDeepEqual(frame('geode',-16,80,2).lights,lights);
});
function compare(x,z,blocked) {
  const t=new VoxelTerrain({width:32,height:32},{...createTerrainParams(),wildPreserve:blocked},
    {x:x-16,y:0,z:z-16});
  t.generate();
  assert.deepEqual(t.wonders,naturalWonders(x,z,blocked));
  const cells=[];
  for(let i=-8;i<=8;i++) for(let j=-8;j<=8;j++) for(let y=1;y<=30;y++) {
    const id=t.getBlock(i+16,y,j+16).id;
    assert.equal(id,naturalBlockId(x+i,y,z+j,blocked));
    cells.push(id);
  }
  return cells;
}
test('three island footprints agree on client and server, rubble drifts and vines hang under rim',()=>{
  const areas=new Set();
  for(const [x,z] of [[-272,-144],[-240,-272],[-80,-144]]) {
    compare(x,z);
    let area=0;
    for(let i=-8;i<=8;i++) for(let j=-8;j<=8;j++) if(naturalBlockId(x+i,25,z+j)===1) area++;
    areas.add(area);
    const {cubes}=frame('isle',x,z);
    assert.ok(cubes.some(v=>v[6]===0x76778a));
    assert.ok(cubes.some(v=>v[6]===0x54853d));
    assert.notDeepEqual(frame('isle',x,z,3).cubes,cubes);
  }
  assert.equal(areas.size,3);
});
test('separate, tipped and broken ribs, half buried chips are visible before reaching the cache',()=>{
  const variants=new Set();
  for(const [x,z] of [[-272,-208],[-48,144],[80,144]]) {
    const cells=compare(x,z);
    const p=naturalWonders(x,z).find(p=>p.kind==='fossil');
    variants.add(p.pose);
    assert.ok(cells.filter(id=>id===49).length<160);
    const chunk={loaded:true,wonders:[p],position:{x:0,z:0},getBlock:(...v)=>({id:naturalBlockId(...v)})};
    const panel={scene:new Scene(),dayNight:{dayCount:1,timeOfDay:.22},mpClient:{},state:{},
      world:{children:[chunk],getBlock:chunk.getBlock},player:{position:new Vector3(x,p.y+6,z)}};
    const field=new WonderField(panel);
    field.update(1,false,{});
    assert.ok(field.land.count>10);
    assert.equal(field.solid.count,0);
    assert.ok(!field.visible.has('fossil'));
    field.reset();
    assert.ok(field.batches.every(m=>!m.count));
  }
  assert.equal(variants.size,3);
});
test('existing offline and cloud edits keep the exact original landmark layout across reloads and cache switches',()=>{
  const old={wildPreserve:[]};
  const keep=preserveLayout(old,{'64,96,15,18,14':3},true);
  assert.deepEqual(keep,['v1:64,96']);
  assert.deepEqual(preserveLayout(old,new Map([[1,{x:79,z:110}]])),keep);
  assert.deepEqual(preserveLayout({wildPreserve:keep,wildVersion:2},{'0,0,1,1,1':3},true),keep);
  const original=compare(80,112,keep).filter(id=>id===49).length;
  assert.ok(original>300);
  assert.ok(compare(80,112).filter(id=>id===49).length<160);
  assert.equal(compare(80,112,keep).filter(id=>id===49).length,original);
});
