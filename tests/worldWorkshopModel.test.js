import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createWorkshopModel } from '../scripts/server/workshopModel.js';
import { DEFAULT_RULES } from '../scripts/sky/workshopRules.js';
import { fixture, until } from './authenticatedRoom.js';

const config = {enabled:true, provider:'deepseek', model:'deepseek-flash', apiKey:'fake-test-only', dailyLimit:200};
const text = '每 10 秒加速 20% 持续 4 秒；入夜时夜视 20 秒。';
const speed = {when:'every', interval:10, half:false, effect:'speed', percent:20, duration:4};
const night = {when:'night', interval:0, half:false, effect:'vision', percent:0, duration:20};
const jump = {when:'hurt', interval:0, half:true, effect:'jump', percent:25, duration:6};
const sample = [speed, night];
const input = {owner:'secret-owner', requestId:'test-world-01', text, cards:[]};
const content = (cards=sample, issues=[]) => JSON.stringify({cards, issues});
const mockReply = (value=content(), finish_reason='stop', extra={}) =>
  Response.json({choices:[{finish_reason, message:{content:value, ...extra}}]});

function memory(t, fetch, options={}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return {db,...createWorkshopModel(db, {...config, fetch, ...options})};
}

test('MW-02 private prompt, append-only sample, cached replies and quota shared with both arcade formats', async t => {
  const calls = [];
  const {db, suggest, suggestWorld} = memory(t, async (url, init) => {
    calls.push({url,init});
    if (calls.length===1) return mockReply();
    if (calls.length===2) return mockReply('{"changes":[["bedMinute",5]],"issues":[]}');
    if (calls.length===3) return mockReply('{"changes":[["bedMinute",5]],"edits":[],"issues":[]}');
    return mockReply(content([jump]));
  }, {dailyLimit:4});
  const a = await suggestWorld({...input, name:'secret-name', chat:'secret-chat', profile:'secret-profile', rules:DEFAULT_RULES});
  assert.deepEqual(a, {enabled:true, remaining:3, cards:sample, issues:[]});
  a.cards[0].duration = 3;
  assert.deepEqual((await suggestWorld(input)).cards, sample);
  assert.match((await suggestWorld({...input, cards:[jump]})).error, /变更/);
  assert.match((await suggest({...input, rules:DEFAULT_RULES})).error, /变更/);
  assert.equal(calls.length, 1);
  const {url,init} = calls[0], body = JSON.parse(init.body);
  assert.equal(url, 'https://api.deepseek.com/chat/completions');
  assert.equal(init.redirect, 'error');
  assert.deepEqual(body.messages.map(m=>m.role), ['system','user']);
  assert.match(body.messages[0].content, /主世界/);
  assert.deepEqual(JSON.parse(body.messages[1].content), {text,cards:[]});
  assert.doesNotMatch(init.body, /secret-|fake-test-only|test-world|bedMinute/);
  const sky = {...input, rules:DEFAULT_RULES};
  assert.equal((await suggest({...sky, requestId:'v1', cards:undefined})).remaining, 2);
  assert.equal((await suggest({...sky, requestId:'v2'})).remaining, 1);
  const next = {...input, requestId:'followup', text:'受伤时半血跳高 25% 持续 6 秒', cards:sample};
  assert.deepEqual((await suggestWorld(next)).cards, [jump]);
  assert.deepEqual(JSON.parse(JSON.parse(calls[3].init.body).messages[1].content), {text:next.text,cards:sample});
  assert.match((await suggestWorld({...input, requestId:'extra'})).error, /用完/);
  const receipts = db.prepare('SELECT * FROM workshop_generations').all();
  assert.equal(receipts.length, 4);
  assert.doesNotMatch(JSON.stringify(receipts), /fake-test-only|夜视|半血|speed|jump|test-world|followup/);
});

