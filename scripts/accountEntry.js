import { PASSWORD_RANGE, PASSWORD_LENGTH_ERROR } from './passwordRules.js';
import { createRolePicker } from './rolePicker.js';
import './rolePicker.css';
import './accountEntry.css';
import landscape from './accountArt/land.svg?raw';
import steve from './accountArt/steve.svg?raw';
import wukong from './accountArt/wukong.svg?raw';
import bajie from './accountArt/bajie.svg?raw';
import shaseng from './accountArt/shaseng.svg?raw';
import tangseng from './accountArt/tangseng.svg?raw';
import { ROLES } from './roles.js';
import {
  bindGuest, clearInvitation, clearStartId, clock, entryError, flushPrivate,
  readOnce, rememberDestination, startGuest, takeDestination, takeInvitation, takeWorldLink
} from './guestSession.js';
import { action, bindingView, boundView, confirmView, firstVisit, invitationCard, panel, returning } from './guestViews.js';
import { attachPrivatePanel, expiry } from './guestPanel.js';

import { showWorldHome, showWorldLobby } from './worldViews.js';

const initialWorldLink = takeWorldLink(window);
let invitation = takeInvitation(window);
const pictures = { steve, wukong, bajie, shaseng, tangseng };
const names = Object.fromEntries(ROLES.map(({ id, name }) => [id, name]));
const portraits = Object.fromEntries(Object.entries(pictures).map(([id, svg]) =>
  [id, new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement]));
const screen = document.querySelector('#account-screen');
const find = selector => screen.querySelector(selector);
const time = value => value ? new Date(value).toLocaleString('zh-CN') : '暂无记录';
const message = readOnce('mc_account_message');
const destination = takeDestination();
let csrf, user, picker, working = false, currentGame;
let features = {}, modal, privatePanel, nextAfterSave, savingTimer;
const background = new Set();
function protectGame() {
  for (const child of document.body.children) {
    if (child !== screen && !child.inert) {
      child.inert = true;
      background.add(child);
    }
  }
}
protectGame();

