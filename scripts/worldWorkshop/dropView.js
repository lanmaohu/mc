import * as THREE from 'three';
import { blocks } from '../blocks.js';

// Use a separate group so normal drops cannot absorb or grant private loot.
export function createDropView(manager) {
  const entries = new Map();
  const cube = new THREE.BoxGeometry(.27,.27,.27);
  const halo = new THREE.MeshBasicMaterial({color:0x52eac7, wireframe:true});
  let label;
  function makeLabel() {
    const canvas = document.createElement('canvas');
    canvas.width = 440;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#092c34ee';
    ctx.fillRect(0,0,440,64);
    ctx.fillStyle = '#abffda';
    ctx.textAlign = 'center';
    ctx.font = 'bold 32px sans-serif';
    ctx.fillText('工坊 · 仅你可拾取',220,44);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    return new THREE.SpriteMaterial({map,transparent:true,depthWrite:false});
  }
  return function draw(drops) {
    for (const [id,group] of entries) {
      if (!drops.some(d => d.id === id)) {
        manager.group.remove(group);
        entries.delete(id);
      }
    }
    for (const {id,item,x,y,z} of drops) {
      if (entries.has(id)) continue;
      const group = new THREE.Group();
      const core = new THREE.Mesh(cube, item === 'iron' ? manager.ironMat :
        item === 'coal' ? manager.coalMat : blocks[item].material);
      const frame = new THREE.Mesh(cube,halo);
      frame.scale.setScalar(1.2);
      core.add(frame);
      core.rotation.set(.25,.58,0);
      const text = new THREE.Sprite(label ??= makeLabel());
      text.scale.set(1.65,.24,1);
      text.position.y = .44;
      group.add(core,text);
      group.position.set(x,y+.1,z);
      entries.set(id,group);
      manager.group.add(group);
    }
  };
}
