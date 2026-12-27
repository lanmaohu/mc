import * as THREE from 'three';
import { markEditedRange } from './dynamicGeometry.js';
import { inPark } from './snow/layout.js';
import { PEACH_CANOPY } from './wildland.js';
import { getCoordinateHash, terrainBlocks as blocks } from './voxelTerrain.js';

const geometry = new THREE.BoxGeometry();
const material = new THREE.MeshLambertMaterial();
// A continuous wave in world space. Each petal uses the same phase as its
// stem. Other scenery and the root vertices remain fixed.
const windTime = {value:0};
export function setMeadowTime(time) { windTime.value=time; }
const gardenMaterial = new THREE.MeshLambertMaterial();
gardenMaterial.onBeforeCompile=shader=>{
  shader.uniforms.windTime=windTime;
  shader.vertexShader='attribute vec2 flowerRoot; uniform float windTime;\n'+
    shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      if(flowerRoot.x>0.0 && instanceMatrix[0].x>0.0){
        float above = max(0.0,instanceMatrix[3].y+position.y*instanceMatrix[1].y-flowerRoot.x);
        float wave = windTime*2.1-flowerRoot.y;
        transformed.x += (0.14*sin(wave)+0.052*sin(wave*1.71))*above/instanceMatrix[0].x;
        transformed.z += 0.08*cos(wave)*above/instanceMatrix[2].z;
      }
    `);
};
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
const deposits = new Map([
  [51, {hint:'下挖 1 格 · 幸运方块',body:0xfbbf18,tip:0xffed51}],
  [blocks.coalOre.id, { hint: '下挖 1 格 · 煤矿', body: 0x253042, tip: 0x788397 }],
  [blocks.ironOre.id, { hint: '下挖 1 格 · 铁矿', body: 0xb26547, tip: 0xffc688 }],
  [blocks.glowstone.id, { hint: '下挖 1 格 · 萤石', body: 0x18b6ac, tip: 0x98ffed }]
]);
const surfaces = new Set([blocks.grass.id, blocks.jungleGrass.id, blocks.snow.id, blocks.sand.id, blocks.cactus.id]);
const flowerColors = [0xfff8d2, 0xffbd2c, 0xff6885, 0xa397ff];

// Dimensions and offsets are in blocks, measured up from the support surface.
function crystals(box, ore, r) {
  if (r < .32) {
    box(.05, 0, 0, .23, .09, .17, ore.body);
    box(.05, .09, 0, .14, .04, .13, ore.tip);
    box(-.18, 0, .07, .14, .07, .13, 0x96938a);
    return;
  }
  box(0, 0, 0, .48, .073, .36, 0x63626a);
  box(-.26, 0, .18, .17, .095, .16, 0x96938a);
  for (const [x, z, w, h] of [[-.1, -.05, .16, .17 + r * .25], [.12, .07, .13, .22 - r * .08]]) {
    box(x, .06, z, w, h, w, ore.body);
    box(x, .06 + h, z, w * .7, .065, w * .7, ore.tip);
  }
}

function flower(box, color, h) {
  if (h > 0) {
    box(0, 0, 0, .055, h, .055, 0x458238);
    box(.07, h * .45, 0, .15, .065, .075, 0x88bc3b);
    box(-.075, h * .24, 0, .16, .065, .085, 0x579c2e);
  }
  box(0, h, 0, .26, .085, .125, color);
  box(0, h, 0, .125, .085, .26, color);
  box(0, h + .08, 0, .087, .052, .087, 0xffac22);
}

function garden(box, variety, r) {
  const h=(variety===0?1.05:.55)+.28*r;
  box(0,0,0,.062,h,.062,0x376b2c);
  box(.11,h*.48,0,.22,.06,.12,0x92bb38);
  box(-.09,h*.35,0,.17,.08,.1,0x639a38);
  if (variety===0) {
    box(0,h-.13,0,.51,.28,.085,0xffbf22);
    box(0,h-.24,0,.29,.51,.088,0xffda31);
    box(0,h-.117,0,.247,.25,.104,0x723724);
  } else if (variety===1) {
    for(let i=0;i<5;i++) box(i%2?.04:-.04,h-.24+i*.1,0,.15,.14,.16,i%2?0x7452dc:0xc7a0ff);
  } else {
    box(0,h-.12,0,.25,.21,.25,0xff4266);
    for (const i of [-1,1]) box(i*.083,h+.045,0,.08,.13,.17,0xff83a1);
  }
}

function reeds(box, r) {
  const h = .54 + r * .32;
  box(0, 0, 0, .055, h, .055, 0x7eab3c);
  box(0, h - .18, 0, .1, .26, .1, 0x914823);
  box(-.13, 0, -.09, .083, h * .72, .083, 0x509040);
  box(.14, 0, .07, .09, h * .5, .09, 0x9ec74a);
  box(.21, 0, -.1, .07, h * .8, .07, 0x74a539);
}

function lily(box, r) {
  // A pad rests on the water plane, 0.9 blocks above this shallow river bed.
  box(0, .91, 0, .67, .04, .42, 0x379358);
  box(0, .91, -.209, .4, .04, .24, 0x379358);
  box(-.11, .91, .259, .18, .04, .1, 0x379358);
  if (r < .55) {
    box(0, .95, 0, .31, .08, .14, 0xff84a3);
    box(0, .95, 0, .14, .08, .31, 0xffafc4);
    box(0, 1.03, 0, .13, .09, .13, 0xffdb63);
  }
}

// Tundra trees already have solid trunks. Keep the lowest two blocks clear
// for walking and add non-colliding tiers only in unobstructed space.
function snowPine(parts, x, y, z, width) {
  // Clip the outer branches at chunk boundaries so another chunk's builds
  // can never be obscured by a crown they don't manage.
  function layer(level, w, h, d, color) {
    const left = Math.max(-.5, x - w/2), right = Math.min(width - .5, x + w/2);
    const back = Math.max(-.5, z - d/2), front = Math.min(width - .5, z + d/2);
    parts.push([(left+right)/2, y+level, (back+front)/2, right-left, h, front-back, color]);
  }
  for (const [level, span] of [[-.92, 2.92], [-.18, 2.26], [.54, 1.57], [1.18, .81]]) {
    for (const [w, d] of [[span, span * .53], [span * .53, span]]) {
      layer(level, w, .54, d, level < 0 ? 0x175850 : 0x247966);
      layer(level + .33, w * .96, .26, d * .96, 0xdaefff);
    }
  }
  parts.push([x, y + 1.74, z, .42, .52, .42, 0xeafaff]);
}

function treeSite(chunk, x, top, z) {
  const id = y => chunk.data[x][y][z].id;
  let y = top;
  // Sparse canopies have air gaps, and neighbouring trees can overlap.
  while (y > 0 && (id(y) === 0 || PEACH_CANOPY.includes(id(y)) ||
      id(y) === blocks.leaves.id || id(y) === blocks.jungleLeaves.id)) y--;
  if (id(y) !== blocks.tree.id && id(y) !== blocks.jungleTree.id) return null;
  const trunk = id(y), tip = y;
  while (y > 0 && id(y) === trunk) y--;
  if (tip - y < 4) return null;
  if (tip !== top) {
    if (id(y) !== blocks.grass.id && id(y) !== blocks.jungleGrass.id) return null;
    return { type: 'peach', low: y, high: top, tip };
  }
  const { width, height } = chunk.size;
  if (id(y) !== blocks.snow.id || top + 2 >= height - 1) return null;
  for (let i = Math.max(0, x - 1); i <= Math.min(width - 1, x + 1); i++) {
    for (let k = Math.max(0, z - 1); k <= Math.min(width - 1, z + 1); k++) {
      for (let j = top - 1; j <= top + 2; j++) {
        if ((i !== x || k !== z) && chunk.data[i][j][k].id !== 0) return null;
        if (chunk.dataStore.contains(chunk.position.x, chunk.position.z, i, j, k)) return null;
      }
    }
  }
  return { type: 'pine', low: y, high: top + 2 };
}

// The terrain (including stored edits) remains the only source of collision,
// targeting and drops. One shared batch per chunk, no per-frame plant updates.
export function addWildScenery(chunk) {
  const { width, height } = chunk.size;
  const { seed, terrain: { waterOffset } } = chunk.params;
  const minY = Math.max(0, waterOffset - 1);
  const parts = [];
  const flowers = new Map();
  const patches = new Map();
  const sites = new Map();
  const field=chunk.wonders?.find(s=>s.kind==='bloom');
  const edited = (x, y, z) => chunk.dataStore.contains(chunk.position.x, chunk.position.z, x, y, z);

  for (let x = 0; x < width; x++) {
    for (let z = 0; z < width; z++) {
      const wx = chunk.position.x + x, wz = chunk.position.z + z;
      if (inPark(wx, wz, 16)) continue;
      let y = height - 2; // skip cloud layer
      while (y >= minY && chunk.data[x][y][z].id === 0) y--;
      if (y < minY) continue;
      const cell = chunk.data[x][y][z];
      const key = x * width + z;
      if (cell.id === blocks.tree.id || PEACH_CANOPY.includes(cell.id)) {
        const tree = treeSite(chunk, x, y, z);
        if (!tree) continue;
        let natural = true;
        for (let j = tree.low; j <= tree.high; j++) {
          if (edited(x, j, z)) natural = false;
        }
        if (!natural) continue;
        const start = parts.length;
        if (tree.type === 'pine') snowPine(parts, x, y, z, width);
        patches.set(key, { ...tree, start, end: parts.length, cell });
        sites.set(key, { type: tree.type, x: wx, y: tree.low + 2.25, z: wz, top: tree.tip ?? y });
        continue;
      }
      if (!surfaces.has(cell.id)) continue;
      const ore = y > waterOffset && deposits.get(chunk.getBlock(x, y - 1, z)?.id);
      const pad = y === waterOffset - 1;
      const r = getCoordinateHash(seed, wx, 301, wz);
      const inField=field && Math.hypot(wx-field.x,wz-field.z)<7.5+2*r && (cell.id===1||cell.id===14);
      if (!ore && !inField && r >= .4) continue;
      const variation = getCoordinateHash(seed, wx, 302, wz);
      const u = getCoordinateHash(seed, wx, 304, wz);
      const v = getCoordinateHash(seed, wx, 305, wz);
      const cx = x + (u - .5) * .27, cz = z + (v - .5) * .27;
      const flipX = u < .5 ? -1 : 1, flipZ = v < .5 ? -1 : 1;
      const start = parts.length;
      const box = (dx, dy, dz, w, h, d, color) => {
        parts.push([cx + flipX * dx, y + .5 + dy + h / 2, cz + flipZ * dz, w, h, d, color]);
      };

      if (ore) {
        crystals(box, ore, variation);
      } else if (inField && r<.77) {
        garden(box,Math.abs(Math.floor((wx+Math.sin(wz*.5)*2)/3))%3,variation);
      } else if (pad && r < .17) {
        lily(box, variation);
      } else if (y === waterOffset && r < .32) {
        reeds(box, variation);
      } else if (cell.id === blocks.cactus.id) {
        flower(box, variation < .5 ? 0xff5749 : 0xffce32, 0);
      } else if (cell.id === blocks.grass.id || cell.id === blocks.jungleGrass.id) {
        const meadow = getCoordinateHash(seed, Math.floor(wx / 9), 303, Math.floor(wz / 9));
        if (r < (meadow < .25 ? .23 : .035)) {
          flower(box, flowerColors[Math.floor(meadow * 16) % 4], .22 + variation * .29);
        }
      }
      if (parts.length === start) continue;

      const low = ore ? y - 1 : y;
      let high = pad ? y + 2 : y + 1;
      // A sunflower or a tall lavender spike can reach into a second cell.
      if (inField && !ore) {
        for (let i=start;i<parts.length;i++) {
          if (parts[i][1] + parts[i][4] / 2 > y + 1.5) high = y + 2;
        }
      }
      let touched = false;
      for (let i = low; i <= high; i++) {
        if (edited(x, i, z)) touched = true;
      }
      if (touched) {
        parts.length = start;
        continue;
      }
      if (!ore && inField && r<.77) {
        flowers.set(key,{x:chunk.position.x+cx,y:parts[start][1]+parts[start][4]/2,z:chunk.position.z+cz});
      }
      if (ore) cell.mineralHint = ore.hint;
      if (ore === deposits.get(blocks.glowstone.id) || (pad && variation < .55)) {
        sites.set(key, { type: pad ? 'pond' : 'vein', x: wx, y: y + 2.25, z: wz });
      }
      patches.set(key, { low, high, start, end: parts.length, cell });
    }
  }

  if (!patches.size) return null;
  const mesh = new THREE.InstancedMesh(flowers.size ? geometry.clone() : geometry,
    flowers.size ? gardenMaterial : material, parts.length);
  if (flowers.size) {
    const roots=new THREE.InstancedBufferAttribute(new Float32Array(parts.length*2),2);
    for (const [key,f] of flowers) {
      const patch=patches.get(key);
      for(let i=patch.start;i<patch.end;i++) roots.setXY(i,patch.low+.5,f.x*.72+f.z*.48);
    }
    mesh.geometry.setAttribute('flowerRoot',roots);
    mesh.addEventListener('dispose',()=>mesh.geometry.dispose());
  }
  mesh.name = 'wildScenery';
  mesh.raycast = () => {};
  const matrix = new THREE.Matrix4(), color = new THREE.Color();
  parts.forEach(([x, y, z, w, h, d, tint], i) => {
    mesh.setMatrixAt(i, matrix.makeScale(w, h, d).setPosition(x, y, z));
    mesh.setColorAt(i, color.setHex(tint));
  });
  chunk.add(mesh);

  function clear(key) {
    const patch = patches.get(key);
    for (let i = patch.start; i < patch.end; i++) mesh.setMatrixAt(i, hidden);
    markEditedRange(mesh.instanceMatrix,patch.start,patch.end);
    delete patch.cell.mineralHint;
    patches.delete(key);
    flowers.delete(key);
    sites.delete(key);
  }
  return {
    sites,flowers,
    invalidate(x, y, z) {
      for (let i = Math.max(0, x - 1); i <= Math.min(width - 1, x + 1); i++) {
        for (let k = Math.max(0, z - 1); k <= Math.min(width - 1, z + 1); k++) {
          const key = i * width + k;
          const patch = patches.get(key);
          if (!patch || y < patch.low || y > patch.high) continue;
          if ((i === x && k === z) || (patch.type === 'pine' && y >= patch.high - 3)) clear(key);
        }
      }
    }
  };
}
