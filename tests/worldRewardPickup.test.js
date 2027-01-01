import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INVENTORY_KEYS } from '../scripts/inventoryModel.js';
import { reconcileSalvageInventory } from '../scripts/salvageLedger.js';
import { writeRoomSaveAtomic } from '../scripts/server/roomSaveFile.js';
import { createWorldRewardPickup, readWorldRewardReceipt } from '../scripts/server/worldRewardPickup.js';
import { createDrops } from '../scripts/worldWorkshop/drops.js';

function fixture() {
  const session = {profileKey: 'owner', savedSequence: 10};
  const player = {
    saveSession: session, saveSessionToken: 'token', worldRulesV2: true,
    x: 0, y: 6, z: 0, name: '玩家',
  };
  const inventory = Object.fromEntries(INVENTORY_KEYS.map(key => [key, 0]));
  inventory.iron = 3;
  const room = {
    worldMode: 'freeplay',
    profiles: new Map([['owner', {inventory, salvageLedger: {}}]]),
  };
  const writes = [];
  const ctx = {
    room,
    activeOwner: p => player === p && p.saveSession === session ? 'owner' : null,
    ownsProfileWrite: (p, key, msg) => p.saveSessionToken === msg.saveSession && !p.lostLease,
    readProfileForSave(key, payload, name) {
      const ledger = room.profiles.get(key)?.salvageLedger ?? {};
      const patch = reconcileSalvageInventory(payload.inventory, payload.salvageLedger, ledger);
      return {name, inventory: {...payload.inventory, ...patch}, salvageLedger: ledger};
    },
    saveRoom() {
      writes.push(structuredClone({session, profile: room.profiles.get('owner')}));
      return 1;
    },
  };
  const msg = {
    type: 'world_workshop', action: 'pickup', saveSequence: 11, saveSession: 'token',
    inventory: {...inventory}, salvageLedger: {}, dropId: 'run:1', requestId: 'pick-1',
  };
  const drop = {id: 'run:1', item: 'iron', amount: 1};
  const profile = () => room.profiles.get('owner');
  return {ctx, msg, drop, player, profile, session, room, writes};
}

test('MW2-04 · account, session, mode, life, drop and complete inventory are required for a credit', () => {
  const {ctx, msg, drop, player, profile, session, room, writes} = fixture();
  const pickup = createWorldRewardPickup(ctx);
  assert.equal(pickup({...player}, msg, drop).ok, false);
  for (const key of ['isDead', 'pvpDead', 'arenaInside', 'lostLease']) {
    player[key] = true;
    assert.equal(pickup(player, msg, drop).ok, false);
    player[key] = false;
  }
  player.worldRulesV2 = false;
  assert.equal(pickup(player, msg, drop).ok, false);
  player.worldRulesV2 = true;
  room.worldMode = 'survival';
  assert.equal(pickup(player, msg, drop).ok, false);
  room.worldMode = 'freeplay';
  for (const invalid of [
    {saveSequence: 10}, {saveSequence: 11.5}, {saveSession: 'another'}, {saveSession: undefined},
    {dropId: 'not-this-drop'}, {dropId: null}, {requestId: ''}, {requestId: 'a'.repeat(129)},
    {inventory: {iron: 10}}, {inventory: {...msg.inventory, iron: -1}},
    {salvageLedger: undefined}, {salvageLedger: {iron: '0'}},
  ]) assert.equal(pickup(player, {...msg, ...invalid}, drop).ok, false);
  for (const invalid of [{item: 'diamond'}, {amount: 0}, {amount: 4}, {amount: 0.5}])
    assert.equal(pickup(player, msg, {...drop, ...invalid}).ok, false);
  assert.equal(pickup(player, msg).reason, 'unavailable');
  assert.equal(profile().inventory.iron, 3);
  assert.equal(session.savedSequence, 10);
  assert.equal(writes.length, 0);
});

test('MW2-04 · drop collection commits once after failed disk write and a retry of the same request', () => {
  const {ctx, msg, player, profile, session, writes} = fixture();
  const drops = createDrops({runId: 'run', limits: {}, now: () => 0, random: () => 0});
  drops.roll({item: 'iron', chance: 50, amount: 1}, {
    source: 'natural', kind: 'mine', target: 'ironOre', x: 0, y: 5, z: 0,
  });
  const initial = profile();
  const before = structuredClone(session);
  const pickup = createWorldRewardPickup({...ctx, saveRoom: () => {
    ctx.saveRoom();
    return writes.length === 1 ? null : 1;
  }});
  const claim = () => {
    const cached = pickup(player, msg);
    if (cached.reason !== 'unavailable') return cached;
    return drops.pickup(msg.dropId, player, drop => pickup(player, msg, drop));
  };
  assert.equal(claim().reason, 'save_failed');
  assert.equal(profile(), initial);
  assert.deepEqual(session, before);
  assert.equal(drops.list().length, 1);
  assert.ok(claim().ok);
  assert.deepEqual(writes[0], writes[1]);
  assert.equal(drops.list().length, 0);
  assert.equal(claim().duplicate, true);
  assert.equal(writes.length, 2);
  assert.equal(profile().inventory.iron, 4);
  assert.equal(profile().salvageLedger.iron, 1);
  assert.equal(session.savedSequence, 11);
});

