import assert from 'node:assert/strict';
import test from 'node:test';
import { SurvivalHUD } from '../scripts/hud.js';

test('a castle banner arriving during dusk waits for the readable warning', (t) => {
  const elements = {
    'event-banner': { className: '' },
    'event-banner-title': { textContent: '' },
    'event-banner-sub': { textContent: '' }
  };
  const before = globalThis.document;
  globalThis.document = { getElementById: (id) => elements[id] };
  t.after(() => { globalThis.document = before; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hud = new SurvivalHUD();

  hud.showDuskWarning('第 2 天黄昏降临', '躲到实心掩体后');
  hud.showBanner('城堡守卫苏醒了', '', 'warn', 3600);
  t.mock.timers.tick(3999);
  assert.equal(elements['event-banner-title'].textContent, '第 2 天黄昏降临');

  t.mock.timers.tick(1);
  assert.equal(elements['event-banner-title'].textContent, '城堡守卫苏醒了');
  assert.match(elements['event-banner'].className, /visible/);
});
