import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openAccounts } from '../../scripts/server/legacy.js';
import { coldRestore } from './guestRecovery.js';

const timeout = 25_000; // Dead peer guard, not a latency requirement.
const randomId = () => randomBytes(16).toString('hex');
export const deviceId = () => randomBytes(32).toString('base64url');
export const home = { target: 'home' };
export const friend = token => ({ target: 'friend', token });
export const password = '0007-local-only';
export const at = (block, cell) => block.x === cell.x && block.y === cell.y &&
  block.z === cell.z && block.blockId === cell.blockId;
export const onDisk = (world, cell) => world.blocks.some(([x, y, z, blockId]) => at({ x, y, z, blockId }, cell));

export function createLab(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-guest-'));
  let dir = path.join(root, 'saves');
  fs.mkdirSync(dir);
  const sockets = new Set();
  let server, service, admin, origin, serial = 0, previous;
  const lab = {
    get dir() { return dir; },
    get admin() { return admin ??= openAccounts(dir); },
    get origin() { assert.ok(origin); return origin; },
    get sockets() { return sockets.size; },
    get removed() { return !fs.existsSync(root); },
    file(room) {
      assert.match(room, /^[a-zA-Z0-9_-]+$/);
      return path.join(dir, '.private', 'room_' + room + '.json');
    },
    read(room) { return JSON.parse(fs.readFileSync(lab.file(room))); },
    rooms() {
      const folder = path.join(dir, '.private');
      return fs.existsSync(folder) ? fs.readdirSync(folder).filter(f => /^room_.*\.json$/.test(f)) : [];
    },
    // Same trusted loopback proxy convention as accountAccess. Each browser is a
    // distinct simulated source. All requests from one browser keep the same IP.
    browser() { return browser(lab, '192.0.2.' + ++serial); },
    async start({ enabled = true, invites = true, bind = true, worlds = false, unsetSwitches = false, saveMetrics, testModel = false } = {}) {
      assert.ok(!server && !previous);
      const env = {
        MC_SAVE_DIR: dir, MC_ORIGIN: '', MC_GUEST_ENABLED: +enabled, MC_GUEST_INVITES: +invites,
        MC_GUEST_BIND: +bind, MC_WORLDS_ENABLED: +worlds, WORKSHOP_AI_ENABLED: '0', WORKSHOP_API_KEY: '',
        ...(testModel ? { WORKSHOP_AI_ENABLED: '1', WORKSHOP_MODEL: 'gpt-test',
          WORKSHOP_PROVIDER: 'openai', WORKSHOP_API_KEY: 'isolated-test', WORKSHOP_AI_DAILY_LIMIT: '10' } : {})
      };
      previous = new Map(Object.keys(env).map(k => [k, process.env[k]]));
      for (const [key, value] of Object.entries(env)) process.env[key] = String(value);
      if (unsetSwitches) {
        for (const key of ['MC_GUEST_ENABLED','MC_GUEST_INVITES','MC_GUEST_BIND']) delete process.env[key];
      }
      const { attachMultiplayerWebSocket } = await import('../../scripts/server/mpServerPlugin.js');
      server = http.createServer((req, res) => {
        if (!service.handleHttpRequest(req, res)) res.writeHead(404).end();
      });
      server.on('connection', socket => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
      });
      service = attachMultiplayerWebSocket(server, { saveDir: dir, worldModes: '{}', saveMetrics });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      origin = 'http://127.0.0.1:' + server.address().port;
    },
    async stop() {
      try {
        if (server) {
          service?.flushAll();
          await Promise.all([...sockets].map(socket => new Promise(resolve => {
            socket.once('close', resolve);
            socket.destroy();
          })));
          await new Promise(resolve => server.close(resolve));
          server = service = origin = null;
        }
      } finally {
        admin?.db.close();
        admin = null;
        for (const [key, value] of previous ?? []) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
        previous = null;
      }
    },
    async restore() {
      await lab.stop();
      const { restored, evidence } = coldRestore(dir);
      dir = restored;
      return evidence;
    },
    async dispose() {
      try { await lab.stop(); }
      finally { fs.rmSync(root, { recursive: true, force: true }); }
    }
  };
  t?.after(() => lab.dispose());
  return lab;
}

