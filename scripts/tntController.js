import { protectedSnowCell } from './snow/layout.js';
import { arenaContains, arenaCanAffect } from './arenaRules.js';
import {
  igniteTntState, prepareTntDetonation, readTntState, settleOfflineTntPickup,
  stageOfflineTntPickup, TNT_DROP_REACH
} from './tntState.js';
import { getOfflineWorldScope } from './offlineWorld.js';
import { blockEditKey } from './multiplayer/blockEdits.js';

const ownerKey = name => String(name ?? '').trim().toUpperCase().slice(0, 16) || 'PLAYER';
const RETRY_MS = 300;
const ACTION_TIMEOUT_MS = 10000;
const MAX_SEEN_EXPLOSIONS = 256;
const EMPTY_TNT = readTntState();

export class TntController {
  #room = EMPTY_TNT;
  #pending = new Map();
  #retry = new Map();
  #seen = new Set();
  #effectReady = new Map();
  #clockOffset = 0;
  #activeDrops = null;
  #activeFuses = null;

  constructor({ world, player, mpClient, toolEffects, dropManager, hud, saveManager }) {
    Object.assign(this, { world, player, mpClient, toolEffects, dropManager, hud, saveManager });
    toolEffects.onTntIgnition = cell => this.ignite(cell);
    this.saveManager.onOfflineTntProfileHydrated = () => this.#retryPendingOffline();
    if (this.saveManager.profileHydrated) this.#retryPendingOffline();
  }

