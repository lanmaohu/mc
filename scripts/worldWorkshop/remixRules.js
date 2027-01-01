import { cardIssue, checkCard, checkCards, describeCard, isInvention, toRule } from './rules.js';
import { formNames } from './inventions.js';

// Only accept plain data. In particular, never spread a patch before checking
// its own keys (including symbols, accessors and non-enumerable properties).
function field(value, key) {
  const d = Object.getOwnPropertyDescriptor(value, key);
  return d?.enumerable && Object.hasOwn(d, 'value');
}

function record(value, keys, partial = false) {
  if (!value || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  const names = Reflect.ownKeys(value);
  return (partial ? names.length > 0 : names.length === keys.length) &&
    names.every(k => keys.includes(k) && field(value, k));
}

function list(value, max) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      !value.length || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let i = 0; i < value.length; i++) if (!field(value, i)) return false;
  return true;
}

// rules.js checks the exact data fields. A required field must also survive
// JSON transport; a non-enumerable value would disappear on the wire.
function visibleCard(card) {
  const visible = part => Object.keys(part).length === Reflect.ownKeys(part).length;
  return visible(card) && (card.format !== 2 || (visible(card.trigger) && visible(card.effect))) &&
    (!isInvention(card) || (list(card.effect.effects, 3) && card.effect.effects.every(visible)));
}

export function checkRows(rows) {
  if (!list(rows, 5)) return false;
  const ids = new Set();
  for (const row of rows) {
    if (!record(row, ['id', 'card']) || typeof row.id !== 'string' ||
        !/^r[1-9]\d{0,15}$/.test(row.id) || !Number.isSafeInteger(Number(row.id.slice(1)) + 1) ||
        ids.has(row.id)) return false;
    ids.add(row.id);
  }
  const cards = rows.map(row => row.card);
  return !!checkCards(cards) && cards.every(visibleCard);
}

const triggerFields = ['kind', 'target', 'count', 'interval'];
const effectFields = ['kind', 'percent', 'duration', 'mob', 'phase', 'item', 'amount', 'chance'];
const inventionFields = ['kind', 'cooldown', 'delay', 'duration', 'rest', 'radius', 'powers'];
const powerFields = {teleport:['distance'], transform:['form','duration'], rewind:['seconds']};
const oreItems = { ironOre: 'iron', coalOre: 'coal' };

// This projection is the only part of an invention's payload shown in the
// revision request. Don't expose its other effects or their positions.
export function editablePowers(effect) {
  const powers = {};
  for (const part of effect.effects) {
    if (!Object.hasOwn(powerFields,part.kind)) continue;
    powers[part.kind] = Object.fromEntries(powerFields[part.kind].map(key => [key,part[key]]));
  }
  return powers;
}

function patchPowers(effect, powers) {
  if (!record(powers,Object.keys(powerFields),true)) return false;
  for (const [kind,patch] of Object.entries(powers)) {
    const part = effect.effects.find(entry => entry.kind === kind);
    if (!part || !record(patch,powerFields[kind],true)) return false;
    Object.assign(part,patch);
  }
  return true;
}

