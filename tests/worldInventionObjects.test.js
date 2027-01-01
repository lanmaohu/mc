import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { Scene, Texture, TextureLoader } from 'three';
import { createServer } from 'vite';
import { updateFeedback } from '../scripts/combatFeedback.js';
import { createRoomCombat } from '../scripts/server/roomCombat.js';
import { createRoomEncounters } from '../scripts/server/worldEncounters.js';
import { terrainBlocks } from '../scripts/voxelTerrain.js';
import { blockEvent } from '../scripts/worldWorkshop/events.js';
import { createSoloEncounters } from '../scripts/worldWorkshop/soloEncounters.js';

const diamond = { head: 'diamondHelmet', chest: 'diamondChestplate', legs: 'diamondLeggings', feet: 'diamondBoots' };
const base = { x: 160, y: 12, z: 160 };
const pose = { x: 161, y: 13.25, z: 160 };
const build = (cell, target = 'sand') => blockEvent({
  ...cell, id: 1, action: 'place', before: 0, after: terrainBlocks[target].id
});
const spike = {
  kind: 'block', name: '覆莓棘', shape: 'plant', color: '#60ce71', delay: 10, duration: 15, rest: 10,
  radius: 1, effects: [{ kind: 'damage', amount: 5 }]
};
const gate = {
  kind: 'block', name: '月弧门', shape: 'ring', color: '#5db7fc', delay: 0, duration: 0, rest: 0, radius: 3,
  effects: [{ kind: 'heal', amount: 10 }, { kind: 'speed', percent: 25, duration: 10 }, { kind: 'vision', duration: 6 }]
};

function fixture() {
  let clock = 0;
  const room = {
    players: new Map(), blockChanges: new Map(), profiles: new Map(), personalScores: new Map(),
    homes: { plots: [] }, worldRules: { playing: p => p.isActive && !p.workshopPaused && !p.isDead && !p.inGame }
  };
  const sent = [];
  const sendJson = (id, msg) => sent.push({ id, ...msg });
  room.combatRuntime = createRoomCombat({
    room, sendJson, activeOwner: p => p.id, saveRoom: () => room.fail ? null : true,
    publishPlayer() {}, publishScores: () => assert.fail('environmental damage transferred scores')
  });
  const encounters = createRoomEncounters(room, { now: () => clock, sendJson });
  function add(id) {
    const p = { id, socket: id, joined: true, combatSupported: true, isActive: true, ...pose };
    room.players.set(id, p);
    room.profiles.set(id, { health: 100 });
    room.personalScores.set(id, 500);
    room.combatRuntime.loadPlayer(p, room.profiles.get(id));
    return p;
  }
  const owner = add('owner');
  function set({ x, y, z }, blockId) {
    room.blockChanges.set([x, y, z].join(), { x, y, z, blockId });
  }
  function place(effect = spike, target = 'sand', dx = 0, runId = 'test') {
    const cell = { ...base, x: base.x + dx };
    set(cell, terrainBlocks[target].id);
    set({ ...cell, y: cell.y + 1 }, 0);
    return encounters.apply(effect, { player: owner, runId, event: build(cell, target) });
  }
  const views = () => sent.filter(msg => msg.type === 'workshop_objects' && msg.id === owner.id);
  const aura = p => sent.findLast(msg => msg.type === 'workshop_aura' && msg.id === p.id)?.effects;
  const at = time => {
    clock = time;
    encounters.tick();
    return views().at(-1)?.objects;
  };
  return { room, owner, add, encounters, sent, views, aura, place, set, at };
}

