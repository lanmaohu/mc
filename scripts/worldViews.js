import { action, panel } from './guestViews.js';
import house from './accountArt/guestHome.svg?raw';
import './worldViews.css';

// Reuse one copy of the local pixel artwork, including the silhouettes in the
// header. World names, nicknames, notices and links never go through innerHTML.
const sprite = '<svg class="w-sprite" aria-hidden="true">' + house.match(/<defs>[\s\S]*?<\/defs>/)[0] + '</svg>';
const bridge = '<path fill="#81412c" d="M164 146h68v8h-68zM167 142h3v20h-3zm57 0h3v20h-3z"/>' +
  '<path fill="#f2b559" d="M163 145h69v3h-69zm3-4h5v2h-5zm57 0h5v2h-5z"/>';
const portrait = '<svg class="w-player" viewBox="-12 -41 24 27" shape-rendering="crispEdges" aria-hidden="true"><use href="#player"/></svg>';
const invitePattern = /^v5_[a-zA-Z0-9_-]{32}$/;

function cover(friend = false) {
  return '<div class="w-art"><svg viewBox="0 0 320 185" preserveAspectRatio="xMidYMid slice" ' +
    'shape-rendering="crispEdges" aria-hidden="true"><use href="#land"/>' + bridge +
    (friend ? '<use href="#player" x="235" y="151" color="#ff9155"/>' : '') + '</svg></div>';
}

function page(ui, user, contents, menuOptions = {}) {
  const account = !user ? '<button type="button" class="w-top-login" data-login>登录</button>' :
    '<div class="w-menu-wrap">' +
    '<button type="button" class="w-identity" data-menu aria-haspopup="menu" aria-expanded="false">' +
    portrait + '<span data-user></span><span class="w-caret" aria-hidden="true">▾</span></button>' +
    '<div class="w-menu" role="menu" hidden>' +
    (user.guest ?
      (menuOptions.bindEnabled ? '<button type="button" role="menuitem" data-menu-bind class="w-menu-hl">绑定账号保存进度</button>' : '') +
      '<button type="button" role="menuitem" data-menu-login>切换 / 登录已有账号</button>' +
      '<button type="button" role="menuitem" data-forget class="w-menu-dim">忘记此设备的游客身份</button>' :
      '<button type="button" role="menuitem" data-exit>' +
      (menuOptions.guestAvailable ? '退出账号，继续游客进度' : '退出账号') + '</button>') +
    '</div></div>';
  ui.display('<div class="guest-view w-page">' + sprite +
    '<header class="g-row spread w-heading"><h1>虫子的世界</h1>' + account + '</header>' + contents + '</div>');
  const root = ui.find('.w-page');
  for (const button of root.querySelectorAll('[data-login]')) button.onclick = () => ui.login();
  on(root, 'bind', () => ui.bind());
  if (!user) return root;

  ui.find('[data-user]').textContent = user.nickname || (user.guest ? '游客' : '新玩家');
  const menuWrap = root.querySelector('.w-menu-wrap');
  const toggle = menuWrap.querySelector('[data-menu]');
  const menu = menuWrap.querySelector('.w-menu');
  const doc = root.ownerDocument;
  const Observer = doc.defaultView?.MutationObserver;
  const removal = Observer && new Observer(() => {
    if (!root.isConnected) setOpen(false);
  });

  function outside(e) {
    if (!root.isConnected || !menuWrap.contains(e.target)) setOpen(false);
  }
  function setOpen(open) {
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));

    if (open) {
      doc.addEventListener('click', outside, true);
      doc.addEventListener('focusin', outside, true);
      removal?.observe(doc, { childList:true, subtree:true });
      menu.querySelector('[role="menuitem"]')?.focus();
    } else {
      doc.removeEventListener('click', outside, true);
      doc.removeEventListener('focusin', outside, true);
      removal?.disconnect();
    }
  }
  toggle.onclick = () => setOpen(menu.hidden);
  menuWrap.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || menu.hidden) return;
    e.stopPropagation();
    setOpen(false);
    toggle.focus();
  });
  const select = handler => () => {
    setOpen(false);
    return handler();
  };
  on(root, 'menu-bind', select(() => ui.bind()));
  on(root, 'menu-login', select(() => ui.login()));
  on(root, 'forget', select(() => ui.forget()));
  on(root, 'exit', select(() => ui.logout()));
  return root;
}