function patchRule(card, patch) {
  if (!record(patch, ['trigger', 'condition', 'effect'], true) ||
      (Object.hasOwn(patch, 'trigger') && !record(patch.trigger, triggerFields, true)) ||
      (Object.hasOwn(patch, 'effect') && !record(patch.effect, isInvention(card) ? inventionFields : effectFields, true))) return null;
  // The model can repeat the existing tag when returning a partial effect.
  if (isInvention(card) && Object.hasOwn(patch.effect ?? {}, 'kind') &&
      patch.effect.kind !== card.effect.kind) return null;
  const rule = toRule(card);
  if (Object.hasOwn(patch, 'condition')) rule.condition = patch.condition;
  for (const key of ['trigger', 'effect']) {
    const part = patch[key];
    if (!part) continue;
    if (key === 'effect' && Object.hasOwn(part,'powers')) {
      const {powers,...settings} = part;
      if (!patchPowers(rule.effect,powers)) return null;
      Object.assign(rule.effect,settings);
      continue;
    }
    // Changing the tag needs a complete new variant. Never carry e.g. a
    // healing amount into a monster count.
    rule[key] = Object.hasOwn(part, 'kind') && part.kind !== rule[key].kind
      ? { ...part } : { ...rule[key], ...part };
  }
  const { trigger, effect } = rule;
  if (card.trigger?.kind === 'mine' && card.effect.kind === 'drop' &&
      trigger.kind === 'mine' && effect.kind === 'drop' && trigger.target !== card.trigger.target &&
      !Object.hasOwn(patch.effect ?? {}, 'item') &&
      typeof trigger.target === 'string' && Object.hasOwn(oreItems, trigger.target)) {
    effect.item = oreItems[trigger.target];
  }
  return rule;
}

// Preserve the original wire format of untouched cards, including V1 works.
const copyCard = card => card.format === 2 ? toRule(card) : checkCard(card);
const sameRule = (a, b) => JSON.stringify(toRule(a)) === JSON.stringify(toRule(b));

// Keep nextId across calls (including undo) so removing the last allocated
// number cannot make it available to a later edit. Only the caller owns it.
export function applyEdits(rows, ops, nextId = 1) {
  if (!checkRows(rows)) return { issue: '当前规则或编号无效，请重新选择玩法。' };
  if (!Number.isSafeInteger(nextId) || nextId < 1) return { issue: '新增规则的编号无效。' };
  // At most five original targets plus five additions. Validate the final
  // collection, so a remove and an add can be submitted in either order.
  if (!list(ops, 10)) return { issue: '请提供有效的修改操作。' };
  const cards = new Map(rows.map(({ id, card }) => [id, copyCard(card)]));
  const changed = new Set();
  nextId = Math.max(nextId, ...rows.map(({ id }) => Number(id.slice(1)) + 1));
  for (const edit of ops) {
    const op = Object.getOwnPropertyDescriptor(edit ?? {}, 'op')?.value;
    if (op === 'add' && record(edit, ['op', 'card'])) {
      const issue = cardIssue(edit.card);
      if (issue) return { issue };
      if (isInvention(edit.card)) return { issue: '对话修改不能新增自创卡。' };
      if (!visibleCard(edit.card)) return { issue: '新增规则含有隐藏字段。' };
      if (!Number.isSafeInteger(nextId + 1)) return { issue: '无法分配新的规则编号。' };
      const id = 'r' + nextId++;
      cards.set(id, copyCard(edit.card));
      changed.add(id);
      continue;
    }
    if (!(op === 'remove' && record(edit, ['op', 'id'])) &&
        !(op === 'update' && record(edit, ['op', 'id', 'patch']))) return { issue: '不支持这种修改操作。' };
    const { id } = edit;
    if (changed.has(id)) return { issue: '一轮只能修改同一条规则一次。' };
    if (!cards.has(id)) return { issue: '找不到这个规则编号，请重新选择。' };
    if (op === 'remove') {
      if (isInvention(cards.get(id)) && ops.some(item => Object.getOwnPropertyDescriptor(item ?? {}, 'op')?.value === 'add'))
        return { issue: '请单独删除自创卡，不能用新增规则替换。' };
      cards.delete(id);
    } else {
      const before = cards.get(id);
      const rule = patchRule(before, edit.patch);
      const issue = cardIssue(rule);
      if (issue) return { issue };
      if (sameRule(before, rule)) return { issue: '这条规则没有变化。' };
      cards.set(id, before.format === 2 ? toRule(rule) : checkCard(rule));
    }
    changed.add(id);
  }
  if (!cards.size) return { issue: '请至少保留 1 条规则。' };
  if (cards.size > 5) return { issue: '每套玩法最多 5 条规则，请先删除一条。' };
  if (!checkCards([...cards.values()])) return { issue: '规则不能重复，每套玩法最多 1 条天气规则。' };
  const result = Array.from(cards, ([id, card]) => ({ id, card }));
  if (result.length === rows.length && result.every(({ card }, i) => sameRule(card, rows[i].card)))
    return { issue: '玩法没有变化。' };
  return { rows: result, changedIds: [...changed], nextId };
}

