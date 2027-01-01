// One set of units for the editor, the model adapter and the authoritative simulation.
export const DEFAULT_RULES = Object.freeze({
  bedMinute: 10, digMs: 2500, firstChestSec: 100, chestIntervalSec: 180,
  towerDamage: 8, towerIntervalMs: 1500,
});

const field = (label, min, max, step) => Object.freeze({ label, min, max, step });
export const FIELDS = Object.freeze({
  bedMinute: field('剩余床自动消失', 5, 12, 1),
  digMs: field('连续拆床用时', 1500, 5000, 500),
  firstChestSec: field('首轮宝箱出现', 60, 120, 10),
  chestIntervalSec: field('后续宝箱间隔', 60, 180, 10),
  towerDamage: field('箭塔基础伤害', 4, 16, 1),
  towerIntervalMs: field('箭塔射击间隔', 1000, 3000, 500),
});
const keys = Object.keys(FIELDS);

export function checkRules(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(obj)) ||
    Reflect.ownKeys(obj).length !== keys.length) return null;
  const clean = {};
  for (const key of keys) {
    const {min, max, step} = FIELDS[key];
    const n = Object.getOwnPropertyDescriptor(obj, key)?.value;
    if (!Number.isSafeInteger(n) || n < min || n > max || (n - min) % step) return null;
    clean[key] = n;
  }
  return clean;
}

export function changedRules(from, to) {
  return Object.fromEntries(keys.filter(k => from[k] !== to[k]).map(k => [k, to[k]]));
}

export function chestTimes(rules) {
  return [0, 1, 2].map(i => rules.firstChestSec + i * rules.chestIntervalSec);
}

// Array ordering also specifies how simultaneous events are handled.
export const rulesFor = m => m.workshop?.rules ?? DEFAULT_RULES;
const stages = new Map();
export function workshopStages(rules) {
  if (stages.has(rules.bedMinute)) return stages.get(rules.bedMinute);
  const bed = rules.bedMinute * 60000;
  const table = [
    [bed - 30000, '30 秒后所有守护床消失', 'warning'],
    [bed, '所有守护床已消失，最后一命', 'bed'],
    [180000, '钻石矿加速', 'diamond'],
    [360000, '绿宝石矿加速', 'emerald'],
    [720000, '云雾开始收缩', 'storm'],
    [840000, '仅天宫安全', 'center'],
  ].sort((a, b) => a[0] - b[0]).map(Object.freeze);
  if (Number.isInteger(rules.bedMinute) && rules.bedMinute >= 5 && rules.bedMinute <= 12)
    stages.set(rules.bedMinute, Object.freeze(table));
  return table;
}