test('MW-02/03 no charge for invalid text, full drafts, unknown fields, disabled AI or cancelled requests', async t => {
  let calls=0;
  const fetch = async () => { calls++; return mockReply(); };
  const {suggestWorld} = memory(t,fetch);
  for (const bad of [
    {text:'\u200b'}, {text:'字'.repeat(201)}, {requestId:'a b'}, {signal:AbortSignal.abort()},
    {cards:undefined}, {cards:[speed,speed]}, {cards:[{...jump,owner:'hidden'}]}, {cards:[{...speed,duration:10}]},
    {cards:[1,2,3,4,5].map(duration => ({...night,duration}))}
  ]) {
    const result = await suggestWorld({...input,...bad});
    assert.ok(result.error);
    assert.equal(result.remaining, 10);
  }
  const off = await memory(t,fetch,{enabled:false}).suggestWorld(input);
  assert.equal(off.enabled, false);
  assert.match(off.error,/未开放/);
  assert.equal(calls,0);
});

test('MW-02/03 refuse malformed or truncated model output without exposing arbitrary text or code', async t => {
  const bad = [
    mockReply('not JSON'), mockReply('{"cards":[]}'), mockReply('{"changes":[],"edits":[],"issues":[]}'),
    mockReply(content().replace('"half":','"h\\u0061lf":true,"half":')),
    mockReply(content().replace('"duration":4','"duration":4.00000000000000000001')),
    mockReply(content([speed,{...night,script:'hidden-text'}])),
    mockReply(content([speed,{...night,effect:'give'}])),
    mockReply(content([speed,{...jump,percent:22}])),
    mockReply(content([night,night])), mockReply(content([night], ['hidden-text'])),
    mockReply(content([],['__proto__'])), mockReply(content(),'length'),
    mockReply(content(),'stop',{tool_calls:[{}]}), mockReply(content(),'stop',{function_call:{}}),
    mockReply(content(),'stop',{refusal:'hidden-text'}),
    Response.json({choices:[1,2].map(() => ({finish_reason:'stop',message:{content:content()}}))}),
    new Response('x'.repeat(33000))
  ];
  const {suggestWorld} = memory(t, async () => bad.shift());
  while (bad.length) {
    const result = await suggestWorld({...input, owner:bad.length});
    assert.equal(result.remaining, 9);
    assert.ok(result.error);
    assert.equal(result.cards, undefined);
    assert.doesNotMatch(JSON.stringify(result),/fake-test-only|hidden-text|__proto__/);
  }
});

test('MW-02 provider errors explain failure without relaying the upstream response', async t => {
  const errors = [[401,/授权失败/],[403,/授权失败/],[429,/频繁/],[503,/暂时不可用/]];
  for (const [status,reason] of errors) {
    const {suggestWorld} = memory(t, async () => new Response('hidden-text',{status}));
    const result = await suggestWorld(input);
    assert.match(result.error, reason);
    assert.doesNotMatch(JSON.stringify(result), /hidden-text|fake-test-only/);
    assert.equal(result.remaining,9);
  }
});

test('MW-02/03 known issue codes, different cards with the same effect, duplicate or oversized merged drafts', async t => {
  const second = {...speed, percent:25};
  const replies = [content([],['unsupported']), content([second]), content([speed]), content()];
  const {suggestWorld} = memory(t, async () => mockReply(replies.shift()));
  const ask = cards => suggestWorld({...input, requestId:'req-'+replies.length, cards});
  const unsupported = await ask([]);
  assert.deepEqual(unsupported.cards, []);
  assert.match(unsupported.issues[0], /自己/);
  assert.deepEqual((await ask([speed])).cards, [second]);
  const duplicate = await ask([speed]);
  assert.deepEqual(duplicate.cards, []);
  assert.match(duplicate.issues[0],/相同/);
  const overflow = await ask([1,2,3,4].map(duration => ({...jump,duration})));
  assert.deepEqual(overflow.cards, []);
  assert.match(overflow.issues[0],/5/);
});

test('MW-02 timeout aborts generation and late responses cannot replace the cached failure', async t => {
  let late, signal;
  const {suggestWorld} = memory(t, (_url, options) => {
    signal = options.signal;
    return new Promise(resolve => { late = resolve; });
  }, {timeoutMs:15});
  const result = await suggestWorld(input);
  assert.match(result.error,/超时/);
  assert.ok(signal.aborted);
  late(mockReply());
  assert.deepEqual(await suggestWorld(input), result);
});