const mobs = { boneArcher: '暗影骨弓手', patrolZombie: '亡灵巡逻兵', ironWarden: '铁甲重盾亡灵' };
const ores = { ironOre: '铁矿', coalOre: '煤矿' };
const update = (id, patch) => ({ op: 'update', id, patch });

export function validVisionTrigger(trigger) {
  // One second fits even the shortest legal timer. Never take an effect from context.
  return record(trigger, triggerFields, true) &&
    !cardIssue({ format: 2, trigger, condition: 'any', effect: { kind: 'vision', duration: 1 } });
}

export function freeChoices(rows, context = {}) {
  if (!checkRows(rows) || !(record(context, []) ||
      record(context, ['reason', 'targetId', 'duration', 'amount', 'mob', 'trigger'], true))) return [];
  const { reason, targetId, duration: seconds, amount: spawnAmount, mob: spawnMob, trigger: knownTrigger } = context;
  if (![undefined, 'vision', 'difficulty', 'amount', 'target'].includes(reason)) return [];
  if (Object.hasOwn(context, 'duration') &&
      (reason !== 'vision' || !Number.isInteger(seconds) || seconds < 1 || seconds > 30)) return [];
  if (Object.hasOwn(context, 'amount') &&
      (reason !== 'target' || !Number.isInteger(spawnAmount) || spawnAmount < 1 || spawnAmount > 3)) return [];
  if (Object.hasOwn(context, 'mob') && (reason !== 'target' || spawnAmount !== undefined ||
      typeof spawnMob !== 'string' || !Object.hasOwn(mobs, spawnMob))) return [];
  if (Object.hasOwn(context, 'trigger') &&
      (reason !== 'vision' || seconds !== undefined || !validVisionTrigger(knownTrigger))) return [];
  const targets = rows.map(({ id, card }, i) => ({ id, index: i + 1, ...toRule(card) }))
    .filter(row => targetId === undefined || row.id === targetId);
  if (!targets.length) return [];
  const choices = [];
  function offer(label, ops) {
    if (applyEdits(rows, ops).issue) return false;
    choices.push({ label, ops });
    return true;
  }

  const single = reason === 'target' || targetId !== undefined;
  if (reason === 'vision' || (!reason && !single)) {
    const source = targets.find(row => row.trigger.kind === 'mine') ?? targets[0];
    const night = { trigger: { kind: 'night' }, condition: 'any' };
    const dawn = { trigger: { kind: 'dawn' }, condition: 'any' };
    const same = source.trigger.kind === 'night' && source.condition === 'any' ? dawn : source;
    // Only try alternative durations when the player left the duration open.
    const durations = seconds === undefined ? [20, 25, 30, 15, 10, 5, 4, 3, 2, 1] : [seconds];
    const sources = knownTrigger ? [{ trigger: { ...knownTrigger }, condition: 'any' }] : [same, night];
    for (const { trigger, condition } of sources) {
      if (rows.length === 5) break;
      for (const duration of durations) {
        if (trigger.kind === 'every' && duration >= trigger.interval) continue;
        const card = { format: 2, trigger, condition, effect: { kind: 'vision', duration } };
        const label = describeCard(card).replace('，持续 ', ' ').replace(/。$/, '');
        if (offer(label, [{ op: 'add', card }])) break;
      }
    }
    if (reason) return choices;
  }

  for (const { id, index, trigger: t, effect: e } of targets) {
    const prefix = single || targets.filter(row => row.effect.kind === e.kind).length > 1 ? '第 ' + index + ' 条：' : '';
    const change = (label, patch) => offer(prefix + label, [update(id, patch)]);
    if (spawnMob) {
      if (e.kind === 'spawn') change('换成' + mobs[spawnMob], { effect: { mob: spawnMob } });
      continue;
    }
    if (e.kind === 'spawn') {
      const amount = spawnAmount ?? (!['difficulty', 'amount'].includes(reason) && e.amount === 3 ? 1 : 3);
      change('每次来 ' + amount + ' 只' + mobs[e.mob], { effect: { amount } });
      if (reason === 'difficulty' && t.kind === 'mine' && t.count > 1)
        change('每挖 ' + (t.count - 1) + ' 块就来一次', { trigger: { count: t.count - 1 } });
      if (reason === 'difficulty' && t.kind === 'every' && t.interval > 30)
        change('每隔 ' + (t.interval - 5) + ' 秒就来一次', { trigger: { interval: t.interval - 5 } });
    }
    if (spawnAmount !== undefined || reason === 'difficulty' || reason === 'amount') continue;
    if (e.effects) {
      const powers = editablePowers(e);
      const revise = (label,kind,fields) => change(label,{effect:{powers:{[kind]:fields}}});
      if (powers.teleport) {
        const distance = powers.teleport.distance === 12 ? 6 : Math.min(12,powers.teleport.distance+2);
        revise('向前传送 '+distance+' 格','teleport',{distance});
      }
      if (powers.transform) {
        const form = {wolf:'rabbit',rabbit:'cat',cat:'wolf'}[powers.transform.form];
        revise('变身为'+formNames[form],'transform',{form});
      }
      if (powers.rewind) {
        const seconds = powers.rewind.seconds === 10 ? 5 : powers.rewind.seconds+1;
        revise('时间倒流 '+seconds+' 秒','rewind',{seconds});
      }
    }
    if (e.kind === 'spawn') {
      const mob = { boneArcher: 'patrolZombie', patrolZombie: 'ironWarden', ironWarden: 'boneArcher' }[e.mob];
      change('换成' + mobs[mob], { effect: { mob } });
    } else if (e.kind === 'heal') {
      const amount = e.amount === 5 ? 10 : 5;
      change('每次回 ' + amount + ' 点血', { effect: { amount } });
      offer(prefix + '去掉回血', [{ op: 'remove', id }]);
    } else if (e.kind === 'drop') {
      const amount = e.amount % 3 + 1;
      change('每次额外掉落 ' + amount + ' 个', { effect: { amount } });
    } else if (e.kind === 'jump' || e.kind === 'speed') {
      const percent = e.percent < 50 ? e.percent + 5 : 40;
      change((e.kind === 'jump' ? '跳高 ' : '跑快 ') + percent + '%', { effect: { percent } });
    } else if (e.kind === 'weather' || e.kind === 'vision') {
      const max = e.kind === 'weather' ? 25 : Math.min(30, (t.interval ?? 31) - 1);
      const duration = e.duration < max ? Math.min(max, e.duration + 5) : Math.max(1, e.duration - 5);
      change((e.kind === 'weather' ? '天气' : '夜视') + '持续 ' + duration + ' 秒', { effect: { duration } });
    }
    if (t.kind !== 'mine' || !Object.hasOwn(ores, t.target)) continue;
    const group = targets.filter(row => row.trigger.kind === 'mine' && row.trigger.target === t.target);
    if (!single && group[0].id !== id) continue;
    const target = t.target === 'ironOre' ? 'coalOre' : 'ironOre';
    const affected = single ? group.filter(row => row.id === id) : group;
    const ops = affected.map(row => update(row.id, { trigger: { target } }));
    const reward = affected.some(row => row.effect.kind === 'drop')
      ? '，额外掉落改为' + (target === 'coalOre' ? '煤炭' : '铁矿') : '';
    offer((single ? prefix : '') + '把' + ores[t.target] + '换成' + ores[target] + reward, ops);
  }
  return choices;
}