function on(root, key, handler) {
  const button = root.querySelector('[data-' + key + ']');
  if (button) button.onclick = handler;
}

function focus(root, selector) {
  if (selector) root.querySelector(selector)?.focus();
}

// List requests may outlive the screen (Escape, another tab, live invite, kick).
// The initiating screen alone may consume their response or show an error.
async function load(ui, key, data, done, retry) {
  const root = ui.find('.wrap');
  let result;
  try {
    result = await ui.api(key, data);
  } catch (error) {
    if (!root.isConnected) return;
    const box = root.querySelector('[data-loading]');
    box.innerHTML = '<span></span>' + action('retry', '重试');
    box.querySelector('span').textContent = error.status ? error.message : '暂时无法读取，请检查连接后重试。';
    on(box, 'retry', retry);
    return;
  }
  if (root.isConnected) done(result);
}

const loading = '<div class="w-empty" data-loading role="status">正在读取…</div>';
const visitButton = action('lobby', '大厅逛逛');
const pasteButton = action('paste', '粘贴邀请链接');
const shareButton = action('share', '邀请好友一起玩');

function showPaste(ui, back) {
  ui.display(panel('<h2>使用邀请链接</h2><form class="g-stack" autocomplete="off">' +
    '<label>房主发来的邀请<input type="url" name="invitation" autocomplete="off" autocapitalize="off" ' +
    'spellcheck="false" required maxlength="1024" placeholder="粘贴完整邀请链接"></label>' +
    '<p>打开房主发来的原链接也能直接进入。普通参观地址只能看，不能编辑。</p>' +
    action('join', '进入世界', 'primary', 'submit') + action('back', '返回') + '</form>', 'w-dialog'));
  const form = ui.find('form');
  const input = form.querySelector('input');
  on(form, 'back', back);
  let composing = false;
  input.oncompositionstart = () => { composing = true; };
  input.oncompositionend = () => { composing = false; };
  input.onkeydown = event => {
    if (event.key === 'Enter' && (event.isComposing || composing || event.keyCode === 229 || event.repeat))
      event.preventDefault();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (composing) return;
    let url;
    try { url = new URL(input.value.trim()); } catch { /* invalid paste */ }
    const token = url?.hash.slice('#invite='.length);
    if (!url || url.origin !== location.origin || url.username || url.password ||
        url.pathname !== '/' || url.search || !url.hash.startsWith('#invite=') || !invitePattern.test(token)) {
      input.setAttribute('aria-invalid', 'true');
      ui.report('请粘贴房主发来的本站专属邀请链接。');
      return input.focus();
    }
    input.value = '';
    input.removeAttribute('aria-invalid');
    ui.invite(token);
  };
  input.focus();
}

function card(world, type, features, ui, back) {
  const owner = type === 'created';
  const visitor = type === 'lobby';
  const role = visitor ? '只读参观' : owner ? '你是房主' : '可编辑';
  const subtitle = visitor ? '可以走动、看建筑，不能拆改。' :
    owner ? (features.inviteEnabled ? '邀请好友一起建造，你不在线也能玩。' : '邀请暂时关闭，已加入的好友仍能继续玩。') :
      '房主不在线，你也能回来接着玩。';
  const node = document.createElement('div');
  node.className = 'w-card w-world';
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', world.name);
  node.innerHTML = cover(type === 'joined') +
    '<div class="w-body"><div class="g-row"><h3></h3><span class="g-tag ' + (visitor ? 'sky' : 'mint') + '">' +
    role + '</span></div><p>' + subtitle + '</p>' +
    (owner ? '<b class="w-visibility">' + (world.listed === false ? '已关闭大厅参观' : '大厅展示中 · 路人只能参观') + '</b>' : '') +
    '<div class="w-actions">' + (visitor ? action('visit', '参观', 'primary go') :
      action('enter', '进入世界', 'primary go') + (owner ?
        (features.inviteEnabled ? shareButton : '') + action('manage', '管理成员') : action('member', '成员信息'))) +
    '</div></div>';
  node.querySelector('h3').textContent = world.name;
  on(node, 'visit', () => ui.visit(world.worldId));
  on(node, 'enter', () => ui.enter(world.worldId));
  on(node, 'member', () => memberDetails(world, ui, () => back('member')));
  on(node, 'share', () => showWorldOwner(world, features, ui, () => back('share')));
  on(node, 'manage', () => showWorldOwner(world, features, ui, () => back('manage'), true));
  return node;
}

