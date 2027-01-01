import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Texture, TextureLoader } from 'three';
import { createServer } from 'vite';
import { examples } from '../scripts/worldWorkshop/draft.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

class Socket extends EventTarget {
  static OPEN = 1;
  readyState = Socket.OPEN;
  sent = [];
  send(text) { this.sent.push(JSON.parse(text)); }
}

test('RM-03/07 client routes revise only for connected V2 accounts and excludes private fields', async t => {
  const vite = await createServer({ configFile: false, optimizeDeps: { disabled: true },
    server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null } });
  t.after(() => vite.close());
  t.mock.method(TextureLoader.prototype, 'load', () => new Texture());
  const { MultiplayerClient } = await vite.ssrLoadModule('/scripts/multiplayer/mpClient.js');
  const globals = {
    mcGame: { ticket: 'login', owner: 'player', room: 'room' }, WebSocket: Socket,
    localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: () => null, querySelectorAll: () => [] },
    window: Object.assign(new EventTarget(), { location: { protocol: 'http:', host: 'localhost' } }),
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  const mp = new MultiplayerClient({}, { addBlockChangeListener() {} }, { refreshSkinAndWeapons() {} },
    { skipToNight() {}, skipToDay() {} }, {}, {});
  const card = parseLocal(examples[0].text).cards[0];
  const request = { action: 'revise', requestId: 'req', sessionId: 'session', baseRevision: 1,
    text: '增加到 30%', rows: [{ id: 'r1', card }], nextId: 2, context: { targetId: 'r1' } };
  assert.equal(mp.sendWorldWorkshop(request), false);
  mp.connected = true;
  assert.equal(mp.sendWorldWorkshop(request), false);
  mp.worldRulesV2 = true;
  assert.equal(mp.sendWorldWorkshop({ ...request, rows: [{ id: 'r1', card: { ...card, history: ['private'] } }] }), false);
  assert.ok(mp.sendWorldWorkshop({ ...request, type: 'arcade', cards: [card], name: 'private', history: ['old'],
    rows: [{ ...request.rows[0], selected: true }] }));
  assert.deepEqual(mp.socket.sent, [{ type: 'world_workshop', ...request }]);
  for (const context of [{ reason: 'vision', duration: 15, targetId: 'r1' }, { reason: 'target', amount: 2 },
    { reason: 'difficulty' }, { reason: 'amount', targetId: 'r1' }]) {
    assert.ok(mp.sendWorldWorkshop({ ...request, context }));
    assert.deepEqual(mp.socket.sent.at(-1), { type: 'world_workshop', ...request, context });
  }
  const count = mp.socket.sent.length;
  for (const context of [null, { targetId: 'r2' }, { ...request.context, owner: 'hidden' }, { reason: 'other' },
    { reason: 'target', duration: 15 }, { reason: 'vision', amount: 2 }, { amount: 2 }, { duration: 15 },
    { reason: 'vision', duration: 31 }, { reason: 'target', amount: 2.5 }, { reason: 'vision', duration: '15' }]) {
    assert.equal(mp.sendWorldWorkshop({ ...request, context }), false);
  }
  assert.equal(mp.socket.sent.length, count);
  const reply = { type: 'world_workshop', action: 'revise', requestId: 'req' };
  const received = [];
  mp.worldWorkshop = { receive: msg => received.push(msg) };
  mp.socket.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(reply) }));
  assert.deepEqual(received, [reply]);
  const suggest = { action: 'suggest', requestId: 'gen', text: '生成', cards: [card] };
  assert.ok(mp.sendWorldWorkshop({ ...request, ...suggest }));
  assert.deepEqual(mp.socket.sent.at(-1), { type: 'world_workshop', ...suggest });
  mp.accountGame.ended = true;
  assert.equal(mp.sendWorldWorkshop(request), false);
  mp.accountGame = null;
  assert.equal(mp.sendWorldWorkshop(request), false);
});
