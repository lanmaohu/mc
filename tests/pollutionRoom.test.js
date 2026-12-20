import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';
import { pollutionReadCells } from '../scripts/pollutionRules.js';
import { PollutionController } from '../scripts/pollutionController.js';
import { readPollutionState } from '../scripts/pollutionState.js';

const target = { x: 43, y: 21, z: 30 };
const pose = { x: 43, y: 22.25, z: 32.5, isActive: true, isDead: false };
const key = ({ x, y, z }) => `${x},${y},${z}`;
const initialBlocks = [[43, 20, 30, 1], [44, 20, 30, 3], [43, 20, 29, 5]];

class RoomSocket extends EventEmitter {
  writable = true;
  messages = [];
  setNoDelay() {}
  write(frame) {
    if (!Buffer.isBuffer(frame) || frame[0] !== 0x81) return;
    const size = frame[1] & 127;
    const offset = size < 126 ? 2 : size === 126 ? 4 : 10;
    this.messages.push(JSON.parse(frame.subarray(offset).toString()));
  }
  last(type) { return this.messages.findLast(message => message.type === type); }
  send(type, fields = {}) {
    const body = Buffer.from(JSON.stringify({ type, ...fields }));
    const header = body.length < 126 ? Buffer.from([0x81, body.length]) :
      Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
    this.emit('data', Buffer.concat([header, body]));
  }
  close() { this.writable = false; this.emit('close'); }
}

function fixture(t, saved = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mc-pollution-'));
  const saveDir = join(root, 'saves');
  const file = join(saveDir, 'room_pollution.json');
  mkdirSync(saveDir);
  writeFileSync(file, JSON.stringify({ blocks: initialBlocks, ...saved }));
  let server;
  let sockets = [];
  function restart() {
    for (const socket of sockets) socket.close();
    sockets = [];
    server?.emit('close');
    server = new EventEmitter();
    attachMultiplayerWebSocket(server, { saveDir });
  }
  restart();
  t.after(() => {
    server.emit('close');
    rmSync(root, { recursive: true, force: true });
  });
  return {
    read: () => JSON.parse(readFileSync(file, 'utf8')),
    restart,
    failWrites(callback) {
      const held = join(root, 'held');
      renameSync(saveDir, held);
      writeFileSync(saveDir, '');
      try { callback(); }
      finally {
        rmSync(saveDir);
        renameSync(held, saveDir);
      }
    },
    connect(name, saveSession) {
      const socket = new RoomSocket();
      sockets.push(socket);
      server.emit('upgrade', {
        url: '/mp-ws?room=pollution', headers: { 'sec-websocket-key': 'test' }
      }, socket, Buffer.alloc(0));
      socket.send('join', { name, saveSession, profileSaveSessions: true, retrySafeSaveSessions: true });
      socket.send('player_update', pose);
      return socket;
    }
  };
}

function request(socket, action, requestId, seq, inventory, placed = 0, mined = 0) {
  return {
    action, requestId, target, saveSequence: seq, saveSession: socket.last('init').saveSession,
    inventory: { pollution: inventory }, pollutionLedger: { placed, mined },
    health: 100, position: pose
  };
}

function confirm(host, blockId = 0) {
  const { requestId, targetId } = host.last('pollution_place_check');
  host.send('pollution_place_result', { requestId, targetId, blockId });
}

function terrain(saved) {
  return new Map(saved.blocks.map(([x, y, z, blockId]) => [key({ x, y, z }), blockId]));
}

function step(saved, job) {
  const cells = terrain(saved);
  return { id: job.id, round: job.round, cells: pollutionReadCells(job).map(cell => cells.get(key(cell)) ?? 0) };
}

