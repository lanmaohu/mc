import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Dimensions use sixteenths of a block. The origin is the top of the base.
// Rotate a relief onto all four sides without needing separate textures.
function faces(box, x, bottom, z, width, height, depth, color) {
  for (const side of [-1, 1]) {
    box(side*x, bottom, side*z, width, height, depth, color);
    box(side*z, bottom, -side*x, depth, height, width, color);
  }
}

function cube({ box, dark, base, edge, light, accent }) {
  box(0, 0, 0, 14, 14, 14, dark);
  for (const side of [-1, 1]) {
    for (const z of [-6, 6]) {
      box(6*side, 0, z, 3, 14, 3, base);
      for (const y of [0, 12]) box(6*side, y, z, 4, 3, 4, edge);
      box(6*side, 15, z, 2, 1, 2, accent);
    }
  }
  faces(box, 0, 3, 7.2, 8, 8, 1, base);
  faces(box, 0, 6, 7.75, 6, 2, .5, light);
  faces(box, 0, 4, 7.75, 2, 6, .5, light);
  box(0, 14, 0, 8, 1, 8, base);
  box(0, 15, 0, 4, 1, 4, light);
}

function crystal({ box, gem, dark, base, edge, light }) {
  box(0, 0, 0, 10, 1.5, 10, dark);
  box(0, 1.5, 0, 8, 1, 8, base);
  gem(0, 2, -.6, 3.9, 14, 0, base);
  gem(-2, 1, 1, 2.6, 10, .38, edge);
  gem(2.6, 1, 1, 2.4, 8, -.42, base);
  gem(1, 1, 3.5, 1.65, 5.5, .26, light);
  for (const side of [-1, 1]) box(side*5, 0, -3, 2, 2.5, 3, edge);
}

function plant({ box, gem, dark, base, edge, light, accent, stage }) {
  if (stage === 'rest') {
    box(0, 0, 0, 4, 4, 4, dark);
    box(1, 4, 0, 4, 2, 3, base);
    box(3, 3, 0, 2, 2, 2, edge);
    box(4, 2, 0, 2, 1, 2, base);
    box(-3, 1, -1, 2, 1, 2, base);
    box(-4, 0, -1, 2, 1, 2, edge);
    box(3, 0, 3, 2, 1, 1, light);
    return;
  }
  box(0, 0, 0, 6, 12, 6, dark);
  box(0, 12, 0, 5, 1, 5, edge);
  faces(box, 0, 0, 3.5, 2, 12, 1, base);
  for (const y of [2, 6, 10]) faces(box, y === 6 ? -2 : 2, y, 3.5, 1.25, 1.25, 1, light);
  for (const side of [-1, 1]) {
    const arm = side < 0 ? 4 : 7;
    box(5.5*side, arm, 0, 4, 2, 3, dark);
    box(6*side, arm+2, 0, 3, 3, 3, base);
    box(6*side, arm+5, 0, 2, 1, 2, edge);
    if (stage === 'active') {
      for (const y of [2, 6, 10]) gem(2.5*side, y, 0, .9, 3.1, -side*1.1, light);
      box(2*side, 13, 0, 2.5, 2, 2, accent);
      box(0, 13, 2*side, 2, 2, 2.5, accent);
    }
  }
  box(0, 13, 0, 2, 3, 2, light);
}

function pillar({ box, dark, base, edge, light, accent }) {
  for (const y of [0, 14]) box(0, y, 0, 12, 2, 12, dark);
  for (const y of [2, 13]) box(0, y, 0, 10, 1, 10, edge);
  for (const y of [3, 12]) box(0, y, 0, 8, 1, 8, accent);
  box(0, 4, 0, 6, 8, 6, base);
  faces(box, 0, 4, 3.4, 2, 8, 1, dark);
  faces(box, 0, 6, 4, 1, 4, 1, light);
  faces(box, 0, 14, 6.3, 3, 2, .7, light);
}

function ring({ box, dark, base, edge, light, accent, add }) {
  box(0, 0, 0, 11, 1, 6, dark);
  box(0, 1, 0, 8, 1, 4, accent);
  for (const s of [-1, 1]) {
    box(s*6.5, 6, 0, 2, 6, 3, base);
    box(s*6.5, 8, 0, 3, 2, 4, light);
    for (const y of [4, 12]) box(s*5, y, 0, 2.5, 2, 3, edge);
    for (const y of [3, 14]) box(s*3.5, y, 0, 2.5, 1, 3, base);
  }
  for (const y of [2, 14]) box(0, y, 0, 5, 2, 3, edge);
  add(new THREE.OctahedronGeometry(2.5).translate(0, 9, 0), light);
}

const shapes = { cube, crystal, plant, pillar, ring };

// Bake one draw call per object, shared across copies of the same design.
export function objectGeometry({ shape, color, stage }) {
  const parts = [];
  const rest = stage === 'rest';
  const base = new THREE.Color(color);
  if (rest) base.lerp(new THREE.Color(0x856651), .84);
  const dark = base.clone().multiplyScalar(.39).lerp(new THREE.Color(0x193052), .15);
  const edge = base.clone().lerp(new THREE.Color(rest ? 0xc59466 : 0xcdfffa), .25);
  const light = edge.clone().lerp(new THREE.Color(rest ? 0xffbf86 : 0xffffee), .7);
  const accent = new THREE.Color(rest ? 0xac7848 : 0xffb645);
  function add(geometry, tint) {
    const part = geometry.index ? geometry.toNonIndexed() : geometry;
    if (part !== geometry) geometry.dispose();
    part.computeVertexNormals();
    const colors = new Float32Array(part.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(part);
  }
  function box(x, y, z, w, h, d, tint) {
    add(new THREE.BoxGeometry(w, h, d).translate(x, y+h/2, z), tint);
  }
  function gem(x, y, z, r, h, tilt, tint) {
    const crown = new THREE.ConeGeometry(r, h*.38, 5, 1, true).translate(0, h*.81, 0);
    const body = new THREE.CylinderGeometry(r, r*.62, h*.62, 5).translate(0, h*.31, 0);
    add(body.rotateZ(tilt).translate(x, y, z), tint);
    add(crown.rotateZ(tilt).translate(x, y, z), tint.clone().lerp(light, .38));
  }
  shapes[shape]({ box, gem, add, stage, dark, base, edge, light, accent });
  const model = mergeGeometries(parts).scale(1/16, 1/16, 1/16);
  for (const part of parts) part.dispose();
  if (stage === 'waiting') model.scale(.67, .53, .67);
  if (rest && shape !== 'plant') model.scale(.9, .29, .9);
  model.computeBoundingBox();
  return model;
}
