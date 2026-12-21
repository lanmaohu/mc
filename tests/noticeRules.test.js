import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NOTICE_MAX_LENGTH,
  NOTICE_MAX_MESSAGES,
  appendNotice,
  normalizeNoticeText,
  readNoticeState
} from '../scripts/noticeRules.js';

function add(state, requestId, { authorKey = 'player-1', authorName = 'Player', text = 'Hello' } = {}) {
  return appendNotice(state, { requestId, authorKey, authorName, text });
}

function frozen(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) frozen(child);
    Object.freeze(value);
  }
  return value;
}

test('notice limits are shared constants', () => {
  assert.equal(NOTICE_MAX_LENGTH, 60);
  assert.equal(NOTICE_MAX_MESSAGES, 6);
});

test('text normalization trims plain text and counts Unicode code points', () => {
  assert.deepEqual(normalizeNoticeText('  欢迎来到服务器  '), { ok: true, text: '欢迎来到服务器' });
  assert.deepEqual(normalizeNoticeText('a\r\nb\rc'), { ok: true, text: 'a\nb\nc' });
  assert.deepEqual(normalizeNoticeText('<b>literal markup</b>'), {
    ok: true,
    text: '<b>literal markup</b>'
  });
  assert.deepEqual(normalizeNoticeText('中'.repeat(60)), { ok: true, text: '中'.repeat(60) });
  assert.deepEqual(normalizeNoticeText('中'.repeat(61)), { ok: false, reason: 'too_long' });
  assert.deepEqual(normalizeNoticeText('😀'.repeat(60)), { ok: true, text: '😀'.repeat(60) });
  assert.deepEqual(normalizeNoticeText('😀'.repeat(61)), { ok: false, reason: 'too_long' });
});

test('empty input, whitespace, and non-strings have distinct invalid-text reasons', () => {
  assert.deepEqual(normalizeNoticeText(' \t\r\n\u00a0'), { ok: false, reason: 'empty' });
  assert.deepEqual(normalizeNoticeText(''), { ok: false, reason: 'empty' });
  for (const value of [null, undefined, 0, false, {}, []]) {
    assert.deepEqual(normalizeNoticeText(value), { ok: false, reason: 'invalid_text' });
  }
});

test('state readers return fresh empty state and normalize malformed saves', () => {
  const empty = readNoticeState(null);
  assert.deepEqual(empty, { revision: 0, messages: [], receipts: [] });
  assert.notEqual(readNoticeState(null), empty);

  const normalized = readNoticeState({
    revision: -2,
    messages: [
      { id: 2, authorName: ' 甲 ', text: ' 第二\r\n条 ' },
      { id: 9, authorName: ' ', text: 'missing author' },
      { id: 8, authorName: 'Bad', text: '   ' },
      { id: 7, authorName: 'Bad', text: '😀'.repeat(61) },
      { id: 2, authorName: 'Duplicate', text: 'not retained' },
      { id: 3, authorName: '乙', text: '<i>third</i>' },
      { id: -1, authorName: 'Neg', text: 'invalid id' },
      null
    ],
    receipts: [
      { authorKey: 'a', requestId: 'request_1' },
      { authorKey: 'a', requestId: 'request_1' },
      { authorKey: '', requestId: 'invalid' },
      { authorKey: 'b', requestId: 'request:2' }
    ]
  });
  assert.deepEqual(normalized, {
    revision: 3,
    messages: [
      { id: 3, authorName: '乙', text: '<i>third</i>' },
      { id: 2, authorName: '甲', text: '第二\n条' }
    ],
    receipts: [
      { authorKey: 'a', requestId: 'request_1' },
      { authorKey: 'b', requestId: 'request:2' }
    ]
  });
});

test('state readers sort by message id, keep the newest six, and copy history before eviction', () => {
  const messages = Array.from({ length: 9 }, (_, index) => ({
    id: index + 1,
    authorName: 'Player',
    text: `message ${index + 1}`
  })).reverse();
  const receipts = Array.from({ length: 70 }, (_, index) => ({
    authorKey: `author-${index}`,
    requestId: `request-${index}`
  }));
  receipts.splice(10, 0, { ...receipts[3] });

  const state = readNoticeState({ revision: 9, messages, receipts });
  assert.deepEqual(state.messages.map(message => message.id), [9, 8, 7, 6, 5, 4]);
  assert.equal(state.receipts.length, 64);
  assert.deepEqual(state.receipts[3], { authorKey: 'author-3', requestId: 'request-3' });
  assert.deepEqual(state.receipts[63], { authorKey: 'author-63', requestId: 'request-63' });
  assert.equal(new Set(state.receipts.map(receipt =>
    `${receipt.authorKey}\u0000${receipt.requestId}`)).size, 64);
});

test('request ids use the ASCII alphabet and the exact 100-character boundary', () => {
  const requestId = 'aZ09._:-'.concat('x'.repeat(92));
  assert.equal(requestId.length, 100);
  assert.equal(add(readNoticeState(), requestId).ok, true);

  for (const invalid of ['', 'x'.repeat(101), 'with space', '中文', 'line\nbreak']) {
    assert.deepEqual(add(readNoticeState(), invalid), {
      ok: false,
      reason: 'invalid_request'
    });
  }
});

