import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHAT_EMOTES,
  canBubble,
  canChat,
  chatEmote,
  normalizeChat,
} from '../scripts/chatRules.js';

const family = '👨‍👩‍👧‍👦';
const clearBubbleState = {
  distance: 0,
  age: 0,
  isDead: false,
  isInvisible: false,
  isCrouching: false,
  occluded: false,
};

test('chat emotes come only from the fixed whitelist', () => {
  assert.deepEqual(CHAT_EMOTES, {
    wave: '👋',
    like: '👍',
    heart: '❤️',
    rally: '🚩',
  });

  assert.equal(chatEmote('wave'), '👋');
  assert.equal(chatEmote('heart'), '❤️');
  assert.equal(chatEmote('toString'), null);
  assert.equal(chatEmote('unknown'), null);
});

test('normalizeChat trims and NFC-normalizes visible text', () => {
  assert.equal(normalizeChat('  两个朋友  '), '两个朋友');
  assert.equal(normalizeChat('  Cafe\u0301  '), 'Café');
  assert.equal(normalizeChat('hello world'), 'hello world');
  assert.equal(normalizeChat('❤️'), '❤️');
  assert.equal(normalizeChat(family), family);
});

test('normalizeChat rejects blank, control, and invisible pseudo-empty text', () => {
  const invalid = [
    '',
    '   ',
    'a\nb',
    'a\rb',
    'a\u2028b',
    'a\tb',
    'a\u0000b',
    'a\u202eb',
    '\u200b',
    '\ufeff',
    'text\ufeff',
    '\u034f',
    '\u0301',
    '\u2800',
    '\ud800',
  ];

  for (const text of invalid) assert.equal(normalizeChat(text), null);
  assert.equal(normalizeChat(null), null);
});

test('normalizeChat enforces 60 visible graphemes and 1024 UTF-8 bytes', () => {
  const sixty = '界'.repeat(60);
  const exactBytes = `${family.repeat(40)}${'😀'.repeat(6)}`;

  assert.equal(normalizeChat(sixty), sixty);
  assert.equal(normalizeChat(`${sixty}界`), null);
  assert.equal(Buffer.byteLength(exactBytes, 'utf8'), 1024);
  assert.equal(normalizeChat(exactBytes), exactBytes);
  assert.equal(normalizeChat(`${exactBytes}!`), null);
});

test('canChat allows the first message and enforces a two-second interval', () => {
  assert.equal(canChat(null, 10_000), true);
  assert.equal(canChat(10_000, 11_999), false);
  assert.equal(canChat(10_000, 12_000), true);
  assert.equal(canChat(10_000, 12_001), true);
  assert.equal(canChat(10_000, 9_999), false);
  assert.equal(canChat(undefined, 12_000), false);
});

test('canBubble enforces inclusive distance and exclusive age limits', () => {
  assert.equal(canBubble(clearBubbleState), true);
  assert.equal(canBubble({ ...clearBubbleState, distance: 16, age: 3999 }), true);
  assert.equal(canBubble({ ...clearBubbleState, distance: 16.01 }), false);
  assert.equal(canBubble({ ...clearBubbleState, distance: -0.01 }), false);
  assert.equal(canBubble({ ...clearBubbleState, age: 4000 }), false);
  assert.equal(canBubble({ ...clearBubbleState, age: -1 }), false);
});

test('canBubble follows visibility, occlusion, death, crouch, and potion changes', () => {
  assert.equal(canBubble({ ...clearBubbleState, occluded: true }), false);
  assert.equal(canBubble({ ...clearBubbleState, isDead: true }), false);
  assert.equal(canBubble({ ...clearBubbleState, isCrouching: true }), false);
  assert.equal(canBubble({ ...clearBubbleState, isInvisible: true }), false);
  assert.equal(
    canBubble({ ...clearBubbleState, isInvisible: false, isCrouching: true }),
    false,
  );
});
