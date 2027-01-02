import { check } from './privateAccountRules.js';
import { isPrivateRoom } from './privateWorlds.js';

// Capacity is separate from ownership. Each pending admission occupies a seat,
// but cannot play, save, run simulation or become a member until the final join.
export function worldParties({ catalog, leases, send, flags, now = Date.now }) {
  const pending = new Set();
  const capacity = room => isPrivateRoom(room) ? 8 : Infinity;
  function accountsIn(room) {
    const ids = new Set();
    for (const hold of pending) if (hold.room === room) ids.add(hold.user.account);
    for (const lease of leases.values()) {
      if (lease.user.room === room && lease.seated && !lease.closing) ids.add(lease.account);
    }
    return ids;
  }
  function status(room) {
    return { count:accountsIn(room).size, capacity:capacity(room), online:true, until:null };
  }
  function publish(room) {
    if (!Number.isFinite(capacity(room))) return;
    const snapshot = status(room);
    for (const {user, player, closing} of leases.values()) {
      if (!closing && player?.joined && user.room === room) {
        send(player.socket, {type:'private_party', ...snapshot});
      }
    }
  }
  function cancel(hold) {
    if (pending.delete(hold)) catalog.cancel(hold);
  }
  // Pending users have no world profile yet, but their assigned names must
  // already be distinct when multiple friends arrive in the same second.
  function pendingAlias(room,alias) {
    for (const hold of pending) if (hold.room === room && hold.user.alias === alias) return true;
    return false;
  }
  function reserve(user, data) {
    const {target,token,worldId} = data;
    check(!target || ['home','friend','world'].includes(target), '请从世界列表进入', 409);
    if (target === 'friend') check(flags.inviteEnabled && typeof token === 'string', '邀请暂不可用', 409);
    const hold = target === 'home' ? catalog.home(user) :
      target === 'friend' ? catalog.reserve(user,{token},pendingAlias) :
      target === 'world' ? catalog.reserve(user,{worldId}) : catalog.original(user,data);
    const ids = accountsIn(hold.room);
    if (!ids.has(user.account) && ids.size >= capacity(hold.room)) {
      catalog.cancel(hold);
      check(false,'暂时没有位置，邀请还没用掉',409);
    }
    pending.add(hold);
    return hold;
  }
  const valid = hold => pending.has(hold) && catalog.valid(hold);
  function active(lease) {
    if (lease.seated) return (!lease.reconnectBy || lease.reconnectBy > now()) && catalog.active(lease.user);
    return lease.deadline > now() && valid(lease.hold);
  }
  function join(lease, persist) {
    check(active(lease), '入场资格已变化，请重新进入',409);
    if (lease.hold) {
      const hold = lease.hold;
      Object.assign(lease.user,catalog.commit(hold,persist));
      pending.delete(hold);
      lease.hold = null;
    }
    lease.seated = true;
    lease.reconnectBy = 0;
  }
  function leave(lease) {
    if (lease.hold) cancel(lease.hold);
    lease.seated = false;
    queueMicrotask(() => publish(lease.user.room));
  }
  return {
    flags, status, reserve, cancel, join, active, leave,
    checkReservation(hold) { check(valid(hold),'入场已超时，请重试',409); },
    sweep() { for (const hold of pending) if (!valid(hold)) cancel(hold); },
    held:room => [...leases.values()].some(l => l.seated && l.user.room === room && !l.closing),
    paused:() => false,
    disconnect(lease) { if (lease.seated) lease.reconnectBy = now()+90000; },
    joined(lease) { publish(lease.user.room); },
    renamed() {}
  };
}
