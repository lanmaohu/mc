import { BEDROCK_Y } from './worldBounds.js';
import * as THREE from 'three';
import { arenaContains } from './arenaRules.js';
import { combatTarget, PLAYER_COMBAT_HEIGHT, PLAYER_COMBAT_RADIUS } from './bowFlight.js';
import { CARPET_BLOCK_ID, CARPET_HEIGHT } from './carpetRules.js';
import { isSolidBlockId } from './voxelTerrain.js';
import { createThrowBottle } from './throwBottle.js';
import { throwPotion } from './throwPotions.js';
import { advanceThrow, MAX_THROW_STEPS, predictThrow, splashTargets, startThrow } from './throwFlight.js';

export class ThrowController {
  #aim = null;
  #bottles = new Map();
  #sequence = 0;
  #direction = new THREE.Vector3();
  #guide = new THREE.Group();

  constructor({ scene, world, player, mobManager, mpClient, saveManager, hud }) {
    Object.assign(this, { scene, world, player, mobManager, mpClient, saveManager, hud });
    this.button = document.getElementById('throw-button');
    this.button.addEventListener('mousedown', event => {
      event.stopPropagation();
      if (event.button === 0) this.press();
    });
    window.addEventListener('mouseup', event => { if (event.button === 0) this.release(); });
    window.addEventListener('blur', () => this.cancel());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.cancel(); });
    const geometry = new THREE.BufferGeometry();
    this.path = new THREE.BufferAttribute(new Float32Array(MAX_THROW_STEPS * 3), 3);
    geometry.setAttribute('position', this.path);
    this.dots = new THREE.Points(geometry, new THREE.PointsMaterial({
      size: 4, sizeAttenuation: false, depthWrite: false, transparent: true
    }));
    this.dots.frustumCulled = false;
    const shape = new THREE.BoxGeometry(0.85, 0.85, 0.85);
    const edges = new THREE.EdgesGeometry(shape);
    this.box = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({
      depthTest: false, depthWrite: false, transparent: true
    }));
    const fill = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({
      opacity: 0.12, transparent: true, depthWrite: false, depthTest: false
    }));
    fill.material.color = this.box.material.color;
    fill.renderOrder = 19;
    this.box.add(fill);
    this.box.renderOrder = 20;
    this.#guide.add(this.box, this.dots);
    this.#guide.visible = false;
    scene.add(this.#guide);
  }

  #solidAt = (x, y, z) => {
    if (y <= BEDROCK_Y) return true;
    const id = this.world.getTerrainBlockId(x, y, z);
    return id === CARPET_BLOCK_ID ? CARPET_HEIGHT : isSolidBlockId(id);
  };

  #canAim(item) {
    const p = this.player;
    return item && p.heldPotion === item && p.isActive && !p.bedRest && !document.hidden &&
      !p.interactionModalOpen && !p.bowCombat.actionPending && p.inventory[item.key] > 0;
  }

  press() {
    const item = this.player.heldPotion;
    if (!item || this.#aim) return;
    if (!this.player.inventory[item.key]) return this.hud.showToast(item.name + '已用完', 1500);
    if (!this.#canAim(item)) return;
    this.#aim = item;
    document.body.classList.add('aiming-throw');
    this.box.material.color.setHex(item.color);
    this.dots.material.color.setHex(item.color);
    this.#guide.visible = true;
    this.#preview();
  }

  #preview() {
    const targets = this.mobManager.bowTargets();
    if (this.player.bowCombat.effectiveTeamDamage) {
      for (const remote of this.mpClient.remotePlayersMap.values()) {
        if (remote.isDead || !remote.isLocatable) continue;
        const { x, y, z } = remote.targetPos;
        if (arenaContains(this.world.arenaSite, x, y + PLAYER_COMBAT_HEIGHT, z) !== this.player.bowCombat.arenaInside) continue;
        targets.push(combatTarget(remote, remote.targetPos, PLAYER_COMBAT_RADIUS, PLAYER_COMBAT_HEIGHT + 0.12));
      }
    }
    let count = 0;
    const direction = this.player.camera.getWorldDirection(this.#direction);
    const end = predictThrow(this.player.position, direction, targets, this.#solidAt,
      p => this.path.setXYZ(count++, p.x, p.y, p.z));
    this.dots.geometry.setDrawRange(0, count);
    this.path.needsUpdate = true;
    this.box.position.copy(end);
  }

  cancel() {
    this.#aim = null;
    document.body.classList.remove('aiming-throw');
    this.#guide.visible = false;
  }

  reset() {
    this.cancel();
    for (const { mesh } of this.#bottles.values()) this.scene.remove(mesh);
    this.#bottles.clear();
  }

  release() {
    const item = this.#aim;
    this.cancel();
    if (!this.#canAim(item)) return;
    if (this.mpClient.connected) return this.player.bowCombat.throwBottle(item.key);
    if (!this.mpClient.canUseOfflineTnt()) return this.hud.showToast('等待联机存档就绪', 1500);
    if (!this.saveManager.commitOfflineInventory({ [item.key]: this.player.inventory[item.key] - 1 })) {
      return this.hud.showToast('投掷保存失败，请重试', 1800);
    }
    const direction = this.player.camera.getWorldDirection(this.#direction);
    this.launch({ id: 'local-' + ++this.#sequence, item: item.key, ...startThrow(this.player.position, direction) }, true);
  }

  receiveResult({ ok, item, count, reason }) {
    if (throwPotion(item) && Number.isSafeInteger(count) && count >= 0) {
      this.player.applyInventoryChange({ [item]: count });
    }
    if (!ok) this.hud.showToast(reason === 'empty' ? '药水已用完' : '投掷未成功，请重试', 1600);
  }

  launch(message, offline = false) {
    const potion = throwPotion(message.item);
    if (!potion || this.#bottles.has(message.id)) return;
    const mesh = createThrowBottle(potion);
    mesh.position.copy(message.position);
    this.scene.add(mesh);
    this.#bottles.set(message.id, { ...message, mesh, offline, potion });
  }

  impact({ id, position, item }) {
    const shot = this.#bottles.get(id);
    if (shot) this.scene.remove(shot.mesh);
    this.#bottles.delete(id);
    const potion = throwPotion(item);
    if (potion) this.mobManager.spawnParticles(new THREE.Vector3().copy(position), potion.color, 22);
  }

  update(dt) {
    const item = this.player.heldPotion;
    const hide = !item || this.player.isTouchMode || !this.player.isActive || this.player.interactionModalOpen;
    if (this.button.hidden !== hide) this.button.hidden = hide;
    if (this.#aim) {
      if (this.#canAim(this.#aim)) this.#preview();
      else this.cancel();
    }
    for (const shot of this.#bottles.values()) {
      const targets = shot.offline ? this.mobManager.bowTargets() : [];
      const hit = advanceThrow(shot, dt, targets, this.#solidAt);
      if (!hit) {
        shot.mesh.position.copy(shot.position);
        shot.mesh.rotation.z += dt * 8;
        continue;
      }
      if (!shot.offline) {
        this.scene.remove(shot.mesh);
        this.#bottles.delete(shot.id);
        continue;
      }
      for (const { id } of splashTargets(shot, hit, targets, this.#solidAt)) {
        this.mobManager.applyClientMobDamage({
          mobId: id, weapon: shot.item, damage: shot.potion.damage, knockback: 0,
          attackerId: 'local', attackerName: this.player.playerName
        }, this.player);
      }
      this.impact(shot);
    }
  }
}
