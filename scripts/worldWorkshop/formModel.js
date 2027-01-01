import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Dimensions in sixteenths of a block. Feet start at y=0 and the muzzle faces +Z.
const coats = {
  wolf:   { fur:0x859ccb, dark:0x394878, light:0xd6ebff, eye:0x56f8fa, hip:8, length:13, width:8 },
  rabbit: { fur:0xfff1e4, dark:0xcb926c, light:0xffffff, eye:0x8f566a, hip:5, length:9, width:8 },
  cat:    { fur:0xffab52, dark:0xb24b2a, light:0xffeac5, eye:0x7cf4a9, hip:6, length:11, width:6 },
};
const ink = 0x161933, blush = 0xff8a9f;

// One geometry per moving part, shared by all players of the same form.
const geometryCache = new Map();
function geometry(form, part) {
  const key = form + '/' + part;
  if (geometryCache.has(key)) return geometryCache.get(key);
  const boxes = [];
  function box(color, w,h,d, x,y,z, tilt=0) {
    const geo = new THREE.BoxGeometry(w,h,d).rotateZ(tilt).translate(x,y,z);
    const tint = new THREE.Color(color);
    const colors = new Float32Array(geo.attributes.position.count * 3);
    for (let i=0; i<colors.length; i+=3) tint.toArray(colors,i);
    geo.setAttribute('color',new THREE.BufferAttribute(colors,3));
    boxes.push(geo);
  }
  const {fur,dark,light,eye,hip,length,width} = coats[form];
  const cat = form==='cat', wolf = form==='wolf', rabbit = form==='rabbit';
  if (part === 'body') {
    box(fur,width,7,length, 0,hip+2,0);
    box(light,width-.5,2,length-.5, 0,hip-1,0);
    if (wolf) {
      box(dark,5,1,10, 0,hip+5.25,-1);
      box(fur,9,8,5, 0,hip+2.5,3.5);
      box(light,9.5,4,4, 0,hip+1,5);
      box(0x18cdbf,9.3,7,1.5, 0,hip+3,2);
      box(0xffdc68,2,2,1, 0,hip,7);
    } else if (cat) {
      for (const z of [-4,-1,2]) box(dark,6.15,3,1.4, 0,hip+4.1,z);
      box(light,4,5,2, 0,hip+1,5);
    } else {
      box(light,7,1.5,7, 0,hip+5.35,-.5);
      box(0xa098ff,8.4,6,1.4, 0,hip+2.5,2.8);
    }
  } else if (part === 'head') {
    box(fur,9,7,7, 0,0,0);
    box(light,9.25,2.5,5, 0,-2.3,1.2);
    for (const side of [-1,1]) {
      if (rabbit) {
        box(fur,2.8,9,2, 3*side,7,0,-side*.15);
        box(blush,1.5,6.5,.5, 3*side,7,1,-side*.15);
        box(dark,2.86,1.5,2.06, 3.65*side,11.35,0,-side*.15);
        box(blush,1.6,.8,.35, 3.45*side,-1.4,3.7);
      } else {
        box(dark,3.2,3,2, 3*side,4,0);
        box(dark,1.8,1.5,2, 3.7*side,5.9,0);
        box(wolf ? light : blush,1.7,1.7,.5, 3*side,4.15,1);
        box(dark,1,2,4, 1.7*side,2.65,1.6);
        if (cat) {
          for (const y of [-1.25,-2.25]) box(ink,3,.32,.25, 4*side,y,3.95,side*(y+1.5)*.19);
        } else {
          box(light,1.6,2,3, 4.5*side,-1,1.5);
          box(dark,1,2.2,2, 4.1*side,.1,-2);
        }
      }
      box(ink,2,2,.5, 2.5*side,.45,3.6);
      box(eye,.9,1.35,.25, 2.9*side,.3,3.92);
      box(0xffffff,.6,.6,.25, 2.1*side,1,3.95);
    }
    box(light,wolf ? 4 : 3,2.6,wolf ? 3.5 : 1, 0,-1.7,wolf ? 5 : 4);
    box(wolf ? ink : blush,2,1.15,.7, 0,-.75,wolf ? 6.8 : 4.5);
    box(ink,.48,.8,.4, 0,-1.65,wolf ? 6.8 : 4.5);
  } else if (part === 'tail') {
    if (wolf) {
      box(dark,3.5,3,4, 0,0,-1);
      box(fur,4,4,5, 0,.8,-4);
      box(light,3,3,2.5, 0,1.9,-7);
    } else if (rabbit) {
      box(light,4,4,3, 0,0,-1);
      box(fur,3,3,1, 0,0,-2.6);
    } else {
      box(fur,2,2,4, 0,0,-1.5);
      for (let i=0;i<5;i++) box(i%2 ? dark : fur,2,2,2, 0,1+i*2,-3);
      box(light,2,2,3, 0,10.5,-2);
    }
  } else {
    const hind = part === 'hind';
    const thick = rabbit && hind;
    box(fur,thick ? 3.4 : 2.5,hip,thick ? 5 : 2.7, 0,1-hip/2,0);
    box(light,thick ? 3.5 : 2.65,2,thick ? 5.5 : 3.5, 0,1-hip,.4);
    if (!rabbit) box(dark,2.6,1,2.8, 0,2.7-hip,0);
  }
  const result = mergeGeometries(boxes);
  geometryCache.set(key,result);
  return result;
}