export function showWorldLobby(features, ui, info, restore) {
  const root = page(ui, features.user, '<div class="g-row spread"><h2>参观大厅</h2>' + action('back', '回到首页') +
    '</div><p>看看大家的世界。想一起建造？请房主发一条邀请链接。</p>' +
    '<div class="w-list" data-public>' + loading + '</div>' +
    (features.inviteEnabled ? pasteButton : ''),
    { bindEnabled: features.bindEnabled, guestAvailable: features.guestAvailable });
  const list = ui.find('[data-public]');
  on(root, 'back', () => showWorldHome(features, ui, '', '[data-lobby]'));
  on(root, 'paste', () => showPaste(ui, () => showWorldLobby(features, ui, '', '[data-paste]')));
  focus(root, restore);
  if (info) ui.report(info);
  return load(ui, 'world-lobby', {}, ({ worlds }) => {
    list.replaceChildren(...worlds.map(world => card(world, 'lobby', features, ui)));
    if (!worlds.length) list.innerHTML = '<div class="w-empty">暂时没有公开的世界，过会儿再来看看吧。</div>';
  }, () => showWorldLobby(features, ui));
}

export function showWorldHome(features, ui, info, restore) {
  const { user, guestEnabled, guestAvailable, inviteEnabled, bindEnabled } = features;
  const create = !user?.hasHome;
  const createButton = action('start', '创建世界', 'primary go');
  const links = visitButton + (inviteEnabled ? pasteButton : '');
  let contents;
  if (!user) {
    const canStart = guestEnabled || guestAvailable;
    contents = '<div class="w-hero-card"><div class="w-hero-art">' + cover(true) + '</div>' +
      '<div class="w-hero-body"><h2>虫子的世界</h2>' +
      '<p class="w-slogan">' + (canStart ? '点一下立刻开玩，发条链接就和朋友一起造' : '请登录后开始游戏。') + '</p>' +
      (canStart ? action('start', guestAvailable ? '继续游玩' : '开始游戏', 'primary go w-hero-go') :
        action('login', '登录', 'primary w-hero-go')) +
      '<div class="w-hero-links">' + links + '</div>' +
      '<p class="w-foot-note">免注册自动云端保存 · 随时可发链接拉朋友一起建</p></div></div>';
  } else {
    contents = (user.guest && bindEnabled ? '<div class="w-bind-bar">' +
      '<span>换设备或清缓存前<span class="w-bind-detail">请先绑定账号</span></span>' +
      '<button type="button" class="g-btn mint" data-bind>注册保留进度 →</button></div>' : '') +
      '<div data-lists>' + loading + '</div><div class="w-links">' + links + '</div>';
  }
  const root = page(ui, user, contents, { bindEnabled, guestAvailable });
  on(root, 'lobby', () => showWorldLobby(features, ui));
  on(root, 'paste', () => showPaste(ui, () => showWorldHome(features, ui, '', '[data-paste]')));
  on(root, 'start', () => ui.start());
  if (info) ui.report(info);
  focus(root, restore);
  if (!user) return;

  const list = ui.find('[data-lists]');
  return load(ui, 'world-list', {}, ({ created, joined }) => {
    list.replaceChildren();
    const group = (type, label, worlds, empty) => {
      const box = document.createElement('div');
      box.className = 'w-group w-' + type;
      box.innerHTML = '<h2>' + label + '</h2>';
      for (const [index, world] of worlds.entries()) {
        const back = key => showWorldHome(features, ui, '',
          '.w-' + type + ' .w-card:nth-of-type(' + (index + 1) + ') [data-' + key + ']');
        box.append(card(world, type, features, ui, back));
      }
      if (!worlds.length) box.insertAdjacentHTML('beforeend', '<div class="w-empty">' + empty + '</div>');
      if (type === 'created' && create) {
        const parent = box.querySelector('.w-empty') || box;
        parent.insertAdjacentHTML('beforeend', createButton);
        on(parent, 'start', () => ui.start());
      }
      list.append(box);
    };
    const owned = () => group('created', '我创建的世界', created, '还没有自己建的世界');
    const friends = () => group('joined', '我加入的世界', joined, '用房主发来的邀请链接加入世界。');
    if (joined.length && !created.length) { friends(); owned(); }
    else { owned(); friends(); }
    focus(list, restore);
  }, () => showWorldHome(features, ui));
}