export function updateCookies(jar, headers) {
  for (const cookie of headers.getSetCookie()) {
    const [pair, ...attrs] = cookie.split(';');
    const i = pair.indexOf('=');
    const key = pair.slice(0, i).trim(), value = pair.slice(i + 1);
    const age = attrs.find(a => /^\s*max-age=/i.test(a));
    const expires = attrs.find(a => /^\s*expires=/i.test(a));
    if (!value || (age ? Number(age.split('=')[1]) <= 0 : expires && Date.parse(expires.split('=')[1]) <= Date.now()))
      jar.delete(key);
    else jar.set(key, value);
  }
}

export function denied({ status, body }, reason = 'request') {
  assert.ok(status >= 400 && status < 500 && status !== 429 && status !== 404,
    reason + ' expected a policy rejection, HTTP ' + status);
  assert.match(body.error, /\p{Script=Han}/u);
  assert.ok(!body.ticket && !body.token);
}

function browser(lab, ip, cookies = new Map()) {
  let csrf;
  const headers = () => ({
    origin: lab.origin, 'X-Real-IP': ip,
    cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; ')
  });
  async function request(op, data, extra = {}) {
    const beacon = op === 'save-profile';
    const response = await fetch(lab.origin + '/api/' + (beacon ? op : 'account/' + op), {
      method: data === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
      headers: { ...headers(), 'content-type': 'application/json', 'X-MC-CSRF': csrf ?? '', ...extra },
      body: data === undefined ? undefined : JSON.stringify(data)
    });
    updateCookies(cookies, response.headers);
    const body = beacon ? await response.text() : await response.json();
    return { status: response.status, body };
  }
  async function ok(op, data) {
    const { status, body } = await request(op, data);
    assert.equal(status, 200, op + ' HTTP ' + status);
    return body;
  }
  async function state() {
    const result = await ok('state');
    assert.ok(result.csrf && cookies.has('mc_nonce'));
    csrf = result.csrf;
    return result;
  }
  async function change(op, data) {
    await state();
    assert.equal((await ok(op, data)).ok, true);
    return (await state()).user;
  }
  const client = {
    request, ok, state, change, has: key => cookies.has(key),
    fork: () => browser(lab, ip, new Map(cookies)),
    async guest(device = deviceId()) {
      const user = await change('guest-start', { device });
      assert.ok(cookies.has('mc_guest') && user?.guest);
      return user;
    },
    async register(username, options) {
      const { code } = lab.admin.issue(options);
      await state();
      const { preview } = await ok('preview', { code });
      return change('register', { username, password, preview, code });
    },
    preview: token => ok('invite-preview', { token }),
    async enter(target, confirm = false) {
      let game = await ok('enter', target);
      if (confirm && game.conflict) {
        assert.ok(['online', 'offline'].includes(game.conflict) && game.challenge);
        game = await ok('enter', { ...target, confirm: game.challenge, fallback: game.conflict === 'offline' });
      }
      assert.ok(!game.conflict && game.room && game.owner && game.ticket, 'expected an entry ticket');
      return game;
    },
    async join(target, confirm = false) { return client.connect(await client.enter(target, confirm)); },
    connect: (game, options) => connect(client, lab.origin, headers(), game, options),
    beacon: (peer, fields = {}) => request('save-profile', {
      csrf, room: peer.game.room, ticket: peer.game.ticket, name: peer.game.owner,
      saveSession: peer.init.saveSession, saveSequence: 9999, inventory: { iron: 9999 }, ...fields
    })
  };
  return client;
}

