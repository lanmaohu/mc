import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, DynamicDrawUsage, Frustum, Matrix4, PerspectiveCamera, Scene, Vector3 } from 'three';
import { WonderField } from '../scripts/wonders/field.js';
import { NatureEffects } from '../scripts/natureEffects.js';
import { naturalBlockId, naturalWonders } from '../scripts/server/combatTerrain.js';

function setup(site,position) {
  const origin={x:Math.floor(site.x/32)*32,z:Math.floor(site.z/32)*32};
  const chunk={position:origin,loaded:true,wonders:[site],getBlock(x,y,z) {
    assert.ok(x>=0 && x<32 && z>=0 && z<32,'landscape probes stay in the generating chunk');
    return {id:naturalBlockId(x+origin.x,y,z+origin.z)};
  }};
  const claims=[];
  const panel={
    player:{position,camera:new PerspectiveCamera(70,1,.1,160)},
    world:{children:[chunk],getBlock:(...cell)=>({id:naturalBlockId(...cell)})},
    scene:new Scene(),dayNight:{dayCount:1,timeOfDay:.3},state:{},mpClient:{},
    submit:(_,msg)=>claims.push(msg.kind)
  };
  return {field:new WonderField(panel),panel,claims};
}

function cameraAt(position,target,aspect=1) {
  const camera=new PerspectiveCamera(70,aspect,.1,160);
  camera.position.copy(position);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return camera;
}

test('camera changes take effect between ticks, while an offscreen encounter still moves and registers',()=>{
  const p=naturalWonders(27,-14).find(s=>s.kind==='fox');
  const pos=new Vector3(27,13.25,-2);
  const {field,panel,claims}=setup(p,pos);
  const away=cameraAt(pos,new Vector3(27,13.25,0));
  field.update(.1,true,{},away);
  assert.equal(field.solid.count,0);
  assert.ok(field.visible.has('fox') && field.animals.has(p));
  const motion=field.animals.get(p);
  away.lookAt(27,12,-14);
  field.update(.002,true,{},away);
  assert.ok(field.solid.count>0 && field.solid.visible);
  assert.equal(field.animals.get(p),motion);
  const third=cameraAt(pos,new Vector3(27,13.25,6));
  field.update(.002,true,{},third);
  assert.ok(!field.solid.visible);
  panel.player.position.set(27,13.25,-12);
  field.update(.1,true,{},third);
  assert.deepEqual(claims,['fox']);
  assert.equal(field.solid.count,0);
  field.reset();
  assert.ok(!field.visible.size && !field.animals.size);
  assert.ok(field.batches.every(m=>!m.visible && !m.count));
});

// Compare each camera decision with actual world-space boxes from the uncropped
// models. In particular a visible wing, crown or sky trail must keep the site.
test('landmarks, sky trails and moving details stay visible at the edges in portrait and landscape',()=>{
  const cases=[
    ['falls',-48,-12],['elder',111,-15],['isle',-80,48],['cap',-16,-80,.78],
    ['geode',-16,80],['fossil',81,113],['oasis',48,144],['bow',-80,60],
    ['wings',19,78],['fox',27,-14],['aurora',-49,3,.7,2],
    ['meteor',56,44,.605],['air',47,13,.16]
  ];
  const t=new Matrix4();
  for(const [kind,x,z,phase=.31,day=1] of cases){
    const site=naturalWonders(x,z).find(s=>s.kind===kind);
    assert.ok(site,kind);
    const pos=new Vector3(site.x+2,site.y+4,site.z+17);
    const {field,panel}=setup(site,pos);
    panel.dayNight={dayCount:day,timeOfDay:phase};
    field.update(.1,false,{phase:'clear',rainbow:true,rainbowRemaining:23000});
    const boxes=[];
    for(const mesh of field.batches) {
      assert.equal(mesh.visible,mesh.count>0);
      if(!mesh.count) continue;
      for(const attr of [mesh.instanceMatrix,mesh.instanceColor,mesh.geometry.attributes.fade].filter(Boolean)){
        assert.equal(attr.updateRange.count,mesh.count*attr.itemSize,kind);
        assert.equal(attr.usage,DynamicDrawUsage);
      }
      mesh.geometry.computeBoundingBox();
      for(let i=0;i<mesh.count;i++) {
        mesh.getMatrixAt(i,t);
        boxes.push(new Box3().copy(mesh.geometry.boundingBox).applyMatrix4(t));
      }
    }
    assert.ok(boxes.length>0,kind);
    for(const aspect of [.46,2.18]) for(let i=0;i<16;i++) {
      const a=i*Math.PI/8;
      const camera=cameraAt(pos,pos.clone().add(new Vector3(Math.cos(a),i%3*.45-.2,Math.sin(a))),aspect);
      const frustum=new Frustum().setFromProjectionMatrix(t.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      if(!boxes.some(b=>frustum.intersectsBox(b))) continue;
      field.view.update(camera);
      const anchor=kind==='fossil'?{...site,y:site.y+3,kind:'bones'}:site;
      assert.ok(field.view.includes(anchor,17),kind+' clipped at '+i+' aspect '+aspect);
    }
  }
});

test('petal colors stay constant and only live petal and firefly data are uploaded',()=>{
  const fx=new NatureEffects(new Scene());
  const peach={type:'peach',x:2,y:4,z:6,top:10},pond={type:'pond',x:8,y:2,z:4};
  fx.update(.1,.75,[peach,pond,peach,pond]);
  const color=fx.petals.instanceColor;
  for(const count of [2,1]){
    fx.update(.1,.75,Array(count).fill([peach,pond]).flat());
    assert.equal(fx.petals.instanceMatrix.updateRange.count,count*16*16);
    assert.equal(fx.petals.instanceColor.version,0);
    assert.deepEqual(color.array.slice(0,48),color.array.slice(48,96));
    assert.equal(fx.flies.geometry.attributes.position.updateRange.count,count*4*3);
    assert.equal(fx.flies.geometry.attributes.color.updateRange.count,count*4*3);
  }
});
