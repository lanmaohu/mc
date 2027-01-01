import { BEDROCK_Y } from './worldBounds.js';
import { directAttackDamage } from './potions.js';
import { teamDamageView } from './combatFeedback.js';
import * as THREE from 'three';
import { BOW_TIERS, readBowTier } from './weaponTiers.js';
import { BOW_CHARGE_MS, BOW_SLOT, bowShotReady, consumeArrow } from './rangedCombatRules.js';
import {
  ARROW_RECIPE_OUTPUT, advanceArrowFlight, createArrowFlight, craftArrowInventory, readArrowCraftCount, reconcileArrowCraftMaterials
} from './bowFlight.js';
import { CARPET_BLOCK_ID, CARPET_HEIGHT } from './carpetRules.js';
import { createMobArrow } from './mobs/voxelMob.js';
import { isSolidBlockId } from './voxelTerrain.js';

const actionMessages = {
  materials: '需要 1 原木和 1 石头',
  empty: '没有箭头',
  save_failed: '存档写入失败，请重试',
  not_ready: '等待联机存档就绪',
  stale: '存档已更新，请重试'
};

export class BowCombatController {
  #heldAt = null;
  #lastShotAt = null;
  #retryAt = 0;
  #pending = null;
  #arrows = new Map();
  #direction = new THREE.Vector3();
  #sequence = 0;
  #available = false;
  #name = null;
  #toggle = null;
  #toggleSeq = 0;
  teamDamage = false;
  arenaInside = false;
  version = null;
  pvpDead = false;

