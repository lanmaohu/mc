import { protectedSnowCell } from './snow/layout.js';
import { arenaCanEdit, arenaProtects } from './arenaRules.js';
import { blockEditKey } from './multiplayer/blockEdits.js';
import { POLLUTION_BLOCK_ID, isPollutionPosition, pollutionReadCells } from './pollutionRules.js';
import { newPollutionJob, readPollutionState, settlePollutionJob } from './pollutionState.js';

const ownerOf = name => String(name ?? '').trim().toUpperCase().slice(0, 16) || 'PLAYER';
const empty = readPollutionState();
const makeId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
  byte.toString(16).padStart(2, '0')).join('');

export class PollutionController {
  #online = empty;
  #serverOffset = 0;
  #pending = null;
  #nextUpdateAt = 0;

  constructor({ world, player, mpClient, saveManager, hud }) {
    Object.assign(this, { world, player, mpClient, saveManager, hud });
    player.onPollutionAction = (action, target) => this.act(action, target);
  }

  #roomMode() { return this.mpClient.connected || this.mpClient.hasSharedWorld; }

  get actionPending() { return this.#pending !== null; }

  act(action, target) {
    if (!this.player.isActive || this.player.isDead || !isPollutionPosition(target) || !this.saveManager.profileHydrated) {
      return false;
    }
    return this.#roomMode() ? this.#actOnline(action, target) : this.#actOffline(action, target);
  }

  #actOnline(action, target) {
    if (this.#pending || this.mpClient.monsterBlockController?.actionPending || !this.mpClient.isPollutionProfileReady() ||
        this.mpClient.isWeaponUpgradePending() || this.mpClient.isDoorActionPending()) return false;
    const name = this.player.playerName;
    const payload = {
      type: 'pollution_action', action, target, requestId: makeId(),
      ...this.mpClient.prepareProfileSave({ ...this.player.serializeProgress(), name, updatedAt: Date.now() })
    };
    const pending = { payload, retryAt: Date.now() + 2000, attempts: 1, socket: this.mpClient.socket };
    this.#pending = pending;
    this.mpClient.sendPollutionAction(payload, true);
    return true;
  }

  receiveSnapshot(snapshot) {
    this.#online = readPollutionState(snapshot);
    if (Number.isFinite(snapshot?.serverNow)) this.#serverOffset = snapshot.serverNow - Date.now();
  }

  receiveResult(result) {
    const pending = this.#pending;
    if (!pending || result.requestId !== pending.payload.requestId) return;
    this.#pending = null;
    if (ownerOf(this.player.playerName) !== ownerOf(pending.payload.name)) return;
    this.player.applyPollutionLedger(result.ledger);
    this.#showResult(pending.payload.action, result.ok);
  }

  onInit(message) {
    const pending = this.#pending;
    if (!pending) return;
    const receipt = message.pollutionReceipt;
    this.receiveResult({
      requestId: pending.payload.requestId, ledger: message.savedProfile?.pollutionLedger,
      ok: message.saveSessionResumed && receipt?.id === pending.payload.requestId
    });
  }

