// node benchmarks/roomSave.mjs /path/to/first-batch-checkout
// Explicit local benchmark only. Uses synthetic saves, loopback WebSockets and two temp copies.
// VERIFY=1 checks each complete file against uncached JSON outside the timed section.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { setImmediate as nextTurn } from 'node:timers/promises';

const baseline = resolve(process.argv[2]);
const git = (...args) => execFileSync('git', ['-C', baseline, ...args], { encoding: 'utf8' }).trim();
assert.equal(git('rev-parse', 'HEAD'), '29c9c0491e2358ebb25e02af6529beb0a059bbec');
assert.equal(git('status', '--short', '--', 'scripts'), '');
const dir = fs.mkdtempSync(join(tmpdir(), 'mc-comparison-'));
const verify = process.env.VERIFY === '1';
const sizes = [1000, 10000, 100000, 300000];
const count = 30;
const actions = ['bow_fire', 'combat_throw', 'combat_melee'];
let activeRoom, snapshot, metrics;
globalThis.observeSyntheticSave = (room, payload) => {
  activeRoom = room;
  if (verify) snapshot = payload;
};
const inspect = m => { metrics = m; };
const report = obj => process.stdout.write(JSON.stringify(obj) + '\n');
console.log = () => {}; // suppress normal room logs

async function prepare(label, source) {
  const target = join(dir, label);
  fs.mkdirSync(target);
  fs.cpSync(join(source, 'scripts'), join(target, 'scripts'), { recursive: true });
  fs.copyFileSync(join(source, 'package.json'), join(target, 'package.json'));
  fs.symlinkSync(resolve('node_modules'), join(target, 'node_modules'), 'dir');
  const plugin = join(target, 'scripts/server/mpServerPlugin.js');
  let code = fs.readFileSync(plugin, 'utf8');
  if (label === 'A') {
    code = code.replace('const savedAt = Date.now();\n    const payload', 'const t0 = performance.now(); const savedAt = Date.now();\n    const payload')
      .replace('writeRoomSaveAtomic(filePath, payload);', [
        'const t1 = performance.now(); const encoded = JSON.stringify(payload); const t2 = performance.now();',
        'writeRoomSaveAtomic(filePath, encoded); const t3 = performance.now();',
        'globalThis.measureBaseline({build:t1-t0, encode:t2-t1, write:t3-t2, bytes:0, hit:false, cacheBytes:0});'
      ].join('\n'));
    const writer = join(target, 'scripts/server/roomSaveFile.js');
    const original = fs.readFileSync(writer, 'utf8');
    fs.writeFileSync(writer, original.replace('JSON.stringify(payload)', 'payload'));
    globalThis.measureBaseline = inspect;
  }
  // Same hook in both copies, after the atomic rename.
  fs.writeFileSync(plugin, code.replace('room.savedAt = savedAt;', 'globalThis.observeSyntheticSave(room, payload); room.savedAt = savedAt;'));
  return (await import(pathToFileURL(plugin))).attachMultiplayerWebSocket;
}

