import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWorldViewer } from '../scripts/server/worldViewer.js';
import { privateRoomPath } from '../scripts/server/privateWorlds.js';
import { RoomBlocks } from '../scripts/server/roomBlocks.js';
import { bindViewerControls, createViewerWalk } from '../scripts/viewerWalk.js';

const world = { worldId: 'public-id', name: '桥', room: 'original', listed: true, visibilityVersion: 3 };
const query = { worldId: world.worldId, viewer: 'browser', x: 32, z: 32 };
const status = status => error => error.status === status;
const versions = ({ chunks }) => Object.fromEntries(chunks.map(part => [part.x + ',' + part.z, part.version]));
const cells = ({ chunks }) => chunks.flatMap(chunk => chunk.blocks ?? []);

function fixture(t) {
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-test-'));
  t.after(() => fs.rmSync(saveDir, { recursive: true, force: true }));
  const roomFile = path.join(saveDir, 'room_original.json');
  const state = { time: 0 };
  const read = createWorldViewer({ saveDir, getRoom: key => state.live?.get(key), now: () => state.time });
  return { read, saveDir, roomFile, state };
}

test('unoccupied worlds expose bounded terrain only, preserve legacy layout and never rewrite a save', t => {
  const { read, roomFile, saveDir } = fixture(t);
  const raw = JSON.stringify({
    version: 1, profiles: { secret: { position: { x: 55 }, inventory: { diamond: 7 } } },
    chat: ['secret'], notice: { text: 'secret' }, dayNight: { time: 987 }, container: ['secret'],
    wildVersion: 1, wildPreserve: ['0,0', 'secret', '128,128'], profileSaveSessions: { secret: { ticket: 'secret' } },
    blocks: [
      [31, 8, 30, 0], [32, 11, 32, 20, { ownerKey: 'secret' }],
      { x: 33, y: 12, z: 34, blockId: 36, text: 'secret', signId: 'secret' },
      [34, 12, 34, 18, { doorBase: 11, doorAxis: 'x', secret: 'secret' }],
      [96, 30, 32, 6], [-33, -2, 32, 6]
    ]
  });
  fs.writeFileSync(roomFile, raw);
  const before = fs.statSync(roomFile);
  const view = read(world, query, 'ip');
  assert.equal(view.visibilityVersion, 3);
  assert.equal(view.chunks.length, 9);
  assert.deepEqual(cells(view), [[31,8,30,0],[32,11,32,20],[33,12,34,36],[34,12,34,18,11,'x']]);
  assert.equal(view.chunks[0].terrain, 0);
  assert.equal(view.chunks[4].terrain, 1);
  assert.equal(view.chunks[8].terrain, 2);
  assert.doesNotMatch(JSON.stringify(view), /secret|chat|original|profiles|container|ticket|dayNight|ownerKey|notice/);
  const known = versions(view);
  assert.deepEqual(cells(read(world, { ...query, known }, 'ip')), []);
  assert.deepEqual(cells(read(world, { ...query, known, x: -32 }, 'ip')), [[-33,-2,32,6]]);
  assert.deepEqual(cells(read(world, { ...query, known, x: 64 }, 'ip')), [[96,30,32,6]]);
  assert.deepEqual(fs.readdirSync(saveDir), ['room_original.json']);
  assert.equal(fs.readFileSync(roomFile, 'utf8'), raw);
  assert.equal(fs.statSync(roomFile).mtimeMs, before.mtimeMs);
});

test('missing or malformed files, including private worlds, never fall back to a new map or the other storage path', t => {
  const { read, saveDir, roomFile } = fixture(t);
  const home = { ...world, room: 'g_' + 'a'.repeat(32), privateWorld: true };
  const file = privateRoomPath(saveDir, home.room);
  fs.writeFileSync(path.join(saveDir, path.basename(file)), '{"profiles":{}}');
  assert.throws(() => read(home, query, 'ip'), status(503));
  assert.equal(fs.existsSync(path.dirname(file)), false);
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify({ version: 1, worldMode: 'survival', profiles: {}, privateCreation: 'secret' }));
  const result = read(home, query, 'ip');
  assert.doesNotMatch(JSON.stringify(result), /secret|privateCreation|g_aaaa/);
  assert.deepEqual(cells(result), []);
  fs.writeFileSync(file, '{"version":1,"worldMode":"survival","profiles":{},"blocks":[[33,13,33,6]]}');
  assert.deepEqual(cells(read(home, query, 'ip')), [[33,13,33,6]]);
  fs.unlinkSync(file);
  assert.throws(() => read(home, query, 'ip'), status(503));
  for (const invalid of ['{}', '{', '{"blocks":[[1,2,3,"secret"]]}']) {
    fs.writeFileSync(roomFile, invalid);
    assert.throws(() => read(world, query, 'ip'), status(503));
    assert.equal(fs.readFileSync(roomFile, 'utf8'), invalid);
  }
});

