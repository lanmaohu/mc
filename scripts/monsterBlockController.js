import { Vector3 } from 'three';
import { LARGE_CASTLE_SPAWNER_ID } from './largeCastleLayout.js';
import { MONSTER_BLOCK_ID } from './monsterBlockItems.js';
import { MONSTER_BLOCK_ACTIVATION_RADIUS, MonsterBlockSpawner } from './monsterBlockSpawn.js';
import { isMonsterBlockPosition, readOfflineMonsterBlocks } from './monsterBlockTransactions.js';

const MOB_TYPE = 'patrolZombie';
const SCAN_INTERVAL = 0.25;
const SPAWN_OFFSETS = [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]];
const normalizeOwner = name => String(name ?? '').trim().toUpperCase().slice(0, 16) || 'PLAYER';
const nextId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
  byte.toString(16).padStart(2, '0')).join('');

export class MonsterBlockController {
  #spawner = new MonsterBlockSpawner();
  #elapsed = 0;
  #pending = null;

  constructor({ world, player, mobManager, mpClient, saveManager, hud }) {
    Object.assign(this, { world, player, mobManager, mpClient, saveManager, hud });
    player.onMonsterBlockAction = (action, target) => this.act(action, target);
    world.addBlockChangeListener((x, y, z, id) => this.#spawner.onBlockChanged(x, y, z, id));
  }

  get actionPending() { return this.#pending !== null; }

  resetSpawning() {
    this.#elapsed = 0;
    this.#spawner.reset();
  }

  act(action, target) {
    if (!this.player.isActive || this.player.isDead || !this.saveManager.profileHydrated ||
        !isMonsterBlockPosition(target)) return false;
    return this.mpClient.connected || this.mpClient.hasSharedWorld
      ? this.#actOnline(action, target) : this.#actOffline(action, target);
  }

  #actOnline(action, target) {
    if (this.mpClient.isBlockInventoryActionPending() || !this.mpClient.isMonsterBlockRoomReady() ||
        this.mpClient.isDoorActionPending() || this.mpClient.isWeaponUpgradePending()) return false;
    const name = this.player.playerName;
    const payload = {
      type: 'monster_block_action', action, target, requestId: nextId(),
      ...this.mpClient.prepareProfileSave({ ...this.player.serializeProgress(), name, updatedAt: Date.now() })
    };
    this.#pending = { payload, socket: this.mpClient.socket, retryAt: Date.now() + 2200, retried: false };
    this.mpClient.sendTntAction(payload, true);
    return true;
  }

  receiveResult(result) {
    const pending = this.#pending;
    if (!pending || result.requestId !== pending.payload.requestId) return;
    this.#pending = null;
    if (normalizeOwner(pending.payload.name) !== normalizeOwner(this.player.playerName)) return;
    if (result.ledger) this.player.applyMonsterBlockLedger(result.ledger);
    this.#showResult(pending.payload.action, result.ok === true);
  }

  onInit(message) {
    this.resetSpawning();
    const pending = this.#pending;
    if (!pending) return;
    const receipt = message.monsterBlockReceipt;
    this.receiveResult({
      requestId: pending.payload.requestId,
      ok: message.saveSessionResumed && receipt?.id === pending.payload.requestId &&
        receipt.sequence === pending.payload.saveSequence,
      ledger: message.savedProfile?.monsterBlockLedger
    });
  }

  #showResult(action, ok) {
    if (!ok) {
      this.hud?.showToast?.('怪兽方块操作未完成，请重试。', 1800);
    } else if (action === 'break') {
      this.player.sound?.playBlockBreak();
      this.hud?.showToast?.('怪兽方块已放入背包', 1600);
    } else {
      this.player.sound?.playBlockPlace();
    }
  }