test('IN-2 | waiting, active, rest, regrowth and skipped cycles use wall time without queued hits', () => {
  const { owner, place, views, at } = fixture();
  assert.ok(place().ok);
  const { color, shape, radius, name } = spike;
  const expected = (stage, remaining) => [{ ...base, y: 13, name, color, shape, stage, remaining, radius }];
  assert.deepEqual(at(0), expected('waiting', 10));
  assert.deepEqual(at(999), expected('waiting', 10));
  assert.equal(views().length, 1);
  assert.deepEqual(at(9_999), expected('waiting', 1));
  assert.equal(owner.hp, 100);
  assert.deepEqual(at(10_000), expected('active', 15));
  assert.equal(owner.hp, 95);
  assert.deepEqual(at(24_999), expected('active', 1));
  assert.deepEqual(at(25_000), expected('rest', 10));
  assert.deepEqual(at(34_999), expected('rest', 1));
  assert.equal(owner.hp, 95);
  assert.deepEqual(at(35_000), expected('active', 15));
  assert.equal(owner.hp, 90);
  const count = views().length;
  assert.deepEqual(at(135_000), expected('active', 15));
  assert.equal(owner.hp, 85);
  assert.equal(views().length, count);
  assert.deepEqual(at(200_000), expected('rest', 10));
  assert.equal(owner.hp, 85);
});

test('IN-2 | initial delay, active window and later rests can differ, and delayed permanent blocks stay on', () => {
  const { owner, place, at } = fixture();
  place({ ...spike, delay: 3, duration: 2, rest: 5 });
  place({ ...gate, delay: 4, effects: [{ kind: 'vision', duration: 1 }] }, 'stone', 2);
  const stages = time => at(time).map(({ stage, remaining }) => [stage, remaining]);
  assert.deepEqual(stages(0), [['waiting', 3], ['waiting', 4]]);
  assert.deepEqual(stages(3000), [['active', 2], ['waiting', 1]]);
  assert.deepEqual(stages(5000), [['rest', 5], ['active', 0]]);
  assert.deepEqual(stages(9999), [['rest', 1], ['active', 0]]);
  assert.equal(owner.hp, 95);
  assert.deepEqual(stages(10000), [['active', 2], ['active', 0]]);
  assert.equal(owner.hp, 90);
});

test('IN-2/4 | configurable objects damage each eligible player once per contact, with named feedback', () => {
  const { owner, add, place, at, sent, views } = fixture();
  const peer = add('peer');
  peer.x = 159;
  place();
  const second = { ...spike, name: '三角钟', shape: 'cube', effects: [{ kind: 'damage', amount: 13 }] };
  place(second, 'stone', 2);
  at(10_000);
  assert.deepEqual([owner.hp, peer.hp], [82, 95]);
  assert.deepEqual(sent.findLast(msg => msg.type === 'workshop_objects' && msg.id === peer.id).objects,
    views().at(-1).objects);
  const messages = () => sent.filter(msg => msg.type === 'combat_state');
  assert.deepEqual(messages().map(m => [m.id, m.hp, m.version, m.hit.name, m.hit.amount]),
    [['owner', 95, 2, spike.name, 5], ['peer', 95, 2, spike.name, 5], ['owner', 82, 3, second.name, 13]]);
  assert.equal(updateFeedback(null, messages()[2].hit, 0).rows[0].text, '三角钟 −13');
  owner.workshopPaused = true;
  peer.x = 158.999;
  at(10_010);
  owner.workshopPaused = false;
  peer.x = 159 + 1e-10;
  at(10_020);
  assert.deepEqual([owner.hp, peer.hp], [82, 90]);
  peer.x = 160;
  at(10_030);
  assert.equal(messages().length, 4);
  assert.equal(views().length, 3);
});