test('live map revisions and replacements update only affected chunks and do not join or simulate', t => {
  const { read, roomFile, state } = fixture(t);
  fs.writeFileSync(roomFile, '{"blocks":[[33,12,34,6]]}');
  const saved = read(world, query, 'ip');
  const blocks = new RoomBlocks();
  blocks.wildPreserve = ['32,32'];
  const room = { blockChanges: blocks, get players() { assert.fail('viewer inspected players'); },
    get wildlife() { assert.fail('viewer inspected simulation'); } };
  state.live = new Map([[world.room, room]]);
  const place = { x: 33, y: 12, z: 34, blockId: 3, ownerKey: 'secret' };
  blocks.set('33,12,34', Object.freeze(place));
  const view = read(world, { ...query, known: versions(saved) }, 'ip');
  assert.equal(view.chunks.filter(chunk => chunk.blocks).length, 1);
  assert.deepEqual(cells(view), [[33,12,34,3]]);
  assert.equal(blocks.revision, 1);
  blocks.set('33,12,34', { ...place, ownerKey: 'another' });
  const after = read(world, { ...query, known: versions(view) }, 'ip');
  assert.deepEqual(versions(after), versions(view), 'metadata must not affect visible versions');
  blocks.set('33,12,34', { ...place, blockId: 0 });
  assert.deepEqual(cells(read(world, { ...query, known: versions(after) }, 'ip')), [[33,12,34,0]]);
  room.blockChanges = new RoomBlocks();
  assert.deepEqual(cells(read(world, query, 'ip')), []);
  state.live.clear();
  assert.deepEqual(read(world, query, 'ip'), saved);
});

test('scene denies hidden worlds, invalid requests and writes before consulting any room', () => {
  const read = createWorldViewer({ saveDir: '.', getRoom: () => assert.fail('unexpected read') });
  for (const target of [null, { ...world, listed: false }, { ...world, listed: 0 }, { ...world, room: '../other' }]) {
    assert.throws(() => read(target, query, 'ip'), status(404));
  }
  for (const data of [{ worldId: 'another' }, { room: 'other' }, { x: 3.5 }, { z: NaN }, { x: 999999 },
    { known: [] }, { known: null }, { profile: {} }, { ticket: 'anything' }, { blocks: [] }, { type: 'pickup' }]) {
    assert.throws(() => read(world, { ...query, ...data }, 'ip'), status(400));
  }
});

test('independent audience and source limits expire without touching game capacity', t => {
  const { read, state } = fixture(t);
  state.live = new Map([[world.room, { blockChanges: new RoomBlocks() }]]);
  for (let i = 0; i < 10; i++) read(world, query, 'shared');
  assert.throws(() => read(world, query, 'shared'), status(429));
  for (let i = 0; i < 23; i++) read(world, query, 'source-' + i);
  assert.throws(() => read(world, query, 'next'), status(429));
  state.time = 1500;
  assert.ok(read(world, query, 'shared'));
  state.time = 6001;
  assert.ok(read(world, query, 'next'));
});

test('walking, stepping, jumping and looking use the local terrain without crossing walls', () => {
  const walk = createViewerWalk();
  const terrain = (x, y, z) => y <= (z > 30 ? 10 : z > 27 ? 11 : 15) ? 3 : 0;
  walk.step(0, terrain);
  assert.equal(walk.pose.y, 10.5);
  walk.held.add('KeyW');
  for (let i = 0; i < 60; i++) walk.step(1 / 60, terrain);
  assert.equal(walk.pose.y, 11.5);
  assert.ok(walk.pose.z > 27.5 && walk.pose.z < 28);
  walk.jump();
  walk.step(1 / 30, terrain);
  assert.ok(walk.pose.y > 11.5);
  walk.reset();
  walk.look(1, -20);
  assert.equal(walk.pose.yaw, -1);
  assert.ok(walk.pose.pitch < Math.PI / 2);
  for (let i = 0; i < 60; i++) walk.step(1 / 60, terrain);
  assert.equal(walk.pose.y, 11.5);
});

test('keyboard and touch controls allow simultaneous walking and turning, explain taps, and release inputs', t => {
  const walk = createViewerWalk();
  const controller = new AbortController();
  const root = new EventTarget(), canvas = new EventTarget(), forward = new EventTarget(), jump = new EventTarget();
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.window; });
  Object.assign(canvas, { focus() {}, setPointerCapture() {} });
  Object.assign(forward, { dataset: { move: 'KeyW' }, setPointerCapture() {} });
  Object.assign(root, { querySelectorAll: () => [forward], querySelector: () => jump, closest: () => null });
  let prompts = 0;
  bindViewerControls(root, canvas, walk, () => prompts++, controller.signal);
  const fire = (target, name, values) => target.dispatchEvent(Object.assign(new Event(name), values));
  const terrain = (x, y) => y <= 10 ? 3 : 0;
  fire(root, 'keydown', { code: 'KeyW' });
  walk.step(.05, terrain);
  fire(root, 'keyup', { code: 'KeyW' });
  assert.ok(walk.pose.z < 32);
  fire(forward, 'pointerdown', { pointerId: 1 });
  fire(canvas, 'pointerdown', { pointerId: 2, clientX: 42, clientY: 88 });
  fire(canvas, 'pointermove', { pointerId: 2, clientX: 92, clientY: 64 });
  fire(canvas, 'pointerup', { pointerId: 2 });
  fire(jump, 'click');
  walk.step(.05, terrain);
  assert.ok(walk.pose.x > 32 && walk.pose.y > 10.5 && walk.pose.yaw < 0 && walk.pose.pitch > 0);
  assert.equal(prompts, 0);
  fire(forward, 'pointercancel', { pointerId: 1 });
  assert.equal(walk.held.size, 0);
  fire(canvas, 'pointerdown', { pointerId: 3, clientX: 96, clientY: 42 });
  fire(canvas, 'pointerup', { pointerId: 3 });
  assert.equal(prompts, 1);
  controller.abort();
  fire(root, 'keydown', { code: 'KeyW' });
  assert.equal(walk.held.size, 0);
});