// Exercise the production account and WebSocket path. Only the local game
// fixture can use the network, model requests always go to the in-memory fake.
function offlineProvider(t, fake) {
  const settings = {
    WORKSHOP_PROVIDER:config.provider, WORKSHOP_MODEL:config.model, WORKSHOP_API_KEY:config.apiKey,
    WORKSHOP_AI_ENABLED:'1', WORKSHOP_AI_DAILY_LIMIT:'200', MC_ARCADE:'off', WORKSHOP_OPEN:'0'
  };
  for (const [key,value] of Object.entries(settings)) {
    const old = process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key]=old; });
    process.env[key] = value;
  }
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) =>
    new URL(url).hostname === '127.0.0.1' ? realFetch(url,init) : fake(init));
}
const type = 'world_workshop';
async function ask(peer, requestId, args={}) {
  peer.send({ type, requestId, action:'status', ...args });
  return until(() => peer.messages.find(m => m.type===type && m.requestId===requestId), requestId);
}

test('MW-02/06 logged-in world works without arcade; no cross-account generation, broadcast or stale delivery', async t => {
  const calls = [];
  let late;
  offlineProvider(t, init => {
    calls.push(init);
    if (calls.length===1) return mockReply();
    return new Promise(resolve => { late = resolve; });
  });
  const {login} = await fixture(t);
  const first = await login('world_owner'), second = await login('world_guest');
  const caps = {arcadeV1:false, arcadeV2:false, arcadeP4:false};
  const a = await first.connect(await first.enter(), caps);
  assert.equal(a.init.arcadeV1, false);
  assert.deepEqual(await ask(a,'first'), {type,action:'status',requestId:'first',enabled:true,remaining:10});
  const b = await second.connect(await second.enter(), caps);
  const request = {action:'suggest', text, cards:[], owner:b.game.owner, account:2, chat:'hidden-chat'};
  const result = await ask(a,'private',request);
  assert.deepEqual(result,{type,action:'suggest',requestId:'private',enabled:true,remaining:9,cards:sample,issues:[]});
  assert.equal((await ask(b,'second')).remaining,10);
  assert.ok(!b.messages.some(m => m.type===type && m.requestId==='private'));
  assert.equal(calls.length,1);
  assert.deepEqual(JSON.parse(JSON.parse(calls[0].body).messages[1].content), {text,cards:[]});
  a.send({type, requestId:'pending', ...request});
  await until(() => late, 'model dispatched');
  assert.match((await ask(a,'busy',request)).error,/稍候/);
  a.socket.close();
  await until(() => calls[1].signal.aborted, 'cancellation on disconnect');
  late(mockReply());
  const reconnect = await first.connect(a.game, caps);
  assert.equal((await ask(reconnect,'resume')).remaining,8);
  assert.ok(!reconnect.messages.some(m => m.type===type && m.requestId==='pending'));
  assert.equal(calls.length,2);
});

test('MW-02 live world and arcade requests share the same SQLite budget', async t => {
  let calls = 0;
  offlineProvider(t, () => ++calls === 1 ? mockReply() : mockReply('{"changes":[["bedMinute",5]],"issues":[]}'));
  process.env.MC_ARCADE = 'on';
  const {login} = await fixture(t);
  const account = await login('shared_credits');
  const a = await account.connect(await account.enter(), {workshopV1:true});
  assert.equal((await ask(a,'world-first',{action:'suggest', text, cards:[]})).remaining, 9);
  a.arcade('workshop', {action:'suggest', requestId:'sky-second', text:'5 分钟后消床', rules:DEFAULT_RULES});
  const sky = await a.wait('workshop');
  assert.deepEqual(sky.patch,{bedMinute:5});
  assert.equal(sky.remaining, 8);
  assert.equal((await ask(a,'world-after-sky')).remaining, 8);
  assert.equal(calls,2);
});
