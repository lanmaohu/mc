import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

// Uses the same optional local DOM as guestEntryDOM.test.js, with no network,
// account, clipboard, game or storage access.
const dom = await import(process.env.GUEST_ENTRY_DOM || 'linkedom').catch(error => {
  if (process.env.GUEST_ENTRY_DOM || error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
});
const interaction = (name, run) => test(name, { skip: !dom && 'Set GUEST_ENTRY_DOM to a local linkedom module' }, run);
const bundle = (await build({
  stdin: { contents: "export * from './scripts/worldViews.js'; export * from './scripts/guestPanel.js'; export * from './scripts/guestViews.js';",
    resolveDir: process.cwd() },
  bundle: true, write: false, format: 'iife', globalName: 'views', loader: { '.svg':'text', '.css':'empty' }
})).outputFiles[0].text;

const owner = { worldId:'first', name:'桥边的家', host:true, listed:true };
const joined = { worldId:'second', name:'<img src=x>小树屋', host:false, listed:false };
const user = { nickname:'小禾', guest:true, hasHome:true };
const flags = { worldsEnabled:true, guestEnabled:true, inviteEnabled:true, bindEnabled:true };
const token = 'v5_' + 'a'.repeat(32);
const url = 'https://fixture.invalid/#invite=' + token;

test('V5 registration preserves worlds and does not promise login grants membership', () => {
  const { bindingView, boundView } = runInNewContext(bundle + ';views', {});
  assert.match(bindingView('', true), /注册保留进度/);
  assert.match(bindingView('', true), /不会合并进度或转移编辑权/);
  assert.doesNotMatch(bindingView('', true), /仍需要邀请/);
  assert.match(boundView(true, true), /继续玩/);
  assert.match(bindingView(''), /绑定账号/);
});

async function setup({ identity = user, api = {}, options = {} } = {}) {
  const { window, document } = dom.parseHTML('<!doctype html><html><body><div id="account-screen"></div>' +
    '<div id="survival-header"></div><div class="mp-name-bar"></div></body></html>');
  window.HTMLElement.prototype.focus = function() { document.activeElement = this; };
  window.HTMLElement.prototype.select = function() { this.selected = true; };
  const context = { document, window, URL, crypto, clearInterval, navigator:{}, location:{origin:'https://fixture.invalid'} };
  const views = runInNewContext(bundle + ';views', context);
  const root = document.querySelector('#account-screen');
  const find = selector => root.querySelector(selector);
  const log = [];
  const features = { ...flags, user:identity, ...options };
  let busy = false;
  const state = { ...owner, members:[{ memberId:'member', nickname:'<script>小禾', joinedAt:1000 }],
    invites:[{ inviteId:'pending', createdAt:1100, expiresAt:2000 }] };
  const ui = {
    find,
    display(html) { root.innerHTML = '<div class="wrap">' + html + '<div role="alert"></div></div>'; },
    report(text) { find('[role=alert]').textContent = text; },
    async submit(fn) {
      if (busy) return;
      busy = true;
      try { await fn(); }
      catch (error) { ui.report(error.message); }
      finally { busy = false; }
    },
    confirm(title, description, action, run, cancel) {
      ui.display(views.confirmView(action));
      find('[data-confirm]').onclick = () => ui.submit(run);
      find('[data-back]').onclick = cancel;
    },
    home:() => views.showWorldHome(features, ui),
    async api(key, data) {
      log.push({key, data:JSON.parse(JSON.stringify(data))});
      const handlers = {
        'world-list':() => ({created:[state], joined:[joined]}),
        'world-lobby':() => ({worlds:[owner]}),
        'world-manage':() => state,
        'world-invite':() => ({token, expiresAt:Date.now()+60000}),
        'world-visibility':() => { state.listed = data.listed; },
        'world-revoke':() => { state.invites = []; },
        'world-remove':() => { state.members = []; },
        'world-leave':() => {},
        ...api
      };
      return handlers[key](data);
    }
  };
  for (const key of ['enter','visit','invite','bindAccount']) ui[key] = data => log.push({key, data});
  await ui.home();
  return { ui, views, context, root, find, log, document, features, state,
    calls:key => log.filter(item => item.key === key),
    async click(key) {
      const button = find('[data-' + key + ']');
      assert.ok(button, key + ' missing from ' + root.textContent);
      button.click();
      await new Promise(resolve => setImmediate(resolve));
    }
  };
}

interaction('two groups keep membership distinct from public visits and preserve old-map create capacity', async () => {
  const page = await setup({ identity:{ ...user, hasHome:false } });
  assert.equal(page.root.querySelectorAll('.w-group').length, 2);
  assert.equal(page.find('.w-joined h3').textContent, joined.name);
  assert.equal(page.find('img'), null);
  assert.equal(page.find('.w-joined [data-share]'), null);
  assert.ok(page.find('.w-created [data-start]'));
  page.find('.w-joined [data-enter]').click();
  assert.deepEqual(page.log.at(-1), {key:'enter', data:joined.worldId});
  await page.click('lobby');
  assert.match(page.root.textContent, /只读参观/);
  assert.equal(page.find('[data-enter]'), null);
  await page.click('visit');
  assert.deepEqual(page.log.at(-1), {key:'visit', data:owner.worldId});
  await page.click('back');
  assert.equal(page.document.activeElement, page.find('[data-lobby]'));
});

interaction('fresh visits require explicit actions and only a full local invite may start the join flow', async () => {
  const page = await setup({identity:null});
  assert.equal(page.log.length, 0);
  assert.equal(page.find('.w-heading h1').textContent, '虫子的世界');
  assert.doesNotMatch(page.root.textContent, /小虫子的世界|本机单机/);
  assert.equal(page.find('[data-solo]'), null);
  await page.click('paste');
  const form = page.find('form');
  const input = page.find('input');
  function paste(value) {
    input.value = value;
    form.onsubmit({ preventDefault() {} });
  }
  for (const invalid of [url.replace('fixture', 'other'), url.replace('invite', 'visit'), url + 'x', token]) paste(invalid);
  assert.equal(page.log.length, 0);
  assert.ok(page.find('[role=alert]').textContent);
  paste(url);
  assert.equal(input.value, '');
  assert.deepEqual(page.log, [{ key:'invite', data:token }]);
});

interaction('lost issuance retries the same ID, copy fallback selects the link, next friend gets a new issuance', async () => {
  let lost = true;
  const page = await setup({api:{'world-invite':() => {
    if (lost) { lost = false; throw Error('没有收到回复'); }
    return {token, expiresAt:Date.now()+60000};
  }}});
  await page.click('share');
  assert.match(page.root.textContent, /谁先进入就绑定谁，请私发/);
  assert.equal(page.calls('world-invite').length, 0);
  await page.click('copy');
  assert.match(page.root.textContent, /没有收到回复/);
  await page.click('copy');
  const [first, second] = page.calls('world-invite');
  assert.deepEqual(first.data, second.data);
  assert.ok(page.find('textarea').selected);
  assert.equal(page.find('textarea').value, url);
  const copied = [];
  page.context.navigator.clipboard = { writeText: async link => copied.push(link) };
  await page.click('copy');
  assert.deepEqual(copied, [url]);
  assert.equal(page.calls('world-invite').length, 2);
  assert.equal(page.find('textarea'), null);
  await page.click('next');
  assert.equal(page.calls('world-invite').length, 2);
  await page.click('copy');
  assert.notEqual(page.calls('world-invite').at(-1).data.requestId, first.data.requestId);
  await page.click('manage');
  assert.ok(!page.root.innerHTML.includes(token));
  assert.equal(page.find('script'), null);
  await page.click('back');
  assert.equal(page.document.activeElement, page.find('[data-share]'));
});

interaction('management confirms explicit visibility, revoke, remove and leave targets independently', async () => {
  const page = await setup();
  await page.click('manage');
  await page.click('visibility');
  await page.click('back');
  assert.equal(page.calls('world-visibility').length, 0);
  assert.equal(page.document.activeElement, page.find('[data-visibility]'));
  for (const [key, data] of [['visibility',{listed:false}],['revoke',{inviteId:'pending'}],['remove',{memberId:'member'}]]) {
    await page.click(key);
    await page.click('confirm');
    assert.deepEqual(page.calls('world-' + key).at(-1).data, {worldId:owner.worldId, ...data});
  }
  assert.match(page.root.textContent, /重新展示/);
  await page.click('back');
  assert.match(page.root.textContent, /已关闭大厅参观/);
  await page.click('member');
  await page.click('leave-world');
  await page.click('confirm');
  assert.deepEqual(page.calls('world-leave')[0].data, {worldId:joined.worldId});
});

interaction('editor can register without an online host, no private seat count for the old world', async () => {
  const page = await setup();
  const game = { host:false, guest:true, worldName:joined.name, worldId:joined.worldId, privateWorld:false,
    savedAt:Date.now(), party:{online:false} };
  const panel = page.views.attachPrivatePanel(game, page.document.querySelector('.mp-name-bar'), page.features, page.ui);
  page.root.hidden = true;
  game.partyStatus({online:false});
  panel.resume();
  const hud = page.document.querySelector('#guest-hud');
  assert.match(hud.textContent, /可编辑/);
  assert.match(hud.textContent, /游客·已保存/);
  assert.ok(hud.querySelector('[data-count]').hidden);
  assert.equal(hud.querySelector('[data-share]'), null);
  assert.equal(page.find('[data-clock]'), null);
  hud.querySelector('[data-bind]').click();
  assert.equal(page.log.at(-1).data, game);
  game.guest = false;
  panel.render();
  assert.equal(hud.querySelector('[data-bind]'), null);
});

interaction('disabled invites still allow owner visibility controls, back ignores a stale management reply', async () => {
  let resume;
  const page = await setup({options:{inviteEnabled:false}, api:{
    'world-manage': () => new Promise(resolve => { resume = resolve; })
  }});
  assert.equal(page.find('[data-share]'), null);
  assert.equal(page.find('[data-paste]'), null);
  await page.click('manage');
  assert.equal(page.find('[data-share]'), null);
  await page.click('back');
  resume(page.state);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(page.find('[data-lists]'));
  await page.click('manage');
  resume(page.state);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(page.find('[data-visibility]'));
  assert.ok(page.find('[data-revoke]'));
});

interaction('owner HUD reuses the management and invitation controls, guest registration remains available', async () => {
  const page = await setup();
  const game = { host:true, guest:true, worldName:owner.name, worldId:owner.worldId, privateWorld:true,
    savedAt:Date.now(), party:{online:true,count:2,capacity:8} };
  page.views.attachPrivatePanel(game, page.document.querySelector('.mp-name-bar'), page.features, page.ui);
  const hud = page.document.querySelector('#guest-hud');
  assert.equal(hud.querySelector('[data-count]').textContent, '2/8 人');
  assert.ok(hud.querySelector('[data-bind]'));
  hud.querySelector('[data-share]').click();
  assert.ok(page.find('[data-copy]'));
  assert.equal(page.calls('world-invite').length, 0);
  await page.click('manage');
  assert.deepEqual(page.calls('world-manage')[0].data, {worldId:owner.worldId});
  assert.ok(page.find('[data-visibility]'));
});
