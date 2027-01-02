import { action, panel } from './guestViews.js';
import { showWorldOwner } from './worldViews.js';
import { clock, copyInvitation, flushPrivate, remaining, saveText } from './guestSession.js';

const seats = party => Number.isFinite(party.count) && Number.isFinite(party.capacity)
  ? party.count + '/' + party.capacity : '同步中';

export function expiry(value) {
  if (!clock(value)) return '有效期 24 小时';
  const date = new Date(value);
  return '有效至 ' + (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + clock(value);
}

export function attachPrivatePanel(game, menu, features, ui) {
  const { api, display, find, confirm, submit, report, close, bindAccount, leave, reload } = ui;
  const hud = document.createElement('div');
  hud.id = 'guest-hud';
  hud.className = 'guest-view';
  const header = document.querySelector('#survival-header');
  header.insertBefore(hud, header.querySelector('#survival-top')?.nextSibling || null);
  const controls = document.createElement('div');
  controls.className = 'guest-view g-menu';
  menu.append(controls);
  const host = game.host;
  const worlds = features.worldsEnabled;
  if (worlds) hud.classList.add('w-hud');
  let party = game.party || {};
  let progress = { state: game.savedAt ? 'saved' : 'saving', savedAt: game.savedAt };
  let ticker, link, copyState, waiting = false;

  function update() {
    for (const root of [hud, controls]) {
      const save = root.querySelector('[data-progress]');
      const status = saveText(progress);
      save.textContent = (worlds && game.guest ? '游客·' : '') + status;
      save.dataset.state = progress.state;
      const count = root.querySelector('[data-count]');
      count.hidden = !!worlds && !game.privateWorld;
      count.textContent = count.hidden ? '' : seats(party) + ' 人';
    }
    const last = controls.querySelector('[data-last]');
    last.textContent = progress.state !== 'saved' && clock(progress.savedAt)
      ? '上次保存 ' + clock(progress.savedAt) + ' · 请先留在这里' : '';
    controls.querySelector('[data-retry]').hidden = progress.state !== 'failed';
    const online = find('[data-online]');
    if (online) online.textContent = '当前在线 ' + seats(party);
    const expiration = find('[data-invite-expiry]');
    if (expiration) expiration.textContent = party.inviting ? expiry(party.expiresAt) : '还没有邀请链接';
  }

  function render() {
    const invite = host && features.inviteEnabled ? action('share', '邀请好友', 'primary') : '';
    const bind = host && game.guest && features.bindEnabled ? action('bind', '绑定账号') : '';
    const home = !host ? action('home', '回我的世界') : '';
    const row = '<span class="g-save" data-progress role="status"></span><span data-count></span>';
    if (worlds) {
      const guest = game.guest && features.bindEnabled;
      const registration = guest ? action('bind', '注册保留进度') : '';
      const management = host ? action('manage', '管理成员') : '';
      const role = host ? '房主 · 可编辑' : '可编辑';
      hud.innerHTML = '<div class="w-game-info"><div><b>' + role +
        '</b> <span data-title></span></div>' + row + '</div>' +
        (guest ? action('bind', '<small>换设备前</small>注册保留进度') : '') + invite;
      hud.querySelector('[data-title]').textContent = game.worldName;
      controls.innerHTML = '<strong data-room></strong>' + row + '<span data-last></span>' +
        action('retry', '重试保存') + (host && features.inviteEnabled ? action('share', '邀请好友一起玩', 'primary') : '') +
        management + (guest ? '<span>换设备前注册保留进度</span>' : '') + registration +
        action('leave', '保存并返回首页');
      controls.querySelector('[data-room]').textContent = game.worldName + ' · ' + role;
      if (host) controls.querySelector('[data-manage]').onclick = () => ownerDialog(true);
    } else {
      hud.innerHTML = (host ? row : '<div class="g-host"><strong></strong>' + row + '</div>') + bind + invite + home;
      if (!host) hud.querySelector('strong').textContent = (game.hostNickname || '朋友') + '的世界';
      controls.innerHTML = '<strong data-room></strong>' + row + '<span data-last></span>' +
        action('retry', '重试保存') + invite + bind + home +
        (game.hasOriginal ? action('original', '回原来的世界') : '') + action('leave', '保存并返回首页');
      controls.querySelector('[data-room]').textContent = host ? '我的私人世界' :
        (game.hostNickname || '朋友') + '的世界 · 我的独立背包';
    }
    for (const root of [hud, controls]) {
      for (const button of root.querySelectorAll('[data-share]')) {
        button.setAttribute('aria-label', worlds ? '邀请好友一起玩' : '邀请好友');
        button.setAttribute('aria-keyshortcuts', 'Alt+I');
        button.title = '邀请好友 (Alt+I)';
        button.onclick = () => showInvite();
      }
      const account = root.querySelector('[data-bind]');
      if (account) account.onclick = () => bindAccount(game);
      const back = root.querySelector('[data-home]');
      if (back) back.onclick = () => leave('home');
    }
    controls.querySelector('[data-leave]').onclick = () => leave();
    const original = controls.querySelector('[data-original]');
    if (original) original.onclick = () => leave('original');
    const retry = controls.querySelector('[data-retry]');
    retry.onclick = async () => {
      retry.disabled = true;
      try { await flushPrivate(game); }
      catch (error) { window.__GAME__?.hud?.showToast?.(error.message, 2500); }
      finally { retry.disabled = false; }
    };
    update();
  }

  function ownerDialog(managing) {
    if (game.ended || game.paused || game.transferring) return;
    showWorldOwner({ worldId: game.worldId, name: game.worldName, host }, features, ui, close, managing, '回到游戏');
  }

  function showInvite() {
    if (!host || !features.inviteEnabled || game.ended) return;
    if (worlds) return ownerDialog(false);
    if (party.expiresAt && party.expiresAt <= Date.now()) {
      party.inviting = false;
      link = copyState = null;
    }
    const manual = copyState === 'manual';
    display(panel('<div class="g-row spread"><h2>' + (manual ? '手动复制邀请链接' : '邀请好友一起建造') +
      '</h2><span class="g-tag mint" data-online></span></div>' +
      '<div class="g-note">拿到链接的人也能来搭建和拆方块。只发给信任的朋友。</div>' +
      '<div class="g-row spread"><strong data-invite-expiry></strong><span class="g-tag sky">有效期 24 小时</span></div>' +
      (manual ? '<p>长按下面的链接，选择「拷贝」，再发给朋友。电脑上可以选中链接复制。</p>' : '') +
      (link ? '<textarea class="g-link" readonly rows="3" aria-label="邀请链接" spellcheck="false"></textarea>' : '') +
      (copyState === 'copied' ? '<div class="g-note good" role="status">链接已复制，发给朋友吧</div>' : '') +
      (copyState === 'rotated' ? '<div class="g-note good" role="status">已换新链接，旧链接已失效。</div>' : '') +
      (copyState === 'stopped' ? '<div class="g-note good" role="status">已停止邀请，朋友会保存进度并离开。</div>' : '') +
      '<div class="g-row">' + action('copy', manual ? '手动复制' : '复制邀请链接', 'primary') +
      (party.inviting ? action('rotate', '换新链接') : '') + '</div>' +
      (party.inviting || party.count > 1 ? '<div class="g-card"><p>链接会失效，在场的朋友会保存进度并离开。</p>' +
        action('stop', '停止邀请', 'danger') + '</div>' : '') +
      action('back', manual ? '我已复制好' : '返回游戏', manual ? 'mint' : '')));
    update();
    if (link) find('.g-link').value = link;
    find('[data-back]').onclick = () => {
      copyState = null;
      close();
    };
    find('[data-copy]').onclick = () => {
      if (manual) {
        find('.g-link').focus();
        find('.g-link').select();
        return;
      }
      submit(async () => {
        const result = await api('invite-copy', { ticket: game.ticket });
        if (game.ended || !find('[data-copy]')) return;
        const copied = await copyInvitation(result.token);
        if (game.ended || !find('[data-copy]')) return;
        party = { ...party, inviting: true, expiresAt: result.expiresAt };
        link = copied.link;
        copyState = copied.copied ? 'copied' : 'manual';
        showInvite();
      });
    };
    const rotate = find('[data-rotate]');
    if (rotate) rotate.onclick = () => confirm('换一条新链接？', '旧链接会马上失效。已经在玩的朋友可以留下。',
      '换新链接', async () => {
        const result = await api('invite-rotate', { ticket: game.ticket });
        if (game.ended || !find('[data-confirm]')) return;
        party = { ...party, inviting: true, expiresAt: result.expiresAt };
        link = location.origin + '/#join=' + result.token;
        copyState = 'rotated';
        showInvite();
      }, showInvite);
    const stop = find('[data-stop]');
    if (stop) stop.onclick = () => confirm('停止邀请，回到一个人玩？',
      '链接会失效。朋友会保存进度并离开，已经搭好的东西都会留下。', '停止邀请', async () => {
        await api('invite-stop', { ticket: game.ticket });
        if (game.ended || !find('[data-confirm]')) return;
        party = { ...party, inviting: false, expiresAt: null };
        link = null;
        copyState = 'stopped';
        showInvite();
      }, showInvite, '继续一起玩', true);
  }

  function tick() {
    if (!find('[data-clock]')) return clearInterval(ticker);
    const { seconds, time } = remaining(party.until);
    find('[data-clock]').textContent = seconds ? '最多等待 90 秒，剩余 ' + time + '。房主重连后会继续一起建。' :
      '正在等待服务器确认保存结果，请稍候。';
    find('progress').value = seconds;
    if (!seconds) clearInterval(ticker);
  }

  function waitForHost() {
    if (party.online) {
      waiting = false;
      return close();
    }
    waiting = true;
    display(panel('<div><span class="g-tag warn">房主暂时离线</span></div><h2></h2>' +
      '<p data-clock role="timer"></p><progress max="90" aria-label="等待倒计时"></progress>' +
      '<div class="g-row">' + action('retry', '重试连接', 'primary') + action('leave', '回首页') + '</div>'));
    find('h2').textContent = '等' + (game.hostNickname || '房主') + '回来再继续';
    find('[data-leave]').onclick = () => leave(undefined, waitForHost);
    find('[data-retry]').onclick = () => submit(async () => {
      const checked = await api('check', { ticket: game.ticket });
      if (find('[data-clock]')) report(checked.ok ? '仍在等待房主重新上线。' : '连接已失效，请返回首页。');
    });
    clearInterval(ticker);
    ticker = setInterval(tick, 1000);
    tick();
  }

  game.partyStatus = status => {
    if (game.ended) return;
    const invalidate = status.inviting === false || ('expiresAt' in status && party.expiresAt !== status.expiresAt);
    game.party = party = { ...party, ...status };
    if (invalidate && link) {
      link = copyState = null;
      if (find('[data-copy]') && !find('[aria-busy="true"]')) showInvite();
    }
    update();
    if (!worlds && !host && !game.paused && !game.enterRequested && !game.selecting) {
      if (party.online === false && !waiting && !find('[data-saving]')) waitForHost();
      else if (party.online && waiting) {
        clearInterval(ticker);
        waiting = false;
        if (find('[data-clock]')) close();
      }
    }
  };
  game.saveStatus = status => {
    if (game.ended) return;
    const acknowledged = clock(status.savedAt) && (!progress.savedAt || new Date(status.savedAt) >= new Date(progress.savedAt));
    progress = {
      state: status.state === 'saved' && !acknowledged ? 'saving' : status.state,
      savedAt: acknowledged ? status.savedAt : progress.savedAt
    };
    update();
    if (status.state === 'failed') game.saveFailed?.();
    if (status.state === 'offline' && !game.paused) game.wait('连接断了，正在重连');
  };
  game.kicked = message => {
    clearInterval(ticker);
    game.ended = game.paused = true;
    game.saveFailed?.();
    game.transfer?.stop();
    if (worlds) {
      display(panel('<h2>已离开这个世界</h2><p data-reason></p>' + action('back', '回到首页', 'primary'), 'w-dialog'));
      find('[data-reason]').textContent = message || '你已无法继续编辑。个人进度仍会保留。';
      find('[data-back]').onclick = () => reload();
      return;
    }
    display(panel('<h2>已离开朋友的世界</h2><p data-reason></p>' +
      (game.hasHome ? '' : '<p>第一次回家会创建你的私人世界，朋友家的背包会单独保留。</p>') +
      action('home', '回我的世界', 'primary') + (game.hasOriginal ? action('original', '回原来的世界') : '') +
      action('back', '回首页')));
    find('[data-reason]').textContent = message || '房主已结束本次邀请。';
    find('[data-home]').onclick = () => reload(null, 'home');
    if (game.hasOriginal) find('[data-original]').onclick = () => reload(null, 'original');
    find('[data-back]').onclick = () => reload();
  };
  window.addEventListener('keydown', event => {
    if (event.code !== 'KeyI' || event.repeat || event.isComposing || event.ctrlKey || !event.altKey || event.metaKey ||
        !host || !features.inviteEnabled || game.paused || game.ended || game.transferring || game.selecting ||
        !document.querySelector('#account-screen').hidden || window.__GAME__?.player.interactionModalOpen ||
        event.target?.closest?.('input,textarea,select,[contenteditable],dialog')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    showInvite();
  }, true);
  render();
  return {
    render,
    resume() {
      waiting = false;
      if (progress.state === 'offline') {
        progress.state = 'saving';
        update();
      }
      if (!worlds && !host && party.online === false) waitForHost();
    },
    reset() {
      link = copyState = null;
      clearInterval(ticker);
    }
  };
}