test('IN-2/4 | multi-effect entry heals and privately grants timed bonuses to visitors, never repeating while still', () => {
  const { owner, add, place, at, aura, sent } = fixture();
  const peer = add('guest');
  owner.x = 164;
  peer.x = 157;
  peer.hp = 60;
  assert.ok(place(gate, 'dirt').ok);
  assert.equal(at(0)[0].remaining, 0);
  assert.equal(peer.hp, 70);
  assert.equal(aura(owner), undefined);
  assert.deepEqual(aura(peer), [
    { effect: 'speed', percent: 25, remaining: 10 }, { effect: 'vision', percent: 0, remaining: 6 }
  ]);
  const before = sent.length;
  at(999);
  assert.equal(sent.length, before);
  at(6000);
  assert.deepEqual(aura(peer), [{ effect: 'speed', percent: 25, remaining: 4 }]);
  at(10000);
  assert.deepEqual(aura(peer), []);
  assert.equal(peer.hp, 70);
  peer.x = 156;
  at(11000);
  peer.x = 157;
  at(12000);
  assert.equal(peer.hp, 80);
  peer.x = 156;
  at(13000);
  assert.equal(aura(peer)[0].remaining, 9);
  peer.x = 157;
  at(13050);
  assert.equal(peer.hp, 80); // Quick re-entry cannot bypass the healing interval.
  assert.equal(aura(peer)[0].remaining, 10);
});

test('IN-2/4 | strongest live aura wins, removal exposes remaining weaker time, stop clears immediately', () => {
  const { owner, encounters, at, place, aura, set } = fixture();
  place(gate, 'tree');
  const stronger = {
    ...gate, name: '晴空塔', shape: 'pillar', effects: [
      { kind: 'speed', percent: 40, duration: 5 }, { kind: 'jump', percent: 30, duration: 10 }
    ]
  };
  place(stronger, 'dirt', 2, 'second');
  at(0);
  assert.deepEqual(aura(owner).map(b => b.percent), [40, 0, 30]);
  at(5000);
  assert.deepEqual(aura(owner).map(b => b.percent), [25, 0, 30]);
  set({ ...base, x: 162, y: 13 }, terrainBlocks.torch.id);
  at(5100);
  assert.deepEqual(aura(owner).map(b => b.effect), ['speed', 'vision']);
  encounters.stop('test');
  assert.deepEqual(aura(owner), []);
  assert.deepEqual(at(6000), []);
});

test('IN-4 | other floors, protected targets, menus, death and mini-games skip effects', () => {
  const { room, owner, place, at } = fixture();
  room.homes.plots.push({ x: 171, z: 160 });
  assert.ok(place().ok);
  at(10_000);
  owner.x = 160;
  owner.y = 16.25;
  at(10_050);
  owner.y = 12.25;
  at(10_100);
  owner.y = 14.25;
  for (const flag of ['isDead', 'workshopPaused', 'inGame']) {
    owner[flag] = true;
    at(10_200);
    owner[flag] = false;
  }
  assert.equal(owner.hp, 100);
  at(10_400);
  assert.equal(owner.hp, 95);
  room.homes.plots[0].x = 170;
  assert.deepEqual(at(35_000), []);
  assert.equal(owner.hp, 95);
});

test('IN-4 | protection, armor, atomic save rollback and named death without score transfer', () => {
  const { room, owner, sent, place, at } = fixture();
  const profile = () => room.profiles.get(owner.id);
  Object.assign(profile(), { armor: diamond, potionEffects: { resistancePotion: Date.now() + 60_000 } });
  place();
  at(10_000);
  assert.equal(sent.at(-1).shield, 'self');
  profile().potionEffects = {};
  at(11_000);
  assert.equal(owner.hp, 100);
  room.fail = true;
  at(35_000);
  assert.equal(sent.at(-1).reason, 'save_failed');
  assert.deepEqual([owner.hp, owner.combatVersion, profile().health], [100, 1, 100]);
  room.fail = false;
  at(60_000);
  assert.deepEqual([owner.hp, owner.combatVersion, profile().health], [98, 2, 98]);
  owner.hp = 1;
  at(85_000);
  assert.deepEqual(sent.at(-1).hit, { kind: 'workshop', name: spike.name, amount: 1 });
  assert.equal(sent.at(-1).source, spike.name);
  assert.equal(sent.at(-1).points, undefined);
  assert.deepEqual([owner.hp, owner.pvpDead, profile().pvpDeath], [0, true, spike.name]);
  assert.deepEqual([...room.personalScores], [['owner', 500]]);
  room.combatRuntime.handle(owner, { type: 'combat_respawn' });
  assert.deepEqual([owner.hp, owner.isDead, profile().pvpDeath], [100, false, null]);
});

