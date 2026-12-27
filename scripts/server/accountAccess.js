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

// One live game lease per account. Only an acknowledged final save can replace a reachable game.
export function accountAccess(accounts, send, savedTime) {
  const leases = new Map(), limits = new Map();
  const csrfSalt = secret();
  let busy = 0;
  const session = req => digest(cookie(req, 'mc_sid'));
  const csrf = req => digest(csrfSalt + cookie(req, 'mc_nonce') + session(req));
  const sameOrigin = req => req.headers.origin === origin(req);
  const get = key => accounts.identity(key);
  const profile = user => user ? {
    nickname: user.nickname, role: user.role, legacy: !!user.legacy,
    savedAt: savedTime(user)
  } : null;
  function limit(key, maximum) {
    let item = limits.get(key);
    if (!item || item.end < Date.now()) {
      item = { end: Date.now() + 60000, count: 0 };
      limits.set(key, item);
    }
    check(++item.count <= maximum, '尝试过于频繁，请稍后再试', 429);
  }
  function retire(lease, message = '账号已在另一台设备进入游戏') {
    leases.delete(lease.account);
    lease.finish?.('failed');
    if (lease.player) {
      send(lease.player.socket, { type: 'account_end', message });
      lease.player.socket.end();
    }
  }
  function sweep() {
    for (const lease of leases.values()) {
      if (!get(lease.key)) retire(lease, '登录已失效，请重新登录');
    }
    for (const [key, item] of limits) if (item.end < Date.now()) limits.delete(key);
  }
  const timer = setInterval(() => {
    try { sweep(); }
    catch {
      for (const lease of leases.values()) retire(lease, '账号服务暂时不可用，请重新登录');
    }
  }, 3000);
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
        if (result !== 'ok' && lease.player) send(lease.player.socket, {type:'account_resume', nonce});
        resolve(result);
      };
      send(lease.player.socket, { type: 'account_save', nonce });
    });
  }

  async function enter(user, data) {
    const old = leases.get(user.account);
    if (old) {
      check(!old.finish && !old.ending, '其他设备正在交接，请稍后再试', 409);
      // A challenge authorizes one attempt against this particular connection.
      const challenge = () => digest(old.ticket + user.token + old.generation);
      const conflict = kind => ({ conflict: kind, challenge: challenge(), savedAt: savedTime(user) });
      if (data.confirm !== challenge() || !!old.player === !!data.fallback) {
        return conflict(old.player ? 'online' : 'offline');
      }
      old.generation = secret();
      if (old.player) {
        const result = await requestSave(old);
        check(old === leases.get(user.account), '游戏状态已改变，请重新进入', 409);
        if (!old.player) return conflict('offline');
        if (result === 'timeout') return conflict('timeout');
        check(result === 'ok', '保存失败，原设备可继续游戏', 409);
      }
    }
    let chosen;
    try { chosen = accounts.choose(user.token, data); }
    catch (e) {
      if (old?.ending) {
        old.ending = false;
        send(old.player.socket, {type:'account_resume'});
      }
      throw e;
    }
    if (old) retire(old);
    const ticket = secret();
    leases.set(user.account, { account: user.account, ticket: digest(ticket), key: user.token, generation: secret() });
    return { ...profile(chosen), ticket, room: chosen.room, owner: chosen.owner };
  }

  async function http(req, res, action) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.removeHeader('Access-Control-Allow-Origin');
    const sendBody = body => res.end(JSON.stringify(body));
    let counted = false;
    try {
      const key = session(req);
      const user = get(key);
      if (action === 'state' && req.method === 'GET') {
        check(!req.headers.origin || sameOrigin(req), '请求来源不符', 403);
        if (!cookie(req, 'mc_nonce')) {
          const nonce = secret();
          res.setHeader('Set-Cookie', cookieValue(req, 'mc_nonce', nonce));
          return sendBody({ csrf: digest(csrfSalt + nonce + key), user: profile(user) });
        }
        return sendBody({ csrf: csrf(req), user: profile(user) });
      }
      check(req.method === 'POST' && sameOrigin(req) && cookie(req, 'mc_nonce') &&
        req.headers['x-mc-csrf'] === csrf(req), '请刷新页面后再试', 403);
      const ip = req.socket.remoteAddress;
      const source = ['127.0.0.1','::ffff:127.0.0.1','::1'].includes(ip) ? req.headers['x-real-ip'] || ip : ip;
      limit('ip:' + source, 80);
      req.setEncoding('utf8');
      const data = await parse(req);
      if (action === 'preview') {
        limit('preview:' + source, 20);
        return sendBody(accounts.preview(data.code));
      }
      if (['register','login','reset'].includes(action)) {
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
        const login = await accounts[action](data);
        accounts.logout(key);
        sweep();
        res.setHeader('Set-Cookie', cookieValue(req, 'mc_sid', login.token, login.remember ? 2592000 : null));
        return sendBody({ok:true});
      }
      if (action === 'logout') {
        accounts.logout(key);
        sweep();
        res.setHeader('Set-Cookie', cookieValue(req, 'mc_sid', '', 0));
        return sendBody({ok:true});
      }
      check(user && get(key), '登录已失效，请重新登录', 401);
      if (action === 'enter') return sendBody(await enter(user, data));
      if (action === 'appearance') {
        const lease = leases.get(user.account);
        check(lease?.key === key && lease.ticket === digest(data.ticket) && lease.player?.joined &&
          !lease.player.inGame && !lease.player.arcLock && !lease.finish && !lease.ending, '游戏连接已改变，请重新登录', 409);
        limit('appearance:' + user.account, 20);
        const chosen = accounts.choose(key, data);
        Object.assign(lease.player.grant.user, chosen);
        lease.player.displayName = chosen.nickname;
        lease.player.publishAppearance();
        return sendBody(profile(chosen));
      }
      if (action === 'check') {
        const lease = leases.get(user.account);
        return sendBody({ok: lease?.key === key && lease.ticket === digest(data.ticket)});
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
    const user = get(session(req));
    if (!user || user.room !== room) return null;
    const lease = leases.get(user.account);
    if (lease?.key !== user.token) return null;
    return {user, lease};
  }
  return {
    http, allow,
    close() { clearInterval(timer); accounts.db.close(); },
    beacon(req, data) {
      const grant = allow(req, data.room);
      return grant && csrf(req) === data.csrf && data.name === grant.user.owner &&
        grant.lease.ticket === digest(data.ticket) && !grant.lease.finish && !grant.lease.ending;
    },
    verify(player, msg) {
      const {user, lease} = player.grant;
      if (leases.get(user.account) !== lease || !get(user.token)) return false;
      if (!player.joined) {
        if (msg.type !== 'join' || msg.profileSaveSessions !== true || lease.finish ||
            digest(msg.ticket) !== lease.ticket || msg.name !== user.owner) return false;
        if (lease.player && lease.player !== player) lease.player.socket.destroy();
        lease.player = player;
        lease.generation = secret();
      }
      if (lease.player !== player || lease.ending) return false;
      if (msg.type === 'save_progress' && msg.handover && msg.handover !== lease.nonce) return null; // Ignore a late response without kicking the live player.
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
      }
      else if (msg.leave && !lease.finish) {
        send(player.socket, {type:'account_left'});
        leases.delete(lease.account);
        setImmediate(() => player.socket.end());
      }
    },
    disconnect(player) {
      const lease = player.grant.lease;
      if (lease.player === player) {
        lease.player = null;
        lease.generation = secret();
        lease.finish?.('timeout');
      }
    }
  };
}
