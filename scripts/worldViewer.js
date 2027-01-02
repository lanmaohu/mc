import './worldViewer.css';
import { bindViewerControls, createViewerWalk } from './viewerWalk.js';

const hud = `
  <canvas tabindex="-1" aria-label="只读参观。WASD 移动，左右方向键转向，空格跳跃。"></canvas>
  <div class="tour-head">
    <div class="tour-name">
      <span><svg viewBox="0 0 20 16" aria-hidden="true"><path d="M1 8Q10 -4 19 8Q10 20 1 8Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="10" cy="8" r="3" fill="currentColor"/></svg>只读参观</span>
      <strong></strong>
    </div>
    <button type="button" data-back>退出参观</button>
    <div class="tour-links">
      <button type="button" data-edit hidden>以编辑身份进入</button>
      <button type="button" data-share-visit>复制参观地址</button>
    </div>
  </div>
  <div class="tour-message">
    <div data-status role="status">正在加载风景…</div>
    <div class="error" role="alert"></div>
    <div data-manual hidden>
      <label>选中并复制参观地址<input readonly></label>
      <button type="button" data-done>继续参观</button>
    </div>
  </div>
  <div class="tour-foot">
    <div class="tour-pad" role="group" aria-label="移动方向">
      <button type="button" data-move="KeyW" aria-label="向前">▲</button>
      <button type="button" data-move="KeyA" aria-label="向左">◀</button>
      <button type="button" data-move="KeyS" aria-label="后退">▼</button>
      <button type="button" data-move="KeyD" aria-label="向右">▶</button>
    </div>
    <div class="tour-hint">
      <span class="tour-keys">WASD 移动 · 拖动转向 · 空格跳跃</span>
      <span class="tour-touch">按住方向移动 · 拖动画面转向</span>
      <button type="button" data-help>怎样一起玩？</button>
    </div>
    <button type="button" data-jump>跳跃</button>
  </div>`;

export async function openWorldViewer({ world, api, onExit, onEdit }) {
  const screen = document.querySelector('#account-screen');
  const root = document.createElement('div');
  root.className = 'wrap world-tour';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', '只读参观 · ' + world.name);
  root.innerHTML = hud;
  const find = selector => root.querySelector(selector);
  const canvas = find('canvas'), status = find('[data-status]'), manual = find('[data-manual]');
  const edit = find('[data-edit]');
  const share = find('[data-share-visit]');
  const walk = createViewerWalk();
  const controller = new AbortController();
  const { signal } = controller;
  const viewer = crypto.getRandomValues(new Uint32Array(4)).join('-');
  let scene, animation, timer, stale, toast, revision, pending = false;
  let hiddenAt = 0, previous = 0;
  find('.tour-name strong').textContent = world.name;
  edit.hidden = !onEdit;
  screen.hidden = false;
  screen.replaceChildren(root);
  screen.scrollTop = 0;
  canvas.focus({ preventScroll: true });

  function pause(text) {
    clearTimeout(stale);
    cancelAnimationFrame(animation);
    animation = null;
    walk.reset();
    canvas.style.visibility = 'hidden';
    edit.disabled = share.disabled = true;
    manual.hidden = true;
    status.textContent = text;
  }
  function dispose() {
    pause('');
    observer.disconnect();
    controller.abort();
    clearTimeout(timer);
    clearTimeout(toast);
    scene?.dispose();
  }
  function exit(message = '') {
    if (signal.aborted) return;
    dispose();
    onExit(message);
  }
  // A pasted invitation or other account route can replace this
  // view without pressing its back button. Do not leave a renderer or poller.
  const observer = new MutationObserver(() => {
    if (screen.hidden || !root.isConnected) dispose();
  });
  observer.observe(screen, { childList: true, attributes: true, attributeFilter: ['hidden'] });
  find('[data-back]').onclick = () => exit();
  edit.onclick = () => onEdit?.();
  function notify(text) {
    if (!animation) return;
    clearTimeout(toast);
    status.textContent = text;
    toast = setTimeout(() => { if (animation) status.textContent = ''; }, 3200);
  }
  const explain = () => notify('想一起建造？请房主发一条邀请链接');
  find('[data-help]').onclick = explain;
  bindViewerControls(root, canvas, walk, explain, signal);
  share.onclick = async () => {
    const url = location.origin + '/#visit=' + encodeURIComponent(world.worldId);
    try {
      await navigator.clipboard.writeText(url);
      notify('参观地址已复制，只能看，不能拆改。');
    } catch {
      if (!animation) return;
      manual.hidden = false;
      const field = find('input');
      field.value = url;
      field.focus();
      field.select();
    }
  };
  find('[data-done]').onclick = () => {
    manual.hidden = true;
    canvas.focus({ preventScroll: true });
  };

  function draw(time) {
    scene.frame((time - previous) / 1000, time);
    previous = time;
    animation = requestAnimationFrame(draw);
  }
  async function refresh() {
    if (signal.aborted || pending || document.hidden) return;
    const request = hiddenAt, started = performance.now();
    pending = true;
    let response;
    try {
      const { x, z } = walk.pose;
      response = await api('world-scene', { worldId: world.worldId, viewer,
        x: Math.floor(x), z: Math.floor(z), known: scene?.known() ?? {} });
    } catch (error) {
      if (signal.aborted) return;
      if (error.status) return exit(error.message);
      pending = false;
      pause('连接中断，正在重新连接…');
      timer = setTimeout(refresh, 2000);
      return;
    }
    if (signal.aborted) return;
    if (scene && response?.visibilityVersion !== revision) return exit('房主已更改公开设置，参观已结束。');
    try {
      if (!scene) {
        const { createViewerScene } = await import('./worldViewerScene.js');
        if (signal.aborted) return;
        scene = createViewerScene(canvas, walk);
        revision = response.visibilityVersion;
      }
      pending = false;
      // Never redisplay a delayed response after connectivity or tab visibility changed.
      if (request !== hiddenAt || document.hidden || performance.now() - started > 3200) return refresh();
      scene.update(response.chunks);
      clearTimeout(stale);
      stale = setTimeout(() => pause('正在重新连接…'), 3200);
      if (!animation) {
        status.textContent = '';
        canvas.style.visibility = 'visible';
        edit.disabled = share.disabled = false;
        previous = performance.now();
        draw(previous);
      }
      timer = setTimeout(refresh, 1200);
    } catch {
      exit('无法显示地图，请使用支持 3D 画面的浏览器重试。');
    }
  }
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    if (document.hidden) {
      hiddenAt++;
      pause('正在重新连接…');
    } else refresh();
  }, { signal });
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose(); }, { signal });
  pause('正在加载风景…');
  void refresh();
}
