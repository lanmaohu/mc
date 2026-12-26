export function unlocks(record = {}) {
  const won = record && record.won === true;
  const escorted = record && record.escorted === true;
  return {
    cup: won,
    flag: escorted,
    title: won && escorted
  };
}

export function placementError({
  unlocked = false,
  placed = false,
  occupied = true,
  supported = false,
  protectedArea = true,
  reachable = false
} = {}) {
  if (unlocked !== true) return '尚未解锁这件收藏';
  if (placed === true) return '这件收藏已经陈列';
  if (occupied === true) return '落点已被建筑占用';
  if (supported !== true) return '落点下方没有支撑';
  if (protectedArea === true) return '落点位于保护区或通路内';
  if (reachable !== true) return '落点必须是可到达的安全空位';
  return '';
}
