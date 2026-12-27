import test from 'node:test';
import assert from 'node:assert/strict';
import { BASES } from '../scripts/sky/board.js';
import { createGame } from '../scripts/server/arcadeGame.js';
import { orderReceipt, marketClick, marketSheet } from '../scripts/arcade/market.js';
import { battleStatus, reportReason } from '../scripts/arcade/battleStrip.js';
import { controls, btn, playSheet, lobbySheet } from '../scripts/arcade/panels.js';

function game() {
  const m = createGame({ id: 'strip', mode: 'bed', size: 1, variant: 'classic' },
    [{ id: 'us', team: 'red' }, { id: 'them', team: 'blue' }]);
  Object.assign(m, { me: m.players[0], stage: 'play', time: 5000, countdown: 0 });
  Object.assign(m.me, BASES.red.shop);
  return m;
}

test('shop warnings follow the current bed and latest real hit, including respawn', () => {
  const m = game();
  m.me.hp = 67.8;
  m.me.feedback = [{ kind: 'hurt', at: 4000, yaw: Math.PI / 2, value: 32 }];
  m.threat = true;
  const state = battleStatus(m, 0);
  assert.match(state.hp, /68.*对局继续中/);
  assert.match(state.status, /拆床.*左侧.*32/);
  m.time += 8000;
  assert.match(battleStatus(m, 0).status, /拆床/);
  assert.doesNotMatch(battleStatus(m, 0).status, /左侧/);
  m.threat = false;
  assert.equal(battleStatus(m, 0).danger, false);
  m.threat = true;
  m.me.hp = 0;
  m.me.respawnAt = m.time + 3000;
  assert.match(controls({ m }).alert, /拆床.*复活/);
  m.teams.red.bed = false;
  assert.match(controls({ m }).alert, /床已被摧毁.*复活/);
  assert.doesNotMatch(battleStatus(m, 0).status, /拆床/);
});

test('market shows missing ore and distance, and preserves a failed group count after closing', () => {
  const m = game(), orders = [];
  const a = { m, yaw: 0, setPage() {}, paint() {},
    action(action, args) { this.pending = { action, ...args }; orders.push(this.pending); } };
  const click = key => marketClick(a, key);
  m.me.z += 5;
  click('buy/cloud');
  click('market/count/2');
  assert.match(marketSheet(a, btn).body, /前方.*靠近 2 格.*还差 8 铁/);
  m.me.z -= 2;
  m.me.bag.iron = 20;
  assert.doesNotMatch(marketSheet(a, btn).body, /靠近/);
  for (let i = 0; i < 10; i++) click('market/pay');
  assert.deepEqual(orders, [{ action: 'buy', item: 'cloud', n: 2 }]);
  click('shop');
  assert.match(marketSheet(a, btn).foot, /disabled.*等候回执/);
  orderReceipt(a, false);
  a.pending = null;
  click('shop');
  assert.match(marketSheet(a, btn).foot, /支付 8 铁/);
  click('market/pay');
  orderReceipt(a, true);
  a.pending = null;
  click('market/pay');
  assert.equal(orders.length, 2);
  assert.equal(a.market.panel, 'list');
});

test('practice stays primary only when no friends are available', () => {
  const a = { lobby: { id: 'us', players: [] }, mpClient: { accountGame: {} }, available: true };
  assert.match(lobbySheet(a).body, /data-k="train" class="gold".*邀请好友/);
  a.lobby.players.push({ id: 'other' });
  assert.match(lobbySheet(a).body, /data-k="mode\/bed" class="gold".*人机练习/);
});

test('legacy perspective correction is exact in history and practice results, without changing other reasons', () => {
  const m = game();
  m.report = { mode: 'bed', label: '战败', reason: '对方全员出局', ms: 5000 };
  m.result = { winner: 'blue' };
  Object.assign(m, { practice: 'duo', difficulty: 'hard', size: 2, wait: 14001 });
  const sheet = playSheet({ m });
  assert.match(sheet.title, /战败 · 我方全员出局/);
  assert.match(sheet.body, /困难.*2V2.*15 秒.*好友重新同意/);
  assert.match(sheet.foot, /retryPractice/);
  const history = { recent: [m.report], boards: {} };
  assert.match(lobbySheet({ lobby: {}, page: 'stats', history }).body, /战败 · 我方全员出局/);
  assert.equal(reportReason({ ...m.report, label: '获胜' }), '对方全员出局');
  for (const reason of ['对方全员离场', '时间到，双方平局', '本局已中止', '对方全员出局，旧版说明']) {
    assert.equal(reportReason({ ...m.report, reason }), reason);
  }
  m.wait = 0;
  assert.match(playSheet({ m }).foot, /retryPractice[^>]*disabled/);
  m.result.abort = true;
  assert.doesNotMatch(playSheet({ m }).foot, /retryPractice/);
  m.practice = ''; m.result.abort = false; m.rematch = true; m.votes = [];
  assert.match(playSheet({ m }).foot, /换边再战/);
});