function display(content) {
  if (screen.hidden && window.__GAME__) {
    const { player, touchControls } = window.__GAME__;
    modal = { focus: document.activeElement, previous: currentGame?.transferring
      ? currentGame.previousModal : player.interactionModalOpen,
      locked: player.controls.isLocked, active: player.isActive };
    player.setInteractionModalOpen(true);
    touchControls.cancelInput();
    screen.classList.add('in-world');
  }
  screen.hidden = false;
  protectGame();
  picker?.destroy();
  picker = null;
  // All HTML templates come from this module. Player data is assigned to textContent or value.
  screen.innerHTML = '<div class="wrap">' + content + '<div class="error" role="alert"></div></div>';
  const wrap = find('.wrap');
  wrap.tabIndex = -1;
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  const heading = find('h2,h1');
  if (heading) {
    heading.id ||= 'account-dialog-title';
    wrap.setAttribute('aria-labelledby', heading.id);
  } else wrap.setAttribute('aria-label', '小虫子的世界');
  wrap.focus({ preventScroll: true });
  screen.scrollTop = 0;
}
function closePanel() {
  screen.hidden = true;
  screen.classList.remove('in-world');
  picker?.destroy();
  picker = null;
  screen.replaceChildren();
  for (const child of background) child.inert = false;
  background.clear();
  if (modal) {
    const { player } = window.__GAME__;
    player.setInteractionModalOpen(modal.previous || !!currentGame?.transferring);
    if (modal.locked && !modal.previous && !player.isDead) player.startPlaying(true);
    else if (!modal.active || !modal.focus?.closest?.('#guest-hud')) modal.focus?.focus({ preventScroll: true });
    modal = null;
  }
}
function report(text) {
  const box = find('.error');
  if (!box) return;
  box.classList.toggle('positive', text === '已解除这台设备的游客访问。' || text === '已重置密码，请重新登录');
  box.textContent = text;
  if (text) box.scrollIntoView({block:'nearest'});
}
async function api(action, data) {
  const response = await fetch('/api/account/' + action, {
    credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(18000),
    ...(data ? {method:'POST', headers:{'Content-Type':'application/json','X-MC-CSRF':csrf},
      body:JSON.stringify(data)} : {})
  });
  if (!response.headers.get('Content-Type')?.includes('application/json')) throw Error('联机服务暂时不可用');
  const result = await response.json();
  if (!response.ok || result.error) throw Object.assign(Error(result.error || '操作未完成，请重试'), { status:response.status });
  return result;
}
async function state() {
  const result = await api('state');
  csrf = result.csrf;
  user = result.user;
  features = result;
  return result;
}
function identityChanged(previous) {
  if (previous?.identityTag && previous.identityTag !== user?.identityTag) return true;
  return previous ? !user || previous.guest !== user.guest || previous.nickname !== user.nickname :
    !!user && !user.guest;
}
async function changeIdentity(action, values) {
  const previous = user;
  await state();
  if ((action === 'forget-guest' && !user?.guest) || (action === 'logout' && (!user || user.guest)) ||
      identityChanged(previous)) {
    if (currentGame) throw entryError('账号状态已改变，请重新登录。');
    home('账号状态已改变，请确认后重试。');
    throw entryError('账号状态已改变，请确认后重试。');
  }
  await api(action, values);
  csrf = null;
  await state();
}
async function submit(task) {
  if (working) return;
  working = true;
  report('');
  const root = find('.wrap');
  root.inert = true;
  root.setAttribute('aria-busy','true');
  picker?.setBusy(true);
  const label = root.querySelector('button[type=submit], [data-confirm], [data-start], [data-join], [data-copy]');
  const before = label && [...label.childNodes];
  if (label) label.textContent = label.matches('[data-start],[data-join]') ? '正在进入世界…' : '处理中…';
  try {
    if (!csrf) await state();
    await task();
  } catch (e) {
    if (e.status === 403 || e.status === 401) csrf = null;
    if (!root.isConnected) return;
    root.inert = false;
    const lengthError = root.querySelector('#password-error');
    const nameError = root.querySelector('#username-error');
    if (lengthError && e.message === PASSWORD_LENGTH_ERROR) {
      lengthError.textContent = e.message;
      root.querySelector('#password').setAttribute('aria-invalid', 'true');
    } else if (nameError && /用户名|重名/.test(e.message)) {
      nameError.textContent = /已|重名|占用/.test(e.message) ? '这个用户名已经有人用啦，换一个试试。你的进度还在。' : e.message;
      root.querySelector('[name=username]').setAttribute('aria-invalid', 'true');
    } else {
      report(e.status || e.publicMessage ? e.message : '连接失败，请检查网络后重试。若已提交注册，可以直接登录。');
    }
    const target = e.message.includes('密码') ? 'password' : e.message.includes('昵称') ? 'nickname' :
      /用户名|重名/.test(e.message) ? 'username' : 'code';
    root.querySelector('[name=' + target + ']')?.focus();
  } finally {
    working = false;
    if (label) label.replaceChildren(...before);
    root.inert = false;
    root.removeAttribute('aria-busy');
    picker?.setBusy(false);
  }
}
function bind(fn) {
  const form = find('form');
  let composing = false;
  form.addEventListener('compositionstart', () => { composing = true; });
  form.addEventListener('compositionend', () => { composing = false; });
  form.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || composing || event.isComposing || event.keyCode === 229 ||
        event.target.tagName !== 'INPUT' || event.repeat) return;
    event.preventDefault();
    form.requestSubmit();
  });
  form.onsubmit = event => {
    event.preventDefault();
    if (composing) return;
    const values = Object.fromEntries(new FormData(form));
    submit(() => fn(values));
  };
  const nameError = find('#username-error');
  if (nameError) form.elements.username.addEventListener('input', () => {
    nameError.textContent = '';
    form.elements.username.removeAttribute('aria-invalid');
  });
  const lengthError = find('#password-error');
  if (lengthError) form.elements.password.addEventListener('input', () => {
    lengthError.textContent = '';
    form.elements.password.removeAttribute('aria-invalid');
  });
  const toggle = find('[data-show]');
  if (toggle) toggle.onclick = () => {
    const input = form.elements.password;
    input.type = input.type === 'text' ? 'password' : 'text';
    toggle.textContent = input.type === 'text' ? '隐藏' : '显示';
  };
}
const credentials = (fresh, reset = false, binding = false) =>
  (reset ? '' : '<label>' + (binding ? '新用户名（不用真实姓名）' : '用户名') +
    '<input name="username" autocomplete="username" autocapitalize="off" maxlength="16" required placeholder="2–16 个汉字、字母、数字或下划线"></label>') +
  (binding ? '<p id="username-error" role="alert"></p>' : '') +
  '<label for="password">' + (fresh ? '设置新密码' : '密码') +
  '</label><div class="field"><input id="password" type="password" name="password" required ' +
  (fresh ? 'autocomplete="new-password" aria-describedby="password-error password-hint"' : 'autocomplete="current-password"') +
  ' placeholder="' + (fresh ? PASSWORD_RANGE : '输入密码') +
  '"><button type="button" data-show>显示</button></div>' +
  (fresh ? '<p id="password-error" role="alert"></p><p id="password-hint">4 位数字也可以，长密码更安全。</p>' : '');
const submitButton = text => '<button type="submit" class="btn">' + text + '</button>';
const back = text => '<button type="button" class="minor" data-back>' + text + '</button>';
const art = '<div class="art">' + landscape + '<h1>小虫子的世界</h1><div class="tag">和伙伴一起冒险</div><div class="team">' +
  bajie + wukong + tangseng + shaseng + '</div></div>';

function confirmAction(title, description, label, run, cancel, cancelText, danger) {
  display(confirmView(label, cancelText, danger));
  find('h2').textContent = title;
  find('[data-description]').textContent = description;
  find('[data-confirm]').onclick = () => submit(run);
  find('[data-back]').onclick = cancel;
  find('[data-back]').focus({ preventScroll: true });
}