  #newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  #usesRoom() {
    return this.mpClient.hasSharedWorld || this.mpClient.connected;
  }

  get activeFuses() {
    return this.#usesRoom() ? this.#room.fuses : this.world.offlineTnt?.fuses ?? [];
  }

  #commitOffline(next, edits = []) {
    const previous = this.world.offlineTnt;
    this.world.offlineTnt = next;
    if (!this.mpClient.saveLocalCastleWorld(edits.map(edit => ({ ...edit, id: edit.blockId })))) {
      this.world.offlineTnt = previous;
      return false;
    }
    this.mpClient.applyTntEdits(edits);
    return true;
  }

  ignite(cell) {
    if (!this.player.isActive || !this.saveManager.profileHydrated ||
        this.world.canEditTerrain?.(cell.x, cell.y, cell.z, this.player.position) === false) return false;
    if (this.#usesRoom()) {
      if (!this.mpClient.connected) return false;
      const key = blockEditKey(cell);
      if (this.#pending.has(key)) return false;
      const requestId = this.#newId();
      this.#pending.set(key, { requestId, expiresAt: Date.now() + ACTION_TIMEOUT_MS });
      this.mpClient.sendTntAction({ type: 'tnt_ignite', requestId, cell }, true);
      return true;
    }

    if (!this.mpClient.canUseOfflineTnt()) return false;
    const state = this.world.offlineTnt ?? readTntState();
    const next = igniteTntState(state, this.#newId(), cell, ownerKey(this.player.playerName), Date.now());
    if (!next || !this.#commitOffline(next, [{ ...cell, blockId: 0 }])) {
      this.hud.showToast('⚠️ TNT 点燃未保存，请重试');
      return false;
    }
    this.hud.showToast('🧨 TNT 已点燃！2.5 秒后爆炸，快退后！');
    return true;
  }

  receiveSnapshot(snapshot) {
    this.#room = readTntState(snapshot);
    if (Number.isFinite(snapshot?.serverNow)) this.#clockOffset = snapshot.serverNow - Date.now();
    this.player.applyTntCollected?.(snapshot?.collected);
  }

  receiveIgnition({ requestId, ok }) {
    for (const [key, record] of this.#pending) {
      if (record.requestId !== requestId) continue;
      this.#pending.delete(key);
      if (ok) this.hud.showToast('🧨 TNT 已点燃！2.5 秒后爆炸，快退后！');
      else this.hud.showToast('⚠️ TNT 未能点燃，请重试');
      break;
    }
  }

  receiveExplosion({ fuse }) {
    if (!fuse || this.#seen.has(fuse.id)) return;
    this.#seen.add(fuse.id);
    if (this.#seen.size > MAX_SEEN_EXPLOSIONS) this.#seen.delete(this.#seen.values().next().value);
    // Each client resolves its own blast exposure, independent of ownership and PvP.
    const team=this.mpClient.team, {x,y,z}=fuse;
    const exposure=!team?.state?.busy || (team.state.duel?.phase==='fight')===
      arenaContains(this.player.world.arenaSite,x,y,z) && !['countdown','pause'].includes(team.state.duel?.phase);
    this.toolEffects.showTntExplosion(fuse,this.player,{damageSelf:exposure});
  }

  onDisconnect() {
    this.#pending.clear();
    this.#retry.clear();
    this.#effectReady.clear();
  }

  #allowRetry(key, now) {
    if ((this.#retry.get(key) ?? 0) > now) return false;
    this.#retry.set(key, now + RETRY_MS);
    return true;
  }

  #updateVisuals(state, now, room) {
    if (this.#activeFuses !== state.fuses) {
      this.#activeFuses = state.fuses;
      this.toolEffects.syncTntFuses(room
        ? state.fuses.map(fuse => ({ ...fuse, dueAt: fuse.dueAt - this.#clockOffset }))
        : state.fuses);
    }
    const owner = ownerKey(this.player.playerName);
    const drops = state.drops.filter(drop => drop.expiresAt > now && drop.owner === owner);
    const ids = drops.map(drop => drop.id).join(',');
    if (ids !== this.#activeDrops) {
      this.#activeDrops = ids;
      this.dropManager.applyTntDrops(drops);
    }
    return drops;
  }

  update(dt) {
    const room = this.#usesRoom();
    const localNow = Date.now();
    const now = localNow + (room ? this.#clockOffset : 0);
    const state = room ? this.#room : this.world.offlineTnt ?? EMPTY_TNT;
    const drops = this.#updateVisuals(state, now, room);
    for (const [key, record] of this.#pending) if (record.expiresAt <= localNow) this.#pending.delete(key);
    for (const [key, expiresAt] of this.#retry) if (expiresAt <= localNow) this.#retry.delete(key);

    this.dropManager.animateTntDrops(dt, this.player?.isActive && !this.player?.isDead ? this.player.position : null);
    if (!this.saveManager.profileHydrated) return;
    if (room && this.mpClient.connected) {
      if (this.mpClient.isHost) {
        const effect = state.effects[0];
        if (effect) {
          this.#updateEffect(effect, localNow);
        } else {
          this.#effectReady.clear();
          const fuse = state.fuses.find(item => item.dueAt <= now);
          if (fuse && this.#allowRetry(fuse.id, localNow)) {
            this.mpClient.sendTntAction({
              type: 'tnt_detonate', id: fuse.id, ...this.toolEffects.planTntExplosion(fuse),
              hits: this.toolEffects.planTntDamage(fuse)
            });
          }
        }
      }
      const drop = this.#findNearbyDrop(drops);
      if (drop && this.#allowRetry(drop.id, localNow)) {
        this.mpClient.sendTntAction({ type: 'tnt_pickup', id: drop.id }, true);
      }
    } else if (!room && this.mpClient.canUseOfflineTnt()) {
      this.#updateOffline(state, drops, now);
    }
  }

  #updateEffect(effect, now) {
    const id = effect.fuse.id;
    if (!this.#allowRetry('damage:' + id, now)) return;
    const started = this.#effectReady.get(id) ?? now;
    this.#effectReady.set(id, started);
    const recovering = this.mpClient.selfId !== effect.hostId;
    const ids = this.toolEffects.applyTntDamage(effect, this.player, {
      recovering,
      attacker: {
        attackerId: null, attackerName: effect.fuse.owner, attackerProfileKey: effect.fuse.owner
      }
    });
    // A restored guard can appear on the next castle update after host handoff.
    if (now - started >= 4000) {
      for (const hit of effect.hits) if (!ids.includes(hit.id)) ids.push(hit.id);
    }
    if (ids.length) this.mpClient.sendTntAction({ type: 'tnt_damage_ack', id, ids });
  }

  #findNearbyDrop(drops) {
    if (!this.player.isActive || this.player.isDead) return null;
    const { x, y, z } = this.player.position;
    return drops.find(drop => Math.hypot(x - drop.x, y - 0.95 - drop.y, z - drop.z) <= TNT_DROP_REACH);
  }

  #retryPendingOffline() {
    if (!this.saveManager.profileHydrated || this.#usesRoom() || !this.mpClient.canUseOfflineTnt()) return;
    const state = this.world.offlineTnt ?? EMPTY_TNT;
    this.#settlePendingOfflinePickups(state, Date.now(), true);
  }

  #settleOfflinePickup(claim) {
    const state = this.world.offlineTnt ?? EMPTY_TNT;
    const pending = state.pendingPickups.find(item =>
      item.dropId === claim.dropId && item.owner === claim.owner && item.world === claim.world);
    if (!pending) return true;
    if (!this.saveManager.commitOfflineTntPickup?.(pending)) return false;
    const settled = settleOfflineTntPickup(state, pending);
    return Boolean(settled && this.#commitOffline(settled));
  }

  #settlePendingOfflinePickups(state, now, force = false) {
    const owner = ownerKey(this.player.playerName);
    const world = getOfflineWorldScope();
    const pending = [...(state.pendingPickups ?? [])];
    for (const claim of pending) {
      if (claim.owner !== owner || claim.world !== world) continue;
      const retryKey = `offline-pickup:${claim.world}:${claim.owner}:${claim.dropId}`;
      if (!force && !this.#allowRetry(retryKey, now)) continue;
      if (!this.#settleOfflinePickup(claim)) break;
    }
    return this.world.offlineTnt ?? state;
  }

  #stageOfflinePickup(state, drop, now) {
    const queued = stageOfflineTntPickup(
      state,
      drop,
      ownerKey(this.player.playerName),
      getOfflineWorldScope(),
      now
    );
    if (!queued) return false;
    if (queued.changed && !this.#commitOffline(queued.state)) return false;
    return this.#settleOfflinePickup(queued.claim);
  }

  #updateOffline(state, drops, now) {
    state = this.#settlePendingOfflinePickups(state, now);
    const fuse = state.fuses.find(item => item.dueAt <= now);
    if (fuse && this.#allowRetry(fuse.id, now)) {
      const { cells, loot } = this.toolEffects.planTntExplosion(fuse);
      const blast = prepareTntDetonation(state, fuse, cells, loot, () => this.#newId(), now,
        cell => protectedSnowCell(cell.x, cell.y, cell.z) || !arenaCanAffect(this.world.arenaSite, fuse, cell));
      if (blast && this.#commitOffline(blast.state, blast.edits)) {
        const ownsFuse = ownerKey(this.player.playerName) === fuse.owner;
        this.toolEffects.showTntExplosion(fuse, this.player, {
          damageMobs: true, damageSelf: ownsFuse,
          attacker: {
            attackerId: ownsFuse ? 'local' : null,
            attackerName: fuse.owner,
            attackerProfileKey: fuse.owner
          }
        });
      }
      return;
    }
    // Finish the held claim before recording another pickup for the same owner.
    if (state.pendingPickups?.some(item =>
      item.owner === ownerKey(this.player.playerName) && item.world === getOfflineWorldScope())) return;
    const drop = this.#findNearbyDrop(drops)?.id;
    const unclaimed = state.drops.find(item => item.id === drop);
    if (unclaimed && this.#allowRetry(unclaimed.id, now)) {
      this.#stageOfflinePickup(state, unclaimed, now);
    }
  }
}
