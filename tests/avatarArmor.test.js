import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { buildSteveAvatar, buildWukongAvatar, buildBajieAvatar, buildShasengAvatar, buildTangsengAvatar, getSkin, getSkinType, createExclusiveWeapon } from '../scripts/characterModels.js';
import { attachAvatarArmor } from '../scripts/avatarArmor.js';

const mixed = { head: 'diamond', chest: 'iron', legs: 'diamond', feet: 'iron' };

for (const [skin, build] of [['steve', buildSteveAvatar], ['wukong', buildWukongAvatar], ['bajie', buildBajieAvatar], ['shaseng', buildShasengAvatar], ['tangseng', buildTangsengAvatar]]) {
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
    assert.ok(Object.values(joints.coveredByArmor).flat().every(part => !part.visible));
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

test('ST selects Sha Seng, preserves existing aliases and does not match arbitrary names containing ST', () => {
  for (const name of ['ST', ' st ', '沙僧', '沙悟净', 'ShaSeng']) {
    assert.equal(getSkinType(name), 'shaseng');
    assert.equal(getSkin(getSkinType(name)).build, buildShasengAvatar);
  }
  assert.equal(getSkinType('Steve'), 'steve');
  assert.equal(getSkinType('HYF'), 'wukong');
  assert.equal(getSkinType('HB'), 'bajie');
  assert.equal(createExclusiveWeapon('steve'), null);
});

test('Sha Seng equips a distinct moon spade at each melee tier', () => {
  const skin = getSkin('shaseng');
  const { handMount, rightArmPivot } = skin.build(new Group());
  assert.equal(handMount.parent, rightArmPivot);
  const colors = new Set();
  for (let level = 0; level <= 3; level++) {
    const spade = createExclusiveWeapon('shaseng', level);
    assert.equal(spade.name, '月牙铲');
    assert.equal(skin.weaponName, spade.name);
    handMount.clear().add(spade);
    const palette = new Set();
    spade.traverse(node => {
      if (node.material) palette.add(node.material.color.getHex());
    });
    colors.add([...palette].join(','));
  }
  assert.equal(colors.size, 4);
});

test('TS is distinct from ST and equips a nine-ring staff with each melee upgrade', () => {
  for (const name of ['TS', ' ts ', '唐僧', '唐三藏', '玄奘', 'TangSeng', 'XuanZang']) {
    assert.equal(getSkinType(name), 'tangseng');
  }
  assert.equal(getSkinType('ST'), 'shaseng');
  assert.equal(getSkinType('Cats'), 'steve');
  const skin = getSkin('tangseng');
  assert.equal(skin.build, buildTangsengAvatar);
  const { handMount, rightArmPivot } = skin.build(new Group());
  assert.equal(handMount.parent, rightArmPivot);
  const colors = new Set();
  for (let level = 0; level <= 3; level++) {
    const staff = createExclusiveWeapon('tangseng', level);
    assert.equal(staff.name, '九环锡杖');
    assert.equal(skin.weaponName, staff.name);
    handMount.clear().add(staff);
    const rings = [];
    staff.traverse(child => {
      if (child.geometry?.type === 'TorusGeometry') rings.push(child);
    });
    assert.equal(rings.length, 9);
    colors.add(rings[0].material.color.getHex());
  }
  assert.equal(colors.size, 4);
});