const percentile = (rows, key, q) => rows.map(x => x[key]).sort((x,y) => x-y)[Math.ceil(q * rows.length) - 1];
function summary(rows) {
  const result = { n: rows.length, hits: rows.filter(x => x.hit).length };
  for (const key of ['build','encode','cpu','write','ack','bytes','cacheBytes']) {
    result[key] = [0.5,0.95].map(q => +percentile(rows,key,q).toFixed(4));
  }
  return result;
}
async function compare(attach, label, size, round) {
  const saveDir = fs.mkdtempSync(join(dir, 'session-'));
  const file = join(saveDir, 'room_bench.json');
  const inventory = { arrow: 100, harmPotion: 100 };
  const hotbar = ['harmPotion'];
  fs.writeFileSync(file, JSON.stringify({ profiles: { HOST: { inventory, hotbar } },
    blocks: Array.from({ length: size }, (_, i) => [1000 + i % 1000, 4, Math.floor(i / 1000), 1]) }));
  const server = createServer();
  let clock = 1000;
  attach(server, { saveDir, accessFactory: () => null, combatNow: () => clock, saveMetrics: inspect });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  async function connect(name) {
    const ws = new WebSocket('ws://127.0.0.1:' + server.address().port + '/mp-ws?room=bench');
    await once(ws, 'open');
    const send = (type, fields) => ws.send(JSON.stringify({ type, ...fields }));
    function wait(type, check = () => true) {
      return new Promise((done, reject) => {
        const timer = setTimeout(() => reject(Error('timeout: ' + type)), 15000);
        function receive(e) {
          const data = JSON.parse(e.data);
          if (data.type !== type || !check(data)) return;
          ws.removeEventListener('message', receive);
          clearTimeout(timer);
          done(data);
        }
        ws.addEventListener('message', receive);
      });
    }
    send('join', { name, combatSupported: true, profileSaveSessions: true, worldModesSupported: true });
    const init = await wait('init');
    assert.equal(init.blocks.length, size);
    return { ws, send, wait, version: init.combat.version, token: init.saveSession };
  }
  const a = await connect('Host'), b = await connect('Guest');
  let seq = 0, swing = 0;
  a.send('combat_toggle', { enabled: true });
  await a.wait('combat_toggle');
  async function run(type) {
    const melee = type === actions[2], bow = type === actions[0];
    const pose = { x:401, y:40, z:401, yaw:melee ? 0 : Math.PI / 2, pitch:melee ? -0.2 : 0, hp:100, isActive:true };
    const moved = a.wait('player_state');
    b.send('player_update', { ...pose, z:melee ? 403 : 380, combatVersion:b.version });
    await moved;
    const ready = b.wait('player_state', m => m.player.swingSeq === swing);
    a.send('player_update', { ...pose, swingSeq: ++swing, slot:melee ? 9 : bow ? 10 : 1,
      heldItemKey:bow || melee ? null : 'harmPotion', combatVersion:a.version });
    if (bow) a.send('bow_start');
    await ready;
    if (bow) {
      // Barrier after bow_start, then advance only the combat cooldown clock.
      a.send('combat_toggle', { enabled:true });
      await a.wait('combat_toggle');
    }
    clock += 1200;
    const id = 'm' + (++seq);
    const response = melee ? b.wait('combat_state', m => m.version > b.version)
      : a.wait('bow_result', m => m.id === id);
    metrics = null;
    const start = performance.now();
    a.send(type, melee ? {} : { id, name:'Host', saveSession:a.token, saveSequence:seq,
      combatVersion:a.version, health:100, item:'harmPotion', hotbar, inventory });
    const msg = await response;
    const ack = performance.now() - start;
    assert.ok(metrics);
    const bytes = fs.statSync(file).size;
    if (label === 'B') assert.equal(metrics.bytes, bytes);
    metrics.bytes = bytes;
    if (melee) {
      b.version = msg.version;
      assert.equal(msg.hp, 70);
    } else {
      assert.equal(msg.ok, true, msg.reason);
      if (bow) assert.equal(msg.arrows, --inventory.arrow);
      else assert.equal(msg.count, --inventory.harmPotion);
    }
    if (verify) {
      const expected = { ...snapshot, blocks: Array.from(activeRoom.blockChanges.values(), v => [v.x,v.y,v.z,v.blockId]) };
      assert.ok(fs.readFileSync(file, 'utf8') === JSON.stringify(expected), 'full snapshot differs');
    }
    return { ...metrics, cpu:metrics.build + metrics.encode, ack };
  }
  // Profile claim may have warmed the cache. Force a fresh revision before the cold case.
  // Keep all ranged shots on the +X axis, away from the subsequent melee target on +Z.
  const change = () => {
    const map = activeRoom.blockChanges;
    const [key, value] = map.entries().next().value;
    map.set(key, { ...value, blockId: value.blockId === 1 ? 2 : 1 });
  };
  await run(actions[0]);
  change();
  const cold = await run(actions[0]);
  assert.equal(cold.hit, false);
  const changes = [];
  for (const action of actions) { change(); changes.push(await run(action)); }
  for (let i = 0; i < 3; i++) for (const action of actions) await run(action);
  const samples = Object.fromEntries(actions.map(k => [k, []]));
  for (let i = 0; i < count; i++) for (const action of actions) {
    const sample = await run(action);
    assert.equal(sample.hit, label === 'B');
    samples[action].push(sample);
  }
  report({ label, size, round, verify, cold:summary([cold]), changed:summary(changes),
    warm:summary(Object.values(samples).flat()),
    actions:Object.fromEntries(actions.map(k => [k,summary(samples[k])])) });
  for (const c of [a,b]) { c.ws.close(); await once(c.ws, 'close'); }
  server.close();
  await once(server, 'close');
  activeRoom = snapshot = null;
  fs.rmSync(saveDir, { force:true, recursive:true });
  await nextTurn();
}

try {
  const versions = { A:await prepare('A', baseline), B:await prepare('B', resolve('.')) };
  for (let round = 1; round <= 3; round++) {
    for (const size of sizes) for (const label of round % 2 ? ['A','B'] : ['B','A']) {
      await compare(versions[label], label, size, round);
    }
  }
} catch (err) {
  report({ failure: err.message, stack:err.stack });
  process.exitCode = 1;
} finally {
  fs.rmSync(dir, { recursive:true, force:true });
  process.exit(process.exitCode || 0);
}