test('a durable placement transfers to the next host, rejects stale terrain and settles once through restart', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const app = fixture(t);
  const host = app.connect('Host');
  const guest = app.connect('Guest');
  const token = guest.last('init').saveSession;
  const place = request(guest, 'place', 'one', 1, 1);
  guest.send('pollution_action', place);
  confirm(host);
  assert.equal(guest.last('pollution_result').ok, true);
  guest.send('pollution_action', place);
  const job = app.read().pollution.jobs[0];
  assert.equal(app.read().profiles.GUEST.inventory.pollution, 0);
  assert.equal(job.dueAt, now + 1000);
  assert.equal(terrain(app.read()).get(key(target)), 21);
  host.close();
  assert.equal(guest.last('host_change').hostId, guest.last('init').selfId);
  guest.send('pollution_step', step(app.read(), job));
  assert.equal(terrain(app.read()).get(key(target)), 21);

  app.restart();
  const returned = app.connect('Guest', token);
  assert.deepEqual(returned.last('init').pollution.jobs[0], job);
  assert.equal(returned.last('init').pollutionReceipt.id, 'one');
  now += 1000;
  const stale = step(app.read(), job);
  returned.send('block_change', { x:44, y:20, z:30, blockId:2 });
  returned.send('pollution_step', stale);
  assert.equal(app.read().pollution.jobs[0].round, 0);
  const updated = { ...stale, cells: stale.cells.map((id, index) =>
    key(pollutionReadCells(job)[index]) === '44,20,30' ? 2 : id) };
  app.failWrites(() => returned.send('pollution_step', updated));
  assert.equal(terrain(app.read()).get(key(target)), 21);
  returned.send('pollution_step', updated);
  const settled = app.read();
  const outcome = terrain(settled);
  assert.equal(outcome.get(key(target)), 1);
  assert.equal(outcome.get('43,20,29'), 5);
  assert.ok([1,21].includes(outcome.get('44,20,30')));
  returned.send('pollution_step', updated);
  assert.deepEqual(app.read().pollution.jobs, settled.pollution.jobs);
  returned.send('save_progress', { ...place, saveSequence: 2, name:'Guest', manual:true });
  assert.equal(app.read().profiles.GUEST.inventory.pollution, 0);
});

test('blocked and unwritable placements retain inventory, and mining a pending source recovers once', t => {
  const app = fixture(t);
  const host = app.connect('Host');
  const guest = app.connect('Guest');
  const place = request(guest, 'place', 'first', 1, 1);
  guest.send('pollution_action', place);
  confirm(host, 3);
  assert.equal(guest.last('pollution_result').ok, false);
  guest.send('pollution_action', place);
  app.failWrites(() => confirm(host));
  assert.equal(guest.last('pollution_result').ok, false);
  assert.equal(terrain(app.read()).has(key(target)), false);
  guest.send('pollution_action', place);
  confirm(host);
  const job = app.read().pollution.jobs[0];
  const mine = request(guest, 'break', 'mine', 2, 0, 1);
  guest.send('pollution_action', mine);
  guest.send('pollution_action', mine);
  assert.equal(app.read().profiles.GUEST.inventory.pollution, 1);
  assert.equal(terrain(app.read()).get(key(target)), 0);
  assert.deepEqual(app.read().pollution.jobs, []);
  host.send('pollution_step', step(app.read(), job));
  assert.equal(terrain(app.read()).get('44,20,30'), 3);
});

test('offline reload reconciles a saved terrain placement once after the profile write fails', t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  const disk = {
    state: readPollutionState(), terrain: terrain({ blocks: initialBlocks }), inventory: 1, receipts: new Set()
  };
  let failProfile = true;
  let failWorld = false;
  let failRollback = false;
  function open() {
    const view = new Map(disk.terrain);
    const world = {
      offlinePollution: structuredClone(disk.state),
      canEditTerrain: () => true,
      getTerrainBlockId(x, y, z) { return view.get(key({ x, y, z })) ?? 0; }
    };
    const player = { playerName:'Solo', isActive:true, inventory:{ pollution:disk.inventory } };
    const saveManager = {
      profileHydrated: true,
      stageOfflinePollution: () => true,
      commitOfflinePollution(tx) {
        if (failProfile) return null;
        if (disk.receipts.has(tx.id)) return false;
        disk.receipts.add(tx.id);
        disk.inventory += tx.delta;
        player.inventory.pollution = disk.inventory;
        return true;
      }
    };
    const mpClient = {
      connected: false, hasSharedWorld: false,
      canUseOfflineTnt: () => true,
      saveLocalCastleWorld(edits) {
        if (failWorld || (failRollback && disk.state.transactions.length &&
            !world.offlinePollution.transactions.length)) return false;
        disk.state = structuredClone(world.offlinePollution);
        for (const edit of edits) disk.terrain.set(key(edit), edit.blockId);
        return true;
      },
      applyTntEdits(edits) { for (const edit of edits) view.set(key(edit), edit.blockId); }
    };
    const controller = new PollutionController({ world, player, mpClient, saveManager, hud:{showToast(){}} });
    return { controller, player };
  }

  const first = open();
  failWorld = true;
  assert.equal(first.controller.act('place', target), false);
  assert.equal(disk.inventory, 1);
  assert.equal(disk.terrain.has(key(target)), false);
  failWorld = false;
  assert.equal(first.controller.act('place', target), false);
  assert.equal(disk.state.transactions.length, 0);
  assert.equal(disk.terrain.get(key(target)), 0);
  assert.equal(disk.inventory, 1);

  failRollback = true;
  assert.equal(first.controller.act('place', target), false);
  assert.equal(first.controller.act('place', target), false);
  assert.equal(disk.inventory, 1);
  assert.equal(disk.state.transactions.length, 1);
  now += 1000;
  first.controller.update();
  assert.equal(disk.terrain.get(key(target)), 21);
  failProfile = false;
  failRollback = false;
  const restarted = open();
  restarted.controller.update();
  assert.equal(disk.inventory, 0);
  assert.equal(disk.receipts.size, 1);
  assert.equal(disk.terrain.get(key(target)), 1);
  assert.equal(disk.state.transactions.length, 0);
  open().controller.update();
  assert.equal(disk.inventory, 0);
  assert.equal(disk.receipts.size, 1);
});

