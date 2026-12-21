export const NOTICE_MAX_LENGTH = 60;
export const NOTICE_MAX_MESSAGES = 6;

const AUTHOR_KEY_MAX_LENGTH = 128;
const AUTHOR_NAME_MAX_LENGTH = 40;
const RECEIPT_LIMIT = 64;
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,100}$/;

function plainText(raw) {
  return raw.replace(/\r\n?/g, '\n').trim();
}

function codePointLength(value) {
  return Array.from(value).length;
}

function validAuthorKey(raw) {
  return typeof raw === 'string' && raw.length > 0 && raw.length <= AUTHOR_KEY_MAX_LENGTH;
}

function validRequestId(raw) {
  return typeof raw === 'string' && REQUEST_ID.test(raw);
}

function readAuthorName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.trim();
  return name && codePointLength(name) <= AUTHOR_NAME_MAX_LENGTH ? name : null;
}

function receiptKey(authorKey, requestId) {
  return JSON.stringify([authorKey, requestId]);
}

export function normalizeNoticeText(raw) {
  if (typeof raw !== 'string') return { ok: false, reason: 'invalid_text' };
  const text = plainText(raw);
  if (!text) return { ok: false, reason: 'empty' };
  if (codePointLength(text) > NOTICE_MAX_LENGTH) return { ok: false, reason: 'too_long' };
  return { ok: true, text };
}

export function readNoticeState(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const revision = Number.isSafeInteger(source.revision) && source.revision >= 0
    ? source.revision
    : 0;

  const messagesById = new Map();
  for (const value of Array.isArray(source.messages) ? source.messages : []) {
    if (!Number.isSafeInteger(value?.id) || value.id <= 0 || messagesById.has(value.id)) continue;
    const authorName = readAuthorName(value.authorName);
    const normalizedText = normalizeNoticeText(value.text);
    if (!authorName || !normalizedText.ok) continue;
    messagesById.set(value.id, { id: value.id, authorName, text: normalizedText.text });
  }
  const messages = Array.from(messagesById.values())
    .sort((left, right) => right.id - left.id)
    .slice(0, NOTICE_MAX_MESSAGES);

  const receiptKeys = new Set();
  const receipts = [];
  for (const value of Array.isArray(source.receipts) ? source.receipts : []) {
    if (!validAuthorKey(value?.authorKey) || !validRequestId(value?.requestId)) continue;
    const key = receiptKey(value.authorKey, value.requestId);
    if (receiptKeys.has(key)) continue;
    receiptKeys.add(key);
    receipts.push({ authorKey: value.authorKey, requestId: value.requestId });
    if (receipts.length === RECEIPT_LIMIT) break;
  }

  return { revision: Math.max(revision, messages[0]?.id ?? 0), messages, receipts };
}

export function appendNotice(state, { requestId, authorKey, authorName, text } = {}) {
  if (!validRequestId(requestId)) return { ok: false, reason: 'invalid_request' };
  if (!validAuthorKey(authorKey)) return { ok: false, reason: 'invalid_author' };

  if (state.receipts.some(receipt =>
    receipt.authorKey === authorKey && receipt.requestId === requestId)) {
    return { ok: true, duplicate: true, state };
  }

  const name = readAuthorName(authorName);
  if (!name) return { ok: false, reason: 'invalid_author' };

  const normalizedText = normalizeNoticeText(text);
  if (!normalizedText.ok) return normalizedText;

  if (state.revision === Number.MAX_SAFE_INTEGER) return { ok: false, reason: 'limit' };
  const revision = state.revision + 1;
  return {
    ok: true,
    duplicate: false,
    state: {
      revision,
      messages: [
        { id: revision, authorName: name, text: normalizedText.text },
        ...state.messages.slice(0, NOTICE_MAX_MESSAGES - 1).map(message => ({ ...message }))
      ],
      receipts: [
        { authorKey, requestId },
        ...state.receipts.slice(0, RECEIPT_LIMIT - 1).map(receipt => ({ ...receipt }))
      ]
    }
  };
}
