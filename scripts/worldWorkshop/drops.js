const names = {coal:'煤炭', iron:'铁矿', tree:'原木', stone:'石头'};
export function inPickupRange({x,y,z}, player) {
  return Math.hypot(x-player.x, y-(player.y-0.9), z-player.z) <= 2.5;
}

// Each instance is private to one author and one run. Keep only the rolling
// allowance outside the instance. Pending items cannot survive a replacement.
export function createDrops({runId, limits, now = Date.now, random = Math.random}) {
  const items = new Map();
  let serial = 0;
  function expire() {
    const time = now();
    for (const [key, drop] of items) if (drop.expires <= time) items.delete(key);
  }
  function roll({item, amount, chance}, {source, kind, target, x, y, z}) {
    const allowed = kind === 'kill' ? ['coal','tree','stone'].includes(item) :
      kind === 'mine' && ((target === 'ironOre' && item === 'iron') || (target === 'coalOre' && item === 'coal'));
    if (!allowed || source !== 'natural' || ![x,y,z].every(Number.isFinite) ||
        !Number.isInteger(amount) || amount < 1 || amount > 3 ||
        !Number.isInteger(chance) || chance < 10 || chance > 100 || chance % 10)
      return {ok:false, message:'这个目标无法获得额外掉落'};
    const time = now();
    const history = limits.drops = (limits.drops ?? []).filter(d => time-d.time < 60000);
    if (history.length >= 12 || history.reduce((sum,d) => sum+d.amount, amount) > 24)
      return {ok:false, message:'本分钟掉落额度不足'};
    if (random() * 100 >= chance) return {ok:false, message:'这次没有抽中额外掉落'};
    const id = runId + ':' + ++serial;
    history.push({time, amount});
    items.set(id, {id,item,amount,x,y,z,expires:time+30000});
    return {ok:true, message:'额外掉落 '+names[item]+' ×'+amount+'，仅你可拾取'};
  }
  function pickup(id, position, commit) {
    expire();
    const drop = items.get(id);
    if (!drop || !inPickupRange(drop,position)) return {ok:false, reason:'unavailable'};
    const receipt = commit(drop);
    if (receipt?.ok) items.delete(id);
    return receipt;
  }
  return {roll, pickup, list() { expire(); return [...items.values()]; }};
}

export function saveSoloDrop(mp, player, {item, amount}) {
  const profile = mp.offlineProfile?.();
  if (!profile || !Number.isSafeInteger(profile.payload.inventory[item]+amount)) return {ok:false};
  profile.payload.inventory[item] += amount;
  if (!mp.saveLocalCastleWorld(undefined,profile)) return {ok:false};
  player.addResource(item,amount);
  return {ok:true};
}