function memberDetails(world, ui, back) {
  ui.display(panel('<h2>成员信息</h2><strong data-world-name></strong>' +
    '<div class="g-note good">可编辑 · 房主不在线也能玩</div><p>退出后需要房主重新邀请，原来的进度会保留。</p>' +
    action('back', '回到列表') + action('leave-world', '退出这个世界', 'danger'), 'w-dialog'));
  ui.find('[data-world-name]').textContent = world.name;
  ui.find('[data-back]').onclick = back;
  ui.find('[data-leave-world]').onclick = () => {
    const cancel = () => {
      memberDetails(world, ui, back);
      ui.find('[data-leave-world]').focus();
    };
    ui.confirm('退出这个世界？', '退出「' + world.name + '」后不能继续编辑。要接着玩，请房主重新邀请。', '确认退出', async () => {
      const root = ui.find('.wrap');
      await ui.api('world-leave', { worldId: world.worldId });
      if (root.isConnected) ui.home();
    }, cancel, '取消', true);
  };
}

const timestamp = value => new Date(value).toLocaleString('zh-CN', { hour12: false });

// A share lives only until the dialog is closed. Retrying a lost issuance
// response reuses the request ID. A clipboard retry never issues another link.
function shareDialog(ui, world, manage, back, returnLabel, another = false) {
  const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  let invitation;
  function render(mode) {
    const expired = mode === 'expired';
    const manual = mode === 'manual';
    const heading = expired ? '这条邀请已过期' : manual ? '请手动复制' : invitation ? '邀请链接已复制' :
      another ? '再邀请一位好友' : '邀请好友一起玩';
    ui.display(panel(sprite + '<div class="w-share">' + cover(true) + '<strong data-world-name></strong></div>' +
      '<h2 role="status">' + heading + '</h2>' +
      (!invitation ? '<p>' + (another ? '上一条邀请仍然有效。请给下一位好友复制一条新链接。' :
        '好友无需登录就能一起建造。你不在线时也能玩。') + '</p>' : '') +
      '<div class="g-note">一条链接邀请一位好友。谁先进入就绑定谁，请私发。</div>' +
      (manual ? '<p>自动复制失败。请长按或选中链接复制。</p>' +
        '<textarea class="g-link" readonly rows="3" spellcheck="false" aria-label="邀请链接"></textarea>' : '') +
      (!expired ? '<p data-expiry>24 小时内首次进入有效。已加入的好友以后可以直接回来。</p>' : '') +
      '<div class="w-actions">' + (!expired ? action('copy', invitation ? '再次复制同一条' : '复制邀请链接', 'primary') : '') +
      (invitation ? action('next', '再邀请一位', expired ? 'primary' : '') : '') + '</div>' +
      '<div class="w-actions">' + action('manage', '管理邀请') + action('back', returnLabel) + '</div>', 'w-dialog'));
    const root = ui.find('.w-dialog');
    root.querySelector('[data-world-name]').textContent = world.name;
    if (invitation && !expired) {
      root.querySelector('[data-expiry]').textContent = timestamp(invitation.expiresAt) +
        ' 前首次进入有效。已加入的好友以后可以直接回来。';
    }
    if (manual) {
      const input = root.querySelector('textarea');
      input.value = invitation.link;
      input.focus();
      input.select();
    }
    on(root, 'back', back);
    on(root, 'manage', () => manage());
    on(root, 'next', () => shareDialog(ui, world, manage, back, returnLabel, true));
    on(root, 'copy', () => ui.submit(async () => {
      if (!invitation) {
        const { token, expiresAt } = await ui.api('world-invite', { worldId: world.worldId, requestId });
        if (!root.isConnected) return;
        if (!invitePattern.test(token) || !Number.isFinite(expiresAt)) {
          return ui.report('没能确认邀请，请重试或到管理页核对。');
        }
        invitation = { link: location.origin + '/#invite=' + token, expiresAt };
      }
      if (invitation.expiresAt <= Date.now()) return render('expired');
      let result = 'copied';
      try { await navigator.clipboard.writeText(invitation.link); }
      catch { result = 'manual'; }
      if (root.isConnected) render(result);
    }));
  }
  render();
}

