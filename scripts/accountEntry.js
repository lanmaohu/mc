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

const pictures = { steve, wukong, bajie, shaseng, tangseng };
const names = Object.fromEntries(ROLES.map(({ id, name }) => [id, name]));
const portraits = Object.fromEntries(Object.entries(pictures).map(([id, svg]) =>
  [id, new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement]));
const screen = document.querySelector('#account-screen');
const find = selector => screen.querySelector(selector);
const time = value => value ? new Date(value).toLocaleString('zh-CN') : '暂无记录';
const message = sessionStorage.getItem('mc_account_message');
sessionStorage.removeItem('mc_account_message');
let csrf, user, picker, working = false, currentGame;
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
  protectGame();
  picker?.destroy();
  picker = null;
  // All HTML templates come from this module. Player data is assigned to textContent or value.
  screen.innerHTML = '<div class="wrap">' + content + '<div class="error" role="alert"></div></div>';
  screen.scrollTop = 0;
}
function report(text) {
  const box = find('.error');
  if (!box) return;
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
  if (!response.ok) throw Object.assign(Error(result.error), { status:response.status });
  return result;
}
async function state() {
  const result = await api('state');
  csrf = result.csrf;
  user = result.user;
}
async function submit(task) {
  if (working) return;
  working = true;
  report('');
  const root = find('.wrap');
  root.inert = true;
  root.setAttribute('aria-busy','true');
  picker?.setBusy(true);
  const label = root.querySelector('button[type=submit]');
  const before = label?.textContent;
  if (label) label.textContent = '处理中…';
  try {
    if (!csrf) await state();
    await task();
  } catch (e) {
    if (e.status === 403 || e.status === 401) {
      csrf = null;
      if (user) login();
    }
    const lengthError = root.querySelector('#password-error');
    if (lengthError && e.message === PASSWORD_LENGTH_ERROR) {
      lengthError.textContent = e.message;
      root.querySelector('#password').setAttribute('aria-invalid', 'true');
    } else {
      report(e.status ? e.message : '连接失败，请稍后重试。若已提交注册，可以直接登录。');
    }
    root.inert = false;
    const target = e.message.includes('密码') ? 'password' : e.message.includes('昵称') ? 'nickname' :
      e.message.includes('用户名') ? 'username' : 'code';
    root.querySelector('[name=' + target + ']')?.focus();
  } finally {
    working = false;
    if (label) label.textContent = before;
    root.inert = false;
    root.removeAttribute('aria-busy');
    picker?.setBusy(false);
  }
}
function bind(fn) {
  const form = find('form');
  form.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
        event.target.tagName !== 'INPUT' || event.repeat) return;
    event.preventDefault();
    form.requestSubmit();
  });
  form.onsubmit = event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    submit(() => fn(values));
  };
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
const credentials = (fresh, reset = false) =>
  (reset ? '' : '<label>用户名<input name="username" autocomplete="username" maxlength="16" required placeholder="2–16 个汉字、字母、数字或下划线"></label>') +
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
function login(info) {
  user = null;
  display('<section class="hero">' + art + '<form class="form"><div class="tabs"><b>登录</b>' +
    '<button type="button" data-invite>邀请码注册</button></div>' + credentials(false) +
    '<div class="row"><label><input type="checkbox" name="remember">记住我 30 天</label>' +
    '<button type="button" data-reset>忘记密码？</button></div>' + submitButton('登录') +
    '<div class="single"><button type="button" data-solo>本机单机 →</button><small>仅存在这台设备上，共用设备的人也能玩。</small></div>' +
    '<a href="./preview.html">查看角色展台 ↗</a></form></section>');
  find('[data-invite]').onclick = () => codeForm(false);
  find('[data-reset]').onclick = () => codeForm(true);
  find('[data-solo]').onclick = () => launch({offline:true});
  bind(async values => {
    await api('login', {...values,remember: !!values.remember});
    await state();
    select();
  });
  report(info);
}

