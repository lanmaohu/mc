import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  bindGuest, clearInvitation, copyInvitation, flushPrivate, remaining, saveText, startGuest,
  takeInvitation, takeDestination, rememberDestination
} from '../scripts/guestSession.js';

function newBrowser() {
  let tail = Promise.resolve();
  return {
    navigator: { locks: { request(name, operation) {
      assert.equal(name, 'mc_guest_start');
      const response = tail.then(operation);
      tail = response.catch(() => {});
      return response;
    } } },
    document: { cookie: '' },
    location: { protocol: 'https:', origin: 'https://example.invalid' }
  };
}

const anonymous = { user: null, guestEnabled: true, guestAvailable: false };
const guest = { ...anonymous, user: { guest: true, hasHome: false }, bindEnabled: true, csrf: 'before' };

test('two simultaneous first starts share one guest and never pass a role, name or ticket', async () => {
  const browser = newBrowser();
  let state = anonymous;
  const calls = [];
  async function create(name, data) {
    calls.push(name);
    assert.deepEqual(Object.keys(data), ['device']);
    assert.match(data.device, /^[a-f0-9]{64}$/);
    assert.match(browser.document.cookie, /Max-Age=300; SameSite=Strict; Secure/);
    await new Promise(resolve => setImmediate(resolve));
    state = guest;
  }
  const start = () => startGuest(async () => state, create, browser);
  assert.deepEqual(await Promise.all([start(), start()]), [guest, guest]);
  assert.deepEqual(calls, ['guest-start']);
  assert.match(browser.document.cookie, /Max-Age=0/);
});

test('lost receipt reuses the short startup id but only state can authenticate the guest', async () => {
  const browser = newBrowser();
  const ids = [];
  const create = async (name, data) => {
    ids.push(data.device);
    if (ids.length === 1) throw Error('lost reply');
  };
  await assert.rejects(startGuest(() => anonymous, create, browser), /lost reply/);
  await assert.rejects(startGuest(() => anonymous, create, browser), /Cookie/);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
  assert.equal(await startGuest(() => guest, create, browser), guest);
  assert.equal(ids.length, 2);
});

test('blocked cookies, disabled startup and unavailable transaction storage do not issue a POST', async () => {
  const browser = newBrowser();
  Object.defineProperty(browser.document, 'cookie', { get: () => '', set: () => {} });
  await assert.rejects(startGuest(() => anonymous, assert.fail, browser), /Cookie/);
  await assert.rejects(startGuest(() => ({ ...anonymous, guestEnabled: false }), assert.fail, browser), /暂时关闭/);
  delete browser.navigator.locks;
  await assert.rejects(startGuest(() => anonymous, assert.fail, browser), /Cookie/);
});

test('IndexedDB fallback serializes concurrent tabs and releases the mutex even on a failed request', async () => {
  const browser = newBrowser();
  delete browser.navigator.locks;
  const rows = new Map();
  const db = {
    close() {},
    transaction(store, mode) {
      assert.equal(mode, 'readwrite');
      const tx = { objectStore: () => ({
        get(key) {
          const read = {};
          queueMicrotask(() => {
            read.result = rows.get(key);
            read.onsuccess();
            tx.oncomplete();
          });
          return read;
        },
        put: (row, key) => rows.set(key, row),
        delete: key => rows.delete(key)
      }) };
      return tx;
    }
  };
  browser.indexedDB = { open() {
    const request = { result: db };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
  let state = anonymous;
  await assert.rejects(startGuest(() => state, () => { throw Error('failure'); }, browser), /failure/);
  assert.equal(rows.size, 0);
  let starts = 0;
  const attempt = () => startGuest(() => state, async () => {
    starts++;
    await new Promise(resolve => setImmediate(resolve));
    state = guest;
  }, browser);
  await Promise.all([attempt(), attempt()]);
  assert.equal(starts, 1);
  assert.equal(rows.size, 0);
});

test('invite fragment is removed synchronously, refresh retains only a lost-preview flag', () => {
  const location = { hash: '#join=demo_1-2', pathname: '/', search: '?touch=1' };
  const history = { state: { other: 1 }, replaceState(data, title, url) {
    this.state = data;
    if (url) {
      assert.equal(url, '/?touch=1');
      location.hash = '';
    }
  } };
  assert.equal(takeInvitation({ location, history }), 'demo_1-2');
  assert.deepEqual(history.state, { other: 1, mcPreview: true });
  assert.equal(takeInvitation({ location, history }), '');
  clearInvitation(history);
  assert.deepEqual(history.state, { other: 1 });
  assert.equal(takeInvitation({ location, history }), null);
  location.hash = '#join=<tag>';
  assert.equal(takeInvitation({ location, history }), '');
  assert.equal(location.hash, '');
});

test('navigation hint is short-lived, single-use, allowlisted, and unavailable storage is harmless', t => {
  let raw;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else delete globalThis.sessionStorage;
  });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    setItem: (key, value) => { raw = value; }, getItem: () => raw, removeItem: () => { raw = null; }
  } });
  rememberDestination('friend#join=demo');
  assert.equal(raw, undefined);
  rememberDestination('home');
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ['target','until']);
  assert.equal(takeDestination(), 'home');
  assert.equal(takeDestination(), null);
  raw = JSON.stringify({ target:'login', until: 1 });
  assert.equal(takeDestination(), null);
  Object.defineProperty(globalThis, 'sessionStorage', { get() { throw Error('blocked'); } });
  rememberDestination('home');
  assert.equal(takeDestination(), null);
});

