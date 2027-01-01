import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

// Optional DOM runner for worktrees with a local linkedom. No test starts a
// server or loads main.js, storage, user profiles or remote assets.
const dom = await import(process.env.GUEST_ENTRY_DOM || 'linkedom').catch(error => {
  if (process.env.GUEST_ENTRY_DOM || error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
});
const interaction = (name, fn) => test(name, { skip: !dom && 'Set GUEST_ENTRY_DOM to a local linkedom module' }, fn);
const bundle = dom && (await build({
  entryPoints: ['scripts/accountEntry.js'], bundle: true, write: false, format: 'iife',
  loader: { '.svg':'text', '.css':'empty' },
  plugins: [{ name: 'stub-game', setup(builder) {
    builder.onLoad({ filter:/\/main\.js$/ }, () => ({ contents:'globalThis.onGameLoad()' }));
  } }]
})).outputFiles[0].text;

const settle = () => new Promise(resolve => setImmediate(resolve));
const player = { nickname:'小禾', role:'steve', guest:true, hasHome:true, hasOriginal:false, privateWorld:true, host:true };
const party = { count:1, capacity:8, online:true, inviting:false, until:null, expiresAt:null };

async function setup({ hash = '', user = null, handlers = {}, flags = {} } = {}) {
  const { window, document } = dom.parseHTML('<!doctype html><html><body><div id="account-screen"><div class="wrap"></div></div>' +
    '<div id="survival-header"></div><div id="overlay"><div class="mp-name-bar"></div></div></body></html>');
  const query = selector => document.querySelector(selector);
  Object.defineProperty(window.HTMLElement.prototype, 'elements', { configurable:true, get() {
    return Object.fromEntries([...this.querySelectorAll('input')].map(el => [el.name, el]));
  } });
  window.HTMLElement.prototype.requestSubmit = function () {
    this.dispatchEvent(new window.Event('submit', { cancelable:true }));
  };
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.HTMLElement.prototype.getClientRects = function () { return [1]; };
  window.HTMLElement.prototype.select = function () { this.selected = true; };
  window.HTMLElement.prototype.focus = function () { this.ownerDocument.activeElement = this; };
  const log = [], saved = [], session = new Map(), browserEvents = new window.EventTarget();
  let csrf = 0;
  const location = { hash, origin:'https://world.invalid', pathname:'/', protocol:'https:', search:'',
    reload() { this.reloaded = true; } };
  const history = { state:null, replaceState(data, _, url) {
    this.state = data;
    if (url) location.hash = '';
  } };
  const context = {
    document, location, history, DOMParser:window.DOMParser, AbortSignal, crypto,
    queueMicrotask, setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener: browserEvents.addEventListener.bind(browserEvents),
    navigator: { locks:{ request: (_, task) => task() } },
    sessionStorage: { setItem:(k,v) => session.set(k,v), getItem:k => session.get(k), removeItem:k => session.delete(k) },
    localStorage: { setItem() {}, removeItem() {} },
    FormData: class extends Map {
      constructor(form) { super(Object.entries(form.elements).map(([key, input]) => [key,input.value])); }
    },
    async fetch(path, options) {
      const method = path.split('/').at(-1);
      const body = options.body && JSON.parse(options.body);
      log.push({ method, body, csrf:options.headers?.['X-MC-CSRF'] });
      const fixture = {
        state: () => ({ csrf: 'csrf' + ++csrf, user, guestEnabled:true, bindEnabled:true, inviteEnabled:true, ...flags }),
        'guest-start': () => { user = { ...player, hasHome:false }; return {ok:true}; },
        'invite-preview': () => ({ ...party, status:'ok', nickname:'<img onerror=bad>' }),
        enter: () => ({ ...player, party:{ ...party }, ticket:'fixture-ticket', owner:'fixture-owner', room:'fixture-room' }),
        bind: () => { user = { ...user, guest:false }; return {ok:true}; },
        ...handlers
      };
      if (!fixture[method]) throw Error('Unexpected endpoint: ' + method);
      const result = await fixture[method](body, value => { user = value; });
      return { ok: !result.error, status: result.statusCode || 200,
        headers: { get: () => 'application/json' }, json: async () => result };
    },
    onGameLoad() {
      const game = context.mcGame;
      context.__GAME__ = {
        player: { controls: { isLocked:false }, isActive:true, interactionModalOpen:false,
          setInteractionModalOpen(value) { this.interactionModalOpen = value; },
          refreshSkinAndWeapons() {}, startPlaying() {} },
        touchControls: { cancelInput() { this.cancelled = true; } }
      };
      game.save = flags => { saved.push(JSON.parse(JSON.stringify(flags))); return true; };
      game.flushPrivate = async () => true;
      if (!game.offline) { game.ready(); game.showWorld(); }
    }
  };
  context.window = context;
  document.cookie = '';
  runInNewContext(bundle, context);
  await settle();
  return {
    context, query, log, session, saved, document, location, history, window,
    pasteInvitation() {
      location.hash = '#join=another';
      browserEvents.dispatchEvent(new window.Event('hashchange'));
    },
    methods: () => log.map(x => x.method),
    async click(selector) {
      const el = query(selector);
      assert.ok(el, 'missing ' + selector + ' on ' + query('#account-screen').textContent);
      el.click();
      await settle();
    },
    async form(values) {
      const form = query('form');
      for (const [key, value] of Object.entries(values)) form.elements[key].value = value;
      form.requestSubmit();
      await settle();
    },
    key(key, extra) {
      const event = Object.assign(new window.Event('keydown', { cancelable:true }), { key, ...extra });
      browserEvents.dispatchEvent(event);
    }
  };
}

interaction('ordinary start is read-only until one click, then uses refreshed csrf and only a home target', async () => {
  const page = await setup();
  assert.deepEqual(page.methods(), ['state']);
  assert.equal(page.query('.g-hero svg').getAttribute('viewBox'), '0 0 320 185');
  page.query('[data-start]').click();
  page.query('[data-start]').click();
  await settle();
  assert.deepEqual(page.methods(), ['state','state','guest-start','state','enter']);
  assert.equal(page.log.at(-1).csrf, 'csrf3');
  assert.deepEqual(page.log.at(-1).body, {target:'home'});
  assert.equal(page.query('#account-screen').hidden, true);
  assert.ok(page.query('#guest-hud [data-share]'));
  assert.equal(page.session.size, 0);
});

interaction('invite opens and cancels with only state and preview, displaying nickname literally', async () => {
  const page = await setup({hash:'#join=demo'});
  assert.deepEqual(page.methods(), ['state','invite-preview']);
  assert.equal(page.location.hash, '');
  assert.deepEqual(page.log[1].body, {token:'demo'});
  assert.match(page.query('h2').textContent, /<img onerror=bad>/);
  assert.equal(page.query('img'), null);
  page.key('Escape');
  assert.ok(page.query('[data-start]'));
  assert.deepEqual(page.methods(), ['state','invite-preview']);
  assert.ok(!page.history.state.mcPreview);
});

interaction('full, offline and invalid invitations never join, retry only previews', async () => {
  for (const status of ['full','offline','invalid']) {
    const page = await setup({ hash:'#join=demo', handlers:{ 'invite-preview': () => ({status, count:8, capacity:8}) } });
    assert.equal(page.query('[data-join]'), null);
    if (status !== 'invalid') await page.click('[data-retry]');
    assert.deepEqual(page.methods(), status === 'invalid' ? ['state','invite-preview'] : ['state','invite-preview','invite-preview']);
    await page.click('[data-back]');
    assert.ok(page.query('[data-start]'));
  }
});

interaction('the new tab asks before transfer, cancel preserves the original, confirmation keeps the token in memory', async () => {
  const page = await setup({hash:'#join=demo', user:player, handlers:{
    enter: data => !data.confirm ? {conflict:'online', challenge:'approve'} :
      { ...player, host:false, ticket:'t', party:{ ...party, count:2 }, hostNickname:'小虫' }
  }});
  await page.click('[data-join]');
  assert.match(page.query('[data-confirm]').textContent, /保存后去朋友家/);
  await page.click('[data-back]');
  assert.equal(page.log.filter(x => x.method === 'enter').length, 1);
  assert.equal(page.context.mcGame, undefined);
  await page.click('[data-join]');
  await page.click('[data-confirm]');
  assert.deepEqual(page.log.at(-1).body, {target:'friend', token:'demo', confirm:'approve'});
  assert.equal(page.query('[data-share]'), null);
  assert.equal(page.query('[data-bind]'), null);
  assert.equal(page.session.size, 0);
  assert.match(page.query('[data-room]').textContent, /小虫的世界/);
  const game = page.context.mcGame;
  game.partyStatus({ ...party, online:false, until:Date.now()+72000 });
  assert.match(page.query('[data-clock]').textContent, /01:12/);
  assert.equal(page.context.__GAME__.player.interactionModalOpen, true);
  game.partyStatus({ ...party, online:true });
  assert.equal(page.context.__GAME__.player.interactionModalOpen, false);
  await page.click('#guest-hud [data-home]');
  game.flushPrivate = async () => false;
  await page.click('[data-confirm]');
  assert.equal(page.saved.length, 0);
  assert.match(page.query('.error').textContent, /没存好/);
  game.flushPrivate = async () => true;
  await page.click('[data-confirm]');
  assert.deepEqual(page.saved, [{leave:true}]);
  assert.equal(page.session.size, 0);
  game.reload();
  assert.equal(JSON.parse(page.session.get('mc_guest_next')).target,'home');
  assert.ok(!JSON.stringify([...page.session]).includes('demo'));
});

interaction('manual share, copy success, rotate and stop require deliberate actions and preserve input on closing', async () => {
  const next = () => ({ token:'sample', expiresAt:Date.now()+60000 });
  const page = await setup({ user:player, handlers:{ 'invite-copy':next, 'invite-rotate':next, 'invite-stop':() => ({ok:true}) } });
  await page.click('[data-start]');
  const game = page.context.mcGame;
  game.saveStatus({ state:'failed', savedAt:1000 });
  assert.match(page.query('#guest-hud [data-progress]').textContent, /没存好/);
  await page.click('#guest-hud [data-share]');
  assert.equal(page.methods().includes('invite-copy'), false);
  assert.equal(page.context.__GAME__.touchControls.cancelled, true);
  assert.equal(page.context.__GAME__.player.interactionModalOpen, true);
  let mined = false;
  page.document.addEventListener('mousedown', () => { mined = true; });
  page.query('[data-copy]').dispatchEvent(new page.window.Event('mousedown', {bubbles:true}));
  assert.equal(mined, false);
  await page.click('[data-copy]');
  assert.equal(page.query('.g-link').value, 'https://world.invalid/#join=sample');
  assert.ok(page.query('.g-link').hasAttribute('readonly'));
  assert.doesNotMatch(page.query('#account-screen').textContent, /链接已复制/);
  await page.click('[data-copy]');
  assert.ok(page.query('.g-link').selected);
  await page.click('[data-rotate]');
  assert.equal(page.methods().includes('invite-rotate'), false);
  await page.click('[data-confirm]');
  page.context.navigator.clipboard = { writeText: async () => {} };
  await page.click('[data-copy]');
  assert.match(page.query('#account-screen').textContent, /链接已复制，发给朋友吧/);
  await page.click('[data-stop]');
  await page.click('[data-back]');
  assert.equal(page.methods().includes('invite-stop'), false);
  await page.click('[data-stop]');
  await page.click('[data-confirm]');
  assert.equal(page.query('.g-link'), null);
  await page.click('[data-back]');
  assert.equal(page.context.__GAME__.player.interactionModalOpen, false);
  assert.equal(page.saved.length, 0);
});

interaction('IME Enter does not submit, duplicate names keep the form, binding leaves the game in place', async () => {
  let attempts = 0;
  const page = await setup({user:player, handlers:{ bind(body, setUser) {
    if (!attempts++) return {error:'用户名已使用',statusCode:409};
    setUser({...player,guest:false});
    return {ok:true};
  }}});
  await page.click('[data-start]');
  const game = page.context.mcGame;
  await page.click('#guest-hud [data-bind]');
  const input = page.query('[name=username]');
  input.dispatchEvent(Object.assign(new page.window.Event('keydown', {bubbles:true}), {key:'Enter',isComposing:true}));
  assert.equal(attempts, 0);
  await page.click('[data-show]');
  assert.equal(page.query('[name=password]').type, 'text');
  await page.form({ username:'小禾', password:'0010' });
  assert.match(page.query('#username-error').textContent, /换一个/);
  assert.equal(game.guest, true);
  await page.form({ username:'小禾_02', password:'0010' });
  assert.equal(page.context.mcGame, game);
  assert.equal(game.guest, false);
  assert.equal(game.ticket,'fixture-ticket');
  assert.equal(page.query('#guest-hud [data-bind]'), null);
  assert.match(page.query('#account-screen').textContent, /绑定成功/);
  assert.deepEqual(page.log.at(-2).body, { username:'小禾_02', password:'0010', ticket:'fixture-ticket' });
  assert.equal(page.log.at(-1).method, 'state');
});

interaction('old login, role picker and logout retain separate guest progress, denied login never forgets it', async () => {
  let denied = true;
  const original = { ...player, guest:false, hasOriginal:true, privateWorld:false, hasHome:false };
  const page = await setup({user:player, handlers:{
    login(body, setUser) {
      if (denied) return {error:'账号或密码错误',statusCode:401};
      setUser(original);
      return {ok:true};
    },
    logout(data, setUser) { setUser(player); return {ok:true}; }
  }});
  await page.click('[data-login]');
  await page.form({username:'小禾',password:'0012'});
  await page.click('[data-back]');
  assert.match(page.query('[data-start]').textContent, /继续我的世界/);
  denied = false;
  await page.click('[data-login]');
  await page.form({username:'小禾',password:'0012'});
  await page.click('[data-original]');
  assert.equal(page.document.querySelectorAll('[data-role-id]').length,5);
  await page.click('[data-exit]');
  assert.match(page.query('[data-start]').textContent, /继续游客进度/);
  await page.click('[data-forget]');
  await page.click('[data-back]');
  assert.equal(page.methods().includes('forget-guest'),false);
});

interaction('network failure offers explicit retry and independent solo, never starts automatically', async () => {
  const page = await setup({handlers:{state() {throw Error('offline');}}});
  assert.ok(page.query('[data-retry]'));
  assert.equal(page.context.mcGame,undefined);
  await page.click('[data-solo]');
  assert.equal(page.context.mcGame.offline, true);
  assert.deepEqual(page.methods(),['state']);
});

interaction('pasting an invitation into a running game clears the fragment and never exits on cancel', async () => {
  const page = await setup({ user:player });
  await page.click('[data-start]');
  const before = page.methods();
  page.pasteInvitation();
  assert.equal(page.location.hash,'');
  assert.ok(page.query('[data-open]'));
  page.key('Escape');
  assert.deepEqual(page.methods(),before);
  assert.deepEqual(page.saved,[]);
  assert.equal(page.query('#account-screen').hidden,true);
});

interaction('guest with only friend progress can bind from home without a ticket or world creation', async () => {
  const page = await setup({ user:{...player,hasHome:false} });
  assert.equal(page.query('[data-start]').textContent,'创建我的世界');
  await page.click('[data-bind]');
  await page.form({ username:'访客_1', password:'0000' });
  assert.deepEqual(page.methods(), ['state','state','bind','state']);
  assert.deepEqual(page.log[2].body, {username:'访客_1',password:'0000'});
  await page.click('[data-back]');
  assert.equal(page.query('[data-bind]'),null);
  assert.equal(page.query('[data-original]'),null);
});

interaction('private role change uses appearance with the current ticket and preserves guest status', async () => {
  const page = await setup({ user:player, handlers:{ appearance: () => ({role:'wukong',nickname:'小禾'}) } });
  await page.click('[data-start]');
  const game = page.context.mcGame;
  await page.click('.mp-name-bar > .save-btn');
  await page.click('[data-confirm]');
  assert.deepEqual(page.saved,[{select:true}]);
  game.menu(1000);
  await page.click('[data-role-id=wukong]');
  await page.form({});
  assert.equal(page.log.at(-1).method,'appearance');
  assert.deepEqual(page.log.at(-1).body,{role:'wukong', ticket:'fixture-ticket'});
  assert.equal(game.guest,true);
  assert.equal(page.context.__GAME__.player.accountRole,'wukong');
  game.showWorld();
  assert.equal(page.query('#account-screen').hidden,true);
});

interaction('old world requires a role, sends no private target and has no share or bind controls', async () => {
  const original = { ...player, guest:false, privateWorld:false, hasOriginal:true, hasHome:false, host:false };
  const page = await setup({ user:original, handlers:{enter:() => ({...original,ticket:'old'})} });
  await page.click('[data-start]');
  assert.match(page.query('[data-description]').textContent,/原服/);
  await page.click('[data-back]');
  assert.deepEqual(page.methods(),['state']);
  await page.click('[data-original]');
  await page.click('[data-role-id=bajie]');
  await page.form({nickname:'新昵称'});
  assert.deepEqual(page.log.at(-1).body,{nickname:'新昵称',role:'bajie'});
  assert.equal(page.query('[data-share]'),null);
  assert.equal(page.query('[data-bind]'),null);
  assert.match(page.query('.mp-name-bar').textContent,/我的私人世界/);
});

interaction('a stale forget confirmation cannot revoke the guest after another tab logs in', async () => {
  let reads = 0;
  const page = await setup({ handlers:{state:() => ({
    csrf:'fresh', guestEnabled:true, user:++reads === 1 ? player : {...player,guest:false,hasOriginal:true}
  })}});
  await page.click('[data-forget]');
  await page.click('[data-confirm]');
  assert.deepEqual(page.methods(),['state','state']);
  assert.match(page.query('.error').textContent,/状态已改变/);
  assert.ok(page.query('[data-original]'));
});

interaction('stopped invitation guides home, offline status interrupts input, and failed exit can be cancelled', async () => {
  const page = await setup({ hash:'#join=demo', user:player, handlers:{
    enter:() => ({...player,host:false,hasHome:false,ticket:'f',party,hostNickname:'小伙伴'})
  }});
  await page.click('[data-join]');
  const game = page.context.mcGame;
  game.saveStatus({state:'offline'});
  assert.equal(game.paused,true);
  assert.equal(page.context.__GAME__.player.interactionModalOpen,true);
  game.ready();
  await page.click('#guest-hud [data-home]');
  assert.match(page.query('[data-description]').textContent,/第一次回家/);
  await page.click('[data-confirm]');
  game.saveStatus({state:'failed'});
  assert.equal(page.session.size,0);
  assert.match(page.query('h2').textContent,/没存好/);
  await page.click('[data-back]');
  game.kicked('<b>邀请结束</b>');
  assert.equal(page.query('[data-reason]').textContent,'<b>邀请结束</b>');
  assert.equal(page.query('[data-reason] b'),null);
  await page.click('#account-screen [data-home]');
  assert.equal(page.location.reloaded,true);
  assert.equal(JSON.parse(page.session.get('mc_guest_next')).target,'home');
});

interaction('native key focus, touch and context menu stay inside the panel without suppressing text selection', async () => {
  const page = await setup({ user:player, handlers:{
    'invite-copy': () => ({token:'demo',expiresAt:Date.now()+60000})
  }});
  page.key('Tab');
  assert.equal(page.document.activeElement,page.query('[data-start]'));
  await page.click('[data-start]');
  page.key('i',{code:'KeyI',altKey:true});
  await page.click('[data-copy]');
  const link = page.query('.g-link');
  for (const type of ['touchstart','touchend','contextmenu']) {
    let reachedDocument = false;
    page.document.addEventListener(type, () => { reachedDocument = true; });
    const event = new page.window.Event(type,{bubbles:true,cancelable:true});
    link.dispatchEvent(event);
    assert.equal(reachedDocument,false);
    assert.equal(event.defaultPrevented,false);
  }
  page.key('Escape',{ isComposing:true });
  assert.ok(page.query('.g-link'));
  page.key('Escape');
  assert.equal(page.query('.g-link'),null);
});
