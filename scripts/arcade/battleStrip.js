import { thunderStatus } from './thunderView.js';
import { shieldStatus } from './bastionView.js';
import { describeEvent } from './hudFeedback.js';

// Historical records shared one sentence between the two sides. Never
// reinterpret departures, draws, time limits, or arbitrary server messages.
export function reportReason(r) {
  if (r.mode === 'bed' && r.label === '战败' && r.reason === '对方全员出局') return '我方全员出局';
  return r.reason;
}

export function battleStatus(m, yaw) {
  if(m.secret)return thunderStatus(m,yaw);
  const p = m.me, bed = m.teams[p.team].bed;
  const hurt = p.feedback?.findLast(e => e.kind === 'hurt' && e.at <= m.time && m.time - e.at <= 1250);
  const danger = bed && m.threat;
  const status = !bed ? '床已被摧毁' : danger ? '⚠ 有人在拆床！' : shieldStatus(m).trim() || '床完好';
  return {
    danger: !!(danger || hurt || !bed),
    status: status + (hurt ? '  ' + describeEvent(hurt, yaw) : ''),
    hp: '♥ ' + Math.max(0, Math.ceil(p.hp)) + ' · 对局继续中',
  };
}

// Outside the scrolling content. Preserve the same return button during a
// pointer gesture, even if a new hit or a purchase acknowledgment arrives.
export function updateStrip(a) {
  const bar = a.el('.ca-battle-strip');
  const show = a.active && (a.m.mode === 'bed' && ['shop', 'bag'].includes(a.page) ||
    a.m.secret && ['gear','help','rescue'].includes(a.page));
  if (!show) {
    if (!bar.hidden) { bar.hidden = true; bar.replaceChildren(); }
    return;
  }
  if (bar.hidden) {
    bar.innerHTML = '<div role="status"><b></b><span></span></div><button type="button" data-k="close" class="gold">回到战斗</button>';
    bar.hidden = false;
  }
  const next = battleStatus(a.m, a.yaw);
  bar.classList.toggle('urgent', next.danger);
  const status = bar.querySelector('b'), hp = bar.querySelector('span');
  if (status.textContent !== next.status) status.textContent = next.status;
  if (hp.textContent !== next.hp) hp.textContent = next.hp;
}