  #showResult(action, ok) {
    if (!ok) {
      this.hud.showToast('污染方块操作未保存，请重试。', 1800);
    } else if (action === 'place') {
      this.player.sound?.playBlockPlace();
    } else {
      this.player.sound?.playBlockBreak();
    }
  }

  #commitOffline(state, edits = [], updateTerrain = true) {
    const previous = this.world.offlinePollution;
    this.world.offlinePollution = state;
    if (!this.mpClient.saveLocalCastleWorld(edits)) {
      this.world.offlinePollution = previous;
      return false;
    }
    if (updateTerrain) this.mpClient.applyTntEdits(edits);
    return true;
  }

  #actOffline(action, target) {
    if (!this.mpClient.canUseOfflineTnt() ||
        !this.world.canEditTerrain(target.x, target.y, target.z, this.player.position)) return false;
    const state = this.world.offlinePollution ?? empty;
    const owner = ownerOf(this.player.playerName);
    if (state.transactions.some(item => item.owner === owner)) return false;
    const place = action === 'place';
    const existing = this.world.getTerrainBlockId(target.x, target.y, target.z);
    if (place ? existing !== 0 || this.player.inventory.pollution < 1 : existing !== POLLUTION_BLOCK_ID) return false;
    if (!this.saveManager.stageOfflinePollution()) {
      this.#showResult(action, false);
      return false;
    }
    const id = makeId();
    const transaction = { id, owner, position: target, delta: place ? -1 : 1 };
    const jobs = state.jobs.filter(job => blockEditKey(job.position) !== blockEditKey(target));
    if (place) jobs.push(newPollutionJob(id, target, crypto.getRandomValues(new Uint32Array(1))[0], Date.now()));
    const ok = this.#commitOffline(
      { jobs, transactions: [...state.transactions, transaction] },
      [{ ...target, blockId: place ? POLLUTION_BLOCK_ID : 0 }],
      false
    );
    if (ok && this.#reconcileOffline()) return true;
    if (ok && !this.#commitOffline(state, [{ ...target, blockId: existing }], false)) {
      this.hud.showToast('污染方块暂未确认，存档恢复后会自动处理。', 2200);
      return false;
    }
    this.#showResult(action, false);
    return false;
  }

  #reconcileOffline() {
    const state = this.world.offlinePollution ?? empty;
    const owner = ownerOf(this.player.playerName);
    const transaction = state.transactions.find(item => item.owner === owner);
    if (!transaction) return false;
    const mining = transaction.delta > 0;
    const { x, y, z } = transaction.position;
    const current = this.world.getTerrainBlockId(x, y, z);
    const before = mining ? POLLUTION_BLOCK_ID : 0;
    const after = mining ? 0 : POLLUTION_BLOCK_ID;
    const cleared = { ...state, transactions: state.transactions.filter(item => item !== transaction) };
    if (current !== before && current !== after) {
      this.#commitOffline({ ...cleared, jobs: cleared.jobs.filter(job => job.id !== transaction.id) });
      return false;
    }
    const applied = this.saveManager.commitOfflinePollution(transaction);
    if (applied === null) return false;
    const edits = current === before ? [{ x, y, z, blockId: after }] : [];
    if (!this.#commitOffline(cleared, edits)) this.mpClient.applyTntEdits(edits);
    if (applied) this.#showResult(mining ? 'break' : 'place', true);
    return true;
  }

  #readOffline(origin, x, y, z) {
    const site = this.world.arenaSite;
    if (protectedSnowCell(x, y, z) || arenaProtects(site, x, y, z) ||
        arenaCanEdit(site, x, y, z) !== arenaCanEdit(site, origin.x, origin.y, origin.z)) return 5;
    const chest = this.mpClient.castleGuidanceState?.chest;
    if (chest?.x === x && chest.y === y && chest.z === z) return 5;
    return this.world.getTerrainBlockId(x, y, z);
  }

  update() {
    const now = Date.now();
    const pending = this.#pending;
    if (pending && now >= pending.retryAt && this.mpClient.connected && this.mpClient.socket === pending.socket) {
      pending.retryAt = now + 2000;
      if (pending.attempts++ < 2) this.mpClient.sendPollutionAction(pending.payload, true);
      else pending.socket.close();
    }
    if (now < this.#nextUpdateAt || !this.saveManager.profileHydrated) return;
    this.#nextUpdateAt = now + 160;
    if (this.#roomMode()) {
      if (!this.mpClient.connected || !this.mpClient.isHost || !this.mpClient.isPollutionProfileReady()) return;
      const job = this.#online.jobs.find(item => item.dueAt <= now + this.#serverOffset);
      if (job) {
        const cells = pollutionReadCells(job).map(({ x, y, z }) => this.world.getTerrainBlockId(x, y, z));
        if (cells.every(Number.isSafeInteger)) this.mpClient.sendPollutionAction({
          type: 'pollution_step', id: job.id, round: job.round, cells
        });
      }
      return;
    }
    if (!this.mpClient.canUseOfflineTnt()) return;
    this.#reconcileOffline();
    const state = this.world.offlinePollution ?? empty;
    const job = state.jobs.find(item => item.dueAt <= now && !state.transactions.some(tx => tx.id === item.id));
    if (job) {
      const step = settlePollutionJob(state, job, this.#readOffline.bind(this, job.position), now);
      this.#commitOffline(step.state, step.edits);
    }
  }
}
