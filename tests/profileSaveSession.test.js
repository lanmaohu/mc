import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

class LocalWebSocket extends EventEmitter {
  received = [];
  writable = true;

  write(chunk) {
    if (typeof chunk === 'string') return;
    const size = chunk[1] & 127;
    const offset = size === 127 ? 10 : size === 126 ? 4 : 2;
    this.received.push(JSON.parse(chunk.subarray(offset).toString()));
  }

  send(message) {
    const body = Buffer.from(JSON.stringify(message));
    const long = body.length >= 126;
    const header = Buffer.alloc(long ? 4 : 2);
    header[0] = 0x81;
    header[1] = long ? 126 : body.length;
    if (long) header.writeUInt16BE(body.length, 2);
    this.emit('data', Buffer.concat([header, body]));
  }

  getMessage(type) {
    return this.received.filter((message) => message.type === type).at(-1);
  }

  setNoDelay() {}
  end() {
    this.writable = false;
    this.emit('close');
  }
  destroy() { this.end(); }
}

function setup(t) {
  const saveDir = mkdtempSync(join(tmpdir(), 'mc-profile-session-'));
  const server = new EventEmitter();
  const service = attachMultiplayerWebSocket(server, { saveDir });
  t.after(() => {
    server.emit('close');
    rmSync(saveDir, { recursive: true, force: true });
  });

  return {
    connect(name, saveSession, room = 'default') {
      const socket = new LocalWebSocket();
      server.emit('upgrade', {
        url: '/mp-ws?room=' + room,
        headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
      }, socket, Buffer.alloc(0));
      socket.send({ type: 'join', name, profileSaveSessions: true, saveSession });
      return socket;
    },
    beacon(payload, room = 'default') {
      const request = Object.assign(new EventEmitter(), { url: '/api/save-profile', method: 'POST' });
      const response = { writeHead(status) { this.status = status; }, end() {} };
      assert.equal(service.handleHttpRequest(request, response), true);
      request.emit('data', Buffer.from(JSON.stringify({ room, ...payload })));
      request.emit('end');
      return response.status;
    },
    stored(room = 'default') {
      service.flushAll();
      return JSON.parse(readFileSync(join(saveDir, 'room_' + room + '.json'))).profiles;
    }
  };
}

function progress(name, saveSession, saveSequence, stone, updatedAt = Date.now()) {
  return { name, saveSession, saveSequence, inventory: { stone }, updatedAt };
}

function save(socket, payload) {
  socket.send({ type: 'save_progress', ...payload, manual: true });
  assert.equal(socket.getMessage('save_ack')?.ok, true);
}

test('an old tab closing after takeover cannot overwrite the new device save', (t) => {
  const { connect, beacon, stored } = setup(t);
  const original = connect('Explorer');
  const first = original.getMessage('init');
  save(original, progress('Explorer', first.saveSession, 1, 2));

  const replacement = connect('EXPLORER');
  const next = replacement.getMessage('init');
  assert.equal(next.saveSessionResumed, false);
  assert.equal(next.savedProfile.inventory.stone, 2);
  assert.ok(original.getMessage('kicked_duplicate'));
  save(replacement, progress('EXPLORER', next.saveSession, 1, 15));

  const delayed = progress('Explorer', first.saveSession, 2, 2, Date.now() + 60_000);
  assert.equal(beacon(delayed), 409);
  assert.equal(stored().EXPLORER.inventory.stone, 15);

  const automaticReconnect = connect('Explorer', first.saveSession);
  assert.equal(automaticReconnect.getMessage('init'), undefined);
  assert.ok(automaticReconnect.getMessage('kicked_duplicate'));
  save(replacement, progress('EXPLORER', next.saveSession, 2, 16));
  assert.equal(stored().EXPLORER.inventory.stone, 16);
});

test('pagehide can save after socket close and a genuine resume rotates ownership', (t) => {
  const { connect, beacon, stored } = setup(t);
  const room = 'island';
  const before = connect('Explorer', undefined, room);
  const first = before.getMessage('init');
  save(before, progress('Explorer', first.saveSession, 1, 2));
  before.end();

  assert.equal(beacon(progress('Explorer', first.saveSession, 2, 5), room), 204);
  assert.equal(stored(room).EXPLORER.inventory.stone, 5);

  const after = connect('Explorer', first.saveSession, room);
  const resumed = after.getMessage('init');
  assert.equal(resumed.savedProfile.inventory.stone, 5);
  assert.equal(resumed.saveSessionResumed, true);
  assert.notEqual(resumed.saveSession, first.saveSession);
  save(after, progress('Explorer', resumed.saveSession, 1, 9));
  assert.equal(beacon(progress('Explorer', first.saveSession, 3, 6), room), 409);
  assert.equal(stored(room).EXPLORER.inventory.stone, 9);
});

test('profile name changes and reset preserve ordered saves in the current session', (t) => {
  const { connect, beacon, stored } = setup(t);
  const tab = connect('Explorer');
  const first = tab.getMessage('init');
  save(tab, progress('Explorer', first.saveSession, 1, 2));

  tab.send({ type: 'request_profile', name: 'Builder' });
  const changed = tab.getMessage('profile_data');
  save(tab, progress('Builder', changed.saveSession, 1, 20));
  assert.equal(beacon(progress('Explorer', first.saveSession, 2, 3)), 409);
  assert.equal(stored().EXPLORER.inventory.stone, 2);
  assert.equal(stored().BUILDER.inventory.stone, 20);

  const beforeReset = progress('Builder', changed.saveSession, 2, 21);
  tab.send({ type: 'reset_profile', name: 'Builder', saveSession: changed.saveSession, saveSequence: 3 });
  assert.equal(tab.getMessage('profile_reset_ack')?.ok, true);
  assert.equal(beacon(beforeReset), 204);
  assert.equal(stored().BUILDER, undefined);
});
