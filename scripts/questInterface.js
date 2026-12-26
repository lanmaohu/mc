import { contribution } from './questProgress.js';

export function progressCard(state, kind) {
  const stats = state.progress;
  if (!stats || (kind === 'escort' ? !state.escort?.joined : !state.active || !state.joined)) return '';
  const {label, met} = contribution(kind,stats);
  const escort = kind === 'escort';
  const left = Math.max(0, 5 - stats.seconds);
  const hint = met ? (escort ? '已达标，请陪肥鱼到终点。' : '已达标，天亮时请活着留在守城区域。')
    : (escort ? '再陪伴 ' + left + ' 秒，或击败一只伏击怪。' : '再守旗 ' + left + ' 秒，或完成击杀或助攻。');
  return '<section class="q-personal"><h3>我的贡献 · ' + label + '</h3>' +
    '<progress aria-label="时长进度" max="5" value="' + Math.min(5,stats.seconds) + '"></progress>' +
    '<div>' + (escort ? '伏击怪击杀 ' : '击杀 ') + stats.kills + (escort ? '' : '　助攻 ' + stats.assists) +
    '</div><p>' + hint + '</p></section>';
}

// Keep buttons in place across timer ticks, including between pointerdown and click.
export function updatePanel(node, markup) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  function patch(parent, fresh) {
    const children = Array.from(fresh.childNodes);
    for (const [i, next] of children.entries()) {
      const old = parent.childNodes[i];
      if (!old) parent.append(next);
      else if (old.isEqualNode(next)) continue;
      else if (old.nodeName !== next.nodeName || old.namespaceURI !== next.namespaceURI ||
          old.dataset?.q !== next.dataset?.q) old.replaceWith(next);
      else if (old.nodeType === Node.TEXT_NODE) old.data = next.data;
      else if (old.nodeType === Node.ELEMENT_NODE) {
        for (const a of [...old.attributes]) if (!next.hasAttribute(a.name)) old.removeAttribute(a.name);
        for (const a of next.attributes) if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name,a.value);
        patch(old,next);
      }
    }
    while (parent.childNodes.length > children.length) parent.lastChild.remove();
  }
  patch(node, template.content);
}

export class ReportShortcut {
  constructor(panel) {
    this.panel = panel;
    this.button = document.createElement('button');
    this.button.id = 'quest-shortcut';
    this.button.hidden = true;
    document.body.append(this.button);
    for (const type of ['pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','keydown','keyup']) {
      this.button.addEventListener(type,e=>e.stopPropagation());
    }
    this.button.onclick = e => { e.stopPropagation(); this.visit(); };
    window.addEventListener('keydown',e=>{
      if (e.code !== 'KeyY' || e.repeat || e.ctrlKey || e.metaKey || e.altKey ||
          e.target?.closest?.('input,textarea,[contenteditable]') || !this.notice || this.busy()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.visit();
    },true);
  }

  busy() {
    return this.panel.player.isDead || this.panel.player.interactionModalOpen ||
      !!document.querySelector('dialog[open]');
  }

  show(page,id,title) {
    this.clear();
    if (this.busy()) return;
    this.notice = {page,id};
    this.button.textContent = title + (this.panel.player.isTouchMode ? ' · 查看战报' : ' · Y 查看战报');
    this.button.hidden = false;
    this.timer = setTimeout(()=>this.clear(), 5000);
  }

  visit() {
    if (!this.notice || this.busy()) return;
    const {notice,panel} = this;
    this.clear();
    const report = notice.page === 'siege' ? panel.state?.report : panel.state?.trip;
    if (report?.id !== notice.id) return panel.hud.showToast('战报已更新，请从任务页查看最近一局。');
    panel.open(notice);
    const result = panel.body.querySelector('[data-report]');
    if (result) {
      result.scrollIntoView({block:'nearest'});
      result.focus({preventScroll:true});
    }
  }

  clear() {
    clearTimeout(this.timer);
    this.notice = null;
    this.button.hidden = true;
  }
}
