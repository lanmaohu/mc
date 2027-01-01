import { check } from './accounts.js';
import { createPrivateInvites } from './privateInvites.js';

// The room owner stays the same when the simulation elects a different host.
export function privateParties({ accounts, saveDir, leases, send, finishGuests }) {
  const guestEnabled = Boolean(accounts.private && saveDir && process.env.MC_GUEST_ENABLED === '1');
  const bindEnabled = guestEnabled && process.env.MC_GUEST_BIND === '1';
  const seats = guestEnabled && createPrivateInvites({
    db: accounts.db, saveDir,
    onChange: room => queueMicrotask(() => publish(room)),
    onClose: room => {
      // Stop accepting writes synchronously, including a reconnect using an old ticket.
      for (const lease of leases.values()) {
        if (lease.user.room === room && !lease.user.host && !lease.closing) {
          lease.closing = true;
          void finishGuests(lease);
        }
      }
    }
  });
  const inviteEnabled = guestEnabled && process.env.MC_GUEST_INVITES === '1';
  const flags = {guestEnabled, inviteEnabled, bindEnabled};
  function status(room) {
    const {count, capacity, online, until, inviting, expiresAt} = seats.status(room);
    return {count, capacity, online, until, inviting, expiresAt};
  }
  function publish(room) {
    const snapshot = status(room);
    for (const {user, player, closing} of leases.values()) {
      if (!closing && player?.joined && user.room === room) {
        send(player.socket, {type:'private_party', ...snapshot});
      }
    }
  }
  function preview(token, account) {
    check(inviteEnabled, '暂时无法使用邀请链接', 409);
    const {status, nickname, count, capacity, expiresAt} = seats.preview(token,{account});
    return {status, nickname, count, capacity, expiresAt};
  }
  function manage(action, lease) {
    const {room, account, privateWorld, host} = lease.user;
    check(privateWorld && host && lease.player.joined, '请在自己的私人世界邀请好友', 409);
    if (action === 'invite-stop') {
      seats.stop(room, account);
      return {ok:true};
    }
    check(inviteEnabled, '暂时无法使用邀请链接', 409);
    return seats.copy(room, account, action === 'invite-rotate');
  }
  function reserve(user, token) {
    const card = preview(token);
    check(['ok','full'].includes(card.status),
      card.status === 'offline' ? '房主还没回来' : '邀请已失效，请朋友发个新的', 409);
    const hold = seats.reserve(token, user.account);
    return {...hold, account:user.account, nickname:card.nickname};
  }
  function checkReservation(hold) {
    seats.checkReservation(hold.id,hold.account);
  }
  function join(lease) {
    const {room,account,nickname,host,privateWorld} = lease.user;
    if (!privateWorld) return;
    if (lease.hold) {
      seats.commit(lease.hold.id,account);
      lease.hold = null;
    } else if (lease.seated && !lease.player) {
      seats.resume(room,account);
    } else if (host) {
      seats.open(room,account,nickname);
    } else {
      check(lease.seated && seats.active(room,account), '请重新打开邀请链接', 409);
    }
    lease.seated = true;
  }
  function leave(lease) {
    if (lease.hold) seats.cancel(lease.hold.id,lease.account);
    if (lease.seated && !lease.closing) seats.leave(lease.user.room,lease.account);
    lease.seated = false;
  }
  return {
    flags, status, preview, manage, reserve, checkReservation, join, leave,
    cancel: (hold, account) => seats.cancel(hold.id,account),
    active: lease => !lease.seated || seats.active(lease.user.room,lease.account),
    renamed({user,seated}) {
      if (seated && user.host) seats.open(user.room,user.account,user.nickname);
    },
    disconnect(lease) {
      if (lease.seated && !lease.closing) seats.disconnect(lease.user.room,lease.account);
    },
    joined(lease) {
      if (lease.seated) publish(lease.user.room);
    },
    sweep() { if (seats) seats.sweep(); },
    held: room => !!seats && !!seats.status(room).count,
    paused: room => !!seats && !!seats.status(room).until
  };
}