export function showWorldOwner(world, features, ui, back, managing = false, returnLabel = '回到列表') {
  if (!world.host) return;
  const { worldId } = world;
  function share() {
    if (features.inviteEnabled) shareDialog(ui, world, manage, back, returnLabel);
  }
  function manage(message = '', restore) {
    ui.display(panel('<h2>管理成员</h2><div class="g-row spread"><strong data-world-name></strong>' +
      action('back', returnLabel) + '</div>' + (features.inviteEnabled ? shareButton : '') +
      (message ? '<div class="g-note good" role="status" data-feedback></div>' : '') +
      '<div class="g-stack" data-management>' + loading + '</div>', 'w-dialog w-manage'));
    const root = ui.find('.w-dialog');
    root.querySelector('[data-world-name]').textContent = world.name;
    if (message) root.querySelector('[data-feedback]').textContent = message;
    on(root, 'back', back);
    on(root, 'share', share);
    return load(ui, 'world-manage', { worldId }, ({ listed, members, invites }) => {
      const open = listed !== false;
      const box = root.querySelector('[data-management]');
      box.innerHTML = '<div class="w-account"><div class="g-row spread"><strong>允许大厅参观</strong>' +
        '<span class="g-tag ' + (open ? 'mint' : '') + '">' + (open ? '大厅展示中' : '已关闭') + '</span></div>' +
        '<p>默认开启。路人只能参观，开关不影响邀请和好友的进度。</p>' +
        action('visibility', open ? '关闭大厅参观' : '重新展示') + '</div>' +
        '<h3>待使用的邀请</h3><div class="g-stack" data-invites></div>' +
        '<h3>已加入的好友</h3><div class="g-stack" data-members></div>' +
        action('refresh', '刷新列表', 'quiet');
      on(box, 'refresh', () => manage('', '[data-refresh]'));
      function change(title, details, label, key, values, success, selector) {
        ui.confirm(title, details, label, async () => {
          const prompt = ui.find('.wrap');
          await ui.api(key, { worldId, ...values });
          if (prompt.isConnected) return manage(success, selector);
        }, () => manage('', selector), '取消', key !== 'world-visibility' || open);
      }
      on(box, 'visibility', () => change(open ? '关闭大厅参观？' : '重新在大厅展示？',
        open ? '地图将从大厅下架，普通参观也会结束。好友的邀请和编辑权不变。' :
          '所有人都能从大厅或普通地址参观这张地图。只有你和受邀的好友能编辑。',
        open ? '确认关闭' : '确认展示', 'world-visibility', { listed: !open },
        open ? '已关闭大厅参观。' : '已在大厅展示。', '[data-visibility]'));

      function rows(key, items, empty, makeRow) {
        const list = box.querySelector('[data-' + key + ']');
        if (!items.length) list.textContent = empty;
        items.forEach((item, index) => {
          const { title, subtitle, button, label, run } = makeRow(item);
          const row = document.createElement('div');
          row.className = 'w-member';
          row.innerHTML = '<div><strong></strong><p></p></div>' + action(button, label);
          row.querySelector('strong').textContent = title;
          row.querySelector('p').textContent = subtitle;
          row.querySelector('button').setAttribute('aria-label', label + ' · ' + title + ' · ' + subtitle);
          on(row, button, () => run('[data-' + key + '] .w-member:nth-child(' + (index + 1) + ') button'));
          list.append(row);
        });
      }
      rows('invites', invites, '暂无待使用的邀请', ({ inviteId, createdAt, expiresAt }) => ({
        title: timestamp(createdAt) + ' 生成', subtitle: timestamp(expiresAt) + ' 到期',
        button: 'revoke', label: '撤回这条邀请',
        run: selector => change('撤回这条邀请？', '撤回 ' + timestamp(createdAt) + ' 生成的这条邀请。' +
          '其他邀请和已加入的好友不受影响。', '确认撤回', 'world-revoke', { inviteId }, '已撤回这条邀请。', selector)
      }));
      rows('members', members, '还没有好友加入', ({ memberId, nickname, joinedAt }) => ({
        title: nickname, subtitle: timestamp(joinedAt) + ' 加入 · 可编辑', button: 'remove', label: '移除',
        run: selector => change('移除' + nickname + '？', '这位好友于 ' + timestamp(joinedAt) +
          ' 加入。移除后不能继续编辑，旧邀请也不能再用。已完成的建造和个人进度会保留。',
          '确认移除', 'world-remove', { memberId }, '已移除这位好友。', selector)
      }));
      if (restore) focus(box, box.querySelector(restore) ? restore : '[data-visibility]');
    }, () => manage());
  }
  return managing ? manage() : share();
}