// Same Node HTTP/WS path as authenticatedRoom.js. Keep only active waiters,
// latest party state and the initial snapshot, never a history of all frames.
async function connect(client, origin, headers, game, { resume, reject = false, observe, prepared } = {}) {
  const socket = new WebSocket(origin.replace('http:', 'ws:') + '/mp-ws?room=' + encodeURIComponent(game.room),
    { headers });
  const pending = new Set();
  let sequence, edits = 0, ended = false;
  const writerId = randomId();
  const send = data => {
    assert.equal(socket.readyState, WebSocket.OPEN, 'peer is no longer connected');
    assert.ok(socket.bufferedAmount < 256 * 1024, 'WebSocket send queue backed up');
    socket.send(JSON.stringify(data));
  };
  function wait(type, check = () => true) {
    return new Promise((resolve, fail) => {
      const finish = (error, msg) => {
        clearTimeout(timer);
        pending.delete(listener);
        if (error) fail(error);
        else resolve(msg);
      };
      const listener = msg => {
        const matches = Array.isArray(type) ? type.includes(msg.type) : msg.type === type;
        if (matches && check(msg)) finish(null, msg);
        else if (msg.type === 'closed') finish(new Error('closed before ' + type));
      };
      const timer = setTimeout(() => finish(new Error('timeout waiting for ' + type)), timeout);
      pending.add(listener);
      if (ended) listener({ type: 'closed' });
    });
  }
  function exchange(packet, type, check) {
    send(packet);
    return wait(type, check);
  }
  const peer = {
    client, game, socket, send, wait, exchange, observe,
    position: { x: 160, y: 26, z: 161 },
    move(position) {
      peer.position = position;
      send({ type: 'player_update', ...position, hp: 83, isActive: true, isDead: false,
        combatVersion: peer.init.combat?.version });
    },
    progress(extra = {}) {
      return { name: game.owner, saveSession: peer.init.saveSession, saveSequence: ++sequence,
        position: peer.position, inventory: peer.inventory, health: 83, ...extra };
    },
    async save(iron, fields = {}) {
      peer.inventory.iron = iron;
      const packet = peer.progress({ type: 'save_progress', manual: true, ...fields });
      const ack = await exchange(packet, 'save_ack', m => m.manual && m.profileName === game.owner &&
        (m.saveSequence === undefined || m.saveSequence === packet.saveSequence));
      assert.ok(ack.ok && ack.savedAt > 0, 'profile not committed');
      return ack;
    },
    async edit(cell, observer) {
      const packet = { type: 'block_changes', writerId, sequence: ++edits, edits: [cell],
        progress:peer.progress({room:game.room}) };
      const start = performance.now();
      send(packet);
      const [{ ack, commitMs }, broadcastMs] = await Promise.all([
        wait('block_changes_ack', m => m.writerId === writerId && m.sequence === packet.sequence)
          .then(ack => ({ ack, commitMs: performance.now() - start })),
        observer?.wait('block_change', m => m.fromId === peer.init.selfId && at(m, cell))
          .then(() => performance.now() - start)
      ]);
      assert.ok(!ack.denied?.length && (!ack.edits?.length || ack.edits.every(b => at(b, cell))),
        'block was denied or corrected');
      return { broadcastMs, commitMs };
    },
    async partyWhere(check) {
      if (!peer.party || !check(peer.party)) await wait('private_party', m => check(m.party ?? m));
      return peer.party;
    },
    async drop() {
      socket.close();
      await wait('closed');
    },
    reconnect() { return client.connect(game, { resume: peer.init.saveSession, observe: peer.observe }); },
    async leave() {
      await exchange(peer.progress({ type: 'save_progress', manual: true, leave: true }), 'account_left');
      await wait('closed');
    }
  };
  function finish() {
    if (ended) return;
    ended = true;
    for (const notify of pending) notify({ type: 'closed' });
  }
  socket.addEventListener('close', finish);
  socket.addEventListener('error', finish);
  socket.addEventListener('message', ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.type === 'private_party') peer.party = msg.party ?? msg;
    if (msg.type === 'account_save' && !peer.deferHandover) {
      send(peer.progress({ type: 'save_progress', manual: true, handover: msg.nonce }));
    }
    peer.observe?.(msg);
    for (const notify of pending) notify(msg);
  });
  socket.addEventListener('open', () => {
    for (const notify of pending) notify({ type: 'opened' });
  });
  try { await wait('opened'); }
  catch (error) {
    if (reject && ended) return;
    throw error;
  }
  let spawnNonce;
  if (game.preparing) {
    const region = await exchange({ type: 'world_prepare', name: game.owner, ticket: game.ticket },
      ['world_prepare', 'world_admitted']);
    if (region.type === 'world_prepare') {
      assert.ok(region.nonce && Array.isArray(region.blocks));
      await prepared?.(peer, region);
      if (ended) return;
      spawnNonce = region.nonce;
    }
  }
  send({
    type: 'join', privateWorldV1: true, ticket: game.ticket, name: game.owner, saveSession: resume, spawnNonce,
    profileSaveSessions: true, retrySafeSaveSessions: true, worldModesSupported: true,
    worldRulesV2: true, worldInventions: true, worldPowers: true, combatSupported: true,
    roomDoorActions: true, durableDoorDrops: true, armorSupported: true, ...peer.position
  });
  try { peer.init = await wait('init'); }
  catch (error) {
    if (reject && ended) return;
    throw error;
  }
  assert.ok(!reject, 'unauthorized join received init');
  if (game.preparing) game.preparing = false;
  assert.equal(peer.init.profileName, game.owner);
  assert.ok(peer.init.saveSession);
  sequence = peer.init.saveSessionSequence;
  assert.ok(Number.isSafeInteger(sequence));
  peer.inventory = { ...peer.init.savedProfile?.inventory };
  peer.move(peer.position);
  return peer;
}

