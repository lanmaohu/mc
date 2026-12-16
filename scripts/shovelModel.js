import { BoxGeometry, Group, Mesh, MeshLambertMaterial } from 'three';

const cube = new BoxGeometry(1, 1, 1);
const wood = new MeshLambertMaterial({ color: 0x84572e });
const iron = new MeshLambertMaterial({ color: 0xcdd8e5 });
const edge = new MeshLambertMaterial({ color: 0x96aebf });

export function createIronShovel() {
  const shovel = new Group();
  const parts = [
    { material: wood, y: 0.18, width: 0.075, height: 0.54, depth: 0.075 },
    { material: edge, y: 0.46, width: 0.13, height: 0.1, depth: 0.08 },
    { material: iron, y: 0.58, width: 0.29, height: 0.20, depth: 0.06 },
    { material: edge, y: 0.695, width: 0.21, height: 0.03, depth: 0.06 }
  ];
  for (const { material, y, width, height, depth } of parts) {
    const part = new Mesh(cube, material);
    part.scale.set(width, height, depth);
    part.position.y = y;
    part.frustumCulled = false;
    shovel.add(part);
  }
  return shovel;
}
