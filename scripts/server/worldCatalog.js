import { check } from './privateAccountRules.js';
import { opaqueId, denied, openWorldDirectory } from './worldDirectory.js';
import { invalid, openWorldInvitations } from './worldInvitations.js';

const retry = '入场预留已失效，请重试';
const holdTime = 30_000;

// One instance per WS service. The caller reserves a playable seat separately
// and rechecks it immediately before commit, in the same synchronous turn.
export function createWorldCatalog(a,saveDir = a.private.saveDir) {
  const directory = openWorldDirectory(a,saveDir);
  const links = openWorldInvitations(a,saveDir,directory);
  const holds = new WeakSet();
  function transaction(fn) {
    return a.atomic(() => {
      check(links.running(),retry,409);
      return fn();
    });
  }
  function active(user,credentialChecked = false) {
    return links.running() && directory.active(user,credentialChecked);
  }

  function reserve(user,{worldId,token} = {}, pendingAlias = () => false) {
    return transaction(() => {
      const identity = directory.current(user);
      const link = token == null ? null : links.lookup(token);
      check(token == null || (link && (worldId == null || link.worldId === worldId)),invalid,409);
      const row = directory.world(link ? link.worldId : worldId);
      check(row,denied,403);
      const member = directory.membership(row,identity.account);
      const claim = !member || !!member.revoked;
      if (link) {
        const returning = !claim && link.state === 'used' && link.usedBy === identity.account &&
          link.usedEpoch === member.epoch;
        check(returning || links.live(link),invalid,409);
      } else check(!claim,denied,403);
      const staged = directory.stage(identity,row,claim,alias => pendingAlias(row.room,alias));
      const until = Math.min(a.now()+holdTime,claim ? link.expiresAt : Infinity);
      const hold = {id:opaqueId(),user:staged,room:row.room,worldId:row.worldId,until,
        nickname:row.hostName,account:identity.account,claim,inviteId:claim ? link.inviteId : null};
      if (claim) links.hold(link,hold.id,identity.account,until);
      holds.add(hold);
      return hold;
    });
  }
  function home(user) {
    check(links.running(),retry,409);
    const owner = a.private.home(user);
    const world = transaction(() => directory.importHome(owner));
    return reserve(owner,{worldId:world.worldId});
  }
  function original(user,data = {}) {
    const identity = directory.current(user);
    check(identity.hasOriginal,denied,403);
    const world = transaction(() => directory.importOriginal(identity));
    const hold = reserve(identity,{worldId:world.worldId});
    if (data.role !== undefined || data.nickname !== undefined) {
      Object.assign(hold.user,directory.choose(hold.user,data));
    }
    return hold;
  }

  function valid(hold) {
    if (!holds.has(hold) || hold.until <= a.now() || !links.running()) return false;
    if (!hold.claim) return directory.active(hold.user);
    const {user} = hold;
    if (a.identity(user.token)?.account !== hold.account || hold.account !== user.account) return false;
    const row = directory.world(hold.worldId);
    if (!row?.host || row.room !== user.room || !links.held(hold)) return false;
    const member = directory.membership(row,user.account);
    return (!member || !!member.revoked) && (member?.epoch ?? 0) === user.epoch;
  }
  function cancel(hold) {
    if (!holds.delete(hold)) return false;
    if (hold.claim) links.release(hold.id,hold.account);
    return true;
  }
  function commit(hold, persist = () => true) {
    try {
      const admitted = transaction(() => {
        check(valid(hold),retry,409);
        const row = directory.world(hold.worldId);
        if (!hold.claim) {
          const fresh = directory.stage(directory.current(hold.user),row);
          check(fresh.owner === hold.user.owner && fresh.epoch === hold.user.epoch,denied,403);
          check(persist() === true,retry,503);
          return fresh;
        }
        const joined = directory.grant(hold.user,row);
        links.consume(hold,joined,row);
        // Roll back the invitation, member and profile mapping together if
        // the server cannot persist the new save session. No map data or
        // permissions are accepted from the player until this returns.
        check(persist() === true,retry,503);
        return joined;
      });
      holds.delete(hold);
      return Object.assign(hold.user,admitted);
    } catch (error) {
      cancel(hold);
      throw error;
    }
  }
  function choose(user,data) {
    check(links.running(),retry,409);
    return directory.choose(user,data);
  }
  return {
    list:directory.list, lobby:directory.lobby, resolve:directory.resolve, preview:links.preview,
    control:(user,action,data) => transaction(() => links.control(user,action,data)),
    reserve,home,original,valid,cancel,commit,active,choose
  };
}