function solo() {
  if (working || currentGame) return;
  try {
    localStorage.setItem('mc_solo_probe', '1');
    localStorage.removeItem('mc_solo_probe');
  } catch {
    return report('浏览器无法保存本机进度，请允许本站使用本机存储后重试。');
  }
  launch({offline:true});
}

function worldUI() {
  return {
    api, display, find, report, submit, confirm:confirmAction, home, solo, logout,
    login:() => login(), bind:() => bindAccount(),
    register:() => submit(async () => {
      await ensureIdentity();
      if (user.guest) bindAccount();
      else home();
    }),
    start:() => submit(() => play('home')),
    create:async () => {
      await ensureIdentity();
      const card = await api('world-create',{});
      await state();
      return card;
    },
    enter:worldId => submit(() => playWorld(worldId)),
    visit:worldId => submit(() => visitWorld(worldId)),
    invite:token => submit(() => openInvitation(token)),
    forget:() => confirmAction('忘记此设备的游客身份？',
      '未注册的进度和编辑权限可能无法找回。先注册就能换设备继续玩。',
      '确认忘记', async () => {
        await changeIdentity('forget-guest', {});
        clearStartId();
        home('已解除这台设备的游客访问。');
      }, () => home(), '返回', true)
  };
}

async function ensureIdentity() {
  const before = user;
  if (!user) await startGuest(state,api);
  else await state();
  if (!user || identityChanged(before)) throw entryError('当前账号已改变，请回首页重试。');
}

async function playWorld(worldId) {
  await ensureIdentity();
  await enter({target:'world',worldId});
}

function lobby(info) {
  return showWorldLobby({...features,user},worldUI(),info);
}

async function visitWorld(worldId) {
  if (!worldId) return lobby('参观地址无效');
  const {worlds} = await api('world-lobby',{});
  const world = worlds.find(card => card.worldId === worldId);
  if (!world) return lobby('房主已关闭大厅参观');
  const mine = user && await api('world-list',{});
  const member = mine && [...mine.created,...mine.joined].some(card => card.worldId === worldId);
  const {openWorldViewer} = await import('./worldViewer.js');
  return openWorldViewer({world,api,onExit:lobby,onEdit:member ?
    () => submit(() => playWorld(worldId)) : undefined});
}

function foreground() {
  return new Promise(resolve => {
    const ready = () => {
      if (document.prerendering || document.hidden) return;
      document.removeEventListener('prerenderingchange',ready);
      document.removeEventListener('visibilitychange',ready);
      resolve();
    };
    document.addEventListener('prerenderingchange',ready);
    document.addEventListener('visibilitychange',ready);
    ready();
  });
}

async function openInvitation(token) {
  if (!features.inviteEnabled || !token) return home('邀请无法使用，请房主发一条新链接。');
  await foreground();
  try {
    await ensureIdentity();
    await enter({target:'friend',token});
  } catch (error) {
    return failedInvitation(token,error);
  }
}

async function failedInvitation(token,error) {
  const preview = await api('world-preview',{token}).catch(() => null);
  const retry = !preview || preview.status !== 'invalid';
  display(panel('<h2></h2><p data-reason></p>' +
    (retry ? action('retry','再试一次','primary') : '') +
    (preview?.worldId && !retry ? action('visit','只读参观') : '') +
    action('login','登录已有账号') + action('back','返回首页')));
  find('h2').textContent = retry ? '暂时没能进入' : '邀请已使用或失效';
  find('[data-reason]').textContent = retry ? (error.publicMessage || error.status ? error.message :
    '请检查网络后重试。') : '每条邀请只能给一位好友。想一起建造，请房主再发一条新链接。';
  if (find('[data-retry]')) find('[data-retry]').onclick = () => submit(() => openInvitation(token));
  if (find('[data-visit]')) find('[data-visit]').onclick = () => submit(() => visitWorld(preview.worldId));
  find('[data-login]').onclick = () => login();
  find('[data-back]').onclick = () => home();
}

async function followWorldLink(link) {
  if (!features.worldsEnabled) return home('请刷新游戏后重新进入。');
  display(panel('<h2>正在进入世界…</h2>'));
  try {
    if ('visit' in link) await visitWorld(link.visit);
    else await openInvitation(link.invite);
  } catch (error) { home(error.status || error.publicMessage ? error.message : '连接失败，请重试。'); }
}

