import { MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from './passwordRules.js';

const START = 'mc_guest_start';
const NEXT = 'mc_guest_next';
const destinations = new Set(['home', 'original', 'login']);
const storageError = () => entryError('浏览器无法保留游客身份。请允许本站使用 Cookie，或换个浏览器重试。也可以登录或玩本机单机。');

export function entryError(message) {
  return Object.assign(new Error(message), { publicMessage: true });
}

// Neither the invitation nor a game ticket belongs in history or session storage.
export function takeWorldLink({location,history}) {
  const match = /^#(invite|visit)=(.*)$/.exec(location.hash);
  if (!match) return null;
  // Use fragments only for transport. Never leave a bearer link on the page,
  // in the referrer, or in a reloadable history entry.
  history.replaceState(history.state,'',location.pathname + location.search);
  const token = match[2];
  return match[1] === 'visit' ? {visit:/^[a-f0-9]{32}$/.test(token) ? token : ''} :
    {invite:/^v5_[\w-]{32}$/.test(token) ? token : ''};
}

export function takeInvitation({ location, history }) {
  if (!location.hash.startsWith('#join=')) return history.state?.mcPreview ? '' : null;
  const token = location.hash.slice(6);
  history.replaceState({ ...history.state, mcPreview: true }, '', location.pathname + location.search);
  return /^[\w.~-]{1,512}$/.test(token) ? token : '';
}

export function clearInvitation(history) {
  if (!history.state?.mcPreview) return;
  const { mcPreview, ...rest } = history.state;
  history.replaceState(rest, '');
}

export function readOnce(key) {
  try {
    const value = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    return value;
  } catch { return null; }
}

export function rememberDestination(target) {
  if (!destinations.has(target)) return;
  try {
    sessionStorage.setItem(NEXT, JSON.stringify({ target, until: Date.now() + 30000 }));
  } catch { /* The player can still choose a destination on the home page. */ }
}

export function takeDestination() {
  try {
    const next = JSON.parse(readOnce(NEXT));
    if (destinations.has(next?.target) && next.until > Date.now()) return next.target;
  } catch { /* Ignore corrupt or obsolete preferences. */ }
  return null;
}

function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
}

// On browsers without Web Locks, claim a short lease in one read/write transaction.
// Do not hold an IDB transaction open across a fetch. A crashed tab loses the lease.
function claim(db, id, release = false) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('mutex', 'readwrite');
    const store = tx.objectStore('mutex');
    const get = store.get(START);
    let owned = false;
    get.onsuccess = () => {
      if (release) {
        if (get.result?.id === id) store.delete(START);
      } else if (!get.result || get.result.until <= Date.now()) {
        store.put({ id, until: Date.now() + 60000 }, START);
        owned = true;
      }
    };
    tx.oncomplete = () => resolve(owned);
    tx.onabort = () => reject(storageError());
  });
}

async function withStartLock(task, browser) {
  if (browser.navigator.locks?.request) {
    try { return await browser.navigator.locks.request(START, task); }
    catch (error) {
      if (error.name === 'SecurityError') throw storageError();
      throw error;
    }
  }
  const id = randomId();
  let db;
  try {
    db = await new Promise((resolve, reject) => {
      const open = browser.indexedDB.open(START, 1);
      open.onupgradeneeded = () => open.result.createObjectStore('mutex');
      open.onsuccess = () => resolve(open.result);
      open.onerror = open.onblocked = () => reject(storageError());
    });
    const deadline = Date.now() + 20000;
    while (!await claim(db, id)) {
      if (Date.now() >= deadline) throw entryError('另一个页面正在开玩，请稍后重试。');
      await new Promise(resolve => setTimeout(resolve, 120));
    }
  } catch (error) {
    db?.close();
    throw error.publicMessage ? error : storageError();
  }
  try {
    return await task();
  } finally {
    await claim(db, id, true).catch(() => {});
    db.close();
  }
}

// This readable, short-lived id only deduplicates a lost first POST. The server
// authenticates subsequent visits with its own persistent HttpOnly cookie.
function startId(browser) {
  const read = () => browser.document.cookie.split(';').map(v => v.trim())
    .find(v => v.startsWith(START + '='))?.slice(START.length + 1);
  try {
    const previous = read();
    const device = /^[0-9a-f]{64}$/.test(previous) ? previous : randomId();
    const secure = browser.location.protocol === 'https:' ? '; Secure' : '';
    browser.document.cookie = START + '=' + device + '; Path=/; Max-Age=300; SameSite=Strict' + secure;
    if (read() === device) return device;
  } catch { /* Cookie policy may throw or silently discard the write. */ }
  throw storageError();
}

export function clearStartId(browser = globalThis) {
  try { browser.document.cookie = START + '=; Path=/; Max-Age=0; SameSite=Strict'; } catch {}
}

export async function startGuest(state, api, browser = globalThis) {
  return withStartLock(async () => {
    // The other tab may already have completed while this tab waited for the lock.
    const current = await state();
    if (current.user || current.guestAvailable) {
      clearStartId(browser);
      return current;
    }
    if (!current.guestEnabled) throw entryError('游客入口暂时关闭，请登录或玩本机单机。');
    const device = startId(browser);
    await api('guest-start', { device });
    const updated = await state();
    if (!updated.user?.guest) throw storageError();
    clearStartId(browser);
    return updated;
  }, browser);
}

export async function bindGuest({ username, password }, game, state, api) {
  username = username.trim();
  if (!/^[\p{Script=Han}A-Za-z0-9_]{2,16}$/u.test(username) || username.length > 16)
    throw entryError('用户名请输入 2–16 个汉字、字母、数字或下划线');
  const size = [...password].length;
  if (size < MIN_PASSWORD_LENGTH || size > MAX_PASSWORD_LENGTH) throw entryError(PASSWORD_LENGTH_ERROR);
  if (game) await flushPrivate(game);
  const current = await state();
  if (!current.user?.guest || !current.bindEnabled) throw entryError('游客身份已改变或暂时无法绑定，请重新查看账号状态。');
  try {
    await api('bind', { username, password, ...(game ? { ticket: game.ticket } : {}) });
    const updated = await state();
    if (!updated.user || updated.user.guest) throw entryError('未能确认绑定结果，请用新账号登录查看。');
    if (game) {
      game.csrf = updated.csrf;
      game.guest = false;
      if (game.user) game.user.guest = false;
    }
    return updated;
  } catch (error) {
    if (error.status || error.publicMessage) throw error;
    throw entryError('连接中断，未能确认绑定结果。请先用新账号登录查看，无需重复创建。');
  }
}

export async function flushPrivate(game) {
  try {
    if (game.flushPrivate) {
      const result = await game.flushPrivate();
      if (result !== false && result?.ok !== false) return;
    }
  } catch { /* Keep the current ticket and UI for retry. */ }
  throw entryError('还没存好，请留在这里，稍后重试。');
}

export async function copyInvitation(token, browser = globalThis) {
  const link = browser.location.origin + '/#join=' + token;
  try {
    await browser.navigator.clipboard.writeText(link);
    return { link, copied: true };
  } catch {
    return { link, copied: false };
  }
}

export function clock(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
}

export function saveText({ state, savedAt }) {
  if (state === 'offline') return '连接断了，正在重连';
  if (state === 'failed') return '还没存好，正在重试';
  if (state === 'saved' && clock(savedAt)) return '已保存 ' + clock(savedAt);
  return '保存中…';
}

export function remaining(until, now = Date.now()) {
  const seconds = Math.max(0, Math.min(90, Math.ceil((Number(until) - now) / 1000) || 0));
  const time = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
  return { seconds, time };
}
