// Saved block IDs. Placement never creates a fruit-bearing canopy.
export const PEACH_LEAVES_ID = 44;
export const RIPE_PEACH_ID = 45;
export const GLOWSTONE_ID = 46;
export const PEACH_CANOPY = Object.freeze([PEACH_LEAVES_ID, RIPE_PEACH_ID]);

export function wildlandHint(cell) {
  if (cell?.id===51) return '幸运方块 · 挖开有随机掉落';
  if (cell?.id===52) return '雷击木 · 可采集建造';
  if (cell?.id===47) return '紫水晶 · 可采集萤石';
  if (cell?.id === RIPE_PEACH_ID) return '采下仙桃 · 拾取回复 20 生命';
  if (cell?.id === PEACH_LEAVES_ID) return '桃花叶 · 可采集装饰';
  if (cell?.id === GLOWSTONE_ID) return '萤石 · 夜间自发光';
  return cell?.mineralHint ?? null;
}
