import test from 'node:test';
import assert from 'node:assert/strict';
import {Scene,Vector3,Matrix4} from 'three';
import {stepAnimal,butterflyPoint} from '../scripts/wonders/behavior.js';
import {flight,clearBody,dragonSeat} from '../scripts/wonders/flight.js';
import {drawScene,hatchling} from '../scripts/wonders/models.js';
import {WonderField} from '../scripts/wonders/field.js';

const flat=(x,y,z)=>y?0:1;
const viewer={x:0,y:2.25,z:2,phase:.75};
const site=kind=>({kind,x:0,y:0,z:0});
function run(kind,m,t,actor=viewer,read=flat) {
  return stepAnimal(m,site(kind),t,.1,actor,read);
}
function model(kind,t,m) {
  const list=[];
  drawScene((...parts)=>list.push(parts),site(kind),t,{timeOfDay:.75},false,null,m);
  for(const v of list) assert.ok(v.slice(0,7).every(Number.isFinite));
  return list;
}

test('fox waits for the player, runs ahead, looks back, leads again and never moves its chest',()=>{
  const m=run('fox',{},0);
  assert.equal(m.x,-7);
  const close={...viewer,x:-7,z:0};
  run('fox',m,.1,close);
  assert.ok(m.running && m.x>-7);
  const start=model('fox',.1,m);
  for(let i=2;i<=40;i++) run('fox',m,i*.1,close);
  assert.ok(!m.running && m.lookBack);
  const x=m.x;
  const wait=model('fox',4,m);
  assert.ok(wait[3][0]<wait[1][0]);
  assert.deepEqual(start.slice(-5),wait.slice(-5));
  for(let i=41;i<=60;i++) run('fox',m,i*.1,{...close,x});
  assert.ok(m.x>x && m.x<0);
});

test('stag wanders on clear cells, bolts on rapid approach but tolerates a crouching visitor',()=>{
  const swift={...viewer,closing:5};
  const scared=run('deer',{},1,swift);
  const calm=run('deer',{},1,{...swift,crouching:true});
  assert.ok(scared.panic && scared.z<-.3);
  assert.ok(!calm.panic && Math.hypot(calm.x,calm.z)<.05);
  const fenced=(x,y,z)=>z<0?6:flat(x,y,z);
  const m={};
  for(let i=1;i<=60;i++){
    run('deer',m,i*.1,i===1?swift:viewer,fenced);
    assert.ok(Math.round(m.z)>=0);
  }
  assert.ok(!m.panic);
});

test('butterflies fly between actual flower tips, scatter once and regroup even if the player stops',()=>{
  const m={},p=site('wings'),far={...viewer,z:6};
  const flowers=new Map([[0,{x:1,y:1.5,z:0}],[1,{x:-2,y:1.7,z:1}]]);
  const step=(i,actor)=>stepAnimal(m,p,i/10,.1,actor,flat,flowers);
  step(0,far);
  assert.equal(butterflyPoint(m,p,0,0)[0],1);
  assert.equal(butterflyPoint(m,p,1/.33,0)[0],-2);
  for(let i=1;i<=9;i++) step(i,viewer);
  assert.ok(m.scatter>.95);
  assert.ok(butterflyPoint(m,p,0,0)[0]>3);
  for(let i=10;i<=60;i++) step(i,viewer);
  assert.ok(m.scatter<.01);
  flowers.delete(0);step(61,far);
  assert.equal(m.targets.length,1);
  model('wings',6,m);
});

test('free turtle drifts, tucks and surfaces, the real ore remains centered before mining',()=>{
  const shore=(x,y,z)=>y?0:8;
  const up=run('turtle',{},3,viewer,shore),down=run('turtle',{},9,viewer,shore);
  assert.ok(Math.abs(up.x-down.x)>.9 && up.y-down.y>.6);
  assert.ok(down.tuck>.9 && up.tuck<.1);
  assert.ok(model('turtle',3,up)[2][2]>model('turtle',9,down)[2][2]);
  for(let t=0;t<15;t++){
    const pin=stepAnimal({},{...site('turtle'),showOre:true},t,.1,viewer,shore);
    assert.ok(Math.hypot(pin.x,pin.z)<.1);
  }
});

test('beetle walks, opens wings for a short flight, perches and returns to ground',()=>{
  const at=t=>run('beetle',{},t);
  assert.notEqual(at(.4).x,at(1).x);
  assert.ok(at(3.4).airborne && at(3.4).y>1);
  const rest=at(6);
  assert.ok(rest.perched && rest.x===rest.leaf && rest.y<.75);
  assert.ok(model('beetle',3.4,at(3.4)).length>model('beetle',6,rest).length);
  assert.ok(at(9.8).y<.2 && !at(9.8).airborne);
});
test('rabbit hops, grazes then fades as the third night ends',()=>{
  const up=run('moon',{},.5),eat=run('moon',{},3);
  assert.ok(up.hop>.9 && !up.nibble && eat.nibble>0 && !eat.hop);
  assert.ok(model('moon',.5,up)[0][1]>model('moon',3,eat)[0][1]);
  const opacity=[.94,.96,.98,.999].map(phase=>{
    const m=run('moon',{},3,{...viewer,phase});
    return model('moon',3,m)[0][9];
  });
  assert.ok(opacity[0]>.9 && opacity[1]>opacity[2] && opacity[3]<.01);
});

