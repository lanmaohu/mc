import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { buildSteveAvatar, buildWukongAvatar, buildBajieAvatar } from '../scripts/characterModels.js';
import { attachAvatarArmor } from '../scripts/avatarArmor.js';

const mixed = { head: 'diamond', chest: 'iron', legs: 'diamond', feet: 'iron' };

for (const [skin, build] of [['steve', buildSteveAvatar], ['wukong', buildWukongAvatar], ['bajie', buildBajieAvatar]]) {
  test(skin + ' armor follows joints, swaps only the equipped piece and restores the skin', () => {
    const body = new Group();
    const joints = build(body);
    const held = new Group();
    joints.handMount.add(held);
    const layer = attachAvatarArmor(body, joints, skin);
    const pieces = () => {
      const result = [];
      body.traverse(node => { if (node.name.startsWith('armor-')) result.push(node); });
      return result;
    };
    layer.update();
    assert.equal(pieces().length, 0);
    layer.update(mixed);
    const all = pieces();
    assert.equal(all.length, 8);
    const before = all.map(mesh => mesh.geometry);
    assert.equal(body.getObjectByName('armor-helmet').parent, joints.headGroup);
    assert.equal(body.getObjectByName('armor-chest').parent, body);
    for (const side of ['left', 'right']) {
      const leg = joints[side + 'LegPivot'];
      const arm = joints[side + 'ArmPivot'];
      assert.equal(arm.getObjectByName('armor-shoulder').parent, arm);
      for (const part of ['armor-leg', 'armor-boot']) assert.equal(leg.getObjectByName(part).parent, leg);
    }
    assert.ok(joints.coveredByArmor.head.every(part => !part.visible));
    assert.ok((joints.coveredByArmor.chest ?? []).every(part => !part.visible));
    layer.update({ ...mixed, chest: 'diamond' });
    assert.deepEqual(all.filter((mesh, i) => mesh.geometry !== before[i]).map(mesh => mesh.name).sort(),
      ['armor-chest', 'armor-shoulder', 'armor-shoulder']);
    for (let i = 0; i < 100; i++) {
      layer.update(null);
      layer.update(mixed);
    }
    assert.equal(pieces().length, 8);
    assert.ok(all.every((mesh, i) => mesh.visible && mesh.geometry === before[i]));
    layer.update({ head: 'invalid', feet: 'iron' });
    assert.equal(all.filter(mesh => mesh.visible).length, 2);
    assert.ok(Object.values(joints.coveredByArmor).flat().every(part => part.visible));
    layer.update({});
    assert.ok(all.every(mesh => !mesh.visible));
    assert.equal(held.parent, joints.handMount);
    let disposed = 0;
    all[0].material.addEventListener('dispose', () => disposed++);
    layer.dispose();
    assert.equal(disposed, 1);
  });
}
