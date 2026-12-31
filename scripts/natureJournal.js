import { hasArrived } from './rallyView.js';

// Keep the exact key used by pre-sync browsers. Solo and each room/owner
// must stay separate even when the display name is identical.
export function journalScope(game,solo,name) {
  return 'mc:quest-tab:' + JSON.stringify([game?.room ?? (solo ? 'solo' : 'default'),
    game?.owner, name?.trim().toUpperCase()]);
}

export const scenery = {
  peach: { name: '落英桃林', clue: '找粉色树冠，挖下带果的树叶可获得仙桃。' },
  pond: { name: '流萤水岸', clue: '沿芦苇寻找睡莲，黄昏后水面会亮起萤火。' },
  pine: { name: '霜雪松林', clue: '登上白色雪坡，寻找顶着积雪的深绿松枝。' },
  vein: { name: '萤石矿脉', clue: '找到青色晶簇，挖开一层土或沙就能采到萤石。' }
};

const distance2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;

// Never round a player just outside the three-block discovery radius into it.
export function scenicDistance(position, site) {
  return Math.ceil(Math.sqrt(distance2(position, site)));
}

// Locations come from already-rendered, unedited terrain. No scanning new chunks
// or sending a player's route to the room. Only IDs sync. The last actual visit
// per type stays on this device, separate from the legacy discovery list.
export class NatureJournal {
  nearest = new Map();
  visits = new Map();
  seen = new Set();
  nearby = [];
  cooldown = 0;

  reset() {
    this.visits.clear();
    this.nearest.clear();
    this.nearby.length = 0;
    this.seen.clear();
    this.key = null;
    this.temporary = false;
    this.cooldown = 0;
  }

  scan(world, position, profile, discover, remote) {
    const key = 'mc:nature:' + world.params.seed + ':' + profile;
    if (this.key !== key) {
      this.reset();
      this.key = key;
      try {
        const ids = JSON.parse(localStorage.getItem(key));
        if (Array.isArray(ids)) this.seen = new Set(ids.filter(id => typeof id === 'string' && Object.hasOwn(scenery, id)));
        const stored = JSON.parse(localStorage.getItem(key + ':visits'));
        for (const id of this.seen) {
          const point = stored?.[id];
          if (Number.isSafeInteger(point?.x) && Number.isFinite(point.y) && Number.isSafeInteger(point.z)) {
            this.visits.set(id, { x: point.x, y: point.y, z: point.z });
          }
        }
      } catch { this.temporary = true; }
    }
    // Load cross-device visits before checking the player's current position.
    // Otherwise spawning at a known site announces it a second time.
    const restored = this.#restore(remote);
    this.nearest.clear();
    this.nearby.length = 0;
    for (const chunk of world.children) {
      if (!chunk.loaded || !chunk.natureSites) continue;
      for (const site of chunk.natureSites.values()) {
        const d2 = distance2(site, position);
        const prev = this.nearest.get(site.type);
        if (!prev || d2 < distance2(prev, position)) this.nearest.set(site.type, site);
        if (d2 <= 22 ** 2 && Math.abs(site.y - position.y) <= 12) this.nearby.push(site);
      }
    }
    this.nearby.sort((a, b) => distance2(a, position) - distance2(b, position));
    let changed = false;
    for (const [id, point] of this.visits) {
      // Only discard a site after its chunk loads and confirms it has changed.
      if (!this.resolve(world, { ...point, id, kind:'nature' })) {
        this.visits.delete(id);
        changed = true;
      }
    }
    const found = [], arrived = new Set();
    for (const site of this.nearby) {
      if (arrived.has(site.type) || !hasArrived(position, site)) continue;
      // Prefer a reachable site to another one directly above or below the player.
      arrived.add(site.type);
      this.nearest.set(site.type,site);
      if (!discover) continue;
      const last = this.visits.get(site.type);
      const { x, y, z } = site;
      if (!last || x !== last.x || y !== last.y || z !== last.z) {
        this.visits.set(site.type, { x, y, z });
        changed = true;
      }
      if (this.seen.has(site.type)) continue;
      this.seen.add(site.type);
      found.push(site.type);
    }
    if (restored || found.length || changed) this.#save();
    return found;
  }

  #restore(remote) {
    const count = this.seen.size;
    if (Array.isArray(remote)) for (const id of remote) {
      if (typeof id === 'string' && Object.hasOwn(scenery,id)) this.seen.add(id);
    }
    return this.seen.size !== count;
  }

  #save() {
    if (!this.key) return;
    try {
      localStorage.setItem(this.key, JSON.stringify([...this.seen]));
      localStorage.setItem(this.key + ':visits', JSON.stringify(Object.fromEntries(this.visits)));
      this.temporary = false;
    } catch { this.temporary = true; }
  }

  merge(remote) {
    if (this.#restore(remote)) this.#save();
    return this.missing(remote);
  }

  missing(remote) {
    return [...this.seen].filter(id => !Array.isArray(remote) || !remote.includes(id));
  }

  // Keep the chosen target fixed even if a closer one loads while walking.
  resolve(world, selected) {
    if (selected?.kind !== 'nature' || !Object.hasOwn(scenery, selected.id)) return null;
    const { chunk, block } = world.worldToChunkCoords(selected.x, 0, selected.z);
    const area = world.getChunk(chunk.x, chunk.z);
    if (area?.loaded) {
      const site = area.natureSites?.get(block.x * area.size.width + block.z);
      if (site?.type !== selected.id || site.y !== selected.y) return null;
    }
    return { ...selected, name: scenery[selected.id].name, loaded: !!area?.loaded };
  }
}