test('binding waits for a save and two state reads, preserves connection, role and zero-prefixed password', async () => {
  const calls = [];
  const socket = {};
  const game = { socket, role: 'wukong', ticket:'current', guest:true, csrf:'before',
    flushPrivate: async () => { calls.push('flush'); return true; } };
  const state = () => {
    calls.push('state');
    return calls.includes('bind') ? { user: { guest:false }, csrf:'after' } : guest;
  };
  const values = { username:' 小禾_01 ', password:'0012' };
  await bindGuest(values, game, state, async (method, body) => {
    calls.push(method);
    assert.deepEqual(body, { username:'小禾_01', password:'0012', ticket:'current' });
  });
  assert.deepEqual(calls, ['flush','state','bind','state']);
  assert.equal(game.socket, socket);
  assert.equal(game.role, 'wukong');
  assert.equal(game.ticket, 'current');
  assert.equal(game.guest, false);
  assert.equal(game.csrf, 'after');
});

test('failed save, invalid credentials, collision or uncertain receipt never alter guest or retry bind', async () => {
  const game = { guest:true, ticket:'current', flushPrivate: async () => false };
  const values = { username:'游客_1', password:'0012' };
  await assert.rejects(bindGuest(values, game, assert.fail, assert.fail), /没存好/);
  await assert.rejects(flushPrivate({ flushPrivate: () => { throw Error('failed'); } }), /没存好/);
  for (const invalid of [{ username:'a' }, { username:'<通>' }, { password:'123' }, { password:'🧱'.repeat(129) }]) {
    await assert.rejects(bindGuest({ ...values, ...invalid }, null, assert.fail, assert.fail), /用户名|密码/);
  }
  game.flushPrivate = () => true;
  let posts = 0;
  await assert.rejects(bindGuest(values, game, () => guest, () => {
    posts++;
    throw Object.assign(Error('用户名已使用'), { status:409 });
  }), /用户名已使用/);
  await assert.rejects(bindGuest(values, game, () => guest, () => { posts++; throw Error('offline'); }), /新账号登录/);
  assert.equal(posts, 2);
  assert.equal(game.guest, true);
});

test('clipboard refusal and missing API both retain the full link without claiming success', async () => {
  const browser = newBrowser();
  const link = 'https://example.invalid/#join=demo_1';
  const copy = () => copyInvitation('demo_1', browser);
  assert.deepEqual(await copy(), { link, copied:false });
  browser.navigator.clipboard = { writeText: async () => { throw Error('blocked'); } };
  assert.deepEqual(await copy(), { link, copied:false });
  browser.navigator.clipboard.writeText = async text => assert.equal(text, link);
  assert.deepEqual(await copy(), { link, copied:true });
});

test('save pills require a confirmed timestamp and countdown uses the server deadline', () => {
  const savedAt = new Date(2026, 11, 10, 16, 42).getTime();
  assert.equal(saveText({ state:'saved' }), '保存中…');
  assert.equal(saveText({ state:'saved', savedAt }), '已保存 16:42');
  assert.equal(saveText({ state:'saving', savedAt }), '保存中…');
  assert.equal(saveText({ state:'failed', savedAt }), '还没存好，正在重试');
  assert.equal(saveText({ state:'offline', savedAt }), '连接断了，正在重连');
  assert.deepEqual(remaining(91000, 1000), { seconds:90, time:'01:30' });
  assert.deepEqual(remaining(91000, 86000), { seconds:5, time:'00:05' });
  assert.deepEqual(remaining(91000, 91001), { seconds:0, time:'00:00' });
});

test('the original frozen house, river and player artwork is preserved', () => {
  const draft = readFileSync(new URL('../docs/guest-online-v1/VISUAL-DESIGN.html', import.meta.url), 'utf8');
  const art = readFileSync(new URL('../scripts/accountArt/guestHome.svg', import.meta.url), 'utf8');
  const defs = text => text.match(/<defs>[\s\S]*?<\/defs>/)[0].replace(/ <g id="bridge">[\s\S]*?<\/g>\n/, '');
  assert.equal(defs(art), defs(draft));
});
