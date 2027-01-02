import { createWorldCatalog } from './worldCatalog.js';
import { createWorldViewer } from './worldViewer.js';
import { worldParties } from './worldParties.js';
import { privateParties } from './privatePartyAccess.js';
import { AccountError, check, secret, digest, fold } from './accounts.js';

function cookie(req, name) {
  return (req.headers.cookie || '').split(';').find(item => item.trim().startsWith(name + '='))?.split('=')[1] || '';
}

function origin(req) {
  const host = req.headers.host || '';
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  return process.env.MC_ORIGIN || ((local ? 'http://' : 'https://') + host);
}

function cookieValue(req, name, value, maxAge) {
  return name + '=' + value + '; Path=/; HttpOnly; SameSite=Strict' +
    (origin(req).startsWith('https:') ? '; Secure' : '') +
    (maxAge == null ? '' : '; Max-Age=' + maxAge);
}

async function parse(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    check(body.length <= 8192, '请求太长', 413);
  }
  try {
    const data = JSON.parse(body);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new AccountError('请求格式错误');
}

// One live game lease per identity, with an explicit authorized world per lease.
export function accountAccess(accounts, send, savedTime, {saveDir,getRoom} = {}) {
  const leases = new Map(), limits = new Map();
  const csrfSalt = secret();
  let busy = 0;
  // Once a relationship has been recorded the legacy login path must
  // never become an independent grant by omitting a rollout flag.
  const migrated = accounts.private && saveDir &&
    accounts.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='world_directory'");
  const worlds = accounts.private && saveDir && (migrated ||
    process.env.MC_GUEST_ENABLED === '1' && process.env.MC_WORLDS_ENABLED === '1') ?
    createWorldCatalog(accounts, saveDir) : null;
  const scene = worlds && createWorldViewer({saveDir,getRoom:getRoom ?? (()=>undefined)});
  const parties = worlds ? worldParties({catalog:worlds,leases,send,flags:{
    worldsEnabled:true, guestEnabled:process.env.MC_GUEST_ENABLED === '1', inviteEnabled:process.env.MC_GUEST_INVITES === '1',
    bindEnabled:process.env.MC_GUEST_ENABLED === '1' && process.env.MC_GUEST_BIND === '1'
  }}) : privateParties({accounts, saveDir, leases, send, finishGuests});
  const {guestEnabled, bindEnabled} = parties.flags;
  const session = req => digest(cookie(req,'mc_sid') || (guestEnabled && cookie(req,'mc_guest')) || '');
  const csrf = req => digest(csrfSalt + cookie(req, 'mc_nonce') + session(req));
  const sameOrigin = req => req.headers.origin === origin(req);
  const get = key => accounts.identity(key);
  function wakeGuest(req) {
    const raw = guestEnabled && cookie(req,'mc_guest');
    if (!raw || !accounts.one("SELECT 1 FROM guest_devices WHERE token=? AND expires>? AND state='sleeping'",
      digest(raw),accounts.now())) return;
    return accounts.private.start(raw);
  }
  const profile = user => user ? {
    nickname: user.nickname, role: user.role, legacy: !!user.legacy,
    guest: !!user.guest, hasOriginal: user.hasOriginal ?? !user.privateWorld,
    hasHome: !!user.hasHome, privateWorld: !!user.privateWorld, host: !!user.host,
    ...(user.worldId ? {worldId:user.worldId,worldName:user.worldName,listed:user.listed} : {}),
    ...(worlds ? {identityTag:digest(csrfSalt + user.token)} : {}),
    savedAt: user.room && (!worlds || user.worldId) ? savedTime(user) : null
  } : null;
  function limit(key, maximum) {
    let item = limits.get(key);
    if (!item || item.end < Date.now()) {
      item = { end: Date.now() + 60000, count: 0 };
      limits.set(key, item);
    }
    check(++item.count <= maximum, '尝试过于频繁，请稍后再试', 429);
  }
  // Only an authenticated WS join commits a move to another invitation.
  // Until then the old player is paused and can resume without their old link.
  function cancelMove(source) {
    const next = source.next;
    if (!next) return;
    source.next = null;
    parties.leave(next);
    resumeOld(source);
  }

  function retire(lease, message = '账号已在另一台设备进入游戏', keepSeat = false) {
    if (leases.get(lease.account) !== lease) return;
    leases.delete(lease.account);
    cancelMove(lease);
    if (!keepSeat) parties.leave(lease);
    lease.finish?.('failed');
    if (lease.player) {
      send(lease.player.socket, { type: lease.closing ? 'private_end' : 'account_end', message });
      lease.player.socket.end();
    }
  }
  function sweep() {
    parties.sweep();
    for (const lease of leases.values()) {
      if (lease.next) {
        try {
          if (lease.next.deadline <= Date.now() || !get(lease.next.key)) cancelMove(lease);
          else parties.checkReservation(lease.next.hold);
        } catch { cancelMove(lease); }
      }
      if (lease.closing || lease.binding) continue;
      if (!get(lease.key)) retire(lease, '登录已失效，请重新登录');
      else if (!parties.active(lease) || (!lease.seated && lease.user.privateWorld && lease.deadline <= Date.now())) {
        retire(lease, '位置已释放，请重新进入');
      }
    }
    for (const [key, item] of limits) if (item.end < Date.now()) limits.delete(key);
  }
  const timer = setInterval(() => {
    try { sweep(); }
    catch {
      for (const lease of leases.values()) retire(lease, '账号服务暂时不可用，请重新登录');
    }
  }, 1000);
  timer.unref();

  function requestSave(lease) {
    return new Promise(resolve => {
      const nonce = secret();
      const timeout = setTimeout(() => lease.finish?.('timeout'), 12000);
      lease.nonce = nonce;
      lease.finish = result => {
        clearTimeout(timeout);
        lease.finish = null;
        lease.nonce = null;
        if (result !== 'ok' && lease.player && !lease.closing) send(lease.player.socket, {type:'account_resume', nonce});
        resolve(result);
      };
      send(lease.player.socket, { type: 'account_save', nonce });
    });
  }

  async function finishGuests(lease) {
    // A revoked guest may only send a final, nonce-bound snapshot.
    if (lease.finish) lease.finish('failed');
    const saved = lease.player && !lease.ending ? await requestSave(lease) : 'offline';
    retire(lease, saved === 'ok' ? '房主已结束邀请，进度已保存' : '房主已结束邀请，进度以最近一次保存为准');
  }

  function resumeOld(old) {
    if (old?.ending && !old.next && !old.closing && leases.get(old.account) === old) {
      old.ending = false;
      if (old.player) send(old.player.socket, {type:'account_resume'});
    }
  }
  function activeLease(user,key,ticket) {
    const lease = leases.get(user.account);
    check(lease?.key === key && lease.ticket === digest(ticket) && lease.player?.joined &&
      !lease.player.inGame && !lease.player.arcLock && !lease.finish && !lease.ending &&
      !lease.closing && !lease.binding, '游戏连接已改变，请回到游戏重试', 409);
    return lease;
  }

  async function enter(user, data) {
    const old = leases.get(user.account);
    const home = data.target === 'home', friend = data.target === 'friend';
    if (worlds) check(guestEnabled || !user.guest,'游客入口暂时关闭',409);
    else if (home || friend) check(guestEnabled,'私人世界暂时不可用',409);
    else check(user.hasOriginal ?? !user.privateWorld, '请选择自己的世界', 409);
    const challenge = () => digest(old.ticket + user.token + old.generation + JSON.stringify([data.target,data.token,data.worldId]));
    const conflict = kind => ({ conflict:kind, challenge:challenge(), savedAt:old.user.room ? savedTime(old.user) : null,
      hosting: old.user.host && parties.status(old.user.room).count > 1 });
    if (old) {
      check(!old.finish && !old.ending && !old.binding && !old.closing, '其他设备正在交接，请稍后再试', 409);
      if (data.confirm !== challenge() || !!old.player === !!data.fallback) {
        return conflict(old.player ? 'online' : 'offline');
      }
    }
    let hold;
    try {
      if (worlds) hold = parties.reserve(user,data);
      else if (friend) hold = parties.reserve(user,data.token);
      if (old) {
        old.generation = secret();
        if (old.player) {
          const result = await requestSave(old);
          check(old === leases.get(user.account) && !old.closing, '游戏状态已改变，请重新进入', 409);
          if (!old.player) return conflict('offline');
          if (result === 'timeout') return conflict('timeout');
          check(result === 'ok', '保存失败，原设备可继续游戏', 409);
        }
      }
      check(get(user.token)?.account === user.account, '请重新登录',401);
      if (hold) parties.checkReservation(hold);
      const chosen = worlds ? hold.user : home ? accounts.private.home(user) :
        hold ? accounts.private.member(user,hold.room) : accounts.choose(user.token, data);
      const info = profile(chosen);
      const sameSeat = !worlds && !!(old?.seated && old.user.room === chosen.room && parties.active(old));
      const ticket = secret();
      const lease = {account:user.account, ticket:digest(ticket), key:user.token, generation:secret(),
        user:chosen, hold, seated:sameSeat, deadline:Date.now()+30000};
      const party = chosen.privateWorld ? parties.status(chosen.room) : undefined;
      if (sameSeat) {
        // Already seated. Reuse the entire 90-second grace period, even
        // if a shorter-lived invitation is rotated during this transfer.
        if (lease.hold) {
          parties.cancel(lease.hold,user.account);
          lease.hold = null;
        }
        parties.disconnect(old);
      }
      if (old && lease.hold) {
        old.next = lease;
        old.ending = true;
        if (!worlds) lease.deadline = Date.now() + 8000;
      } else {
        if (old) retire(old,undefined,sameSeat);
        leases.set(user.account,lease);
      }
      hold = null;
      return { ...info, ticket, room:chosen.room, owner:chosen.owner, party,
        ...(worlds ? {worldsEnabled:true, preparing:!!lease.hold?.claim} : {}),
        hostNickname:chosen.host ? chosen.nickname : lease.hold?.nickname };
    } finally {
      if (hold) parties.cancel(hold,user.account);
      resumeOld(old);
    }
  }

  async function http(req, res, action) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.removeHeader('Access-Control-Allow-Origin');
    const sendBody = body => res.end(JSON.stringify(body));
    const sid = login => cookieValue(req,'mc_sid',login.token,login.remember ? 2592000 : null);
    const guestCookie = token => cookieValue(req,'mc_guest',token,token ? 90*86400 : 0);
    let counted = false;
    try {
      const key = session(req);
      let user = get(key);
      if (action === 'state' && req.method === 'GET') {
        check(!req.headers.origin || sameOrigin(req), '请求来源不符', 403);
        const nonce = cookie(req,'mc_nonce') || secret();
        const cookies = [];
        if (!cookie(req,'mc_nonce')) cookies.push(cookieValue(req,'mc_nonce',nonce));
        if (!user) {
          user = wakeGuest(req);
          if (cookie(req,'mc_sid')) cookies.push(cookieValue(req,'mc_sid','',0));
        }
        if (cookies.length) res.setHeader('Set-Cookie',cookies);
        const guestAvailable = !!(guestEnabled && cookie(req,'mc_guest') &&
          (user?.guest || accounts.one("SELECT 1 FROM guest_devices WHERE token=? AND expires>? AND state IN ('active','sleeping')",
            digest(cookie(req,'mc_guest')),accounts.now())));
        return sendBody({ csrf:digest(csrfSalt + nonce + (user?.token || digest(guestEnabled && cookie(req,'mc_guest') || ''))), user:profile(user), ...parties.flags, guestAvailable });
      }
      check(req.method === 'POST' && sameOrigin(req) && cookie(req, 'mc_nonce') &&
        req.headers['x-mc-csrf'] === csrf(req), '请刷新页面后再试', 403);
      const ip = req.socket.remoteAddress;
      const source = ['127.0.0.1','::ffff:127.0.0.1','::1'].includes(ip) ? req.headers['x-real-ip'] || ip : ip;
      if (!worlds || action !== 'world-scene') limit('ip:' + source, 160);
      req.setEncoding('utf8');
      const data = await parse(req);
      check(data && typeof data === 'object' && !Array.isArray(data), '请求格式错误');
      if (worlds && action.startsWith('world-')) {
        if (action === 'world-lobby') return sendBody({worlds:worlds.lobby()});
        if (action === 'world-scene') {
          limit('scene:' + source,900);
          const world = worlds.resolve(data.worldId);
          check(world?.listed,'房主已关闭大厅参观',404);
          return sendBody(scene(world,data,source));
        }
        if (action === 'world-preview') {
          limit('card:' + source,45);
          return sendBody(worlds.preview(data.token));
        }
        check(user && get(key), '请重新进入游戏',401);
        if (action === 'world-list') return sendBody(worlds.list(user));
        if (action === 'world-create') {
          limit('create:' + user.account,8);
          const hold = worlds.home(user);
          try {
            return sendBody(worlds.list(user).created.find(card => card.worldId === hold.worldId));
          } finally { worlds.cancel(hold); }
        }
        if (action === 'world-invite') {
          check(parties.flags.inviteEnabled,'邀请暂不可用',409);
          limit('invite:' + user.account,20);
        }
        const result = worlds.control(user,action.slice(6),data);
        // Stop pending admissions and old sockets before reporting success.
        if (action === 'world-remove' || action === 'world-leave' || action === 'world-revoke') sweep();
        return sendBody(result);
      }
      if (action === 'preview') {
        limit('preview:' + source, 20);
        const preview = accounts.preview(data.code);
        check(!worlds || preview.kind === 'legacy','新玩家请从首页直接注册。接回原档需要专属码。',409);
        return sendBody(preview);
      }
      if (action === 'invite-preview') {
        limit('card:' + source, 45);
        limit('cards', 1800);
        return sendBody(worlds ? {status:'invalid'} : parties.preview(data.token,user?.account));
      }
      if (action === 'guest-start') {
        check(guestEnabled,'游客入口暂时关闭',409);
        if (user) return sendBody({ok:true});
        limit('start:' + source, 24);
        limit('starts',300);
        // The HttpOnly nonce survives a lost response. A client-provided device
        // identifier by itself must never recover an existing guest identity.
        const raw = digest('guest-v1:' + cookie(req,'mc_nonce') + ':' + String(data.device ?? ''));
        accounts.private.start(raw);
        res.setHeader('Set-Cookie',[guestCookie(raw),cookieValue(req,'mc_sid','',0)]);
        return sendBody({ok:true});
      }
      if (action === 'forget-guest') {
        check(guestEnabled && user?.guest && !leases.get(user.account)?.player,'请先保存并退出游戏',409);
        accounts.private.forget(key);
        sweep();
        res.setHeader('Set-Cookie',[guestCookie(''),cookieValue(req,'mc_nonce',secret())]);
        return sendBody({ok:true});
      }
      if (['register','login','reset','bind'].includes(action)) {
        limit('auth:' + source, 30);
        if (action === 'login') limit('user:' + fold(String(data.username)), 12);
        check(busy < 4, '服务器繁忙，请稍后再试', 429);
        busy++;
        counted = true;
        if (action === 'reset') {
          await accounts.reset(data);
          sweep();
          return sendBody({ok:true});
        }
        if (action === 'bind') {
          check(bindEnabled && user?.guest, '请用游客身份创建新账号',409);
          limit('bind:' + source,10);
          limit('binds',90);
          const lease = leases.get(user.account);
          if (lease) {
            check((worlds ? lease.seated && parties.active(lease) : lease.user.host) &&
              activeLease(user,key,data.ticket) === lease, worlds ? '请在当前游戏中注册' : '请回自己的世界绑定',409);
            lease.binding = true;
          }
          try {
            const login = await accounts.private.bind(user,data, () => !worlds || !lease ||
              (leases.get(user.account) === lease && lease.seated && parties.active(lease)));
            if (lease && leases.get(user.account) === lease) {
              lease.user.guest = false;
              lease.key = lease.user.token = digest(login.token);
              lease.generation = secret();
            }
            res.setHeader('Set-Cookie',[sid(login),guestCookie(''),cookieValue(req,'mc_nonce',secret())]);
            return sendBody({ok:true});
          } finally {
            if (lease) lease.binding = false;
          }
        }
        const old = user && leases.get(user.account);
        check(!old?.player || old.key !== key, '请先在游戏中保存并退出',409);
        if (worlds && action === 'register') {
          check(accounts.code(data.code).kind === 'legacy','普通注册码不能授予世界权限，请从首页注册。',409);
        }
        const login = await accounts[action](data);
        accounts.logout(key);
        if (old?.key === key) retire(old);
        sweep();
        res.setHeader('Set-Cookie',sid(login));
        return sendBody({ok:true});
      }
      if (action === 'logout') {
        if (user?.guest) {
          const old = leases.get(user.account);
          check(!old?.player, '请先在游戏中保存并退出',409);
          if (old) retire(old);
        } else {
          const old = user && leases.get(user.account);
          if (old?.key === key && old.player) {
            check(!old.finish && !old.ending && !old.binding && !old.closing, '正在保存，请稍后再试', 409);
            const result = await requestSave(old);
            if (result !== 'ok' || old !== leases.get(user.account) || old.closing) {
              resumeOld(old);
              throw new AccountError('保存失败，请回到游戏重试',409);
            }
          }
          try { accounts.logout(key); }
          catch (error) { resumeOld(old); throw error; }
          if (old?.key === key) retire(old,'已退出账号，进度已保存');
          wakeGuest(req);
        }
        sweep();
        res.setHeader('Set-Cookie',cookieValue(req,'mc_sid','',0));
        return sendBody({ok:true});
      }
      check(user && get(key), '登录已失效，请重新登录', 401);
      if (action === 'enter') {
        limit('enter:' + user.account,30);
        if (data.target) {
          limit('private:' + source,60);
          limit('private',600);
        }
        const result = await enter(user,data);
        if (user.guest && result.ticket) {
          accounts.private.renew(key);
          res.setHeader('Set-Cookie',guestCookie(cookie(req,'mc_guest')));
        }
        return sendBody(result);
      }
      if (['invite-copy','invite-rotate','invite-stop'].includes(action)) {
        limit('invite:' + user.account,20);
        check(!worlds,'旧版邀请已停用，请刷新后重新邀请',409);
        return sendBody(parties.manage(action,activeLease(user,key,data.ticket)));
      }
      if (action === 'appearance') {
        const lease = activeLease(user,key,data.ticket);
        limit('appearance:' + user.account, 20);
        const chosen = worlds ? worlds.choose(lease.user,data) : lease.user.privateWorld ? accounts.private.choose(lease.user, data) : accounts.choose(key, data);
        Object.assign(lease.user, chosen);
        parties.renamed(lease);
        lease.player.displayName = chosen.nickname;
        lease.player.publishAppearance();
        return sendBody(profile(chosen));
      }
      if (worlds && action === 'cancel-entry') {
        const source = leases.get(user.account);
        const lease = source?.next?.ticket === digest(data.ticket) ? source.next : source;
        if (lease?.key === key && !lease.seated && lease.ticket === digest(data.ticket)) {
          if (source.next === lease) cancelMove(source);
          else retire(lease);
        }
        return sendBody({ok:true});
      }
      if (action === 'check') {
        const source = leases.get(user.account);
        const lease = source?.next?.ticket === digest(data.ticket) ? source.next : source;
        const ok = lease?.key === key && lease.ticket === digest(data.ticket) && !lease.closing && parties.active(lease);
        return sendBody(worlds && ok ? {ok,preparing:!!lease.hold?.claim} : {ok});
      }
      throw new AccountError('没有该操作', 404);
    } catch (e) {
      res.statusCode = e instanceof AccountError ? e.status : 503;
      sendBody({ error: e instanceof AccountError ? e.message : '数据暂时不可用，请稍后再试' });
    } finally {
      if (counted) busy--;
    }
  }

  function allow(req, room) {
    if (!sameOrigin(req)) return null;
    const principal = get(session(req));
    const current = principal && leases.get(principal.account);
    const lease = current?.next?.user.room === room ? current.next : current;
    if (!lease || lease.key !== principal.token || lease.user.room !== room ||
        lease.closing || !parties.active(lease) || (lease.user.privateWorld && !lease.seated && lease.deadline <= Date.now())) return null;
    return {user:lease.user, lease};
  }
  return {
    http, allow, held:parties.held, paused:parties.paused,
    requireBuildProfiles:true, worldsEnabled:!!worlds,
    checkOriginal(room) { accounts.originalCatalog(room); },
    recordOriginal(room) {
      accounts.run('INSERT OR IGNORE INTO original_rooms VALUES(?)',room);
    },
    // A bootstrap socket is outside the player and simulation rosters. It can
    // read spawn blocks only. No invitation is consumed by this request.
    prepare(player,msg) {
      const {lease,user} = player.grant;
      const source = leases.get(user.account);
      return !!worlds && (source === lease || source?.next === lease) && !lease.closing &&
        !lease.ending && (lease.hold?.claim || lease.seated) && get(lease.key)?.account === user.account &&
        msg.name === user.owner && digest(msg.ticket) === lease.ticket && parties.active(lease);
    },
    cancelPending(player) {
      const lease = player.grant?.lease;
      if (!worlds || !lease?.hold || lease.preparing !== player) return;
      const source = leases.get(lease.account);
      if (source?.next === lease) cancelMove(source);
      else if (source === lease) retire(lease);
    },
    joined(player) { parties.joined(player.grant.lease); },
    close() { clearInterval(timer); accounts.db.close(); },
    beacon(req, data) {
      const grant = allow(req, data.room);
      return grant && (!worlds || grant.lease.seated && parties.active(grant.lease)) && csrf(req) === data.csrf && data.name === grant.user.owner &&
        grant.lease.ticket === digest(data.ticket) && !grant.lease.finish && !grant.lease.ending &&
        (!grant.user.privateWorld || !parties.paused(data.room));
    },
    verify(player, msg) {
      const {user, lease} = player.grant;
      const source = leases.get(user.account);
      if (!get(lease.key) || (worlds && !parties.active(lease))) return false;
      if (worlds && lease.hold?.claim && (lease.preparing !== player || !player.spawnNonce ||
          msg.type !== 'join' || msg.spawnNonce !== player.spawnNonce)) return false;
      if (worlds && lease.hold) {
        if (player.joined || msg.type !== 'join' || msg.profileSaveSessions !== true ||
            msg.name !== user.owner || digest(msg.ticket) !== lease.ticket ||
            lease.closing || lease.ending || lease.finish || lease.next ||
            (lease.preparing && lease.preparing !== player)) return false;
        if (source !== lease && (source?.next !== lease || source.closing || !get(source.key))) return false;
        // The server checks world mode, legacy profile, arcade and resume
        // eligibility before invoking this synchronous, single-use commit.
        lease.preparing = player;
        player.admit = persist => {
          if (leases.get(user.account) !== source || !lease.hold || lease.preparing !== player ||
              (source !== lease && source.next !== lease)) return false;
          try { parties.join(lease,persist); }
          catch { return false; }
          if (source !== lease) {
            source.next = null;
            retire(source);
            leases.set(user.account,lease);
          }
          lease.preparing = null;
          lease.player = player;
          lease.generation = secret();
          return true;
        };
        return true;
      }
      if (source !== lease) {
        if (source?.next !== lease || player.joined || msg.type !== 'join' ||
            digest(msg.ticket) !== lease.ticket || msg.name !== user.owner || msg.profileSaveSessions !== true) return false;
        try {
          if (source.closing || !get(source.key) || Date.now() >= lease.deadline) {
            cancelMove(source);
            return false;
          }
          parties.join(lease);
        } catch { cancelMove(source); return false; }
        source.next = null;
        retire(source);
        leases.set(user.account,lease);
        lease.player = player;
        lease.generation = secret();
        return true;
      }
      if (lease.next && !lease.closing) {
        if (player === lease.player) return null;
        // A dropped source may reconnect before the destination has joined.
        // Only its authenticated ticket can cancel the in-flight move.
        if (player.joined || msg.type !== 'join' || msg.profileSaveSessions !== true ||
            msg.name !== user.owner || digest(msg.ticket) !== lease.ticket) return false;
        // If the old socket is still present the seat is active. Its late
        // close cannot release the replacement, which takes ownership below.
        cancelMove(lease);
      }
      if (lease.closing) return lease.player === player && lease.nonce && msg.type === 'save_progress' &&
        msg.handover === lease.nonce && msg.manual === true ? true : null;
      if (!player.joined) {
        if (msg.type !== 'join' || msg.profileSaveSessions !== true || lease.finish ||
            digest(msg.ticket) !== lease.ticket || msg.name !== user.owner) return false;
        try { parties.join(lease); } catch { return false; }
        const previous = lease.player;
        lease.player = player;
        lease.generation = secret();
        if (previous && previous !== player) previous.socket.destroy();
      }
      if (lease.player !== player) return false;
      if (lease.ending) return null;
      if (lease.seated && parties.paused(user.room) && !user.host &&
        !['join','request_sync','save_progress'].includes(msg.type)) return null;
      if (msg.type === 'save_progress' && msg.handover && msg.handover !== lease.nonce) return null;
      return true;
    },
    complete(player, msg, ok) {
      const lease = player.grant.lease;
      if (lease.player !== player || !ok) {
        lease.finish?.('failed');
        return;
      }
      if (msg.handover && msg.handover === lease.nonce) {
        lease.ending = true;
        lease.finish?.('ok');
      } else if (msg.leave && !lease.finish) {
        send(player.socket, {type:'account_left'});
        leases.delete(lease.account);
        parties.leave(lease);
        setImmediate(() => player.socket.end());
      }
    },
    disconnect(player) {
      const lease = player.grant.lease;
      if (lease.player === player) {
        lease.player = null;
        lease.generation = secret();
        lease.finish?.('timeout');
        if (leases.get(lease.account) === lease) parties.disconnect(lease);
      }
    }
  };
}