function codeForm(reset) {
  const label = reset ? '重置码' : '邀请码';
  display('<article><form><h2>' + (reset ? '忘记密码？' : '邀请码注册') + '</h2><p>' +
    (reset ? '请找管理员核实身份，领取 15 分钟内有效的重置码。重置后，所有设备需要重新登录。' :
    '第一次玩请用普通邀请码。以前玩过的朋友，请找管理员领取专属码，接回原存档。') +
    '</p><label>' + label + '<input name="code" autocomplete="off" required maxlength="100" placeholder="输入或粘贴' +
    label + '"></label>' + (reset ? credentials(true,true) : '') +
    '<div class="actions">' + back('返回') + submitButton(reset ? '重置密码' : '验证邀请码') + '</div></form></article>');
  find('[data-back]').onclick = () => login();
  bind(async values => {
    if (reset) {
      await api('reset',values);
      csrf = null;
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
    await api('register', {...values, code, preview});
    await state();
    select(true);
  });
}
function select(first = false) {
  let role = user.role;
  display('<section class="pick"><form><div class="bar"><div><h2>今天想用谁？</h2>' +
    '<p>可以和朋友选同一角色，背包、盔甲和强化都保留。</p></div>' +
    '<div><b class="nick"></b><button type="button" data-edit>修改昵称</button><button type="button" data-exit>退出账号</button></div></div>' +
    '<label hidden>游戏昵称<input name="nickname" maxlength="16" required></label><div class="cards"></div>' +
    '<div class="foot"><div><i></i><small></small></div>' + submitButton('进入世界　→') + '</div></form></section>');
  find('.nick').textContent = '昵称　' + user.nickname;
  const input = find('[name=nickname]');
  input.value = user.nickname;
  find('[data-edit]').onclick = () => { input.parentNode.hidden = false; input.select(); };
  find('[data-exit]').onclick = () => submit(async () => {
    await api('logout',{});
    if (currentGame) return reload();
    csrf = null;
    login();
  });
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
  const prompt = (title, description, action, next) => {
    display('<article><form><h2></h2><p></p><div class="actions">' + back('取消') +
      submitButton(action) + '</div></form></article>');
    find('h2').textContent = title;
    find('p').textContent = description;
    find('[data-back]').onclick = () => select();
    find('[data-back]').focus();
    bind(() => enter(next));
  };
  if (confirm) display('<article role="status"><h2>正在同步原设备进度…</h2><p>等待操作完成并保存，请稍候。</p></article>');
  let result;
  try {
    result = await api('enter', values);
  } catch (error) {
    if (error.status === 401 || error.status === 403) throw error;
    if (error.status === 409 && error.message.includes('交接')) {
      select();
      return report(error.message);
    }
    if (!confirm) throw error;
    if (error.status === 400) {
      select();
      return report(error.message);
    }
    return prompt(error.status === 409 ? '保存失败' : '无法确认交接结果',
      error.status ? error.message : '请检查连接后重试。', '重试', selection);
  }
  if (!result.conflict) return launch({...result, csrf});
  const next = {...selection, confirm:result.challenge};
  if (result.conflict === 'timeout') {
    return prompt('同步时间较长', '原设备仍在线，未切换设备。请等操作完成后重试。', '重试', next);
  }
  if (result.conflict === 'offline') {
    return prompt('原设备已离线', '上次成功保存时间为 ' + time(result.savedAt) +
      '。之后未保存的操作可能会丢失。你也可以取消，等原设备恢复。',
      '从上次保存继续', {...next, fallback:true});
  }
  prompt('在这里继续？', '另一台设备正在游戏。确认后会先保存原设备的进度，再让你在这里继续。原设备将退出游戏。',
    '保存并继续', next);
}
function reload(reason) {
  if (reason) sessionStorage.setItem('mc_account_message', reason);
  location.reload();
}
async function launch(game) {
  currentGame = game;
  document.body.classList.toggle('online-game', !game.offline);
  function loading() {
    display('<article><h2>正在进入世界…</h2><button class="minor sp">返回入口</button></article>');
    find('button').onclick = () => reload();
  }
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
    button.onclick = () => game.save?.({select:true});
    game.menu = savedAt => {
      game.selecting = true;
      user = { role:game.role, nickname:game.nickname, savedAt };
      screen.hidden = false;
      select();
    };
    menu.replaceChildren(title,button);
  }
  game.reload = reload;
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
      player.setInteractionModalOpen(game.previousModal);
    }
  };
  game.ready = (reenter = false) => {
    if (!game.offline && (firstEntry || reenter)) {
      game.enterRequested = true;
      firstEntry = false;
    }
    if (game.selecting && !reenter) {
      game.paused = false;
      screen.hidden = false;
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
    game.enterRequested = false;
    screen.hidden = true;
    for (const child of background) child.inert = false;
    background.clear();
    screen.replaceChildren();
  };
  game.wait = text => {
    game.paused = true;
    document.exitPointerLock?.();
    screen.hidden = false;
    display('<article><h2></h2><p>进度以服务器确认为准。</p><button class="minor sp">返回入口</button></article>');
    find('h2').textContent = text;
    find('button').onclick = () => reload();
  };
  game.disconnected = async () => {
    if (game.ended || game.offline) return;
    game.wait('连接中断，正在重连…');
    try {
      const {ok} = await api('check',{ticket:game.ticket});
      if (!ok && !game.ended) reload('游戏已在别处继续，请重新选择角色');
    } catch (error) {
      if (error.status === 401 || error.status === 403) reload('登录已失效，请重新登录');
    }
  };
  game.paused = !game.offline;
  globalThis.mcGame = game;
  try {
    await import('./main.js');
    if (game.offline) game.ready();
  } catch {
    game.wait('未能加载游戏，请刷新重试');
  }
}
for (const type of ['keydown','keyup','keypress','mousedown','click','touchstart','touchend','wheel']) {
  screen.addEventListener(type, event => event.stopPropagation());
}
window.addEventListener('keydown', event => {
  if (currentGame?.transferring || (!screen.hidden && !screen.contains(event.target))) event.stopImmediatePropagation();
},true);
state().then(() => {
  if (user) { select(); report(message); }
  else login(message);
}).catch(() => login('暂时无法连接服务器。可以进入本机单机。'));