function home(info, restored = false) {
  invitation = null;
  clearInvitation(history);
  if (features.worldsEnabled) return showWorldHome({...features,user},worldUI(),info);
  if (user && user.hasOriginal == null && !user.guest && !user.privateWorld) {
    select();
    return report(info);
  }
  if (!user) {
    if (csrf && !features.guestEnabled && !features.guestAvailable) return login(info);
    display(firstVisit(!!csrf));
    if (find('[data-retry]')) find('[data-retry]').onclick = () => submit(() => home());
    if (features.guestAvailable && find('[data-start]')) find('[data-start]').textContent = '继续游客进度';
  } else {
    display(returning({ ...features, user }));
    find('[data-greeting]').textContent = user.hasOriginal ? '选择要进入的世界' : '欢迎回来，' + user.nickname;
    find('[data-world]').textContent = user.hasOriginal ? '我的私人世界' : user.nickname + '的世界';
    if (find('[data-last]')) {
      find('[data-last]').textContent = '上次保存 ' + clock(user.savedAt);
      find('[data-last]').title = time(user.savedAt);
    }
    if (restored && user.guest && user.hasHome) find('[data-start]').textContent = '继续游客进度';
    if (find('[data-bind]')) find('[data-bind]').onclick = () => bindAccount();
    if (find('[data-original]')) find('[data-original]').onclick = () => select();
    if (find('[data-exit]')) find('[data-exit]').onclick = logout;
    if (find('[data-forget]')) find('[data-forget]').onclick = () => confirmAction('忘记此设备的游客身份？',
      '只解除这台设备的访问，不删除服务器存档。未绑定账号的话，之后可能再也找不回这份进度。',
      '确认忘记', async () => {
        await changeIdentity('forget-guest', {});
        clearStartId();
        home('已解除这台设备的游客访问。');
      }, () => home(), '保留身份', true);
  }
  if (find('[data-start]')) find('[data-start]').onclick = () => {
    if (user?.hasOriginal && !user.hasHome) {
      return confirmAction('创建我的私人世界？', '将新建一个独立的私人世界，原来的建筑、装备和进度留在原服。',
        '创建我的私人世界', () => play('home'), () => home());
    }
    submit(() => play('home'));
  };
  if (find('[data-login]')) find('[data-login]').onclick = () => login();
  find('[data-solo]').onclick = solo;
  report(info);
}

function logout() {
  submit(async () => {
    await changeIdentity('logout', {});
    if (currentGame) return reload();
    home('', true);
  });
}

function bindAccount(game) {
  const back = game ? closePanel : () => home();
  display(bindingView(credentials(true, false, true),features.worldsEnabled));
  find('[data-back]').onclick = back;
  find('[data-login]').onclick = () => game ? leave('login', () => bindAccount(game)) : login();
  bind(async values => {
    const expected = game?.identityTag || user?.identityTag;
    let checked = false;
    await bindGuest(values, game, async () => {
      const current = await state();
      if (expected && !checked && expected !== current.user?.identityTag)
        throw entryError('游客身份已变化，请返回首页确认当前身份。');
      checked = true;
      return current;
    }, api);
    if (!find('[data-create]')) return;
    privatePanel?.render();
    display(boundView(!!game,features.worldsEnabled));
    find('[data-back]').onclick = back;
  });
}

async function play(target) {
  const previous = user;
  if (!user && !features.guestAvailable) await startGuest(state, api);
  else await state();
  if (identityChanged(previous)) {
    return home('账号状态已改变，请确认后重新进入。');
  }
  await enter(target === 'friend' ? { target, token: invitation } : { target });
}

async function preview() {
  const token = invitation;
  let card;
  display(panel('<h2>正在查看邀请…</h2>' + action('back', '先不加入')));
  find('[data-back]').onclick = () => home();
  try {
    if (!token) card = { status: 'lost' };
    else {
      if (!csrf) await state();
      if (token !== invitation) return;
      card = features.inviteEnabled ? await api('invite-preview', { token }) : { status: 'disabled' };
    }
  } catch (error) {
    if (error.status === 403) csrf = null;
    card = { status: error.status === 400 ? 'invalid' : 'network' };
  }
  if (token !== invitation || currentGame) return;
  display(invitationCard(card.status));
  if (card.status === 'ok') {
    find('[data-seats]').textContent = '房主在线 · ' + card.count + '/' + card.capacity + ' 人';
    find('[data-expiry]').textContent = expiry(card.expiresAt);
    find('[data-inviter]').textContent = card.nickname + '邀请你一起玩';
    find('[data-join]').onclick = () => submit(() => play('friend'));
  } else if (card.status === 'full') {
    find('[data-seats]').textContent = '人数已满 ' + card.count + '/' + card.capacity;
  }
  if (find('[data-retry]')) find('[data-retry]').onclick = preview;
  find('[data-back]').onclick = () => home();
}

function login(info) {
  display('<section class="hero">' + art + '<form class="form"><div class="tabs"><b>登录</b>' +
    '<button type="button" data-invite>' + (features.worldsEnabled ? '接回原存档' : '邀请码注册') + '</button></div>' +
    (user?.guest ? '<p>登录其他账号不会合并进度。想保留本次游客进度，请先注册。</p>' : '') + credentials(false) +
    '<div class="row"><label><input type="checkbox" name="remember">记住我 30 天</label>' +
    '<button type="button" data-reset>忘记密码？</button></div>' + submitButton('登录') +
    '<div class="single"><button type="button" data-solo>本机单机 →</button><small>仅存在这台设备上，共用设备的人也能玩。</small></div>' +
    '<div class="row"><button type="button" data-back>返回首页</button><a href="./preview.html">查看角色展台 ↗</a></div></form></section>');
  find('[data-invite]').onclick = () => codeForm(false);
  find('[data-reset]').onclick = () => codeForm(true);
  find('[data-solo]').onclick = solo;
  find('[data-back]').onclick = () => home();
  if (!user && csrf && !features.guestEnabled && !features.guestAvailable) find('[data-back]').hidden = true;
  bind(async values => {
    await changeIdentity('login', {...values,remember: !!values.remember});
    if (!user || user.guest) throw entryError('浏览器无法保留登录状态，请允许使用 Cookie。');
    home();
  });
  report(info);
}

