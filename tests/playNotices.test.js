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

function toastHud(t) {
  const toast={classList:new Set()};
  toast.classList.remove=toast.classList.delete;
  const before=globalThis.document;
  globalThis.document={getElementById:id=>id==='hud-toast'?toast:null};
  t.after(()=>{globalThis.document=before;});
  t.mock.timers.enable({apis:['setTimeout']});
  return {hud:new SurvivalHUD(),toast};
}

test('discoveries survive pickups and warnings without replacing a material hint or assist',t=>{
  const {hud,toast}=toastHud(t);
  hud.queueMaterialHint('铁矿');
  hud.queueDiscovery('神龟');
  hud.queueDiscovery('神龟');
  hud.queueAssistAward(3);
  assert.equal(toast.textContent,'铁矿');
  t.mock.timers.tick(4000);
  assert.equal(toast.textContent,'助攻 +3 积分');
  t.mock.timers.tick(1800);
  assert.equal(toast.textContent,'神龟');
  hud.showPickupToast('铁',1,2);
  assert.equal(toast.textContent,'神龟');
  hud.showToast('保存失败',2500);
  hud.queueDiscovery('花海');
  assert.equal(toast.textContent,'保存失败');
  t.mock.timers.tick(2500);
  assert.equal(toast.textContent,'神龟');
  t.mock.timers.tick(3000);
  assert.equal(toast.textContent,'花海');
  t.mock.timers.tick(3000);
  assert.ok(!toast.classList.has('visible'));
});

test('changing worlds clears current and queued discoveries without clearing urgent feedback',t=>{
  const {hud,toast}=toastHud(t);
  hud.queueDiscovery('旧存档');
  hud.queueDiscovery('旧存档二');
  hud.clearDiscoveries();
  assert.ok(!toast.classList.has('visible'));
  hud.showToast('连接中',1000);
  hud.queueDiscovery('过期');
  hud.clearDiscoveries();
  assert.equal(toast.textContent,'连接中');
  hud.queueDiscovery('新存档');
  t.mock.timers.tick(1000);
  assert.equal(toast.textContent,'新存档');
});

test('a long warning caps the discovery queue even after interrupting a full batch',t=>{
  const {hud,toast}=toastHud(t);
  for(const id of ['A','B','C','D']) hud.queueDiscovery(id);
  hud.showToast('连接中',1000);
  hud.queueDiscovery('E');
  t.mock.timers.tick(1000);
  for(const id of ['B','C','D','E']) {
    assert.equal(toast.textContent,id);
    t.mock.timers.tick(3000);
  }
  assert.ok(!toast.classList.has('visible'));
});
