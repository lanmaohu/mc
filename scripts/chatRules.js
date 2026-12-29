export const CHAT_EMOTES = Object.freeze({
  wave: '👋',
  like: '👍',
  heart: '❤️',
  rally: '🚩',
});

const MAX_CHAT_GRAPHEMES = 60;
const MAX_CHAT_BYTES = 1024;
const CHAT_INTERVAL_MS = 2000;
const BUBBLE_MAX_DISTANCE = 16;
const BUBBLE_MAX_AGE_MS = 4000;

const CONTROL_OR_LINE_BREAK = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const INVISIBLE = /[\p{Cc}\p{Default_Ignorable_Code_Point}\p{White_Space}\p{Mn}\p{Me}\u2800]/gu;
const SEGMENTS = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const UTF8 = new TextEncoder();

export function chatLength(text) {
  return Array.from(SEGMENTS.segment(text.normalize('NFC').trim())).length;
}

export function normalizeChat(text) {
  if (typeof text !== 'string' || text.length > 2048 || CONTROL_OR_LINE_BREAK.test(text) ||
      /[\p{Cs}\u200b\u202a-\u202e\u2066-\u2069\ufeff]/u.test(text)) return null;
  const value = text.normalize('NFC').trim();
  if (!value.replace(INVISIBLE, '') || UTF8.encode(value).length > MAX_CHAT_BYTES ||
      chatLength(value) > MAX_CHAT_GRAPHEMES) return null;
  return value;
}

export function chatEmote(key) {
  if (typeof key !== 'string' || !Object.hasOwn(CHAT_EMOTES, key)) return null;
  return CHAT_EMOTES[key];
}

export function canChat(last, now) {
  if (last === null) return true;
  if (!Number.isFinite(last) || !Number.isFinite(now)) return false;
  return now - last >= CHAT_INTERVAL_MS;
}

export function canBubble(state) {
  if (!state || typeof state !== 'object') return false;

  const { distance, age, isDead, isInvisible, occluded } = state;

  return (
    Number.isFinite(distance) &&
    distance >= 0 &&
    distance <= BUBBLE_MAX_DISTANCE &&
    Number.isFinite(age) &&
    age >= 0 &&
    age < BUBBLE_MAX_AGE_MS &&
    isDead === false &&
    isInvisible === false &&
    state.isCrouching === false &&
    occluded === false
  );
}
