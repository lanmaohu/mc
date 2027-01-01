import {
  POISON_DAMAGE,
  POISON_TICKS,
  THROW_POTIONS
} from './throwPotions.js';

const HIT_ROW_MS = 1500;
const HIT_DIRECTION_MS = 600;
const MAX_ROWS = 2;
const DIRECTIONS = new Set(['front', 'left', 'right', 'back']);
const DIRECTIONAL_HITS = new Set(['melee', 'arrow', 'harmPotion', 'poisonPotion']);

const HIT_LABELS = Object.freeze({
  melee: '近战',
  arrow: '箭矢',
  burn: '点燃',
  harmPotion: '瞬间伤害药水',
  poisonPotion: '中毒药水',
  poison: '中毒',
  counter: '钻石胸甲反击',
  monster: '怪物',
  workshop: '工坊方块',
  tnt: 'TNT',
  bed: '床爆炸',
  lightning: '雷击'
});

const TEAM_DAMAGE_LABEL = '我可攻击队友';
const TEAM_DAMAGE_OFF = '只限制我出手，别人仍能攻击我。';
const TEAM_DAMAGE_ON = '击败队友可获得对方 10% 个人积分，向下取整（97 分转 9 分，9 分转 0 分）。';
const TNT_EXCEPTION = 'TNT 不受开关限制，会炸伤自己和队友。';
const THROW_POTION_ARMOR_RULE = '无视护甲与抗性，无敌时免疫';

function mergeKey(kind) {
  return kind === 'poisonPotion' || kind === 'poison' ? 'poison' : kind;
}

function validAmount(amount) {
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0;
}

function cleanRows(previous, nowMs) {
  if (!previous || !Array.isArray(previous.rows)) return [];

  return previous.rows
    .filter((row) => row
      && Object.hasOwn(HIT_LABELS, row.kind)
      && typeof row.text === 'string'
      && Number.isFinite(row.expiresAt)
      && row.expiresAt > nowMs)
    .slice(0, MAX_ROWS)
    .map(({ kind, text, expiresAt }) => ({ kind, text, expiresAt }));
}

function activeDirection(previous, nowMs) {
  if (!previous
    || !DIRECTIONS.has(previous.direction)
    || !Number.isFinite(previous.directionUntil)
    || previous.directionUntil <= nowMs) {
    return { direction: null, directionUntil: 0 };
  }
  return {
    direction: previous.direction,
    directionUntil: previous.directionUntil
  };
}

/**
 * Build the non-interactive combat feedback model.
 *
 * Callers only pass a direction for an in-arena, first impact from a player.
 * Ongoing damage and non-direct sources therefore cannot create a direction.
 */
export function updateFeedback(previous, hit, nowMs) {
  const now = Number.isFinite(nowMs) ? nowMs : 0;
  const rows = cleanRows(previous, now);
  let { direction, directionUntil } = activeDirection(previous, now);
  const usableHit = hit
    && Object.hasOwn(HIT_LABELS, hit.kind)
    && validAmount(hit.amount);

  if (DIRECTIONAL_HITS.has(hit?.kind) && usableHit) {
    if (DIRECTIONS.has(hit.direction)) {
      direction = hit.direction;
      directionUntil = now + HIT_DIRECTION_MS;
    } else {
      direction = null;
      directionUntil = 0;
    }
  }

  if (usableHit) {
    const key = mergeKey(hit.kind);
    const title = hit.kind === 'workshop' && hit.name ? hit.name : HIT_LABELS[hit.kind];
    const row = {
      kind: hit.kind,
      text: `${title} −${hit.amount}`,
      expiresAt: now + HIT_ROW_MS
    };
    const existing = rows.findIndex((item) => mergeKey(item.kind) === key);
    if (existing >= 0) rows.splice(existing, 1);
    rows.unshift(row);
    if (rows.length > MAX_ROWS) rows.length = MAX_ROWS;
  }

  return { rows, direction, directionUntil };
}

/**
 * Present the server-confirmed team-damage switch state.
 *
 * Pending/readiness never optimistically changes `pressed`; the caller replaces
 * `enabled` only after the server acknowledges the request.
 */
export function teamDamageView(state = {}) {
  const {
    online = false,
    ready = false,
    enabled = false,
    inArena = false,
    pending = false
  } = state && typeof state === 'object' ? state : {};

  if (!online) {
    return {
      label: TEAM_DAMAGE_LABEL,
      description: '仅限联机',
      disabled: true,
      pressed: false
    };
  }

  if (!ready) {
    return {
      label: TEAM_DAMAGE_LABEL,
      description: `${inArena ? '场内自动开启。' : ''}等待服务器同步，确认前不可操作。${TNT_EXCEPTION}`,
      disabled: true,
      pressed: false
    };
  }

  const stateDescription = enabled
    ? `${TEAM_DAMAGE_ON}${TNT_EXCEPTION}`
    : `${TEAM_DAMAGE_OFF}${TNT_EXCEPTION}`;
  const description = inArena
    ? `场内自动开启。${TEAM_DAMAGE_ON}${TNT_EXCEPTION}`
    : pending
      ? `等待服务器确认。${stateDescription}`
      : stateDescription;

  return {
    label: TEAM_DAMAGE_LABEL,
    description,
    disabled: Boolean(pending || inArena),
    pressed: Boolean(enabled)
  };
}

function findThrowPotion(key) {
  return typeof key === 'string'
    ? THROW_POTIONS.find((potion) => potion.key === key) ?? null
    : null;
}

function throwPotionDetail(potion) {
  if (potion.key === 'poisonPotion') {
    return `${THROW_POTION_ARMOR_RULE}：先造成 ${potion.damage} 点伤害，随后每秒 ${POISON_DAMAGE} 点，最多 ${POISON_TICKS} 秒`;
  }
  return `${THROW_POTION_ARMOR_RULE}：瞬间伤害 ${potion.damage} 点`;
}

/**
 * Extend the crafting detail for throwable potions while preserving the
 * supplied original description verbatim. Other items are returned untouched.
 */
export function potionDescription(key, original) {
  const potion = findThrowPotion(key);
  if (!potion) return original;

  const originalText = typeof original === 'string'
    ? original
    : original == null ? '' : String(original);
  const detail = throwPotionDetail(potion);
  if (originalText.includes(detail)) return originalText;

  return originalText ? `${originalText}（${detail}）` : `（${detail}）`;
}