function codeForm(reset) {
  const label = reset ? '重置码' : features.worldsEnabled ? '原档专属码' : '邀请码';
  display('<article><form><h2>' + (reset ? '忘记密码？' : features.worldsEnabled ? '接回原存档' : '邀请码注册') + '</h2><p>' +
    (reset ? '请找管理员核实身份，领取 15 分钟内有效的重置码。重置后，所有设备需要重新登录。' :
    features.worldsEnabled ? '已有旧存档的玩家可用管理员提供的专属码接回进度。新玩家可以直接从首页注册。' :
    '第一次玩请用普通邀请码。以前玩过的朋友，请找管理员领取专属码，接回原存档。') +
    '</p><label>' + label + '<input name="code" autocomplete="off" required maxlength="100" placeholder="输入或粘贴' +
    label + '"></label>' + (reset ? credentials(true,true) : '') +
    '<div class="actions">' + back('返回') + submitButton(reset ? '重置密码' : '验证邀请码') + '</div></form></article>');
  find('[data-back]').onclick = () => login();
  bind(async values => {
    if (reset) {
      await changeIdentity('reset', values);
      login('已重置密码，请重新登录');
    } else register(values.code, await api('preview',values));
  });
}
function register(code, {summary, preview}) {
  display('<article><form><div class="bar"><h2>' + (summary ? '接回原存档' : '开始新存档') +
    '</h2><i>✓ ' + (summary ? '老玩家专属码' : '普通邀请码') + '已验证</i></div>' +
    (summary ? '<div class="summary">' + pictures[summary.role] +
      '<div><b></b><small class="items"></small><small class="time"></small></div></div>' :
      '<div class="summary warn"><div><b>这会创建一份全新的进度</b><small>以前玩过？请先找管理员核实身份，领取专属码。</small></div></div>') +
    credentials(true) + (summary ? '<p>沿用原昵称，之后可以修改。</p>' :
    '<label>游戏昵称（选填）<input name="nickname" maxlength="16" placeholder="默认使用用户名"></label>') +
    '<div class="actions">' + back(summary ? '不是我的' : '返回') +
    submitButton(summary ? '确认接回并注册' : '确认新建并注册') + '</div></form></article>');
  if (summary) {
    find('.summary b').textContent = summary.name + '　·　' + names[summary.role];
    find('.items').textContent = summary.armor.join(' · ') || '装备暂无记录';
    find('.time').textContent = '上次保存　' + time(summary.savedAt);
  }
  find('[data-back]').onclick = () => codeForm(false);
  bind(async values => {
    await changeIdentity('register', {...values, code, preview});
    if (!user || user.guest) throw entryError('请用刚注册的账号登录。');
    select(true);
  });
}
function select(first = false) {
  let role = user.role;
  display('<section class="pick"><form><div class="bar"><div><h2>今天想用谁？</h2>' +
    '<p>可以和朋友选同一角色，背包、盔甲和强化都保留。</p></div>' +
    '<div><b class="nick"></b><button type="button" data-edit>修改昵称</button>' +
    (currentGame?.selecting ? '<button type="button" data-back>沿用原角色</button>' :
      user.hasOriginal ? '<button type="button" data-back>返回首页</button>' : '') +
    '<button type="button" data-exit>退出账号</button></div></div>' +
    '<label hidden>游戏昵称<input name="nickname" maxlength="16" required></label><div class="cards"></div>' +
    '<div class="foot"><div><i></i><small></small></div>' + submitButton('进入世界　→') + '</div></form></section>');
  find('.nick').textContent = '昵称　' + user.nickname;
  const input = find('[name=nickname]');
  input.value = user.nickname;
  find('[data-edit]').onclick = () => { input.parentNode.hidden = false; input.select(); };
  if (find('[data-back]')) find('[data-back]').onclick = () =>
    currentGame?.selecting ? submit(() => enter({ role:currentGame.role })) : home();
  if (currentGame?.privateWorld || currentGame?.worldId) {
    find('[data-exit]').textContent = '返回首页';
    find('[data-exit]').onclick = () => leave(undefined, () => select());
  } else find('[data-exit]').onclick = logout;
  find('.foot i').textContent = first && user.legacy ? '✓ 已接回 ' + user.nickname + ' 的存档' :
    user.role ? '✓ 已登录' : '请选择一个角色';
  find('.foot small').textContent = user.role ? '上次使用' + names[user.role] + '　·　保存时间 ' + time(user.savedAt) : '首次进入会创建新进度';
  picker = createRolePicker(find('.cards'),{selected:role, portraits, onSelect(id) {
    role = id;
    find('.foot i').textContent = '✓ 已选择' + names[role];
  }});
  bind(async values => {
    if (!role) return report('请先选择角色');
    if (input.value === user.nickname) delete values.nickname;
    await enter({...values,role});
  });
}
async function enter(values) {
  if (currentGame?.selecting) {
    const game = currentGame;
    const result = await api('appearance', {...values, ticket:game.ticket});
    const {player} = window.__GAME__;
    Object.assign(game, result);
    game.updateTitle();
    player.accountRole = game.role;
    player.displayName = game.nickname;
    player.refreshSkinAndWeapons();
    game.ready(true);
    return;
  }
  const {confirm, fallback, ...selection} = values;
  const friend = selection.target === 'friend';
  const cancel = () => features.worldsEnabled ? home() : friend ? preview() : selection.target ? home() : select();
  const prompt = (title, description, label, next) =>
    confirmAction(title, description, label, () => enter(next), cancel);
  if (confirm) display('<article role="status"><h2>正在同步原设备进度…</h2><p>等待操作完成并保存，请稍候。</p></article>');
  let result;
  try {
    result = await api('enter', values);
  } catch (error) {
    if (features.worldsEnabled && friend) return failedInvitation(selection.token,error);
    if (error.status === 401 || error.status === 403) {
      csrf = null;
      await state().catch(() => {});
      home(error.message);
      return;
    }
    if (friend && /满|离线|失效|过期|邀请|房主/.test(error.message)) {
      await preview();
      return report(error.message);
    }
    if (!confirm) throw error;
    if (error.status === 400 || error.message.includes('交接')) {
      await cancel();
      return report(error.message);
    }
    return prompt(error.status === 409 ? '保存失败' : '无法确认交接结果',
      error.status ? error.message : '请检查连接后重试。', '重试', selection);
  }
  if (!result.conflict) {
    if (!result.ticket) {
      await cancel();
      return report('未能确认入场，请重试。');
    }
    clearInvitation(history);
    invitation = null;
    return launch({ ...user, ...result.user, ...result, csrf, savedAt: result.savedAt ?? result.user?.savedAt });
  }
  const next = {...selection, confirm:result.challenge};
  if (result.conflict === 'timeout') {
    return prompt('同步时间较长', '原设备仍在线，未切换设备。请等操作完成后重试。', '重试', next);
  }
  if (result.conflict === 'offline') {
    return prompt('原设备已离线', '上次成功保存时间为 ' + time(result.savedAt) +
      '。之后未保存的操作可能会丢失。你也可以取消，等原设备恢复。',
      '从上次保存继续', {...next, fallback:true});
  }
  if (features.worldsEnabled) return prompt('保存后在这里继续？',
    '先保存另一台设备的进度。好友可以继续玩，取消会保留原来的游戏。','保存并继续',next);
  if (friend) return prompt('你已经在另一个世界玩了',
    '先保存，再去朋友的世界。原局会退出。如果你是房主，在场的朋友也会保存进度并离开。取消就留在原处。',
    '保存后去朋友家', next);
  prompt('在这里继续？', '另一台设备正在游戏。确认后会先保存进度，原设备将退出游戏。如果你是房主，朋友也会保存进度并离开。',
    '保存并继续', next);
}
function reload(reason, target) {
  if (reason) {
    try { sessionStorage.setItem('mc_account_message', reason); } catch {}
  } else rememberDestination(target);
  location.reload();
}

