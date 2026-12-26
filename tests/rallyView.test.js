import assert from 'node:assert/strict';
import test from 'node:test';
import { publicRoster, reportView, targetGuide } from '../scripts/rallyView.js';

test('public roster exposes only names and supported intentions and protects hidden identities', () => {
  const longName = `守城人-${'长名字'.repeat(80)}`;
  const rows = [
    { name: longName, role: 'melee', hidden: false, id: 'account-secret', x: 10, y: 20, z: 30 },
    { name: '远程队友', role: 'ranged', hidden: false, token: 'secret' },
    { name: '补给队友', role: 'supply', hidden: false },
    { name: '未选意向', role: '', hidden: false },
    { name: '隐身玩家真名', role: 'melee', hidden: true, id: 'hidden-account', x: 4, z: 9 },
    { name: '断线玩家真名', role: 'ranged', hidden: true, reason: 'disconnected', x: 1, z: 2 },
    { name: '异常意向', role: 'admin', hidden: false }
  ];
  const snapshot = structuredClone(rows);

  assert.deepEqual(publicRoster(rows), [
    { name: longName, role: 'melee' },
    { name: '远程队友', role: 'ranged' },
    { name: '补给队友', role: 'supply' },
    { name: '未选意向', role: '' },
    { name: '匿名队友', role: '' },
    { name: '匿名队友', role: '' },
    { name: '异常意向', role: '' }
  ]);
  assert.deepEqual(rows, snapshot);
  assert.equal(JSON.stringify(publicRoster(rows)).includes('secret'), false);
  assert.equal(JSON.stringify(publicRoster(rows)).includes('隐身玩家真名'), false);
  assert.equal(JSON.stringify(publicRoster(rows)).includes('断线玩家真名'), false);
  assert.deepEqual(publicRoster(null), []);
});

test('target guide follows the existing compass orientation and reports every direction', () => {
  const position = { x: 0, y: 10, z: 0 };
  const directions = [
    [{ x: 0, y: 10, z: -10 }, '北'],
    [{ x: 10, y: 10, z: -10 }, '东北'],
    [{ x: 10, y: 10, z: 0 }, '东'],
    [{ x: 10, y: 10, z: 10 }, '东南'],
    [{ x: 0, y: 10, z: 10 }, '南'],
    [{ x: -10, y: 10, z: 10 }, '西南'],
    [{ x: -10, y: 10, z: 0 }, '西'],
    [{ x: -10, y: 10, z: -10 }, '西北']
  ];

  for (const [target, direction] of directions) {
    const guide = targetGuide(position, 0, target);
    assert.equal(guide.direction, direction);
    assert.equal(guide.distance, target.z === 0 || target.x === 0 ? 10 : 14);
  }

  assert.equal(targetGuide(position, 0, { x: 10, y: 10, z: 0 }).offset, 18 / 19);
  assert.equal(targetGuide(position, 0, { x: -10, y: 10, z: 0 }).offset, -18 / 19);
});

test('target guide keeps targets behind the camera out of view and gives a turn hint', () => {
  const position = { x: 0, y: 10, z: 0 };
  const behindRight = targetGuide(position, 0, { x: 10, y: 10, z: 10 });
  assert.equal(behindRight.visible, false);
  assert.equal(behindRight.offset, 1);
  assert.equal(behindRight.turn, '向右转');

  const behindLeft = targetGuide(position, 0, { x: -10, y: 10, z: 10 });
  assert.equal(behindLeft.visible, false);
  assert.equal(behindLeft.offset, -1);
  assert.equal(behindLeft.turn, '向左转');

  const behind = targetGuide(position, 0, { x: 0, y: 10, z: 10 });
  assert.equal(behind.visible, false);
  assert.match(behind.turn, /^向[左右]转$/);

  const inView = targetGuide(position, 0, { x: 0, y: 10, z: -10 });
  assert.equal(inView.visible, true);
  assert.equal(inView.offset, 0);
  assert.equal(inView.turn, '');
});

test('target guide applies the exact horizontal and vertical arrival boundaries', () => {
  const position = { x: 0, y: 10, z: 0 };

  assert.deepEqual(
    {
      distance: targetGuide(position, 0, { x: 3, y: 12, z: 0 }).distance,
      arrived: targetGuide(position, 0, { x: 3, y: 12, z: 0 }).arrived
    },
    { distance: 3, arrived: true }
  );
  assert.equal(targetGuide(position, 0, { x: 3.01, y: 10, z: 0 }).arrived, false);
  assert.equal(targetGuide(position, 0, { x: 3, y: 12.01, z: 0 }).arrived, false);
  assert.equal(targetGuide(position, 0, { x: 0, y: 10, z: 0 }).arrived, true);
  assert.equal(targetGuide(position, 0, { x: 6, y: 10, z: 0 }).distance, 6);
});

test('target guide rejects incomplete or non-finite coordinates', () => {
  const point = { x: 0, y: 0, z: 0 };
  for (const invalid of [null, undefined, {}, { x: 0, y: 0 }, { x: NaN, y: 0, z: 0 }]) {
    assert.equal(targetGuide(invalid, 0, point), null);
    assert.equal(targetGuide(point, 0, invalid), null);
  }
  for (const yaw of [NaN, Infinity, -Infinity, '0', null]) {
    assert.equal(targetGuide(point, yaw, point), null);
  }
});

test('report view formats all three settlements and every supported reason', () => {
  assert.deepEqual(reportView({
    outcome: 'win', reason: 'dawn', kills: 2, assists: 3, guardSec: 18
  }), {
    title: '城守住了',
    detail: '天亮时仍有参战者守城',
    kills: 2,
    assists: 3,
    guardSec: 18
  });
  assert.equal(reportView({
    outcome: 'loss', reason: 'flag', kills: 0, assists: 0, guardSec: 0
  }).title, '旗子倒了');
  assert.equal(reportView({
    outcome: 'aborted', reason: 'empty', kills: 0, assists: 0, guardSec: 0
  }).title, '本局中止');

  const expectedDetails = {
    flag: '旗子耐久耗尽',
    empty: '暂时无人到场，等待已超时',
    dawn: '天亮时仍有参战者守城',
    sleep: '有人睡觉跳过了夜晚',
    manual: '手动调整了时间',
    blocked: '路线无法绕行',
    left: '参战者全部主动退出',
    restart: '世界重新载入，本局中止'
  };
  for (const [reason, detail] of Object.entries(expectedDetails)) {
    assert.equal(reportView({ outcome: 'aborted', reason }).detail, detail);
  }
});

test('report view floors and clamps counters without changing the report object', () => {
  const report = {
    outcome: 'win',
    reason: 'dawn',
    kills: 2.99,
    assists: -3,
    guardSec: 8.999
  };
  const snapshot = structuredClone(report);

  assert.deepEqual(reportView(report), {
    title: '城守住了',
    detail: '天亮时仍有参战者守城',
    kills: 2,
    assists: 0,
    guardSec: 8
  });
  assert.deepEqual(report, snapshot);

  for (const bad of [-Infinity, Infinity, NaN, undefined, null, '7']) {
    const view = reportView({ outcome: 'loss', reason: 'flag', kills: bad, assists: bad, guardSec: bad });
    assert.equal(view.kills, 0);
    assert.equal(view.assists, 0);
    assert.equal(view.guardSec, 0);
  }
});