  constructor({ scene, world, player, mobManager, mpClient, saveManager, hud }) {
    Object.assign(this, { scene, world, player, mobManager, mpClient, saveManager, hud });
    this.slot = document.getElementById('toolbar-10');
    this.ammo = document.getElementById('toolbar-count-10');
    this.charge = document.getElementById('bow-charge');
    this.fill = this.charge.firstElementChild;
    this.buttons = [...document.querySelectorAll('[data-team-damage]')];

    for (const button of this.buttons) {
      button.addEventListener('mousedown', (event) => event.stopPropagation());
      button.addEventListener('click', () => {
        if (!button.disabled && !this.#toggle && !this.arenaInside) this.#requestToggle(false);
      });
    }
    const cancel = () => this.release();
    window.addEventListener('blur', cancel);
    window.addEventListener('mouseup', (event) => { if (event.button === 0) cancel(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
    player.addInventoryListener(() => this.#renderInventory());
    this.#renderInventory();
    this.#renderToggle();
  }

  get actionPending() { return this.#pending !== null; }

  #renderInventory() {
    const count = this.player.inventory.arrow ?? 0;
    this.ammo.textContent = String(count);
    this.slot.classList.toggle('slot-empty', count === 0);
    this.slot.title = `弓 · 第 ${readBowTier(this.player) + 1} 档 (V)，箭头 ${count}`;
    this.slot.setAttribute('aria-label', this.slot.title);
  }

  get effectiveTeamDamage() { return this.arenaInside || this.teamDamage; }

  setArenaInside(inside) {
    if (this.arenaInside === Boolean(inside)) return;
    this.arenaInside = Boolean(inside);
    if (!inside) this.hud?.clearHits?.();
    this.#renderToggle();
  }

  #requestToggle(sync) {
    const requestId = String(++this.#toggleSeq);
    const timer = setTimeout(() => {
      if (this.#toggle?.requestId !== requestId) return;
      this.hud.showToast('未收到确认，正在重新同步', 2000);
      if (!sync && this.mpClient.toggleSync) this.#requestToggle(true);
      else this.mpClient.socket?.close();
    }, 3500);
    this.#toggle = { requestId, timer, sync };
    this.#renderToggle();
    this.mpClient.sendBowCommand(sync ? { type: 'combat_toggle_sync', requestId } :
      { type: 'combat_toggle', requestId, enabled: !this.teamDamage });
  }

  confirmToggle(msg) {
    if (!this.#toggle || typeof msg.enabled !== 'boolean' ||
        ((this.mpClient.toggleSync || msg.requestId != null) && msg.requestId !== this.#toggle.requestId)) return;
    clearTimeout(this.#toggle.timer);
    this.#toggle = null;
    // Arena presence is a separate stream. A late preference reply must not undo entry/exit.
    this.receiveToggle(msg.enabled);
  }

  #renderToggle() {
    const view = teamDamageView({ online: !this.mpClient.solo, ready: this.#available,
      enabled: this.effectiveTeamDamage, inArena: this.arenaInside, pending: !!this.#toggle });
    const state = this.mpClient.solo ? '仅限联机' : !this.#available ? '同步中' :
      this.arenaInside ? '场内自动开启' : this.#toggle ? '确认中' : view.pressed ? '开' : '关';
    for (const button of this.buttons) {
      button.disabled = view.disabled;
      button.dataset.arenaActive = String(this.arenaInside);
      button.setAttribute('aria-pressed', String(view.pressed));
      button.textContent = view.label + ' · ' + state;
      button.title = view.description;
    }
    for (const node of document.querySelectorAll('[data-team-hint]')) node.textContent = view.description;
  }

  initialize(snapshot, profile, name) {
    if (this.#name === name && this.version === snapshot?.version && this.#available) {
      this.reconcileInventory(profile);
      return;
    }
    this.disconnect();
    this.#name = name;
    this.#available = Boolean(snapshot);
    this.pvpDead = false;
    this.#renderToggle();
    if (!snapshot) return;
    this.reconcileInventory(profile);
    this.receiveState(snapshot, true);
  }

  reconcileInventory(profile) {
    if (this.#available && !this.actionPending) {
      this.#applyCanonicalInventory(profile?.inventory?.arrow ?? 0, profile?.arrowCraftCount);
      if (this.pvpDead && profile?.pvpDeath) this.player.applyRoomCombatHealth(0, true, profile.pvpDeath, true);
    }
  }

  disconnect() {
    clearTimeout(this.#toggle?.timer);
    this.#toggle = null;
    this.hud?.clearHits?.();
    this.player.throwController?.reset();
    this.release(false);
    if (this.#pending) clearTimeout(this.#pending.timer);
    this.#pending = null;
    this.#available = false;
    this.teamDamage = false;
    this.arenaInside = false;
    this.version = null;
    this.#lastShotAt = null;
    for (const id of this.#arrows.keys()) this.removeArrow(id);
    this.#renderToggle();
  }

  #canDraw() {
    const { player } = this;
    return player.activeSlot === BOW_SLOT && player.isActive && !player.interactionModalOpen &&
      !player.bedRest && !document.hidden;
  }

  press() {
    if (!this.#canDraw() || this.#heldAt !== null) return;
    if ((this.player.inventory.arrow ?? 0) <= 0) {
      this.#warn('empty');
      return;
    }
    if (this.mpClient.connected) {
      if (!this.#available || !this.mpClient.isPollutionProfileReady()) return this.#warn('not_ready');
      this.mpClient.sendBowCommand({ type: 'bow_start' }, true);
    } else if (!this.mpClient.canUseOfflineTnt()) {
      return this.#warn('not_ready');
    }
    this.#heldAt = performance.now();
    this.#retryAt = 0;
    this.charge.hidden = false;
  }

  release(send = true) {
    if (this.#heldAt === null) return;
    this.#heldAt = null;
    this.charge.hidden = true;
    this.fill.style.transform = 'scaleX(0)';
    if (send && this.mpClient.connected) this.mpClient.sendBowCommand({ type: 'bow_end' });
  }

  #warn(reason) {
    const message = actionMessages[reason];
    if (message) this.hud.showToast(message, 2000);
  }

  throwBottle(item) {
    if (!this.#sendInventoryAction('throw', item)) this.#warn('not_ready');
  }

  #sendInventoryAction(action, item) {
    if (!this.#available || !this.mpClient.isPollutionProfileReady() ||
        this.mpClient.isWeaponUpgradePending() || this.mpClient.isDoorActionPending() ||
        this.mpClient.isBlockInventoryActionPending()) return false;
    const id = `bow-${Date.now()}-${++this.#sequence}`;
    this.#pending = { id, timer: setTimeout(() => {
      if (this.#pending?.id === id) this.mpClient.socket?.close();
    }, 4000) };
    const payload = this.mpClient.prepareProfileSave({
      ...this.player.serializeProgress(), name: this.player.playerName, updatedAt: Date.now()
    });
    const type = action === 'throw' ? 'combat_throw' : `bow_${action}`;
    this.mpClient.sendBowCommand({ ...payload, id, item, type }, true);
    return true;
  }

  craft() {
    if (this.player.arenaRestricted) return false;
    const change = craftArrowInventory(this.player.inventory);
    if (!change) return this.#warn('materials');
    if (this.mpClient.connected) {
      if (!this.#sendInventoryAction('craft') && !this.actionPending) this.#warn('not_ready');
      return;
    }
    if (!this.mpClient.canUseOfflineTnt()) return this.#warn('not_ready');
    if (!this.saveManager.commitOfflineInventory(change)) return this.#warn('save_failed');
    this.#crafted();
  }

  #applyCanonicalInventory(arrow, count) {
    const craftCount = readArrowCraftCount(count);
    const materials = reconcileArrowCraftMaterials(this.player.inventory, this.player.arrowCraftCount, craftCount);
    this.player.applyInventoryChange({ ...materials, arrow }, craftCount);
  }

  #crafted() {
    this.player.sound?.playCraft?.();
    this.hud.showToast(`制作成功 · 箭头 ×${ARROW_RECIPE_OUTPUT}`, 2000);
  }

  receiveResult(msg) {
    if (this.#pending?.id !== msg.id) return;
    clearTimeout(this.#pending.timer);
    this.#pending = null;
    if (msg.action === 'throw') {
      this.player.throwController.receiveResult(msg);
      return;
    }
    if (Number.isSafeInteger(msg.arrows)) this.#applyCanonicalInventory(msg.arrows, msg.craftCount);
    if (!msg.ok) {
      if (msg.reason === 'charging') this.#retryAt = performance.now() + 50;
      else {
        this.#warn(msg.reason);
        if (msg.action === 'fire') this.release();
      }
      return;
    }
    if (msg.action === 'craft') this.#crafted();
    else {
      this.#lastShotAt = performance.now();
      if (msg.arrows === 0 && this.#heldAt !== null) {
        this.#warn('empty');
        this.release();
      }
    }
  }

  receiveToggle(enabled) {
    this.teamDamage = enabled === true;
    this.#renderToggle();
  }

  receiveState(msg, initial = false) {
    if (!Number.isSafeInteger(msg.version) || (!initial && msg.version <= this.version)) return;
    this.version = msg.version;
    if (Number.isFinite(msg.maxHp)) this.player.maxHealth = msg.maxHp;
    if (typeof msg.arenaInside === 'boolean') this.setArenaInside(msg.arenaInside);
    if (msg.healing === true && !initial) {
      if (!this.#toggle) this.receiveToggle(msg.enabled);
      if (Number.isFinite(msg.hp) && Number.isFinite(msg.previousHp)) {
        this.player.heal(Math.max(0, msg.hp - msg.previousHp));
      }
      return;
    }
    const wasRoomDead = this.pvpDead;
    this.pvpDead = msg.dead === true;
    if (!this.#toggle) this.receiveToggle(msg.enabled);
    if (wasRoomDead && !this.pvpDead && !initial) {
      this.player.respawn(this.mobManager);
    } else {
      // Rewinding restores an absolute value without playing a new hit.
      if (!initial && msg.rewind === true && this.player.isDead) return;
      this.player.applyRoomCombatHealth(msg.hp, this.pvpDead, msg.source, initial || msg.rewind === true);
    }
    if (!initial && msg.hit) this.hud?.showHit?.(msg.hit, this.pvpDead);
    if (!initial && !this.pvpDead && msg.counter && Number.isFinite(msg.counter.x) &&
        Number.isFinite(msg.counter.z)) {
      this.player.knockbackVelocity.x += msg.counter.x * 18;
      this.player.knockbackVelocity.z += msg.counter.z * 18;
      this.player.velocity.y = 7;
      this.player.onGround = false;
      if (!msg.hit) this.hud.showToast(`受到钻石胸甲反击 · −${msg.counterDamage ?? 10} 生命`, 1600);
    }
    if (msg.points < 0) this.hud.showToast(`被 ${msg.source} 击败 · 个人积分 ${msg.points}`, 2400);
  }

  receiveNotice(msg) {
    if (msg.shield) return this.hud.showShield(msg.shield === 'target');
    if (msg.poisoned) this.hud.showToast('☠️ 中毒 · 每秒失去 3 点生命，持续 10 秒', 2200);
    else if (msg.burning) this.hud.showToast('🔥 被火箭点燃，持续受到燃烧伤害', 2200);
    else if (msg.reason) this.#warn(msg.reason);
    else if (Number.isSafeInteger(msg.points)) {
      this.hud.showToast(`击败 ${msg.victim} · 个人积分 +${msg.points}`, 2400);
    }
  }

  requestRespawn() {
    if (!this.pvpDead) return false;
    if (this.mpClient.connected) this.mpClient.sendBowCommand({ type: 'combat_respawn' });
    return true;
  }

  melee() {
    if (!this.#available || !this.effectiveTeamDamage) return;
    this.mpClient.sendBowCommand({ type: 'combat_melee' }, true);
  }

  addArrow({ id, shooter, position, velocity, remaining, bowTier, attackBoosted }, offline = false) {
    if (this.#arrows.has(id)) return;
    const mesh = createMobArrow();
    mesh.position.copy(position);
    this.scene.add(mesh);
    this.#arrows.set(id, { mesh, position, velocity, remaining, offline, bowTier, attackBoosted });
    if (offline || shooter === this.mpClient.selfId) this.player.sound?.playSwing();
  }

  receiveImpact({ id, position, hit }) {
    this.removeArrow(id);
    if (hit) this.mobManager.spawnParticles(new THREE.Vector3().copy(position), 0xe8c999, 4);
  }

  removeArrow(id) {
    const arrow = this.#arrows.get(id);
    if (!arrow) return;
    this.scene.remove(arrow.mesh);
    this.#arrows.delete(id);
  }

  #shootOffline(time) {
    const count = consumeArrow(this.player.inventory.arrow);
    if (count === null) {
      this.#warn('empty');
      this.release();
      return;
    }
    if (!this.saveManager.commitOfflineInventory({ arrow: count })) {
      this.#warn('save_failed');
      this.release();
      return;
    }
    this.#lastShotAt = time;
    this.player.camera.getWorldDirection(this.#direction);
    const bowTier = readBowTier(this.player);
    const flight = createArrowFlight(this.player.position, this.#direction, BOW_TIERS[bowTier].speed);
    this.addArrow({ id: `local-${++this.#sequence}`, bowTier, attackBoosted: this.player.potions.active('attackPotion'), ...flight }, true);
    if (count === 0) {
      this.#warn('empty');
      this.release();
    }
  }

  #terrainHeight(x, y, z) {
    if (y <= BEDROCK_Y) return true;
    const blockId = this.world.getTerrainBlockId(x, y, z);
    return blockId === CARPET_BLOCK_ID ? CARPET_HEIGHT : isSolidBlockId(blockId);
  }

  update(dt) {
    if (this.#heldAt !== null) {
      if (!this.#canDraw()) this.release();
      else {
        const time = performance.now();
        const start = Math.max(this.#heldAt, this.#lastShotAt ?? 0);
        this.fill.style.transform = `scaleX(${Math.min(1, (time - start) / BOW_CHARGE_MS)})`;
        if (!this.actionPending && time >= this.#retryAt && bowShotReady(this.#heldAt, this.#lastShotAt, time)) {
          if (this.mpClient.connected) this.#sendInventoryAction('fire');
          else this.#shootOffline(time);
        }
      }
    }

    for (const [id, arrow] of this.#arrows) {
      const hit = advanceArrowFlight(arrow, dt, arrow.offline ? [...this.mobManager.bowTargets(), ...(this.mpClient.quests?.targets() ?? [])] : [],
        arrow.offline ? (x, y, z) => this.#terrainHeight(x, y, z) : () => false);
      if (hit) {
        const quests = this.mpClient.quests;
        if (hit.kind === 'target' && !quests?.local?.hit(quests.key, hit.id,
          directAttackDamage(BOW_TIERS[arrow.bowTier].damage,arrow.attackBoosted))) this.mobManager.applyClientMobDamage({
          mobId: hit.id, weapon: 'bow', bowTier: arrow.bowTier, attackBoosted: arrow.attackBoosted, knockback: 0,
          attackerId: 'local', attackerName: this.player.playerName
        }, this.player);
        this.receiveImpact({ id, position: arrow.position, hit: arrow.offline && hit.kind !== 'range' });
        continue;
      }
      arrow.mesh.position.copy(arrow.position);
      arrow.mesh.lookAt(this.#direction.copy(arrow.position).add(arrow.velocity));
    }
  }
}
