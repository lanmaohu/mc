import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCard, checkCards, describeCard, parseLocal } from '../scripts/worldWorkshop/rules.js';

const speed = { when: 'every', interval: 10, half: false, effect: 'speed', percent: 20, duration: 4 };
const vision = { when: 'night', interval: 0, half: false, effect: 'vision', percent: 0, duration: 20 };
const hurt = { when: 'hurt', interval: 0, half: true, effect: 'speed', percent: 35, duration: 6 };
const jump = { when: 'dawn', interval: 0, half: false, effect: 'jump', percent: 25, duration: 10 };

test('MW-02 · all presets and equivalent phrases resolve to the same personal cards', () => {
  const examples = [
    ['每 10 秒加速 20% 持续 4 秒；入夜时夜视 20 秒。', [speed, vision]],
    ['受伤时生命不高于一半，加速 35% 持续 6 秒。', [hurt]],
    ['天亮时跳得更高 25% 持续 10 秒。', [jump]],
    ['每隔１０秒，移动速度提高２０％，维持４秒\n天黑后获得夜视，持续20秒', [speed, vision]],
    ['若血量≤50%，受到伤害后提速35%持续6秒；日出时跳跃高度增加25%持续10秒', [hurt, jump]],
    ['受击时，半血以下，移速+35%，持续6秒', [hurt]],
    ['受伤后，如果生命值不超过50%，就获得6秒加速35%；入夜时获得20秒的夜视效果', [hurt, vision]],
  ];
  for (const [text, cards] of examples) {
    assert.deepEqual(parseLocal(text), { cards, issues: [] }, text);
  }
});

test('MW-02/03 · no silent omissions, defaults, arbitrary targets or unsupported conditions', () => {
  for (const text of [
    '', '。；', null, [], 1, '下一场雨', '每10秒加速持续4秒', '每10秒加速20%', '夜视20秒',
    '入夜时夜视20秒并回血', '入夜时获得20秒夜视持续10秒', '每10秒加速20%持续4秒；给其他玩家夜视20秒。',
    '受伤时血量高于50%加速35%持续6秒', '受伤时体力不超过50%加速35%持续6秒',
    '每10秒生命不高于30%加速20%持续4秒', '每10秒半血且下雨加速20%持续4秒',
    '如果在水中，入夜时夜视20秒', '天亮时跳得更高25%持续0秒', '受伤时加速35%持续5.5秒',
    '每8秒提速20%持续4秒', '每10秒提速20%持续10秒', '天黑时夜视20%持续20秒',
    '入夜时夜视20秒。日落时获得夜视20秒。', '半血时受伤后半血加速35%持续6秒',
    Array.from({ length: 6 }, (_, i) => '日落后夜视' + (i + 1) + '秒').join('；'),
  ]) {
    const { cards, issues } = parseLocal(text);
    assert.deepEqual(cards, [], String(text));
    assert.ok(issues[0], String(text));
  }
});

test('MW-03 · every trigger, condition and effect can round-trip through its Chinese description', () => {
  for (const when of ['every', 'dawn', 'night', 'hurt']) {
    for (const half of [true, false]) {
      for (const effect of ['vision', 'speed', 'jump']) {
        const card = { when, interval: when === 'every' ? 120 : 0, half, effect,
          percent: effect === 'vision' ? 0 : 50, duration: 30 };
        assert.deepEqual(checkCard(card), card);
        const text = describeCard(card);
        assert.equal(text.includes('生命不高于一半'), half);
        assert.deepEqual(parseLocal(text), { cards: [card], issues: [] }, text);
      }
    }
  }
  const min = { ...speed, interval: 5, percent: 10, duration: 1 };
  assert.deepEqual(checkCard(min), min);
});

test('MW-03 · cards have exactly six data fields and strict step, type and timing constraints', () => {
  const fail = () => { throw Error('getter invoked'); };
  for (const value of [null, 1, [], Object.create(speed), Object.assign(Object.create({ id: 1 }), speed),
    Object.defineProperty({ ...speed }, 'duration', { get: fail }),
    Object.defineProperty({ ...speed }, 'extra', { value: 0 }), { ...speed, [Symbol()]: 0 },
    { ...vision, percent: 5 }, { ...vision, interval: 5 }, { ...jump, percent: 0 },
  ]) assert.equal(checkCard(value), null);
  for (const key of Object.keys(speed)) {
    const partial = { ...speed };
    delete partial[key];
    assert.equal(checkCard(partial), null);
  }
  const invalid = {
    when: ['__proto__', 'constructor', '', null, {}],
    half: [0, 'false', null, undefined],
    effect: ['fly', 'valueOf', '__proto__', 1, null, {}],
    interval: [0, 3, 9, 125, 12.5, '10', Infinity],
    percent: [0, 5, 19, 55, 12.5, '20', NaN],
    duration: [0, -1, 10, 31, 1.5, '4', Infinity],
  };
  for (const [key, values] of Object.entries(invalid)) {
    for (const value of values) assert.equal(checkCard({ ...speed, [key]: value }), null);
  }
  assert.equal(checkCard({ ...vision, duration: 31 }), null);
});

test('MW-03 · empty draft, five distinct cards, exact duplicates and malformed lists', () => {
  assert.deepEqual(checkCards([]), []);
  const draft = [speed, vision, hurt, jump, { ...speed, duration: 3 }];
  const clean = checkCards(draft);
  assert.deepEqual(clean, draft);
  assert.notEqual(clean, draft);
  clean[0].duration = 9;
  assert.equal(draft[0].duration, 4);
  const duplicate = Object.fromEntries(Object.entries(speed).reverse());
  const getter = Object.defineProperty([speed], '0', { get() { throw Error('getter invoked'); } });
  for (const value of [null, {}, [speed, duplicate], [null], [speed, {}], new Array(1),
    getter, Object.assign([speed], { extra: 1 }), [...draft, { ...speed, percent: 30 }],
  ]) assert.equal(checkCards(value), null);
});