test('young dragon follows around a trunk, a high wall and over a wide wall without crossing occupied cells',()=>{
  for(const [height,width] of [[7,1],[8,3],[2,8]]) {
    const solid=(x,y,z)=>y<0 || (x===0 && y<height && Math.abs(z)<width);
    let m={x:-4,y:0,z:0,yaw:0,big:false,ride:false,idle:0};
    const rider={x:4,y:0,z:0,yaw:0,big:false,ride:false};
    let peak=0,spread=0;
    for(let i=1;i<=80;i++) {
      const before={...m};
      m=flight(m,rider,.08,i*.08,solid);
      assert.ok(Math.hypot(m.x-before.x,m.z-before.z)<.8);
      assert.ok(clearBody(solid,m.x,m.y,m.z,false));
      peak=Math.max(peak,m.y);
      spread=Math.max(spread,Math.abs(m.z));
    }
    assert.ok(m.x>0 && m.play);
    assert.ok(height>2 ? spread>=width-.05 : peak>1.4);
    const stopped={...m};
    m=flight(m,rider,.1,8.1,solid);
    assert.ok(m.x!==stopped.x || m.y!==stopped.y);
    assert.ok(!flight(null,rider,.08,0,()=>true));
  }
});
test('riding banks across the shortest turn, tucks legs, beats wings and compresses then settles on landing',()=>{
  const rider={x:1,y:1,z:1,ride:true,ground:true,yaw:Math.PI-.12};
  const tick=(m,change)=>flight(m,{...rider,...change},.09,1,()=>false);
  const m=tick(null,{});
  tick(m,{yaw:-Math.PI+.12,y:1.4,ground:false});
  assert.ok(m.yaw>Math.PI-.12 && m.yaw<Math.PI+.12 && m.bank<0 && m.air>.5 && m.pitch>0);
  const parts=t=>{const out=[];hatchling((...v)=>out.push(v),t,true,true,m);return out;};
  const peer={bodyGroup:{position:{},rotation:{}}};
  for(const k of ['leftLegPivot','rightLegPivot','leftArmPivot','rightArmPivot']) peer[k]={rotation:{}};
  dragonSeat(peer,m);
  assert.ok(peer.leftLegPivot.rotation.x<-1 && peer.bodyGroup.rotation.z<0);
  assert.notDeepEqual(parts(1).slice(-10),parts(1.4).slice(-10));
  tick(m,{});
  assert.equal(m.land,1);
  const landing=parts(1)[0][1];
  for(let i=0;i<6;i++) tick(m,{});
  assert.ok(!m.land && parts(1)[0][1]>landing);
  dragonSeat(peer,null);
  assert.equal(peer.bodyGroup.position.y,0);
  assert.equal(peer.bodyGroup.rotation.z,0);
});
test('mounted wing tips retract by solid walls, hidden peers and unloaded local encounters are released',()=>{
  const rp={isLocatable:true,position:new Vector3(),rotation:{y:0}};
  let wall=false;
  const getBlock=(x,y,z)=>({id:wall&&x>=1?3:0});
  const panel={scene:new Scene(),player:{position:new Vector3()},world:{children:[],getBlock},
    state:{creatures:[{id:'peer',ride:true,large:true}]},
    dayNight:{dayCount:1,timeOfDay:.3},mpClient:{remotePlayersMap:new Map([['peer',rp]])}};
  const field=new WonderField(panel);
  field.update(.1,true,{});
  const open=field.solid.count;
  assert.ok(open>30 && rp.dragonPose);
  wall=true;
  field.update(.1,true,{});
  assert.ok(field.solid.count<open);
  const matrix=new Matrix4();
  for(let i=0;i<field.solid.count;i++) {
    field.solid.getMatrixAt(i,matrix);
    assert.ok(matrix.elements[12]<.5);
  }
  rp.isLocatable=false;
  field.animals.set({},{});
  field.update(.1,true,{});
  assert.ok(!rp.dragonPose && !field.followers.size && !field.animals.size && !field.solid.count);
});

test('an invisible visitor neither startles animals nor leads them to track the player',()=>{
  const hidden={...viewer,hidden:true,closing:6};
  const stag=run('deer',{},1,hidden);
  assert.equal(stag.panic,false);
  assert.deepEqual(stag,run('deer',{},1,{...hidden,x:2,z:0}));
  const wings=run('wings',{},1,hidden);
  assert.equal(wings.scatter,0);
  const fox=run('fox',{},1,{...hidden,x:-7,z:0});
  assert.equal(fox.x,-7);
  assert.equal(fox.lookBack,false);
  run('fox',fox,1.1,{...viewer,x:-7,z:0});
  assert.equal(fox.running,true);
  run('wings',wings,1.1,viewer);
  assert.ok(wings.scatter>0);
  run('deer',stag,1.1,{...hidden,hidden:false});
  assert.equal(stag.panic,true);
});
