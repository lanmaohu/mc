import { DEFAULT_RULES } from '../sky/workshopRules.js';
export const art = new URL('./art/sky.svg', import.meta.url).href;
export const keys = Object.keys(DEFAULT_RULES);
export const escape = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh', {granularity:'grapheme'}) : null;
export const count = s => Array.from(graphemes ? graphemes.segment(s) : s).length;
export const button = (key, text, style='', disabled=false, label='') =>
  `<button type="button" data-k="ws/${escape(key)}" class="${style}"${disabled?' disabled':''}${label?' aria-label="'+escape(label)+'"':''}>${escape(text)}</button>`;
export const row = contents => '<div class="ws-row">'+contents+'</div>';
export const tile = contents => '<div class="ws-tile">'+contents+'</div>';
export const actions = (...buttons) => '<div class="ws-actions">'+buttons.join('')+'</div>';
export const hint = text => '<small>'+escape(text)+'</small>';
export const tag = (text,style='') => '<span class="ws-tag '+style+'">'+escape(text)+'</span>';
export const clock = sec => [Math.floor(sec / 60),sec%60].map(n => String(n).padStart(2,'0')).join(':');
export const number = (key, n) => key.endsWith('Ms') ? n/1000 : n;
const unit = key => key==='towerDamage'?'点':key==='bedMinute'?'分钟':'秒';
export const value = (key, n) => number(key,n)+' '+unit(key);