test('author keys are opaque bounded strings and author names use trimmed code points', () => {
  assert.equal(add(readNoticeState(), 'key', { authorKey: 'a'.repeat(128) }).ok, true);
  for (const authorKey of ['', 'a'.repeat(129), null, 7]) {
    assert.deepEqual(add(readNoticeState(), 'key', { authorKey }), {
      ok: false,
      reason: 'invalid_author'
    });
  }

  const accepted = add(readNoticeState(), 'name', { authorName: ` ${'😀'.repeat(40)} ` });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.state.messages[0].authorName, '😀'.repeat(40));
  for (const authorName of ['', ' \t\n ', '😀'.repeat(41), null]) {
    assert.deepEqual(add(readNoticeState(), 'name', { authorName }), {
      ok: false,
      reason: 'invalid_author'
    });
  }
});

test('append assigns the incremented revision, preserves literal markup, and does not mutate state', () => {
  const initial = frozen({
    revision: 4,
    messages: [{ id: 4, authorName: '旧', text: 'old' }],
    receipts: [{ authorKey: 'other', requestId: 'old-request' }]
  });
  const result = add(initial, 'next', {
    authorName: ' 新玩家 ',
    text: '  <em>你好</em>\r\n😀  '
  });

  assert.deepEqual(result, {
    ok: true,
    duplicate: false,
    state: {
      revision: 5,
      messages: [
        { id: 5, authorName: '新玩家', text: '<em>你好</em>\n😀' },
        { id: 4, authorName: '旧', text: 'old' }
      ],
      receipts: [
        { authorKey: 'player-1', requestId: 'next' },
        { authorKey: 'other', requestId: 'old-request' }
      ]
    }
  });
  assert.equal(initial.revision, 4);
  assert.equal(initial.messages.length, 1);
  assert.equal(initial.receipts.length, 1);
});

test('append retains only the six newest messages', () => {
  let state = readNoticeState();
  for (let index = 1; index <= 8; index += 1) {
    const result = add(state, `message-${index}`, { text: `message ${index}` });
    assert.equal(result.ok, true);
    state = result.state;
  }

  assert.equal(state.revision, 8);
  assert.deepEqual(state.messages.map(message => message.id), [8, 7, 6, 5, 4, 3]);
  assert.deepEqual(state.messages.map(message => message.text), [
    'message 8', 'message 7', 'message 6', 'message 5', 'message 4', 'message 3'
  ]);
});

test('a retry after message eviction returns the same state before validating payload text', () => {
  let state = readNoticeState();
  const first = add(state, 'original', { text: 'first message' });
  state = first.state;
  for (let index = 2; index <= 7; index += 1) {
    state = add(state, `message-${index}`, { text: `message ${index}` }).state;
  }
  assert.equal(state.messages.some(message => message.text === 'first message'), false);

  const retry = appendNotice(state, {
    requestId: 'original',
    authorKey: 'player-1',
    authorName: '   ',
    text: 42
  });
  assert.deepEqual(retry, { ok: true, duplicate: true, state });
  assert.equal(retry.state, state);
});

test('receipts isolate request ids between authors', () => {
  const first = add(readNoticeState(), 'shared-id', {
    authorKey: 'author-a',
    text: 'from A'
  });
  const second = add(first.state, 'shared-id', {
    authorKey: 'author-b',
    text: 'from B'
  });

  assert.equal(second.ok, true);
  assert.equal(second.duplicate, false);
  assert.equal(second.state.revision, 2);
  assert.deepEqual(second.state.receipts, [
    { authorKey: 'author-b', requestId: 'shared-id' },
    { authorKey: 'author-a', requestId: 'shared-id' }
  ]);
});

test('receipts retain the 64 newest unique pairs', () => {
  let state = readNoticeState();
  for (let index = 1; index <= 65; index += 1) {
    const result = add(state, `request-${index}`);
    assert.equal(result.ok, true);
    state = result.state;
  }

  assert.equal(state.receipts.length, 64);
  assert.deepEqual(state.receipts[0], { authorKey: 'player-1', requestId: 'request-65' });
  assert.deepEqual(state.receipts[63], { authorKey: 'player-1', requestId: 'request-2' });
  assert.deepEqual(add(state, 'request-65'), { ok: true, duplicate: true, state });
});

test('append rejects normalization failures with their expected reason codes', () => {
  const state = readNoticeState();
  const append = text => appendNotice(state, {
    requestId: 'invalid-text',
    authorKey: 'player-1',
    authorName: 'Player',
    text
  });
  assert.deepEqual(append(undefined), {
    ok: false,
    reason: 'invalid_text'
  });
  assert.deepEqual(append(''), {
    ok: false,
    reason: 'empty'
  });
  assert.deepEqual(append(' \t\n'), {
    ok: false,
    reason: 'empty'
  });
  assert.deepEqual(append('中'.repeat(61)), {
    ok: false,
    reason: 'too_long'
  });
  assert.deepEqual(append(null), {
    ok: false,
    reason: 'invalid_text'
  });
});

test('safe integer revision overflow is reported as limit while existing receipts remain idempotent', () => {
  const atLimit = {
    revision: Number.MAX_SAFE_INTEGER,
    messages: [],
    receipts: [{ authorKey: 'player-1', requestId: 'already-applied' }]
  };
  assert.deepEqual(add(atLimit, 'another'), { ok: false, reason: 'limit' });
  assert.deepEqual(add(atLimit, 'already-applied'), {
    ok: true,
    duplicate: true,
    state: atLimit
  });

  const lastId = add({ revision: Number.MAX_SAFE_INTEGER - 1, messages: [], receipts: [] }, 'last');
  assert.equal(lastId.ok, true);
  assert.equal(lastId.state.revision, Number.MAX_SAFE_INTEGER);
  assert.equal(lastId.state.messages[0].id, Number.MAX_SAFE_INTEGER);
});
