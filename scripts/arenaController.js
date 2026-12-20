import {
  ARENA_DEPTH, ARENA_WIDTH, arenaCanEdit, arenaContains, arenaProtects,
  buildArenaEdits, createArenaSite, readArenaSite
} from './arenaRules.js';
import { bedParts } from './bedState.js';
import { hasWorldEdit, readOfflineArena, trackArenaEdit } from './offlineWorld.js';

function isSameSite(a, b) {
  return a && b && a.x === b.x && a.y === b.y && a.z === b.z;
}

export class ArenaController {
  #source = null;
  #inside = false;
  #searchAt = 0;
  #resetPending = false;
  #status;

  constructor(world, player, mpClient, hud) {
    Object.assign(this, { world, player, mpClient, hud });
    this.#status = globalThis.document?.getElementById('arena-status');
  }

  get round() { return this.world.arenaRound; }

  #positionInside() {
    const { x, y, z } = this.player.position;
    return arenaContains(this.world.arenaSite, x, y, z);
  }

  #setInside(inside) {
    if (this.#inside !== inside && this.#status) {
      this.#status.hidden = !inside;
      this.#status.textContent = inside ? '竞技场 · 友伤已开启' : '';
    }
    this.#inside = inside;
    this.mpClient.bowCombat?.setArenaInside(inside);
  }

  #setArena(site, round) {
    this.world.arenaSite = site;
    this.world.arenaRound = round;
  }

  #announce(site) {
    const x = site.x + ARENA_WIDTH / 2;
    const z = site.z + ARENA_DEPTH / 2;
    this.hud?.showBanner?.('竞技场已开放', `中心坐标 X ${x}，Z ${z}，可从东门或西门进入。`, 'info', 4500);
  }

  receiveRoom(raw, { reset = false } = {}) {
    const site = readArenaSite(raw?.site);
    const round = raw?.round;
    const previous = this.#source === 'room' && isSameSite(site, this.world.arenaSite);
    if (previous && (round < this.round || (reset && round === this.round))) return false;
    if (!site || !Number.isSafeInteger(round) || round < 1) {
      if (reset) return false;
      this.#source = 'room';
      this.#setArena(null, undefined);
      this.#setInside(false);
      return true;
    }
    this.#source = 'room';
    this.#setArena(site, round);
    this.#setInside(typeof raw.inside === 'boolean' ? raw.inside : this.#positionInside());
    if (!previous) this.#announce(site);
    if (reset && this.#inside) this.#announceReset();
    return true;
  }

  disconnect() { this.#setInside(false); }

  #controlsCell({ x, y, z }) {
    const site = this.world.arenaSite;
    return arenaCanEdit(site, x, y, z) || arenaProtects(site, x, y, z);
  }

  stampEdit(edit) {
    return this.#controlsCell(edit) ? { ...edit, arenaRound: this.round } : edit;
  }

  canOverlay(edit) {
    return !this.#controlsCell(edit) || (edit.arenaRound === this.round &&
      arenaCanEdit(this.world.arenaSite, edit.x, edit.y, edit.z));
  }

  restoreOffline(raw) {
    this.#source = 'offline';
    this.#searchAt = 0;
    this.#resetPending = false;
    const arena = readOfflineArena(raw);
    this.world.offlineArena = arena;
    this.#setArena(arena?.site ?? null, arena?.round);
    this.#setInside(this.#positionInside());
    if (arena) this.#announce(arena.site);
  }

  recordOffline(edit) { trackArenaEdit(this.world.offlineArena, edit); }

  #generateOffline() {
    const now = Date.now();
    if (now < this.#searchAt) return;
    this.#searchAt = now + 10000;
    const { world, player } = this;
    const getBlockId = world.getTerrainBlockId.bind(world);
    const site = createArenaSite({
      getBlockId,
      isEdited: (x, y, z) => hasWorldEdit(world, { x, y, z }),
      isReserved: (x, y, z) => player.isActive && !player.isDead &&
        Math.abs(player.position.x - x) < 1 && Math.abs(player.position.z - z) < 1 &&
        y >= player.position.y - 2 && y <= player.position.y + 1
    });
    if (!site) return;
    const edits = buildArenaEdits(site, getBlockId);
    world.offlineArena = { site, round: 1, temporary: new Map() };
    if (!this.mpClient.saveLocalCastleWorld(edits)) {
      world.offlineArena = null;
      return;
    }
    this.#setArena(site, 1);
    this.mpClient.applyArenaEdits(edits);
    this.#announce(site);
  }

  update() {
    if (this.mpClient.connected && this.#source === 'room') {
      this.#setInside(this.#positionInside());
      return;
    }
    if (this.#source !== 'offline' || !this.mpClient.canUseOfflineTnt()) return;
    if (!this.world.offlineArena) this.#generateOffline();
    this.#setInside(this.#positionInside());
    if (this.#resetPending) this.#resetOfflineRound();
  }

  onDeath() {
    if (!this.#positionInside()) return;
    if (this.mpClient.connected) {
      this.mpClient.syncArenaDeath();
    } else if (this.#source === 'offline' && this.mpClient.canUseOfflineTnt()) {
      this.#resetPending = true;
      this.#resetOfflineRound();
    }
  }

  #announceReset() { this.hud?.showToast?.('竞技场本轮的临时方块已清空', 2200); }

  #resetOfflineRound() {
    const { world } = this;
    const previous = world.offlineArena;
    if (!previous) return;
    const { site, round, temporary } = previous;
    const edits = [...temporary.values()].map(cell => ({ ...cell, blockId: 0 }));
    const inside = cell => arenaCanEdit(site, cell.x, cell.y, cell.z);
    const { offlineBeds, offlineTnt, offlinePollution } = world;
    if (offlineBeds) {
      const beds = offlineBeds.beds.filter(bed => !bedParts(bed).some(inside));
      const bedIds = new Set(beds.map(bed => bed.id));
      world.offlineBeds = { ...offlineBeds, beds, claims: offlineBeds.claims.filter(claim => bedIds.has(claim.bed)) };
    }
    if (offlineTnt) {
      world.offlineTnt = {
        ...offlineTnt,
        fuses: offlineTnt.fuses.filter(fuse => !inside(fuse)),
        effects: offlineTnt.effects.filter(effect => !inside(effect.fuse))
      };
    }
    if (offlinePollution) {
      world.offlinePollution = {
        ...offlinePollution,
        jobs: offlinePollution.jobs.filter(job => !inside(job.position)),
        transactions: offlinePollution.transactions.filter(transaction => transaction.delta > 0 || !inside(transaction.position))
      };
    }
    world.offlineArena = { site, round: round + 1, temporary: new Map() };
    if (!this.mpClient.saveLocalCastleWorld(edits)) {
      Object.assign(world, { offlineArena: previous, offlineBeds, offlineTnt, offlinePollution });
      return;
    }
    this.#resetPending = false;
    this.#setArena(site, round + 1);
    this.mpClient.applyArenaEdits(edits);
    this.#announceReset();
  }
}