test('MW2-04 · persistent session receipt survives atomic save and reload without granting a second item', t => {
  const directory = mkdtempSync(join(tmpdir(), 'world-reward-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const path = join(directory, 'room.json');
  const {ctx, msg, drop, player, profile, session} = fixture();
  const pickup = createWorldRewardPickup({...ctx, saveRoom: () => {
    writeRoomSaveAtomic(path, {session, profile: profile()});
    return 1;
  }});
  const reward = pickup(player, {...msg, item: 'diamond', amount: 999}, drop);
  assert.equal(reward.item, 'iron');
  assert.equal(reward.amount, 1);
  assert.equal(profile().inventory.diamond, 0);
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  const restored = fixture();
  restored.session.savedSequence = saved.session.savedSequence;
  restored.session.worldRewardReceipt = readWorldRewardReceipt(saved.session.worldRewardReceipt, saved.session.savedSequence);
  restored.room.profiles.set('owner', saved.profile);
  const replay = createWorldRewardPickup(restored.ctx);
  const reply = replay(restored.player, msg);
  assert.equal(reply.duplicate, true);
  assert.deepEqual(reply.salvageLedger, {iron: 1});
  assert.equal(restored.profile().inventory.iron, 4);
  for (const changed of [
    {saveSequence: 12}, {dropId: 'run:2', saveSequence: 12}, {requestId: 'r2', saveSequence: 12},
  ]) assert.equal(replay(restored.player, {...msg, ...changed}, drop).ok, false);
  assert.equal(restored.writes.length, 0);
});

test('MW2-04 · stale profile patches retain ordinary mining and all committed rewards exactly once', () => {
  const {ctx, player, msg, drop, session, profile} = fixture();
  const pickup = createWorldRewardPickup(ctx);
  const first = pickup(player, msg, drop);
  const secondMsg = {...msg, dropId: 'run:2', requestId: 'pick-2', saveSequence: 12,
    inventory: {...msg.inventory, iron: 5}};
  const second = pickup(player, secondMsg, {...drop, id: secondMsg.dropId, amount: 2});
  assert.equal(second.ok, true);
  assert.equal(profile().inventory.iron, 8);
  assert.deepEqual(profile().salvageLedger, {iron: 3});
  assert.equal(ctx.readProfileForSave('owner', secondMsg, player.name).inventory.iron, 8);
  assert.equal(ctx.readProfileForSave('owner', {
    inventory: {...msg.inventory, iron: 6}, salvageLedger: first.salvageLedger,
  }, player.name).inventory.iron, 8);
  const client = {iron: 5};
  Object.assign(client, reconcileSalvageInventory(client, {}, second.salvageLedger));
  Object.assign(client, reconcileSalvageInventory(client, second.salvageLedger, second.salvageLedger));
  assert.equal(client.iron, 8);
  assert.equal(pickup(player, msg, drop).ok, false);
  assert.equal(session.savedSequence, 12);
});

test('MW2-04 · exceptions roll back both new and existing slots without altering a prior receipt', () => {
  for (const fresh of [false, true]) {
    const {ctx, msg, drop, player, session, profile, room} = fixture();
    if (fresh) room.profiles.clear();
    else session.worldRewardReceipt = {requestId: 'first', dropId: 'run:0', sequence: 10, item: 'coal', amount: 3};
    const snapshot = structuredClone({session, profile: profile()});
    const pickup = createWorldRewardPickup({...ctx, saveRoom() { throw new Error('disk busy'); }});
    assert.equal(pickup(player, msg, drop).reason, 'save_failed');
    assert.deepEqual({session, profile: profile()}, snapshot);
  }
});

test('MW2-04 · malformed receipts and ledger or inventory overflow cannot create items', () => {
  const {ctx, msg, drop, player, writes} = fixture();
  const receipt = {requestId: 'r', dropId: 'run:1', item: 'stone', amount: 2, sequence: 4};
  assert.deepEqual(readWorldRewardReceipt({...receipt, unexpected: true}, 4), receipt);
  for (const invalid of [
    {item: 'diamond'}, {dropId: 'bad id'}, {amount: 5}, {sequence: 0}, {sequence: 5}, {requestId: null},
  ]) assert.equal(readWorldRewardReceipt({...receipt, ...invalid}, 4), undefined);
  assert.equal(readWorldRewardReceipt(undefined, 4), undefined);
  msg.inventory.iron = Number.MAX_SAFE_INTEGER;
  assert.equal(createWorldRewardPickup(ctx)(player, msg, drop).ok, false);
  const overflow = createWorldRewardPickup({...ctx, readProfileForSave() {
    return {inventory: {iron: 0}, salvageLedger: {iron: Number.MAX_SAFE_INTEGER}};
  }});
  assert.equal(overflow(player, msg, drop).ok, false);
  assert.equal(writes.length, 0);
});