function leave(target, cancel = closePanel) {
  const game = currentGame;
  const title = { home: '回我的世界？', original: '回原来的世界？', login: '保存后登录已有账号？' };
  let description = '先保存当前进度。';
  if (game.host && !game.worldId) description += '在场的朋友会保存进度并离开。';
  if (target === 'home') description += (game.hasHome ? '回家后恢复自己的背包。' :
    '第一次回家将创建独立的私人世界，原来的建筑、装备和进度留在原世界。');
  if (target === 'login') description += '两份进度分开保留，不会合并进度。';
  confirmAction(title[target] || '保存并返回首页？', description, target ? '保存并继续' : '保存并返回首页',
    () => saveAndExit(false, target), cancel);
}

async function saveAndExit(selecting, target) {
  const game = currentGame;
  if (game.ended || game.transferring || savingTimer) return;
  if (game.privateWorld && !game.selecting) await flushPrivate(game);
  if (game.ended || game.paused || game.transferring) throw entryError('连接状态已改变，请稍后重试。');
  // Only an explicit account_left acknowledgement (reload without a reason)
  // may carry the navigation hint across a reload. No ticket leaves this page.
  nextAfterSave = target;
  if (!game.save?.(selecting ? { select: true } : { leave: true })) {
    nextAfterSave = null;
    throw entryError('还没存好，请稍后重试。');
  }
  display(panel('<h2>保存中…</h2><p>正在等待服务器确认，请先留在这里。</p><span data-saving></span>'));
  const retry = () => {
    clearTimeout(savingTimer);
    savingTimer = nextAfterSave = null;
    game.saveFailed = null;
    if (game.ended || !find('[data-saving]')) return;
    confirmAction('还没存好，正在重试', '未收到离场确认，请检查连接后重试。', '重试保存',
      () => saveAndExit(selecting, target), game.selecting ? () => select() : closePanel);
  };
  game.saveFailed = retry;
  savingTimer = setTimeout(retry, 15000);
}

