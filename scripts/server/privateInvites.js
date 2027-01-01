import { AccountError, digest, secret } from './accounts.js';
import { openInviteStore } from './privateInvitesStore.js';

const CAPACITY = 8;
const RESERVE_MS = 30_000; // Covers the source game's 12s final-save handshake.
const HOLD_MS = 90_000;
const INVALID = '这张邀请已失效，请朋友发个新的';
const OFFLINE = '房主还没回来，请稍后再试';
const FULL = '位置满了，稍后再试';
const RETRY = '位置已失效，请重新加入';
const unavailable = () => new AccountError('邀请服务暂时不可用，请稍后再试', 503);
const invalidPreview = () => ({ status: 'invalid', nickname: '', count: 0, capacity: CAPACITY, expiresAt: 0 });
const emptyStatus = () => ({ count: 0, capacity: CAPACITY, online: false, until: 0, inviting: false, expiresAt: 0 });
const validAccount = id => Number.isSafeInteger(id) && id > 0;
const validRoom = room => typeof room === 'string' && room.length > 0 && !room.includes('\0');
const live = (member, time) => !!member && (!member.until || member.until > time);
const owner = game => game.members.get(game.host);

function requireState(condition, message = RETRY) {
  if (!condition) throw new AccountError(message, 409);
}

// Optional source/device values must come from the trusted HTTP layer. Anonymous
// and malformed requests also consume the global budget. Hash origin identifiers.
function createLimits() {
  const counts = new Map();
  let end = 0;
  function charge(key, max) {
    const count = (counts.get(key) ?? 0) + 1;
    if (count > max) throw new AccountError('尝试过于频繁，请稍后再试', 429);
    counts.set(key, count);
  }
  return {
    take(time, action, maximum, context, account) {
      if (time >= end) {
        counts.clear();
        end = time + 60_000;
      }
      charge(action, maximum);
      for (const field of ['source', 'device']) {
        const value = context?.[field];
        if (typeof value === 'string' && value) charge(action + field + digest(value), 60);
      }
      if (account) charge(action + 'user' + account, 30);
    },
    room(action, room) { charge(action + 'room' + room, action === 'preview' ? 240 : 120); }
  };
}

// Preview counts live reservations but never acquires or reaps a seat. A member
// joining the same game again (including the host) occupies exactly one seat.
function count(game, time) {
  if (!game || !live(owner(game), time)) return 0;
  let total = 0;
  for (const member of game.members.values()) if (live(member, time)) total++;
  for (const [account, offer] of game.pending) {
    if (offer.until > time && !live(game.members.get(account), time)) total++;
  }
  return total;
}

/**
 * One synchronous service per game database. Only call open after authenticating
 * a private-world owner's joined socket. No room name or link proves ownership.
 * open/commit/resume return a connection ID. Pass it as the optional last argument
 * to active/canWrite/disconnect/leave/resume to reject events from an older socket.
 * Recheck a target with checkReservation(id, account) after the source save and
 * before ticket issuance. Only commit consumes the offer on a successful WS join.
 * onClose runs after visitor revocation. The caller saves and retires only the
 * previous visitor sockets, never the owner. canWrite excludes all held seats.
 * preview, reserve and copy accept a trailing trusted {source, device} for limits.
 */