function animal(form) {
  const {hip,length,width} = coats[form];
  const root = new THREE.Group();
  root.name = 'workshop-' + form;
  root.scale.setScalar(1/16);
  const material = new THREE.MeshLambertMaterial({vertexColors:true,emissive:0x100d1b});
  function joint(part,x,y,z) {
    const mesh = new THREE.Mesh(geometry(form,part),material);
    mesh.position.set(x,y,z);
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  }
  joint('body',0,0,0);
  const head = joint('head',0,hip+5,length/2);
  const tail = joint('tail',0,hip+3,-length/2);
  const legs = [];
  for (const side of [-1,1]) {
    legs.push(joint('front',side*(width/2-1.25),hip,length/2-1.75));
    legs.push(joint('hind',side*(width/2-1.25),hip,-length/2+1.75));
  }
  let phase=0, clock=0, stride=0;
  function update(dt,speed,pitch) {
    clock += dt;
    stride += (Math.min(1,speed*.4)-stride)*(1-Math.exp(-14*dt));
    phase += dt*Math.min(14,speed*2.7);
    const swing = Math.sin(phase)*stride;
    const hop = form==='rabbit';
    legs[0].rotation.x = swing*.6;
    legs[1].rotation.x = -swing*.6;
    legs[2].rotation.x = (hop ? 1 : -1)*swing*.6;
    legs[3].rotation.x = -legs[2].rotation.x;
    root.position.y = Math.abs(swing)*(hop ? .13 : .02);
    head.rotation.x = THREE.MathUtils.clamp(-pitch,-.48,.48)+.035*Math.sin(clock*2.8);
    tail.rotation.y = Math.sin(clock*4)*.25 + swing*.28;
    tail.rotation.z = form==='cat' ? .22*Math.cos(clock*3) : 0;
    tail.rotation.x = .12 + .13*Math.sin(clock*3);
  }
  return {root,update,dispose:()=>material.dispose()};
}

// Hide the intact skin as a unit. Gear, poses and skin updates still target the
// original joints, even while transformed. Invisibility keeps its own gear rules.
export class WorkshopAvatar {
  skin = new THREE.Group();
  form = null;
  model = null;

  constructor(parent) {
    this.parent = parent;
    parent.add(this.skin);
  }

  setForm(value,invisible) {
    const form = typeof value==='string' && Object.hasOwn(coats,value) ? value : null;
    if (form !== this.form) {
      this.model?.root.removeFromParent();
      this.model?.dispose();
      this.form = form;
      this.model = form ? animal(form) : null;
      if (this.model) this.parent.add(this.model.root);
    }
    this.setInvisible(invisible);
  }

  setInvisible(invisible) {
    this.skin.visible = !this.model || !!invisible;
    if (this.model) this.model.root.visible = !invisible;
  }
}
