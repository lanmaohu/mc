import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openAccounts } from '../scripts/server/legacy.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

const role = { role: 'wukong' };
export const home = { x: 32, y: 22, z: 32 };

export async function until(read, description, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = read();
    if (result) return result;
    await delay(10);
  }
  assert.fail('Timed out waiting for ' + description);
}

// Real HTTP registration, cookies, ticket validation and masked WS frames.
// Only invitation issuance and verification of the saved world use disk access.
export async function fixture(t, options={}, initial) {
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcade-e2e-'));
  const file = path.join(saveDir, 'room_default.json');
  if(initial) fs.writeFileSync(file,JSON.stringify(initial));
  const accounts = openAccounts(saveDir);
  const server = http.createServer((req, res) => {
    if (!service.handleHttpRequest(req, res)) res.writeHead(404).end();
  });
  const service = attachMultiplayerWebSocket(server, { saveDir,...options });
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  t.after(async () => {
    await Promise.all([...sockets].map(socket => new Promise(resolve => {
      socket.once('close', resolve);
      socket.destroy();
    })));
    await new Promise(resolve => server.close(resolve));
    accounts.db.close();
    fs.rmSync(saveDir, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  const origin = 'http://' + host;

  async function login(username, existing = false) {
    const jar = new Map();
    const cookie = () => Array.from(jar, ([k, v]) => k + '=' + v).join('; ');
    let csrf;
    async function request(op, data) {
      const url = op === 'save-profile' ? op : 'account/' + op;
      const res = await fetch(origin + '/api/' + url, {
        method: data ? 'POST' : 'GET',
        headers: { origin, cookie: cookie(), 'X-MC-CSRF': csrf },
        body: data && JSON.stringify(data)
      });
      for (const c of res.headers.getSetCookie()) jar.set(...c.split(';')[0].split('='));
      if (op === 'save-profile') return res.status;
      const answer = await res.json();
      assert.equal(res.status, 200, op + ' ' + (answer.error ?? ''));
      if (answer.csrf) csrf = answer.csrf;
      return answer;
    }
    await request('state');
    const credentials = { username, password: 'only for a local arcade test' };
    if (existing) await request('login', credentials);
    else {
      const { code } = accounts.issue();
      const { preview } = await request('preview', { code });
      await request('register', { ...credentials, code, preview });
    }
    await request('state');

    async function connect(game, extra = {}) {
      const socket = new WebSocket('ws://' + host + '/mp-ws?room=' + game.room,
        { headers: { origin, cookie: cookie() } });
      const messages = [];
      const send = value => socket.send(JSON.stringify(value));
      const peer = {
        game, send, messages, socket,
        arcade: (op, data) => send({ type: 'arcade', op, game: peer.state?.id, ...data }),
        latest: (type, what) => messages.findLast(f => f.type === type && (!what || f.what === what)),
        arc: what => peer.latest('arcade', what),
        wait: what => until(() => peer.arc(what), username + ' ' + what),
        save: (seq, iron, flags = {}) => send({
          type: 'save_progress', name: game.owner, manual: true, saveSession: peer.init.saveSession,
          saveSequence: seq, position: home, inventory: { iron, apple: 3 }, health: 83, ...flags
        }),
        stale: () => request('save-profile', {
          name: game.owner, room: game.room, csrf, ticket: game.ticket,
          saveSession: peer.init.saveSession, saveSequence: 999, inventory: { iron: 999 }
        })
      };
      socket.onmessage = ({ data }) => {
        const msg = JSON.parse(data);
        if (msg.type === 'arcade' && msg.what === 'ack' && peer.dropAck) {
          peer.dropAck = false;
          return;
        }
        messages.push(msg);
        if (msg.type === 'arcade' && msg.what === 'state') {
          const first = !peer.state;
          peer.state = { ...(msg.full ? {} : peer.state), ...msg.data };
          for (const key of msg.removed) delete peer.state[key];
          if (first) peer.arcade('sync');
        }
      };
      await once(socket, 'open');
      send({
        type: 'join', ticket: game.ticket, name: game.owner, worldModesSupported: true, arcadeV1: true, arcadeV2: true, arcadeP4: true,
        profileSaveSessions: true, retrySafeSaveSessions: true, armorSupported: true, ...home, ...extra
      });
      await until(() => peer.latest('init') || peer.latest('account_end'), username + ' join');
      peer.init = peer.latest('init');
      if (peer.init && peer.init.arcadeV1 && !peer.init.inArcade) {
        send({ type: 'player_update', ...home, isActive: true, isDead: false, hp: 83 });
        peer.arcade('lobby');
        peer.id = (await peer.wait('lobby')).id;
      }
      return peer;
    }
    const enter = extra => request('enter', { ...role, ...extra });
    return { enter, connect, join: async () => connect(await enter()) };
  }
  return { login, file, world: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}