async function launch(game) {
  if (currentGame) return;
  currentGame = game;
  document.body.classList.toggle('online-game', !game.offline);
  function loading() {
    display('<article><h2>正在进入世界…</h2><button class="minor sp">返回入口</button></article>');
    find('button').onclick = async () => {
      if (game.worldId) {
        game.ended = true;
        await api('cancel-entry',{ticket:game.ticket}).catch(() => {});
      }
      reload();
    };
  }
  if (game.worldId) game.confirmEntry = async () => {
    if (game.ended || document.hidden || document.prerendering) return false;
    const result = await api('check',{ticket:game.ticket});
    return !!result.ok && !document.hidden && !game.ended;
  };
  loading();
  const menu = document.querySelector('.mp-name-bar');
  const button = document.createElement('button');
  button.className = 'save-btn';
  button.type = 'button';
  if (game.offline) {
    button.textContent = '返回登录';
    button.onclick = () => reload();
    menu.after(button);
  } else {
    const title = document.createElement('b');
    game.updateTitle = () => { title.textContent = game.nickname + ' · ' + names[game.role]; };
    game.updateTitle();
    button.textContent = '保存并返回选角';
    button.onclick = () => {
      if (!game.privateWorld) return game.save?.({select:true});
      confirmAction('保存并返回选角？', '可以更换角色或修改昵称，背包和装备会保留。', '保存并返回选角',
        () => saveAndExit(true), closePanel);
    };
    game.menu = savedAt => {
      clearTimeout(savingTimer);
      savingTimer = nextAfterSave = null;
      game.saveFailed = null;
      game.selecting = true;
      user = { ...user, role:game.role, nickname:game.nickname, savedAt };
      select();
    };
    menu.replaceChildren(title,button);
    if (game.privateWorld || game.worldId) {
      privatePanel = attachPrivatePanel(game, menu, features, {
        api, display, find, confirm: confirmAction, submit, report, close: closePanel, bindAccount, leave, reload
      });
    } else if (game.hasOriginal) {
      const homeButton = document.createElement('button');
      homeButton.type = 'button';
      homeButton.className = 'save-btn';
      homeButton.textContent = '我的私人世界';
      homeButton.onclick = () => leave('home');
      menu.append(homeButton);
    }
    stopGameEvents(menu);
  }
  game.reload = reason => {
    clearTimeout(savingTimer);
    reload(reason, nextAfterSave);
  };
  let firstEntry = true;
  // Inert controls stop new actions, while the WebSocket and simulation keep
  // resolving the actions already sent. Do not replace an open menu.
  game.lockInput = locked => {
    if (locked === !!game.transferring) return;
    game.transferring = locked;
    const {player, touchControls} = window.__GAME__;
    if (locked) {
      game.previousModal = player.interactionModalOpen;
      player.setInteractionModalOpen(true);
      touchControls.cancelInput();
      document.body.inert = true;
      document.body.classList.add('transferring');
    } else {
      document.body.inert = false;
      document.body.classList.remove('transferring');
      player.setInteractionModalOpen(!!modal || game.previousModal);
    }
  };
  game.ready = (reenter = false) => {
    if (game.ended) return;
    if (!game.offline && (firstEntry || reenter)) {
      game.enterRequested = true;
      firstEntry = false;
    }
    if (game.selecting && !reenter) {
      game.paused = false;
      select();
      return;
    }
    game.paused = false;
    game.selecting = false;
    // The room can be ready a few frames before the spawn chunk is safe.
    if (game.enterRequested) return loading();
    game.showWorld();
  };
  game.showWorld = () => {
    if (game.ended) return;
    const entering = game.enterRequested;
    game.enterRequested = false;
    closePanel();
    privatePanel?.resume();
    // Loading outlasts the browser's pointer-lock gesture. Use the player's
    // keyboard/drag mode until the next deliberate click in the world.
    if (entering && (game.privateWorld || game.worldId)) queueMicrotask(() => {
      const player = window.__GAME__?.player;
      if (screen.hidden && !game.paused && !game.ended && player && !player.isActive &&
          !player.isDead && !player.interactionModalOpen) player.startPlaying(false);
    });
  };
  game.wait = text => {
    clearTimeout(savingTimer);
    savingTimer = nextAfterSave = null;
    game.saveFailed = null;
    privatePanel?.reset();
    game.paused = true;
    display(panel('<h2></h2><p>已暂停操作，未确认的最后几步可能丢失。进度以服务器确认为准。</p>' +
      action('return', '返回入口')));
    find('h2').textContent = text;
    find('button').onclick = () => reload();
  };
  game.disconnected = async () => {
    if (game.ended || game.offline) return;
    game.wait('连接断了，正在重连');
    try {
      const {ok,preparing} = await api('check',{ticket:game.ticket});
      if (ok && preparing === false) game.preparing = false;
      if (!ok && !game.ended) reload('游戏已在别处继续，请重新选择角色');
    } catch (error) {
      if (!game.ended && (error.status === 401 || error.status === 403)) reload('登录已失效，请重新登录');
    }
  };
  game.paused = !game.offline;
  globalThis.mcGame = game;
  if (privatePanel) stopGameEvents(document.querySelector('#guest-hud'));
  try {
    await import('./main.js');
    if (game.offline) game.ready();
  } catch (error) {
    game.wait(['SecurityError','QuotaExceededError'].includes(error.name)
      ? '浏览器无法使用本机存储，请检查权限和可用空间。' : '未能加载游戏，请刷新重试');
  }
}
function stopGameEvents(root) {
  for (const type of ['keydown','keyup','keypress','pointerdown','pointerup','mousedown','mouseup','mousemove',
    'click','touchstart','touchmove','touchend','touchcancel','contextmenu','wheel']) {
    root.addEventListener(type, event => {
      if (root.id === 'guest-hud' && type.startsWith('key') && !['Enter',' ','Spacebar'].includes(event.key)) return;
      event.stopPropagation();
    });
  }
}
stopGameEvents(screen);
window.addEventListener('keydown', event => {
  if (currentGame?.transferring) return event.stopImmediatePropagation();
  if (screen.hidden) return;
  if (!screen.contains(event.target)) event.stopImmediatePropagation();
  if (event.isComposing || event.keyCode === 229 || working) return;
  if (event.key === 'Escape' && !event.repeat) {
    event.preventDefault();
    event.stopImmediatePropagation();
    find('[data-back]')?.click();
  }
  if (event.key === 'Tab') {
    const controls = [...screen.querySelectorAll('button:enabled,input:enabled,textarea,a[href]')]
      .filter(el => el.getClientRects().length && !el.closest('[inert]'));
    const index = controls.indexOf(document.activeElement);
    if (controls.length && (index < 0 || (event.shiftKey ? index === 0 : index === controls.length - 1))) {
      event.preventDefault();
      controls[event.shiftKey ? controls.length - 1 : 0].focus();
    }
  }
},true);
function fitKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport || screen.hidden) return;
  screen.style.height = viewport.height + 'px';
  screen.style.top = viewport.offsetTop + 'px';
  if (screen.contains(document.activeElement) && document.activeElement.matches('input,textarea')) {
    document.activeElement.scrollIntoView({ block: 'nearest' });
  }
}
window.visualViewport?.addEventListener('resize', fitKeyboard);
window.visualViewport?.addEventListener('scroll', fitKeyboard);
screen.addEventListener('focusin', fitKeyboard);
fitKeyboard();