test('competing placements only deduct one item at the shared target', t => {
  const app = fixture(t);
  const host = app.connect('Host');
  const one = app.connect('One');
  const other = app.connect('Other');
  one.send('pollution_action', request(one, 'place', 'one', 1, 1));
  const firstCheck = host.last('pollution_place_check');
  other.send('pollution_action', request(other, 'place', 'other', 1, 1));
  const secondCheck = host.last('pollution_place_check');
  host.send('pollution_place_result', { requestId:firstCheck.requestId, targetId:firstCheck.targetId, blockId:0 });
  host.send('pollution_place_result', { requestId:secondCheck.requestId, targetId:secondCheck.targetId, blockId:0 });
  assert.equal(one.last('pollution_result').ok, true);
  assert.equal(other.last('pollution_result').ok, false);
  assert.equal(app.read().profiles.ONE.inventory.pollution, 0);
  assert.equal(app.read().profiles.OTHER, undefined);
  assert.equal(app.read().pollution.jobs.length, 1);
});

test('mining a continued source preserves the block changed in the earlier round', t => {
  const app = fixture(t, {
    blocks: [...initialBlocks, [43, 21, 30, 21], [44, 20, 31, 1]],
    pollution: { jobs: [{ id:'round-two', position:target, seed:3, dueAt:Date.now()+30000,
      templateId:1, round:1 }] }
  });
  const socket = app.connect('Miner');
  const pending = app.read().pollution.jobs[0];
  socket.send('pollution_action', request(socket, 'break', 'stop', 1, 0));
  assert.equal(socket.last('pollution_result').ok, true);
  socket.send('pollution_step', step(app.read(), pending));
  assert.equal(terrain(app.read()).get('44,20,31'), 1);
  assert.equal(terrain(app.read()).get(key(target)), 0);
  assert.deepEqual(app.read().pollution.jobs, []);
  assert.equal(app.read().profiles.MINER.inventory.pollution, 1);
});

test('digging and replacing a source in one tick cannot settle the previous chain', t => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const old = { id:'old', position:target, seed:3, dueAt:now+1000, templateId:null, round:0 };
  const app = fixture(t, { blocks:[...initialBlocks, [43,21,30,21]], pollution:{jobs:[old]} });
  const digger = app.connect('Digger');
  const planter = app.connect('Planter');
  const before = step(app.read(), old);
  const rejected = request(planter, 'place','occupied',1,1);
  planter.send('pollution_action', rejected);
  assert.equal(planter.last('pollution_result').ok, false);
  now += 1000;
  const mine = request(digger,'break','dig',1,0);
  digger.send('pollution_action',mine);
  planter.send('pollution_action',request(planter,'place','replacement',2,1));
  digger.send('pollution_step',before);
  assert.equal(terrain(app.read()).get('44,20,30'),3);
  const replacement = app.read().pollution.jobs[0];
  assert.equal(replacement.round,0);
  assert.notEqual(replacement.id,old.id);
  assert.equal(replacement.dueAt,now+1000);
  assert.equal(app.read().profiles.DIGGER.inventory.pollution,1);
  assert.equal(app.read().profiles.PLANTER.inventory.pollution,0);
  digger.send('pollution_action',mine);
  assert.equal(app.read().profiles.DIGGER.inventory.pollution,1);
});

test('when the scheduled conversion arrives before mining, the former source cannot refund pollution', t => {
  const old = { id:'finished', position:target, seed:3, dueAt:Date.now()-2, templateId:null, round:0 };
  const app = fixture(t, { blocks:[...initialBlocks, [43,21,30,21]], pollution:{jobs:[old]} });
  const host = app.connect('Host');
  const digger = app.connect('Digger');
  host.send('pollution_step',step(app.read(),old));
  digger.send('pollution_action',request(digger,'break','late',1,0));
  assert.equal(digger.last('pollution_result').ok,false);
  assert.equal(terrain(app.read()).get(key(target)),1);
  assert.equal(app.read().profiles.DIGGER,undefined);
});
