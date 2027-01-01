import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { objectGeometry } from '../scripts/worldWorkshop/objectModels.js';
import { createObjectView } from '../scripts/worldWorkshop/objectView.js';

const object = {
  x: 0, y: 1, z: 0, name: '星痕晶簇', color: '#3399dd', shape: 'crystal',
  stage: 'active', remaining: 0, radius: 2
};

function view(t) {
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const captions = [];
  const context = { fillRect() {}, fillText(text) { captions.push(text); } };
  globalThis.document = { createElement: () => ({ getContext: () => context }) };
  const scene = new Scene();
  const camera = new PerspectiveCamera(70, 16/9, .1, 100);
  const player = { position: new Vector3(0, 1.5, 2), getActiveCamera: () => camera };
  camera.position.copy(player.position);
  return { scene, player, captions, draw: createObjectView(scene, player) };
}

test('IN-1/2 | five distinct meshes fit one cell, retain chosen colors, change with stage and ignore names', () => {
  const shapes = new Set();
  for (const shape of ['cube', 'crystal', 'plant', 'pillar', 'ring']) {
    const active = objectGeometry({ ...object, shape });
    const renamed = objectGeometry({ ...object, shape, name: '另外的名字' });
    const recolored = objectGeometry({ ...object, shape, color: '#f17637' });
    assert.deepEqual(active.attributes.position.array, renamed.attributes.position.array);
    assert.notDeepEqual(active.attributes.color.array, recolored.attributes.color.array);
    shapes.add(active.attributes.position.array.join(','));
    const { min, max } = active.boundingBox;
    assert.equal(min.y, 0);
    assert.equal(max.y, 1);
    assert.ok(min.x >= -.5 && min.z >= -.5 && max.x <= .5 && max.z <= .5);
    for (const stage of ['waiting', 'rest']) {
      const model = objectGeometry({ ...object, shape, stage });
      assert.equal(model.boundingBox.min.y, 0);
      assert.ok(model.boundingBox.max.y < max.y);
      model.dispose();
    }
    for (const model of [active, renamed, recolored]) model.dispose();
  }
  assert.equal(shapes.size, 5);
});

test('IN-2/4 | nearby labels prioritize nearer blocks, track the clock and release shared resources on stop', t => {
  const { scene, player, captions, draw } = view(t);
  const far = { ...object, z: -1, name: '光石' };
  draw([object, far]);
  const [nearBody, farBody] = scene.children;
  const label = body => body.children.find(child => child.isSprite);
  assert.equal(nearBody.position.y, object.y-.5);
  assert.equal(nearBody.geometry, farBody.geometry);
  assert.equal(label(nearBody).visible, true);
  assert.equal(label(farBody).visible, false);
  assert.deepEqual(captions, [object.name, '常开 · 2 格', far.name, '常开 · 2 格']);
  const spark = nearBody.children.find(child => child.isMesh);
  const initial = nearBody.geometry;
  const disposed = [];
  const resources = new Set();
  function watch(...items) {
    for (const resource of items) {
      resources.add(resource);
      resource.addEventListener('dispose', () => disposed.push(resource));
    }
  }
  watch(initial, nearBody.material, label(nearBody).material, label(nearBody).material.map,
    label(farBody).material, label(farBody).material.map, spark.geometry, spark.material);
  draw([object]);
  assert.equal(disposed.length, 2);
  draw.update(1/60);
  assert.equal(captions.length, 4);
  draw([{ ...object, stage: 'rest', remaining: 5 }]);
  watch(nearBody.geometry);
  assert.equal(spark.visible, false);
  assert.deepEqual(captions.slice(-2), [object.name, '休眠 5秒 · 2 格']);
  player.position.z = 20;
  draw.update();
  assert.equal(label(nearBody).visible, false);
  player.position.z = 2;
  draw([{ ...object, stage: 'waiting', remaining: 2 }]);
  assert.deepEqual(captions.slice(-2), [object.name, '等待 2秒 · 2 格']);
  watch(nearBody.geometry);
  draw([object]);
  assert.equal(nearBody.geometry, initial);
  draw([]);
  draw([]);
  assert.equal(scene.children.length, 0);
  assert.equal(disposed.length, resources.size);
  assert.deepEqual(new Set(disposed), resources);
});