export async function invite(host, action = 'invite-copy') {
  const result = await host.client.ok(action, { ticket: host.game.ticket });
  assert.ok(result.token && Number.isSafeInteger(result.expiresAt));
  return result;
}

// Six parallel joins bring the room to seven. Two independent clients then
// request the last seat before either is allowed to upgrade its connection.
export async function fillRoom(lab, record = () => {}) {
  async function candidate() {
    const client = lab.browser();
    await client.guest();
    return client;
  }
  async function admit(client, entry) {
    record('attempt');
    const game = await entry();
    const peer = await client.connect(game);
    assert.equal(peer.init.worldMode, 'survival');
    assert.ok(peer.init.players.length < 8);
    record('join');
    return peer;
  }
  const owner = await candidate();
  const host = await admit(owner, () => owner.enter(home));
  const { token } = await invite(host);
  const target = friend(token);
  const guests = await Promise.all(Array.from({ length: 6 }, async () => {
    const client = await candidate();
    return admit(client, () => client.enter(target));
  }));
  await host.partyWhere(p => p.count === 7 && p.capacity === 8);
  const pair = await Promise.all([candidate(), candidate()]);
  const attempts = await Promise.all(pair.map(client => client.request('enter', target)));
  assert.equal(attempts.filter(r => r.status === 200 && r.body.ticket).length, 1, 'last seat race');
  const won = attempts.findIndex(r => r.status === 200 && r.body.ticket);
  const ninth = pair[1 - won];
  denied(attempts[1 - won], 'ninth concurrent admission');
  assert.match(attempts[1 - won].body.error, /满|位置|名额|人数/);
  record('ninthRejected');
  const eighth = await admit(pair[won], () => attempts[won].body);
  await host.partyWhere(p => p.count === 8 && p.online);
  assert.equal(eighth.init.players.length, 7);
  const peers = [host, ...guests, eighth];
  assert.equal(new Set(peers.map(p => p.game.owner)).size, 8);
  assert.ok(peers.every(p => p.game.room === host.game.room && p.socket.readyState === WebSocket.OPEN));
  const full = await ninth.preview(token);
  assert.equal(full.status, 'full');
  assert.equal(full.count, 8);
  assert.equal(full.capacity, 8);
  return { peers, token, ninth };
}

// Place and break a real two-cell door, then collect the durable drop twice.
// The server's collection counter must advance exactly once.
export async function pickup(peer, host, doorPosition) {
  const requestId = randomId();
  const session = peer.init.doorDrops;
  const collected = peer.collected ?? session.collected;
  peer.inventory.door = 1;
  const place = peer.progress({ type: 'door_action', action: 'place', doorPosition, requestId });
  const result = peer.exchange(place, 'door_result', m => m.requestId === requestId);
  const confirm = host.wait('door_place_check', m => m.requestId === requestId)
    .then(({ targetId }) => host.send({ type: 'door_place_result', requestId, targetId, ok: true }));
  assert.ok((await Promise.all([result, confirm]))[0].ok, 'door placement rejected');
  peer.inventory.door = 0;
  const remove = peer.progress({ type: 'door_action', action: 'break', doorPosition, requestId: randomId() });
  const [broken, state] = await Promise.all([
    peer.exchange(remove, 'door_result', m => m.requestId === remove.requestId),
    peer.wait('door_drops', m => m.drops.length === 1)
  ]);
  assert.ok(broken.ok && broken.durableDrop);
  const claim = peer.progress({ type: 'door_drop_pickup', id: state.drops[0].id });
  for (let i = 0; i < 2; i++) {
    const receipt = await peer.exchange(claim, 'door_drops');
    assert.equal(receipt.drops.length, 0);
    assert.equal(receipt.collected, collected + 1);
  }
  peer.collected = collected + 1;
  peer.inventory.door = 1;
}