  #saveOffline(transactions, edits = []) {
    const previous = this.world.offlineMonsterBlocks;
    this.world.offlineMonsterBlocks = transactions;
    if (!this.mpClient.saveLocalCastleWorld(edits)) {
      this.world.offlineMonsterBlocks = previous;
      return false;
    }
    this.mpClient.applyTntEdits(edits);
    return true;
  }

  #actOffline(action, target) {
    if (!this.mpClient.canUseOfflineTnt()) return false;
    const owner = normalizeOwner(this.player.playerName);
    const transactions = readOfflineMonsterBlocks(this.world.offlineMonsterBlocks);
    if (transactions.some(item => item.owner === owner)) return false;
    const place = action === 'place';
    const id = this.world.getTerrainBlockId(target.x, target.y, target.z);
    if (place ? id !== 0 || this.player.inventory.monsterBlock < 1 :
        id !== MONSTER_BLOCK_ID && id !== LARGE_CASTLE_SPAWNER_ID) return false;

    const transaction = { id: nextId(), owner, position: target, delta: place ? -1 : 1 };
    if (!this.saveManager.stageOfflineWorldItem() ||
        !this.#saveOffline([...transactions, transaction], [{ ...target, blockId: place ? MONSTER_BLOCK_ID : 0 }])) {
      this.#showResult(action, false);
      return false;
    }
    this.#reconcileOffline();
    return true;
  }

  #reconcileOffline() {
    const transactions = readOfflineMonsterBlocks(this.world.offlineMonsterBlocks);
    const owner = normalizeOwner(this.player.playerName);
    const transaction = transactions.find(item => item.owner === owner);
    if (!transaction) return;
    const applied = this.saveManager.commitOfflineMonsterBlock(transaction);
    if (applied === null) return;
    this.#saveOffline(transactions.filter(item => item !== transaction));
    if (applied) this.#showResult(transaction.delta > 0 ? 'break' : 'place', true);
  }

  #spawn({ x, y, z }, players) {
    const mobs = this.mobManager;
    for (const [dx, dz] of SPAWN_OFFSETS) {
      for (const dy of [0, -1, 1, -2]) {
        const candidate = new Vector3(x + dx, y + dy + 0.5, z + dz);
        if (candidate.y > this.world.params.terrain.waterOffset + 0.5 &&
            mobs.canSpawnMobAt(MOB_TYPE, candidate.x, candidate.y, candidate.z) &&
            ![...players, ...mobs.mobs].some(actor => !actor.isDead && actor.state !== 'dead' &&
              Math.abs(actor.position.y - candidate.y) < 2.15 &&
              Math.hypot(actor.position.x - candidate.x, actor.position.z - candidate.z) < 1) &&
            mobs.spawnMobAtPosition(MOB_TYPE, candidate)) return true;
      }
    }
    return false;
  }

  update(dt) {
    const pending = this.#pending;
    if (pending && Date.now() >= pending.retryAt && this.mpClient.connected && this.mpClient.socket === pending.socket) {
      pending.retryAt = Date.now() + 2200;
      if (pending.retried) pending.socket.close();
      else {
        pending.retried = true;
        this.mpClient.sendTntAction(pending.payload, true);
      }
    }

    if (!this.mpClient.canSimulateMonsterBlocks() || !this.saveManager.profileHydrated) {
      this.resetSpawning();
      return;
    }
    this.#elapsed += dt;
    if (this.#elapsed < SCAN_INTERVAL) return;
    const step = this.#elapsed;
    this.#elapsed = 0;
    if (!this.mpClient.connected) this.#reconcileOffline();

    const players = [this.player, ...this.mobManager.remotePlayers].filter(actor => !actor.isDead && actor.isActive !== false);
    const sources = this.world.getMonsterBlockSources(players.map(actor => actor.position), MONSTER_BLOCK_ACTIVATION_RADIUS);
    this.#spawner.update(step, {
      sources, players, mobs: this.mobManager.mobs, worldHeight: this.world.chunkSize.height, sampleAtEnd: true,
      getBlockId: (x, y, z) => this.world.getTerrainBlockId(x, y, z),
      spawn: source => this.#spawn(source, players)
    });
  }
}