export function createPrivateInvites({ db, saveDir, now = Date.now, onChange = () => {}, onClose = () => {} }) {
  let store;
  try { store = openInviteStore(db, saveDir, now()); } catch { store = null; }
  const games = new Map();
  const offers = new Map(); // One short-lived target per account, independent of its source game.
  const limits = createLimits();

  // All checks and mutations finish in this event-loop turn. Defer refreshes
  // until the state is consistent, even if an expired reservation caused a 409.
  function operation(fn, stale) {
    return (...args) => {
      const changes = new Set();
      try {
        if (store && !store.current()) {
          if (stale) return stale();
          throw new AccountError(RETRY, 409);
        }
        try { return fn(now(), changes, ...args); }
        finally { for (const room of changes) onChange(room); }
      } catch (error) {
        if (error instanceof AccountError) throw error;
        throw unavailable();
      }
    };
  }

  function drop(offer, changes) {
    offer.game.pending.delete(offer.account);
    offers.delete(offer.account);
    changes.add(offer.game.room);
  }

  function clearPending(game, changes) {
    for (const offer of game.pending.values()) drop(offer, changes);
  }

  function close(game, reason, changes) {
    clearPending(game, changes);
    if (reason === 'stop') {
      for (const account of game.members.keys()) if (account !== game.host) game.members.delete(account);
    } else {
      games.delete(game.room);
    }
    changes.add(game.room);
    onClose(game.room, reason);
  }

  // Deadlines are exclusive. A delayed sweep must never extend an authorization.
  function refresh(room, time, changes) {
    const game = games.get(room);
    if (!game) return;
    if (!live(owner(game), time)) {
      close(game, 'timeout', changes);
      return;
    }
    for (const offer of game.pending.values()) if (offer.until <= time) drop(offer, changes);
    for (const [account, member] of game.members) {
      if (!live(member, time)) {
        game.members.delete(account);
        changes.add(room);
      }
    }
    return game;
  }

  function onlineHost(room, account, time, changes) {
    const game = refresh(room, time, changes);
    requireState(game && game.host === account && !owner(game).until, '只有在线房主可以操作邀请');
    return game;
  }

  function connect(game, account, changes) {
    const member = { id: secret(), until: 0 };
    const pending = game.pending.get(account);
    if (pending) drop(pending, changes);
    game.members.set(account, member);
    changes.add(game.room);
    return member.id;
  }

  function lookup(token, time) {
    if (typeof token !== 'string' || token.length !== 32 || !/^[\w-]+$/.test(token)) return null;
    return store?.find(digest(token), time);
  }

  function open(time, changes, room, account, nickname) {
    requireState(validAccount(account) && validRoom(room) && typeof nickname === 'string' && nickname.trim());
    const game = refresh(room, time, changes);
    const link = store?.room(room, time);
    requireState((!game || game.host === account) && (!link || link.account === account));
    if (link && link.nickname !== nickname) store.rename(link, nickname);
    const current = game ?? { room, host: account, members: new Map(), pending: new Map() };
    current.nickname = nickname;
    games.set(room, current);
    return connect(current, account, changes);
  }

  function copy(time, changes, room, account, rotate = false, context) {
    const game = onlineHost(room, account, time, changes);
    requireState(typeof rotate === 'boolean');
    limits.take(time, 'copy', 240, context, account);
    if (!store) throw unavailable();
    const result = store.copy(room, account, game.nickname, rotate, time);
    if (rotate) clearPending(game, changes);
    changes.add(room);
    return result;
  }

  function stop(time, changes, room, account) {
    const game = onlineHost(room, account, time, changes);
    if (!store) throw unavailable();
    const revoked = store.stop(room, account);
    if (revoked || game.members.size > 1 || game.pending.size) close(game, 'stop', changes);
  }

  function preview(time, changes, token, context) {
    limits.take(time, 'preview', 1200, context);
    const link = lookup(token, time);
    if (!link) return invalidPreview();
    limits.room('preview', link.room);
    const game = games.get(link.room);
    const online = game?.host === link.account && !owner(game).until;
    const occupied = count(game, time);
    // A held seat counts toward the capacity but its owner does not
    // need a ninth seat. Do not return a player id or membership list.
    const returning = online && live(game.members.get(context?.account),time);
    return {
      status: !online ? 'offline' : occupied >= CAPACITY && !returning ? 'full' : 'ok',
      nickname: link.nickname, count: occupied, capacity: CAPACITY, expiresAt: link.expiresAt
    };
  }

  function reserve(time, changes, token, account, context) {
    requireState(validAccount(account), INVALID);
    limits.take(time, 'reserve', 600, context, account);
    const link = lookup(token, time);
    requireState(link, INVALID);
    const { room, hash } = link;
    limits.room('reserve', room);
    const game = refresh(room, time, changes);
    requireState(game?.host === link.account && !owner(game).until, OFFLINE);
    const old = offers.get(account);
    if (old && old.until <= time) drop(old, changes);
    else if (old) {
      requireState(old.game === game && old.hash === hash, '正在加入其他房间，请稍后再试');
      return { room, id: old.id };
    }
    requireState(game.members.has(account) || count(game, time) < CAPACITY, FULL);
    const offer = { game, account, id: secret(), hash, until: Math.min(time + RESERVE_MS, link.expiresAt) };
    offers.set(account, offer);
    game.pending.set(account, offer);
    changes.add(room);
    return { room, id: offer.id };
  }

  function cancel(time, changes, id, account) {
    const offer = offers.get(account);
    if (!offer || offer.id !== id) return false;
    drop(offer, changes);
    return true;
  }

  function validateOffer(time, changes, id, account) {
    const offer = offers.get(account);
    requireState(offer && offer.id === id);
    const { game, hash } = offer;
    try {
      requireState(refresh(game.room, time, changes) === game && !owner(game).until, OFFLINE);
      requireState(offer.until > time && game.pending.get(account) === offer);
      const link = store?.find(hash, time);
      requireState(link && link.room === game.room && link.account === game.host, INVALID);
      // The current offer is already included, even if this is the last seat.
      requireState(count(game, time) <= CAPACITY, FULL);
      return offer;
    } catch (error) {
      if (offers.get(account) === offer) drop(offer, changes);
      throw error;
    }
  }

  function checkReservation(time, changes, id, account) {
    const { game } = validateOffer(time, changes, id, account);
    return { room: game.room, id };
  }

  function commit(time, changes, id, account) {
    const { game } = validateOffer(time, changes, id, account);
    return connect(game, account, changes);
  }

  function disconnect(time, changes, room, account, id) {
    const game = refresh(room, time, changes);
    const member = game?.members.get(account);
    if (!member || (id !== undefined && id !== member.id)) return false;
    if (!member.until) {
      member.until = time + HOLD_MS;
      if (account === game.host) clearPending(game, changes);
      changes.add(room);
    }
    return member.until;
  }

  function resume(time, changes, room, account, id) {
    const game = refresh(room, time, changes);
    const member = game?.members.get(account);
    requireState(member?.until && (id === undefined || member.id === id));
    return connect(game, account, changes);
  }

  function leave(time, changes, room, account, id) {
    const game = refresh(room, time, changes);
    const member = game?.members.get(account);
    if (!member || (id !== undefined && id !== member.id)) return false;
    if (account === game.host) close(game, 'leave', changes);
    else {
      const offer = game.pending.get(account);
      if (offer) drop(offer, changes);
      game.members.delete(account);
      changes.add(room);
    }
    return true;
  }

  function status(time, changes, room) {
    if (!validRoom(room)) return emptyStatus();
    const game = games.get(room);
    const host = game && owner(game);
    const online = !!host && !host.until;
    const link = store?.room(room, time);
    return {
      count: count(game, time), capacity: CAPACITY, online,
      until: live(host, time) ? host.until : 0,
      inviting: online && !!link, expiresAt: link?.expiresAt ?? 0
    };
  }

  function active(time, changes, room, account, id) {
    const game = games.get(room);
    const member = game?.members.get(account);
    return live(member, time) && live(owner(game), time) && (id === undefined || id === member.id);
  }

  function canWrite(time, changes, room, account, id) {
    const game = games.get(room);
    const member = game?.members.get(account);
    return !!member && !member.until && !owner(game).until && (id === undefined || id === member.id);
  }

  function sweep(time, changes) {
    for (const room of games.keys()) refresh(room, time, changes);
    for (const { room } of store?.sweep(time) ?? []) if (games.has(room)) changes.add(room);
  }

  return {
    open: operation(open), copy: operation(copy), stop: operation(stop),
    preview: operation(preview, invalidPreview), reserve: operation(reserve),
    cancel: operation(cancel, () => false), checkReservation: operation(checkReservation), commit: operation(commit),
    disconnect: operation(disconnect, () => false), resume: operation(resume),
    leave: operation(leave, () => false), status: operation(status, emptyStatus),
    active: operation(active, () => false), canWrite: operation(canWrite, () => false), sweep: operation(sweep, () => {})
  };
}