// Pasting a fragment into an already open tab need not reload the document.
// Keep a running game intact. Its normal lease handoff happens in the new tab.
window.addEventListener('hashchange', () => {
  const link = takeWorldLink(window);
  if (link) {
    if (!currentGame && !working) return followWorldLink(link);
    if (currentGame && screen.hidden && !currentGame.transferring && !currentGame.ended) {
      const fragment = link.invite ? '#invite=' + link.invite : '#visit=' + (link.visit || '');
      display(panel('<h2>去另一个世界？</h2><p>新窗口打开后，可以保存并交接当前进度。</p>' +
        action('open','在新窗口打开','primary') + action('back','先不去')));
      find('[data-open]').onclick = () => {
        window.open(location.origin + '/' + fragment,'_blank','noopener,noreferrer');
        closePanel();
      };
      find('[data-back]').onclick = closePanel;
    }
    return;
  }
  if (!location.hash.startsWith('#join=')) return;
  const token = takeInvitation(window);
  if (!currentGame && !working) {
    invitation = token;
    preview();
    return;
  }
  clearInvitation(history);
  if (!token || !screen.hidden || currentGame?.transferring || currentGame?.ended) return;
  display(panel('<h2>收到新的邀请</h2><p>先在新窗口查看邀请。确认加入之前，当前游戏会保留。</p>' +
    action('open', '在新窗口查看邀请', 'primary') + action('back', '先不加入')));
  find('[data-open]').onclick = () => {
    window.open(location.origin + '/#join=' + token, '_blank', 'noopener,noreferrer');
    closePanel();
  };
  find('[data-back]').onclick = closePanel;
});

async function boot() {
  if (initialWorldLink) await foreground();
  if (invitation && !initialWorldLink) return preview();
  try { await state(); }
  catch { return home('暂时无法连接服务器。可以重试或进入本机单机。'); }
  if (initialWorldLink) return followWorldLink(initialWorldLink);
  if (invitation) return;
  if (invitation === '') return preview();
  if (destination === 'login') return login();
  if (destination === 'original' && user?.hasOriginal) return select();
  home(message);
  if (destination === 'home' && user) await submit(() => play('home'));
}
boot();
