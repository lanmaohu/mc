// Shared by the local editor, model response validator and simulation.
const fields = ['when', 'interval', 'half', 'effect', 'percent', 'duration'];
const events = { night: '入夜时', dawn: '天亮时', hurt: '受伤时' };
const effects = { speed: '加速', jump: '跳跃高度提升', vision: '夜视' };
const inRange = (n, min, max, step = 1) =>
  Number.isInteger(n) && n >= min && n <= max && n % step === 0;

export function checkCard(value) {
  if (!value || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== fields.length ||
      !fields.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'))) return null;

  const { when, interval, half, effect, percent, duration } = value;
  if (typeof half !== 'boolean' || !inRange(duration, 1, 30)) return null;
  if (when === 'every') {
    if (!inRange(interval, 5, 120, 5) || duration >= interval) return null;
  } else if (typeof when !== 'string' || !Object.hasOwn(events, when) || interval !== 0) return null;
  if (typeof effect !== 'string' || !Object.hasOwn(effects, effect) ||
      (effect === 'vision' ? percent !== 0 : !inRange(percent, 10, 50, 5))) return null;
  return { when, interval, half, effect, percent, duration };
}

export function checkCards(value) {
  if (!Array.isArray(value) || value.length > 5 || Reflect.ownKeys(value).length !== value.length + 1) return null;
  const cards = [];
  for (let i = 0; i < value.length; i++) {
    const card = checkCard(Object.getOwnPropertyDescriptor(value, i)?.value);
    if (!card || cards.some(other => fields.every(key => other[key] === card[key]))) return null;
    cards.push(card);
  }
  return cards;
}

export function describeCard(card) {
  const trigger = card.when === 'every' ? '每隔 ' + card.interval + ' 秒' : events[card.when];
  const condition = card.half ? '，若生命不高于一半' : '';
  const amount = card.effect === 'vision' ? '' : ' ' + card.percent + '%';
  return trigger + condition + '，' + effects[card.effect] + amount + '，持续 ' + card.duration + ' 秒。';
}

// Consume the entire clause. Never ignore an unknown condition or guess a missing amount.
const triggers = [
  ['every', /^每(?:隔|过)?(\d{1,3})秒(?:钟)?(?:一次)?/],
  ['night', /^(?:入夜|天黑|日落|夜幕降临|夜晚来临)(?:时|后)?/],
  ['dawn', /^(?:天亮|日出|黎明|破晓|清晨)(?:时|后)?/],
  ['hurt', /^(?:受伤|受到伤害|受击|掉血|被击中)(?:时|后)?/],
];
const halfHealth = /^(?:若|如果|当|只在|仅在)?(?:半血(?:或以下|及以下|以下)?|(?:生命值?|血量)(?:不高于|不超过|小于等于|低于等于|≤|<=)(?:一半|50%|半血))(?:时)?(?:[,，]?(?:则|就))?[,，]?/;
const outcomes = [
  ['speed', /^(?:加速|提速|跑得更?快|(?:移动速度|移速|速度)(?:提升|增加|提高)?)\+?(\d{1,2})%/],
  ['jump', /^(?:跳得更?高|(?:跳跃高度|跳跃|跳高)(?:提升|增加|提高)?)\+?(\d{1,2})%/],
  ['vision', /^夜视(?:效果)?/],
];

function parseClause(text) {
  const before = text.match(halfHealth);
  if (before) text = text.slice(before[0].length);
  for (const [when, trigger] of triggers) {
    const start = text.match(trigger);
    if (!start) continue;
    text = text.slice(start[0].length).replace(/^[,，]/, '');
    const after = !before && text.match(halfHealth);
    if (after) text = text.slice(after[0].length);
    text = text.replace(/^(?:获得|开启|触发)/, '');
    const prefix = text.match(/^(\d{1,2})秒(?:钟)?的?/);
    if (prefix) text = text.slice(prefix[0].length);
    for (const [effect, pattern] of outcomes) {
      const outcome = text.match(pattern);
      if (!outcome) continue;
      const tail = text.slice(outcome[0].length);
      if (prefix && tail) return null;
      const duration = prefix ?? tail.match(/^[,，]?(?:持续|维持)?(\d{1,2})秒(?:钟)?$/);
      if (!duration) return null;
      return checkCard({
        when, interval: Number(start[1] ?? 0), half: Boolean(before || after),
        effect, percent: Number(outcome[1] ?? 0), duration: Number(duration[1]),
      });
    }
    return null;
  }
  return null;
}

export function parseLocal(text) {
  const fail = issue => ({ cards: [], issues: [issue] });
  if (typeof text !== 'string' || !text.trim()) return fail('请先写下想要的规则，或选择一个示例。');
  const clauses = text.split(/[；;。\n\r]+/).map(s => s.trim()).filter(Boolean);
  if (!clauses.length || clauses.length > 5) return fail('每次请写 1 至 5 条规则，用分号分隔。');
  const cards = [];
  for (const clause of clauses) {
    const normalized = clause.replace(/\s+/g, '').replace(/[０-９％＋]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    const card = parseClause(normalized);
    if (!card) return fail('第 ' + (cards.length + 1) + ' 条的句式或数值不支持，请参照示例或手动调整。');
    cards.push(card);
  }
  return checkCards(cards) ? { cards, issues: [] } : fail('规则重复了，请合并相同的描述。');
}