test('IN-4 | committed matching material, free space, edit identity and room-wide cap', () => {
  const { encounters, owner, set, at, place, views } = fixture();
  const apply = event => encounters.apply(spike, { player: owner, runId: 'run', event });
  set(base, terrainBlocks.stone.id);
  assert.ok(!apply(build(base)).ok);
  set(base, terrainBlocks.sand.id);
  const above = { ...base, y: base.y + 1 };
  set(above, terrainBlocks.cactus.id);
  assert.ok(!apply(build(base)).ok);
  set(above, 0);
  for (const patch of [{ target: 'tree' }, { source: 'natural' }, { kind: 'kill' }, { y: 12.5 }, { y: 31 }]) {
    assert.ok(!apply({ ...build(base), ...patch }).ok);
  }
  assert.equal(views().length, 0);
  assert.ok(apply(build(base)).ok);
  assert.ok(!apply(build(base)).ok);
  set(base, 0);
  set(base, terrainBlocks.sand.id);
  assert.deepEqual(at(10_000), []);
  for (let i = 0; i < 20; i++) assert.ok(place(spike, 'tree', i).ok);
  assert.match(place(gate, 'dirt', 20).message, /20/);
  set(base, 0);
  assert.ok(place(gate, 'stone', 21).ok);
  assert.equal(at(10_001).length, 20);
});

test('IN-2/4 | real solo player can receive two hits, then removing the base or dying clears temporary data', async t => {
  const vite = await createServer({ configFile: false,
    server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null } });
  t.after(() => vite.close());
  t.mock.method(TextureLoader.prototype, 'load', () => new Texture());
  const { Player } = await vite.ssrLoadModule('/scripts/player.js');
  const { document, window } = globalThis;
  t.after(() => Object.assign(globalThis, { document, window }));
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { getElementById: () => null, querySelectorAll: () => [] });
  globalThis.document.body = { ownerDocument: globalThis.document };
  let time = 0, edit;
  const world = {
    chunkSize: { height: 32 }, getTerrainBlockId: (_, y) => y === base.y ? terrainBlocks.sand.id : 0,
    addBlockChangeListener(fn) { edit = fn; }
  };
  const player = new Player(new Scene(), world);
  player.position.copy(pose);
  player.fallbackActive = true;
  const views = [], hits = [], auras = [];
  player.hud = { showHit: hit => hits.push(hit), flashDamage() {} };
  const e = createSoloEncounters({
    mobManager: { world, mobs: [] }, player, now: () => time,
    drawObjects: objects => views.push(objects), onAura: effects => auras.push(effects)
  });
  const runId = 'solo';
  player.onDeath = cause => { assert.equal(cause, spike.name); e.stop(runId); };
  const card = { ...spike, effects: [...spike.effects, { kind: 'vision', duration: 5 }] };
  for (const x of [160, 162]) assert.ok(e.apply(card, { runId, event: build({ ...base, x }) }).ok);
  time = 10_000;
  e.tick();
  assert.equal(player.health, 90);
  assert.deepEqual(hits.map(h => h.name), [spike.name, spike.name]);
  assert.deepEqual(auras.at(-1), [{ effect: 'vision', percent: 0, remaining: 5 }]);
  edit(162, 12, 160, 0);
  assert.equal(views.at(-1).length, 1);
  player.health = 5;
  time = 35_000;
  e.tick();
  assert.ok(player.isDead);
  assert.deepEqual(views.at(-1), []);
  assert.deepEqual(auras.at(-1), []);
});
