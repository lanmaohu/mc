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

test('a platform catches waterfall columns and spray, then removing it restores the full drop',()=>{
  const source=(x,y,z)=>naturalBlockId(-48+x,9+y,-12+z);
  const frame=platform=>{
    const boxes=[],mist=[];
    falls((...p)=>boxes.push(p),2,(...p)=>mist.push(p),(x,y,z)=>
      platform && y===5 && z===-1 ? 3 : source(x,y,z));
    return {
      sheet:boxes.filter(b=>b[5]===.43).map(b=>b[1]-b[4]/2),
      spray:boxes.filter(b=>b[3]===.115).map(b=>b[1]),
      mist:mist.map(g=>g[1])
    };
  };
  const full=frame(false),short=frame(true);
  assert.ok(Math.min(...full.sheet)<1.1);
  assert.ok(short.sheet.length && short.sheet.length<full.sheet.length);
  assert.equal(Math.min(...short.sheet),5);
  assert.ok(Math.min(...short.spray)>=5 && Math.min(...short.mist)>=5);
  assert.deepEqual(frame(false),full);
});

test('water strips leave gaps over pits and at construction without removing adjacent water',()=>{
  for(const kind of ['oasis','falls']){
    const rows=[];
    const read=(x,y,z)=>{
      if(z===0 && (x===1 || x===-1)) return x===1?0:3;
      return y===0 || y===8&&z===-2?3:0;
    };
    drawScene((...box)=>rows.push(box),{kind},1,{timeOfDay:.3},false,{read});
    const strips=rows.filter(p=>p[5]===.995 && p[2]===0);
    const wet=x=>strips.some(([u,,,w])=>Math.abs(x-u)<w/2);
    assert.deepEqual([-2,-1,0,1,2].map(wet),[true,false,true,false,true],kind);
  }
});

test('crystals respect a low ceiling and mushroom glow needs a supported stalk',()=>{
  const sample=(p,read)=>{
    const gems=[],lights=[];
    landscape(p,1,{timeOfDay:.72},{read,box:()=>{},facet:(...g)=>gems.push(g),glow:(...g)=>lights.push(g)});
    return {gems,lights};
  };
  const geode={kind:'geode'};
  assert.equal(sample(geode,()=>3).gems.length,0);
  const narrow=sample(geode,(x,y)=>y===1?0:3);
  assert.ok(narrow.gems.length);
  assert.ok(narrow.gems.every(([,y,,,h])=>y-h/2>=0 && y+h/2<=1));
  const cap={kind:'cap',y:19};
  assert.equal(sample(cap,(x,y)=>y===-9?48:0).lights.length,0);
  assert.ok(sample(cap,(x,y)=>y===-9?48:y===-10?1:0).lights.length);
});

test('removing a palm crown removes only its own fruit, and restoring the log brings it back',()=>{
  const site=naturalWonders(48,144).find(p=>p.kind==='oasis');
  let missing=false;
  const read=(x,y,z)=>missing && x===-4 && y===6 && z===-3 ? 0 :
    naturalBlockId(site.x+x,site.y+y,site.z+z);
  const fruit=()=>{
    const rows=[];
    drawScene((...box)=>rows.push(box),site,1,{timeOfDay:.3},false,{read});
    return rows.filter(box=>box[6]===0x995827);
  };
  const initial=fruit();
  assert.equal(initial.length,6);
  missing=true;
  assert.deepEqual(fruit(),initial.filter(box=>box[2]!==-3));
  missing=false;
  assert.deepEqual(fruit(),initial);
});
