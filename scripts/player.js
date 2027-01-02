import { BASE_HEALTH, readMaxHealth } from './healthRules.js';
import { BEDROCK_Y } from './worldBounds.js';
import { armorAppearance } from './armorAppearance.js';
import { attachAvatarArmor, showHeldItem } from './avatarArmor.js';
import { WorkshopAvatar } from './worldWorkshop/formModel.js';
import { ARMOR_ITEM_KEYS, armorDamage, normalizeArmor } from './armorRules.js';
import { CROUCH_SPEED_MULTIPLIER } from './crouchRules.js';
import { CARPET_BLOCK_ID, CARPET_TOP, isCarpetSupport } from './carpetRules.js';
import { readSalvageLedger } from './salvageLedger.js';
import { readArrowCraftCount } from './bowFlight.js';
import { BOW_SLOT } from './rangedCombatRules.js';
import { createBowModel } from './bowModel.js';
import * as THREE from 'three';
import { isBedBlock } from './bedBlocks.js';
import { setBedPose } from './bedPresentation.js';
import { BED_ACTION_REACH } from './bedState.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { World } from './world';
import { ANIMAL_RULES } from './animalDefinitions.js';
import { addCastleRewards, reconcileCastleInventory } from './castleState.js';
import {
  blocks,
  PLACEABLE_ITEMS,
  RESOURCE_NAMES,
  CRAFTING_RECIPES,
  getBlockDrops,
  isSolidBlockId
} from './blocks';
import {
  getSkinType,
  getSkin,
  createExclusiveWeapon
} from './characterModels';
import { createVoxelSword } from './swordModel';
import { DEFAULT_HOTBAR, INVENTORY_KEYS, assignHotbarItem, normalizeHotbar } from './inventoryModel.js';
import { createThrowBottle } from './throwBottle.js';
import { throwPotion } from './throwPotions.js';
import { renderHotbar } from './backpackUI.js';
import { doorAxis, doorPose, getDoorCells, getDoorPlacement, isDoorBlock } from './doorRules.js';
import { blockEditKey } from './multiplayer/blockEdits.js';
import { hasWorldEdit } from './offlineWorld.js';
import { PotionController, readPotionEffects, damageAfterResistance, isInvulnerable } from './potions.js';
import { BOW_TIERS, readBowTier, WEAPON_TIERS, getWeaponStats, readWeaponTier } from './weaponTiers.js';
import { readOfflineTntReceipts } from './tntState.js';
import { readPollutionLedger, pollutionLedgerDelta, isPollutionRequestId } from './pollutionState.js';
import { isMonsterBlockRequestId, monsterBlockLedgerDelta, readMonsterBlockLedger } from './monsterBlockTransactions.js';
import { computeNormalizedMoveInput } from './moveInput.js';

const CENTER_SCREEN = new THREE.Vector2();
const TOOLBAR_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 0, 9, BOW_SLOT];
const HELD_BLOCK_GEO = new THREE.BoxGeometry(1, 1, 1);
const GHOST_VALID_MAT = new THREE.MeshBasicMaterial({
  color: 0x4ade80,
  transparent: true,
  opacity: 0.34,
  depthWrite: false
});
const GHOST_INVALID_MAT = new THREE.MeshBasicMaterial({
  color: 0xf87171,
  transparent: true,
  opacity: 0.34,
  depthWrite: false
});

export class Player {
  height = 1.75;
  radius = 0.5;
  maxSpeed = 5;
  weatherSpeedMultiplier = 1;
  workshopSpeed = 1;
  workshopJump = 1;

  jumpSpeed = 11.5;
  sprinting = false;
  isCrouching = false;
  onCrouchChanged = null;
  onReturnToSpawn = null;
  holdingJump = false;
  onGround = false;

  maxHealth = BASE_HEALTH;
  health = BASE_HEALTH;
  isDead = false;
  hurtCooldown = 0;
  attackCooldown = 0;
  #receivedVolleys = new Map();
  playerName = 'HB';
  swingSeq = 0;

  inventory = Object.fromEntries(INVENTORY_KEYS.map((key) => [key, 0]));
  hotbar = [...DEFAULT_HOTBAR];
  weaponTier = 0;
  bowTier = 0;
  potions = new PotionController();
  arrowCraftCount = 0;
  salvageLedger = {};
  armor = normalizeArmor();
  #castleRewardId = null;
  #offlineCastleRewardId = null;
  offlineTntReceipts = [];
  onLadder = false;
  dropManager = null;
  toolEffects = null;
  // 城堡宝箱交互钩子：(x, y, z) => boolean，由联机层注入；命中宝箱坐标时消费本次交互/挖掘
  onChestInteract = null;
  onInventoryChange = null;
  onProgressLoaded = null;
  onFullDoorPlaced = null;
  #inventoryListeners = [];
  #lastEmptyHintTime = 0;
  #bedrockHintUntil = 0;
  #lastPosText = '';
  #moveKeys = { w: false, a: false, s: false, d: false };
  #lastBuildSlot = 1;
  #holdingMine = false;
  #mineRepeatTimer = 0;
  #walkBobPhase = 0;
  #wasOnGround = false;
  #airTime = 0;
  #stepDist = 0;
  #cameraShake = 0;
  #reduceMotionQuery = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : null;
  #heldBlockMesh = null;
  #placementGhost = null;
  #interactRaycaster = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(), 0, 4.2);
  onFeiyuInteract = null;
  toggleForgeModal = null;

  viewMode = 'first_person'; // 'first_person' | 'third_person_back'
  thirdPersonCamera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 160);
  avatarGroup = null;
  avatarJoints = null;
  currentSkinType = null;
  #avatarWalkPhase = 0;

  input = new THREE.Vector3();
  velocity = new THREE.Vector3();
  knockbackVelocity = new THREE.Vector3();
  #worldVelocity = new THREE.Vector3();
  #glide = new THREE.Vector3();

  camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 160);
  cameraHelper = new THREE.CameraHelper(this.camera);
  controls = new PointerLockControls(this.camera, document.body);
  debugCamera = false;
  fallbackActive = false;
  interactionModalOpen = false;
  isTouchMode = false;
  onSlotChange = null;
  #lastTouchActionTime = 0;
  lookKeys = { left: false, right: false, up: false, down: false };

  raycaster = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(), 0, 3);
  selectedCoords = null;
  activeSlot = 0;
  activeBlockId = blocks.empty.id;

  combatHandler = null;
  onDeath = null;
  sound = null;
  hud = null;

  tool = {
    container: new THREE.Group(),
    pickaxe: null,
    sword: null,
    animate: false,
    animationStart: 0,
    animationSpeed: 0.025,
    animation: null
  };

  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.position.set(32, 32, 32);
    this.cameraHelper.visible = false;
    scene.add(this.camera);
    scene.add(this.cameraHelper);
    scene.add(this.thirdPersonCamera);

    this.controls.addEventListener('lock', this.onCameraLock.bind(this));
    this.controls.addEventListener('unlock', this.onCameraUnlock.bind(this));
    // 嵌入式 WebView 环境可能禁用指针锁定，移除原生报错日志并改用降级操控模式
    document.removeEventListener('pointerlockerror', this.controls._onPointerlockError);

    this.camera.add(this.tool.container);
    this.refreshSkinAndWeapons();

    // 仅检测第 0 层（忽略第 1 层的水面网格）
    this.raycaster.layers.set(0);
    this.#interactRaycaster.layers.set(0);
    this.camera.layers.enable(1);
    this.thirdPersonCamera.layers.enable(1);

    this.boundsHelper = new THREE.Mesh(
      new THREE.CylinderGeometry(this.radius, this.radius, this.height, 16),
      new THREE.MeshBasicMaterial({ wireframe: true })
    );
    this.boundsHelper.visible = false;
    scene.add(this.boundsHelper);

    const selectionMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.3,
      color: 0xffffaa
    });
    const selectionGeometry = new THREE.BoxGeometry(1.01, 1.01, 1.01);
    this.selectionHelper = new THREE.Mesh(selectionGeometry, selectionMaterial);
    scene.add(this.selectionHelper);

    this.#placementGhost = new THREE.Group();
    this.#placementGhost.visible = false;
    scene.add(this.#placementGhost);

    document.addEventListener('keyup', this.onKeyUp.bind(this));
    document.addEventListener('keydown', this.onKeyDown.bind(this));
    document.addEventListener('mousedown', this.onMouseDown.bind(this));
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.#holdingMine = false;
    });
    window.addEventListener('blur', () => {
      this.#holdingMine = false;
      this.#clearMoveKeys();
      this.holdingJump = false;
      this.sprinting = false;
      this.setCrouching(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.setCrouching(false);
    });
    document.addEventListener('mousemove', (e) => {
      if (
        this.fallbackActive &&
        !this.controls.isLocked &&
        !this.interactionModalOpen &&
        !this.isDead &&
        (e.buttons & 1 || e.buttons & 2) &&
        !e.target?.closest?.('.lil-gui, #overlay, #death-overlay, #toolbar, #touch-controls, [data-team-damage]')
      ) {
        this.rotateCamera(-e.movementX * 0.003, -e.movementY * 0.003);
      }
    });
    document.addEventListener('wheel', this.onWheel.bind(this), { passive: true });
    document.addEventListener('contextmenu', (e) => {
      if (this.isActive) e.preventDefault();
    });

    // 支持直接点击或触摸底部工具栏切换道具/方块（iPad 触屏和桌面端均可用）
    for (const slot of TOOLBAR_ORDER) {
      const el = document.getElementById(`toolbar-${slot}`);
      if (!el) continue;
      if (slot === BOW_SLOT) el.addEventListener('click', (e) => {
        if (e.detail === 0) this.selectSlot(slot);
      });
      el.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.markTouchInteraction();
          this.selectSlot(slot);
        },
        { passive: false }
      );
      el.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        if (performance.now() - this.#lastTouchActionTime < 450) return;
        this.selectSlot(slot);
      });
    }

    const overlay = document.getElementById('overlay');
    if (overlay) {
      const shouldIgnoreOverlayTap = (target) =>
        !target?.closest?.('#btn-start-game') &&
        Boolean(target?.closest?.('button, input, details, summary, label, .mp-name-bar, .g-menu, .save-panel, .pause-section, .pause-header-bar, .pause-summary, .pause-accordion, .pause-pref-row, .pause-feature-grid, .yfh-space-nav, #weather-test-controls'));

      overlay.addEventListener(
        'touchend',
        (e) => {
          if (shouldIgnoreOverlayTap(e.target)) return;
          if (!e.target?.closest?.('#btn-start-game') && this.#closeSpaceNavDropdown()) {
            e.preventDefault();
            e.stopPropagation();
            this.markTouchInteraction();
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          this.markTouchInteraction();
          this.isTouchMode = true;
          this.startPlaying(false);
        },
        { passive: false }
      );
      overlay.addEventListener('click', (e) => {
        if (shouldIgnoreOverlayTap(e.target)) return;
        e.stopPropagation();
        if (performance.now() - this.#lastTouchActionTime < 450) return;
        if (!e.target?.closest?.('#btn-start-game') && this.#closeSpaceNavDropdown()) {
          return;
        }
        this.startPlaying(!this.isTouchMode);
      });
    }

    this.updateToolbarCounts();
  }

  get isInvisible() {
    return this.potions.active('invisibilityPotion');
  }

  get arenaRestricted() {
    return Boolean(this.arenaController?.restricted || this.teamView?.inRound?.());
  }

  get isActive() {
    return (this.controls.isLocked || this.fallbackActive) && !this.isDead;
  }

  get isWeaponAwakened() {
    return this.weaponTier > 0;
  }

  markTouchInteraction() {
    this.#lastTouchActionTime = performance.now();
  }

  rotateCamera(deltaYaw, deltaPitch) {
    const euler = new THREE.Euler(0, 0, 0, 'YXZ').setFromQuaternion(this.camera.quaternion);
    euler.y += deltaYaw;
    euler.x = Math.max(
      -Math.PI / 2 + 0.05,
      Math.min(Math.PI / 2 - 0.05, euler.x + deltaPitch)
    );
    this.camera.quaternion.setFromEuler(euler);
  }

  lookAtPosition(targetX, targetY, targetZ) {
    const dx = targetX - this.position.x;
    const dy = targetY - this.position.y;
    const dz = targetZ - this.position.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.001) return;

    const dirX = dx / dist;
    const dirY = dy / dist;
    const dirZ = dz / dist;

    const yaw = Math.atan2(-dirX, -dirZ);
    const pitch = Math.max(
      -Math.PI / 2 + 0.05,
      Math.min(Math.PI / 2 - 0.05, Math.asin(Math.max(-1, Math.min(1, dirY))))
    );
    const euler = new THREE.Euler(pitch, yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);
  }

  jump() {
    if (!this.isActive || this.bedRest || this.interactionModalOpen || this.onLadder) return;
    if (this.snowRide) {
      this.snowJumpPressed = true;
      return;
    }
    const extra = this.potions.active('doubleJumpPotion');
    if (!this.onGround && !(extra && this.potions.canJumpAgain)) return;
    this.potions.canJumpAgain = this.onGround && extra;
    // Ballistic height scales with the square of the launch speed.
    const height = (this.armor.legs === 'diamondLeggings' ? 1.2 : 1) *
      (this.potions.active('jumpPotion') ? 1.2 : 1) * this.workshopJump;
    this.velocity.y = this.jumpSpeed * Math.sqrt(height*(this.dragonRide?1.5:1));
    this.onGround = false;
  }

  setCrouching(active) {
    const next = Boolean(active && this.isActive && !this.interactionModalOpen && !this.bedRest);
    if (next === this.isCrouching) return;
    this.isCrouching = next;
    if (next) this.sprinting = false;
    this.onCrouchChanged?.(next);
  }

  pauseGame() {
    this.setCrouching(false);
    this.fallbackActive = false;
    this.input.set(0, 0, 0);
    this.sprinting = false;
    this.holdingJump = false;
    if (this.controls.isLocked) {
      this.controls.unlock();
    }
    if (!this.isDead) {
      const overlay = document.getElementById('overlay');
      if (overlay) overlay.style.visibility = 'visible';
    }
  }

  #requestPointerLockSafe() {
    if (!this.controls.isLocked && typeof document.body.requestPointerLock === 'function') {
      try {
        const res = document.body.requestPointerLock();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // 浏览器禁用指针锁定时自动使用备用操控模式
      }
    }
  }

  #closeSpaceNavDropdown() {
    const openDetails = document.querySelectorAll('#overlay .yfh-space-nav details[open]');
    let closed = false;
    for (const details of openDetails) {
      details.open = false;
      closed = true;
    }
    return closed;
  }

  startPlaying(tryPointerLock = true) {
    if (this.isDead) return;
    this.#closeSpaceNavDropdown();
    this.debugCamera = false;
    this.fallbackActive = true;
    const overlay = document.getElementById('overlay');
    if (overlay) {
      overlay.classList.remove('first-entry');
      const spawnStatus = document.getElementById('return-spawn-status');
      if (spawnStatus) spawnStatus.textContent = '';
      overlay.style.visibility = 'hidden';
      const button = document.getElementById('btn-start-game');
      if (button) button.textContent = '▶ 继续游戏';
    }

    if (tryPointerLock && !this.isTouchMode) {
      this.#requestPointerLockSafe();
    }
  }

  setCombatHandler(fn) {
    this.combatHandler = fn;
  }

  setSound(sound) {
    this.sound = sound;
  }

  setHud(hud) {
    this.hud = hud;
  }

  onCameraLock() {
    if (this.interactionModalOpen) {
      this.controls.unlock();
      return;
    }
    this.fallbackActive = false;
    const overlay = document.getElementById('overlay');
    if (overlay) overlay.style.visibility = 'hidden';
  }

  onCameraUnlock() {
    this.setCrouching(false);
    this.fallbackActive = this.interactionModalOpen;
    if (!this.debugCamera && !this.isDead && !this.interactionModalOpen) {
      const overlay = document.getElementById('overlay');
      if (overlay) overlay.style.visibility = 'visible';
    }
  }

  #clearMoveKeys() {
    this.#moveKeys.w = false;
    this.#moveKeys.a = false;
    this.#moveKeys.s = false;
    this.#moveKeys.d = false;
    this.input.set(0, 0, 0);
  }

  #syncMoveInput() {
    const next = computeNormalizedMoveInput(this.#moveKeys, this.maxSpeed);
    this.input.x = next.x;
    this.input.z = next.z;
  }

  addCameraShake(intensity = 0.08) {
    if (this.#reduceMotionQuery?.matches) return;
    this.#cameraShake = Math.min(0.28, Math.max(this.#cameraShake, intensity));
  }

  clearHeldInputs() {
    this.throwController?.cancel();
    this.setCrouching(false);
    this.#clearMoveKeys();
    for (const key of Object.keys(this.lookKeys)) this.lookKeys[key] = false;
    this.sprinting = false;
    this.holdingJump = false;
    this.#holdingMine = false;
    this.#glide.set(0, 0, 0);
  }

  setInteractionModalOpen(open) {
    this.interactionModalOpen = open;
    if (!open) return;
    this.clearHeldInputs();
    if (this.controls.isLocked) this.controls.unlock();
  }

  /**
   * 每帧更新玩家状态、冷却时间、准星检测与工具动画
   * @param {World} world
   * @param {number} dt
   */
  update(world, dt = 0) {
    if (this.hurtCooldown > 0) {
      this.hurtCooldown = Math.max(0, this.hurtCooldown - dt);
    }
    if (this.attackCooldown > 0) {
      this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    }

    if (this.snowRide) {
      this.#holdingMine = false;
      this.#glide.set(0, 0, 0);
      this.selectionHelper.visible = false;
      this.#placementGhost.visible = false;
      this.tool.container.visible = false;
      this.updateBoundsHelper();
      return;
    }

    if (this.#holdingMine && this.isActive && !this.interactionModalOpen && !this.isDead && this.activeSlot === 0) {
      this.#mineRepeatTimer -= dt;
      if (this.#mineRepeatTimer <= 0) {
        this.#mineRepeatTimer = 0.26;
        this.primaryAction();
      }
    }

    if (this.fallbackActive && !this.controls.isLocked) {
      const yawInput = (this.lookKeys.left ? 1 : 0) - (this.lookKeys.right ? 1 : 0);
      const pitchInput = (this.lookKeys.up ? 1 : 0) - (this.lookKeys.down ? 1 : 0);
      if (yawInput !== 0 || pitchInput !== 0) {
        this.rotateCamera(yawInput * 1.8 * dt, pitchInput * 1.5 * dt);
      }
    }

    if (this.onGround || this.onLadder) this.potions.canJumpAgain = false;
    if (this.holdingJump && this.onGround) {
      this.jump();
    }

    this.updateBoundsHelper();
    if (this.bedRest) {
      this.selectionHelper.visible = false;
      if (this.#placementGhost) this.#placementGhost.visible = false;
    } else {
      this.updateRaycaster(world);
    }

    if (this.#cameraShake > 0.001) {
      this.#cameraShake = Math.max(0, this.#cameraShake - dt * 1.15);
    } else {
      this.#cameraShake = 0;
    }

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.isActive && !this.isDead && !this.bedRest) {
      if (!this.onGround) {
        this.#airTime += dt;
      } else {
        if (!this.#wasOnGround && this.#airTime > 0.25) {
          this.sound?.playLand?.();
        }
        this.#airTime = 0;
        if (horizSpeed > 0.45) {
          this.#stepDist += horizSpeed * dt;
          if (this.#stepDist >= 1.85) {
            this.#stepDist = 0;
            const below = world?.getBlock(
              Math.round(this.position.x),
              Math.round(this.position.y - this.height - 0.55),
              Math.round(this.position.z)
            );
            this.sound?.playFootstep?.(below?.id);
          }
        }
      }
      this.#wasOnGround = this.onGround;
    }

    if (this.tool.animate) {
      this.updateToolAnimation();
    } else if (this.tool.container.visible && horizSpeed > 0.3 && this.onGround && !this.isDead) {
      this.#walkBobPhase += dt * (this.sprinting ? 11.5 : 8.2);
      const base = this.#getToolBasePosition();
      this.tool.container.position.set(
        base.x + Math.sin(this.#walkBobPhase) * 0.018,
        base.y + Math.abs(Math.cos(this.#walkBobPhase)) * 0.022,
        base.z
      );
    } else if (this.tool.container.visible) {
      const base = this.#getToolBasePosition();
      this.tool.container.position.lerp(base, Math.min(1, dt * 14));
    }

    if (this.#cameraShake > 0 && this.tool.container.visible) {
      this.tool.container.position.x += (Math.random() - 0.5) * this.#cameraShake * 0.3;
      this.tool.container.position.y += (Math.random() - 0.5) * this.#cameraShake * 0.3;
    }

    const posEl = document.getElementById('info-player-position');
    if (posEl) {
      const text = this.toString();
      if (text !== this.#lastPosText) {
        this.#lastPosText = text;
        posEl.textContent = text;
      }
    }

    this.#updateThirdPersonView(dt);
  }

  #getToolBasePosition() {
    if (this.heldPotion) {
      const x = Math.min(0.36, this.camera.aspect * 0.26);
      return new THREE.Vector3(x, this.isTouchMode ? -0.12 : -0.2, -0.78);
    }
    if (this.activeSlot === BOW_SLOT) return new THREE.Vector3(0.43, -0.25, -0.55);
    if (this.activeSlot === 9 && this.currentSkinType === 'tangseng') {
      // 竖屏将杖头向内移并拉远，让最外侧的金环留在屏幕内。
      const aspect = this.camera.aspect;
      return new THREE.Vector3(Math.min(0.39, 0.245 * aspect), -0.34, -0.71 - Math.max(0, 0.86 - aspect) * 0.5);
    }
    if (this.activeSlot === 9 && this.currentSkinType === 'shaseng') {
      return new THREE.Vector3(Math.min(0.39, 0.31 * this.camera.aspect), -0.33, -0.71);
    }
    if (this.activeSlot === 9) return new THREE.Vector3(0.45, -0.32, -0.55);
    if (this.activeSlot === 0) return new THREE.Vector3(0.6, -0.3, -0.5);
    return new THREE.Vector3(0.42, -0.34, -0.58);
  }

  /**
   * Updates the raycaster used for block selection
   * @param {World} world
   */
  updateRaycaster(world) {
    if (this.activeSlot === 9 || this.activeSlot === BOW_SLOT || this.heldPotion) {
      this.selectedCoords = null;
      this.selectionHelper.visible = false;
      if (this.#placementGhost) this.#placementGhost.visible = false;
      return;
    }

    this.raycaster.setFromCamera(CENTER_SCREEN, this.camera);
    const intersections = this.raycaster.intersectObject(world, true);

    if (intersections.length > 0) {
      const intersection = intersections[0];
      const chunk = intersection.object.parent;
      const blockMatrix = new THREE.Matrix4();
      intersection.object.getMatrixAt(intersection.instanceId, blockMatrix);

      const localPos = new THREE.Vector3().setFromMatrixPosition(blockMatrix);
      this.selectedCoords = new THREE.Vector3(
        Math.round(chunk.position.x + localPos.x),
        Math.round(chunk.position.y + localPos.y),
        Math.round(chunk.position.z + localPos.z)
      );

      this.hitCell=this.selectedCoords.clone();
      if (this.activeBlockId !== blocks.empty.id) {
        this.selectedCoords.add(intersection.normal.clone().transformDirection(blockMatrix));
        this.selectedCoords.set(
          Math.round(this.selectedCoords.x),
          Math.round(this.selectedCoords.y),
          Math.round(this.selectedCoords.z)
        );
      }

      const slotDef = this.getSlotItem(this.activeSlot);
      const showBox = this.activeSlot === 0 || Boolean(slotDef && this.inventory[slotDef.key] > 0);
      const helper = this.selectionHelper;
      helper.visible = showBox && slotDef?.key !== 'door' && this.selectedCoords.y > BEDROCK_Y;
      helper.position.copy(this.selectedCoords);
      helper.rotation.set(0, 0, 0);
      helper.scale.set(1, 1, 1);
      helper.material.opacity = 0.3;
      if (this.activeSlot === 0 && isDoorBlock(world.getBlock(this.hitCell.x, this.hitCell.y, this.hitCell.z)?.id)) {
        // Highlight the whole panel, even when the crosshair lands on just one half.
        const cells = getDoorCells((x, y, z) => world.getBlock(x, y, z)?.id,
          (x, y, z) => world.doorBases.get(blockEditKey({ x, y, z }))?.doorBase,
          this.hitCell, world.chunkSize.height);
        helper.position.copy(localPos).add(chunk.position);
        if (cells.length === 2) helper.position.y = cells[0].y + 0.5;
        helper.quaternion.setFromRotationMatrix(blockMatrix);
        helper.scale.set(0.96, cells.length || 1, 0.17);
        helper.material.opacity = 0.1;
      }
      this.#updatePlacementGhost(world, slotDef, showBox);
    } else {
      this.selectedCoords = null;
      this.selectionHelper.visible = false;
      if (this.#placementGhost) this.#placementGhost.visible = false;
    }
  }

  #updatePlacementGhost(world, slotDef, visible) {
    if (!this.#placementGhost) return;
    if (!visible || !this.selectedCoords || (slotDef?.key !== 'bed' && slotDef?.key !== 'door')) {
      this.#placementGhost.visible = false;
      return;
    }
    const { x, y, z } = this.selectedCoords;
    let cells = [];
    let valid = false;
    let pose;
    if (slotDef.key === 'door') {
      const read = (bx, by, bz) => world.getBlock(bx, by, bz)?.id;
      const placement = getDoorPlacement(read, { x, y, z }, world.chunkSize.height, c => this.#wouldBlockOverlapPlayer(c));
      cells = placement ?? [{ x, y, z }, { x, y: y + 1, z }];
      valid = Boolean(placement);
      pose = doorPose(doorAxis(read, { x, y, z }, this.camera.getWorldDirection(new THREE.Vector3())), false);
    } else if (slotDef.key === 'bed') {
      const aim = this.camera.getWorldDirection(new THREE.Vector3());
      const horizontal = Math.abs(aim.x) >= Math.abs(aim.z)
        ? { x: Math.sign(aim.x) || 1, z: 0 }
        : { x: 0, z: Math.sign(aim.z) || 1 };
      cells = [{ x, y, z }, { x: x + horizontal.x, y, z: z + horizontal.z }];
      valid = cells.every((c) => {
        const cur = world.getBlock(c.x, c.y, c.z)?.id;
        const below = world.getBlock(c.x, c.y - 1, c.z)?.id;
        return cur === blocks.empty.id && isSolidBlockId(below) && !this.#wouldBlockOverlapPlayer(c);
      });
    }

    valid = valid && cells.every(c => world.canEditTerrain(c.x, c.y, c.z, this.position));
    this.#placementGhost.clear();
    const mat = valid ? GHOST_VALID_MAT : GHOST_INVALID_MAT;
    for (const c of cells) {
      const m = new THREE.Mesh(HELD_BLOCK_GEO, mat);
      if (pose) {
        m.position.set(c.x + pose.dx, c.y, c.z + pose.dz);
        m.scale.set(0.96, 1, 0.16);
        m.rotation.y = pose.rotation;
      } else {
        m.position.set(c.x, c.y - 0.22, c.z);
        m.scale.set(0.98, 0.56, 0.98);
      }
      this.#placementGhost.add(m);
    }
    this.#placementGhost.visible = true;
  }

  /**
   * Updates the state of the player based on the current user inputs
   * @param {Number} dt
   */
  applyInputs(dt) {
    if (this.isActive) {
      const stanceSpeed = this.isCrouching ? CROUCH_SPEED_MULTIPLIER : (this.sprinting ? 1.5 : 1);
      const boots = this.onGround && !this.onLadder && this.armor.feet === 'diamondBoots';
      const speedMultiplier = stanceSpeed * (this.dragonRide?1.4:1) *
        (this.deerUntil>performance.now()?1.2:1) * this.weatherSpeedMultiplier * (boots ? 1.2 : 1) *
        (this.potions.active('speedPotion') ? 1.3 : 1) * this.workshopSpeed;
      this.velocity.x = this.input.x * speedMultiplier;
      this.velocity.z = this.input.z * speedMultiplier;
      const ice = this.onGround && this.world.getBlock(
        Math.round(this.position.x), Math.floor(this.position.y - this.height), Math.round(this.position.z)
      )?.id === blocks.lakeIce.id;
      if (ice) {
        // Keep momentum in world space even when the player turns the camera.
        const yaw = Math.atan2(this.camera.matrix.elements[8], this.camera.matrix.elements[10]);
        const c = Math.cos(yaw), s = Math.sin(yaw);
        const { x, z } = this.velocity;
        const grip = 1 - Math.exp(-(this.isCrouching ? 10 : x || z ? 3 : 1.25) * dt);
        this.#glide.x += ((x * c - z * s) * 1.55 - this.#glide.x) * grip;
        this.#glide.z += ((-x * s - z * c) * 1.55 - this.#glide.z) * grip;
        this.position.addScaledVector(this.#glide, dt);
      } else {
        this.#glide.set(0, 0, 0);
        this.controls.moveRight(this.velocity.x * dt);
        this.controls.moveForward(this.velocity.z * dt);
      }

      if (this.knockbackVelocity.lengthSq() > 0.0001) {
        this.position.x += this.knockbackVelocity.x * dt;
        this.position.z += this.knockbackVelocity.z * dt;
        this.knockbackVelocity.multiplyScalar(Math.exp(-8 * dt));
      }

      this.position.y += this.velocity.y * dt;

      if (this.position.y < BEDROCK_Y) {
        this.position.y = BEDROCK_Y;
        this.velocity.y = 0;
      }
    }
  }

  updateBoundsHelper() {
    this.boundsHelper.position.copy(this.camera.position);
    this.boundsHelper.position.y -= this.height / 2;
  }

  setTool(tool) {
    this.tool.pickaxe = tool;
    this.#refreshEquippedTool();
  }

  setSword(sword) {
    this.tool.sword = sword;
    this.#refreshEquippedTool();
  }

  #refreshEquippedTool() {
    this.tool.container.clear();
    this.#heldBlockMesh = null;
    if (this.activeSlot === BOW_SLOT) {
      this.bowModel ??= createBowModel();
      this.tool.container.add(this.bowModel);
      this.tool.container.position.set(0.43, -0.25, -0.55);
      this.tool.container.scale.setScalar(0.52);
      this.tool.container.rotation.set(0, -0.21, -0.12);
      this.tool.container.visible = true;
      return;
    }
    if (this.activeSlot === 9 && this.tool.sword) {
      this.tool.sword.rotation.set(0, 0, 0);
      this.tool.container.add(this.tool.sword);
      this.tool.container.position.copy(this.#getToolBasePosition());
      this.tool.container.scale.setScalar(getSkin(this.currentSkinType).longWeapon ? 0.345 : 0.45);
      this.tool.container.rotation.set(0, 0, 0);
      this.tool.container.visible = true;
    } else if (this.activeSlot === 0 && this.tool.pickaxe) {
      this.tool.pickaxe.rotation.set(0, 0, 0);
      this.tool.container.add(this.tool.pickaxe);
      this.tool.container.position.set(0.6, -0.3, -0.5);
      this.tool.container.scale.set(0.5, 0.5, 0.5);
      this.tool.container.rotation.set(0, Math.PI + 0.2, Math.PI / 2);
      this.tool.container.visible = true;
    } else {
      const slotDef = this.getSlotItem(this.activeSlot);
      if (slotDef && (this.inventory[slotDef.key] ?? 0) > 0) {
        const blockDef = slotDef.key === 'door' ? blocks.doorClosed : blocks[slotDef.key];
        const mat = blockDef?.material ?? blocks.stone.material;
        const cube = this.heldPotion ? createThrowBottle(slotDef) : new THREE.Mesh(HELD_BLOCK_GEO, mat);
        if (this.heldPotion) cube.scale.setScalar(this.isTouchMode ? 0.62 : 0.82);
        else cube.scale.set(0.32, slotDef.key === 'bed' ? 0.18 : 0.32, 0.32);
        cube.rotation.set(0.25, -0.55, 0.08);
        this.#heldBlockMesh = cube;
        this.tool.container.add(cube);
        this.tool.container.position.copy(this.#getToolBasePosition());
        this.tool.container.scale.set(1, 1, 1);
        this.tool.container.rotation.set(0, 0, 0);
        this.tool.container.visible = true;
      } else {
        this.tool.container.visible = false;
      }
    }
  }

  refreshSkinAndWeapons() {
    const skin = this.accountRole ?? getSkinType(this.playerName);
    this.currentSkinType = skin;
    const slot = document.getElementById('toolbar-9');
    if (slot) {
      slot.dataset.skin = skin;
      slot.title = getSkin(skin).weaponName + '（高伤害挥砍）';
    }

    // 1. 刷新第一人称手持武器（按 0~3 阶区分外观）
    const weapon = createExclusiveWeapon(skin, this.weaponTier) || createVoxelSword(this.weaponTier);
    this.setSword(weapon);

    // 2. 刷新第三人称模型与手持
    this.buildLocalAvatar();
    this.onSlotChange?.(this.activeSlot);
  }

  addInventoryListener(fn) {
    if (typeof fn === 'function') {
      this.#inventoryListeners.push(fn);
    }
  }

  #notifyInventoryChange() {
    this.updateToolbarCounts();
    this.onInventoryChange?.(this.inventory);
    for (const listener of this.#inventoryListeners) {
      listener(this.inventory);
    }
  }

  updateToolbarCounts() {
    renderHotbar(this);
  }

  getSlotItem(slot) {
    const key = this.hotbar[slot - 1];
    return PLACEABLE_ITEMS[key] ?? throwPotion(key) ?? null;
  }

  get heldPotion() {
    return throwPotion(this.hotbar[this.activeSlot - 1]);
  }

  getHeldPlacementKey() {
    const item = this.getSlotItem(this.activeSlot);
    return item && this.inventory[item.key] > 0 ? item.key : null;
  }

  assignHotbar(slot, key) {
    if (this.arenaRestricted) return false;
    const next = assignHotbarItem(this.hotbar, slot, key);
    if (next.every((item, index) => item === this.hotbar[index])) return false;

    this.hotbar = next;
    this.selectSlot(this.activeSlot);
    this.#notifyInventoryChange();
    return true;
  }

  addResource(type, amount = 1) {
    if (type === 'apple') {
      if (this.health >= this.maxHealth) {
        this.hud?.showToast?.('🍎 生命值已满，仙桃保留在地面', 1600);
        return false;
      }
      const before = this.health;
      this.heal(20 * amount);
      const gained = Math.round(this.health - before);
      this.hud?.showToast?.(`🍎 拾取仙桃！恢复 +${gained} 生命值`, 2000);
      return true;
    }

    if (!(type in this.inventory)) return false;
    const wasZero = this.inventory[type] === 0;
    this.inventory[type] += amount;

    if (wasZero && this.getSlotItem(this.activeSlot)?.key === type) {
      this.#updateAvatarHeldItem(this.activeSlot);
      this.#refreshEquippedTool();
    }

    this.#notifyInventoryChange();
    const name = RESOURCE_NAMES[type] || type;
    if (this.hud?.showPickupToast) {
      this.hud.showPickupToast(name, amount, this.inventory[type]);
    } else {
      this.hud?.showToast?.(`+${amount} ${name} (当前: ${this.inventory[type]})`, 1600);
    }
    return true;
  }

  /**
   * 消耗背包资源（如开宝箱消耗城堡钥匙），不足时返回 false 且不扣减
   * @param {string} type
   * @param {number} amount
   * @returns {boolean}
   */
  spendResource(type, amount = 1) {
    if (!(type in this.inventory) || this.inventory[type] < amount) return false;
    this.inventory[type] -= amount;
    this.#notifyInventoryChange();
    return true;
  }

  applyWildlifeHealing(value, typeKey) {
    const observed = this.wildlifeHealing ?? 0;
    if (!Number.isSafeInteger(value) || value <= observed) return 0;
    this.wildlifeHealing = value;
    const amount = value - observed;
    if (typeKey) return this.collectAnimalFood(typeKey, amount);
    const before = this.health;
    this.heal(amount);
    return this.health - before;
  }

  collectAnimalFood(typeKey, amount = ANIMAL_RULES[typeKey]?.heal) {
    if (!Object.hasOwn(ANIMAL_RULES, typeKey)) return 0;
    const { foodName } = ANIMAL_RULES[typeKey];
    const before = this.health;
    this.heal(amount);
    const gained = this.health - before;
    if (gained > 0) {
      this.sound?.playPickup?.();
      this.hud?.showToast?.(`拾取${foodName}，恢复 +${Number(gained.toFixed(2))} 生命值`, 2000);
    }
    return gained;
  }

  applyWeaponUpgrade(tier, cost, bow = false) {
    const tiers = bow ? BOW_TIERS : WEAPON_TIERS;
    if (tier !== (bow ? this.bowTier : this.weaponTier) + 1 || tiers[tier]?.cost !== cost ||
        !Number.isSafeInteger(cost) || this.inventory.coal < cost || this.inventory.iron < cost) return false;

    this.inventory.coal -= cost;
    this.inventory.iron -= cost;
    if (bow) {
      this.bowTier = tier;
      this.#notifyInventoryChange();
      this.sound?.playUpgrade?.();
      this.hud?.showToast?.(`弓已升至第 ${tier + 1} 档 · 伤害 ${tiers[tier].damage}`, 2200);
      return true;
    }
    this.weaponTier = tier;
    this.refreshSkinAndWeapons();
    this.#notifyInventoryChange();
    this.sound?.playUpgrade?.();

    const weaponName = getSkin(this.currentSkinType).weaponName;

    const effects = ['','单次攻击提升到 52 点', '命中怪物时向后顶飞', '命中怪物时附火 4 秒，每秒扣 5 点生命'];
    this.hud?.showBanner?.(
      `✨ ${weaponName}升到${'一二三'[tier - 1]}阶`,
      effects[tier],
      'info',
      4500
    );

    return true;
  }

  applyInventoryChange(change, craftCount = this.arrowCraftCount) {
    this.arrowCraftCount = craftCount;
    const previous = this.getHeldPlacementKey();
    Object.assign(this.inventory, change);
    if (this.getHeldPlacementKey() !== previous) {
      this.#refreshEquippedTool();
      this.#updateAvatarHeldItem(this.activeSlot);
    }
    this.#notifyInventoryChange();
  }

  applyArmorInventory(change, armor, ledger = this.salvageLedger) {
    this.armor = normalizeArmor(armor);
    this.avatarArmor?.update(armorAppearance(this.armor));
    this.salvageLedger = readSalvageLedger(ledger);
    Object.assign(this.inventory, change);
    this.#notifyInventoryChange();
  }

  craftTool(recipeKey) {
    if (this.arenaRestricted) return false;
    if (ARMOR_ITEM_KEYS.includes(recipeKey)) {
      this.armorController?.request('craft', recipeKey);
      return false;
    }
    if (recipeKey === 'arrow' && this.bowCombat) {
      this.bowCombat.craft();
      return false;
    }
    if (throwPotion(recipeKey) && this.bowCombat?.actionPending) {
      this.hud?.showToast?.('等待上次操作完成', 1200);
      return false;
    }
    const recipe = CRAFTING_RECIPES.find((r) => r.key === recipeKey);
    if (!recipe) return false;

    for (const [resKey, amount] of Object.entries(recipe.cost)) {
      if ((this.inventory[resKey] ?? 0) < amount) {
        return false;
      }
    }

    const heldItem = this.getHeldPlacementKey();
    for (const [resKey, amount] of Object.entries(recipe.cost)) {
      this.inventory[resKey] -= amount;
    }

    this.inventory[recipe.key] = (this.inventory[recipe.key] ?? 0) + recipe.outputCount;

    if (this.getHeldPlacementKey() !== heldItem) {
      this.#refreshEquippedTool();
      this.#updateAvatarHeldItem(this.activeSlot);
    }

    this.#notifyInventoryChange();
    if (throwPotion(recipeKey)) this.onPotionApplied?.();
    this.sound?.playCraft?.();
    this.hud?.showToast?.(
      `🛠️ 制作成功：${recipe.icon} ${recipe.name} ×${recipe.outputCount}`,
      2000
    );
    return true;
  }

  get workshopForm() {
    return this.workshopAvatar?.form ?? null;
  }

  setWorkshopForm(form) {
    this.workshopAvatar?.setForm(form,this.isInvisible);
  }

  buildLocalAvatar() {
    if (!this.scene) return;
    if (!this.avatarGroup) {
      this.avatarGroup = new THREE.Group();
      this.scene.add(this.avatarGroup);
      this.workshopAvatar = new WorkshopAvatar(this.avatarGroup);
    } else {
      this.avatarArmor?.dispose();
      this.workshopAvatar.skin.clear();
    }

    const skin = this.accountRole ?? getSkinType(this.playerName);
    const body = this.workshopAvatar.skin;
    const joints = getSkin(skin).build(body, 0x2563eb);

    this.avatarJoints = joints;
    this.avatarArmor = attachAvatarArmor(body, joints, skin);
    this.avatarArmor.update(armorAppearance(this.armor));
    this.avatarGroup.traverse((child) => {
      child.frustumCulled = false;
    });

    this.#updateAvatarHeldItem(this.activeSlot);
    this.avatarGroup.visible = this.viewMode === 'third_person_back';
  }

  #updateAvatarHeldItem(slot) {
    if (!this.avatarJoints?.handMount) return;
    this.avatarJoints.handMount.clear();

    if (slot === BOW_SLOT) {
      this.avatarBowModel ??= createBowModel();
      this.avatarBowModel.scale.setScalar(0.65);
      this.avatarBowModel.rotation.set(Math.PI / 3.2, 0, 0);
      this.avatarJoints.handMount.add(this.avatarBowModel);
    } else if (slot === 9) {
      const weapon = createExclusiveWeapon(this.currentSkinType, this.weaponTier) || createVoxelSword(this.weaponTier);
      const s = getSkin(this.currentSkinType).weapon ? 0.78 : 0.45;
      weapon.scale.setScalar(s);
      weapon.rotation.set(Math.PI / 3.2, 0, 0);
      weapon.traverse((c) => {
        c.frustumCulled = false;
      });
      this.avatarJoints.handMount.add(weapon);
    } else if (slot === 0) {
      const pick = new THREE.Group();
      const handleMat = new THREE.MeshLambertMaterial({ color: 0x6b4423 });
      const headMat = new THREE.MeshLambertMaterial({ color: 0xb0c4de });
      const handle = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), handleMat);
      handle.scale.set(0.08, 0.55, 0.08);
      handle.position.set(0, 0.2, 0);
      handle.frustumCulled = false;
      const head = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), headMat);
      head.scale.set(0.08, 0.1, 0.42);
      head.position.set(0, 0.45, 0.05);
      head.frustumCulled = false;
      pick.add(handle, head);
      pick.rotation.set(Math.PI / 2.8, 0, 0);
      this.avatarJoints.handMount.add(pick);
    } else {
      const slotDef = this.getSlotItem(slot);
      if (slotDef && this.inventory[slotDef.key] > 0) {
        const blockDef = slotDef.key === 'door' ? blocks.doorClosed : blocks[slotDef.key];
        const mat = blockDef?.material ?? blocks.stone.material;
        const cube = this.heldPotion ? createThrowBottle(slotDef) : new THREE.Mesh(HELD_BLOCK_GEO, mat);
        if (!this.heldPotion) cube.scale.setScalar(0.32);
        cube.position.set(0, 0, 0.08);
        cube.frustumCulled = false;
        this.avatarJoints.handMount.add(cube);
      }
    }
  }

  toggleViewMode() {
    this.bowCombat?.release();
    this.viewMode = this.viewMode === 'first_person' ? 'third_person_back' : 'first_person';
    const isThird = this.viewMode === 'third_person_back';
    if (this.avatarGroup) {
      this.avatarGroup.visible = isThird;
    }
    this.tool.container.visible = !isThird && this.tool.container.children.length > 0;

    const modeName = isThird ? '第三人称视角 📷（按 F5 切换）' : '第一人称视角 👁️（按 F5 切换）';
    this.hud?.showToast?.(modeName, 2200);
  }

  getActiveCamera() {
    return this.snowRide || this.bedRest || this.viewMode === 'third_person_back' ? this.thirdPersonCamera : this.camera;
  }

  #updateThirdPersonView(dt) {
    const invisible = this.isInvisible;
    const showItem = showHeldItem(invisible, this.activeSlot, getSkin(this.currentSkinType));
    const tool = this.tool.container.children[0];
    if (tool) tool.visible = showItem;
    this.avatarArmor?.setInvisible(invisible);
    this.workshopAvatar?.setInvisible(invisible);
    const held = this.avatarJoints?.handMount?.children[0];
    if (held) held.visible = showItem;
    if (!this.avatarGroup) return;
    if (this.bedRest) {
      const { x, y, z, direction } = this.bedRest;
      this.avatarGroup.visible = true;
      this.avatarGroup.position.set(x, y, z);
      setBedPose(this.avatarGroup, direction, true);
      this.thirdPersonCamera.position.set(x + 1.8, y + 2.2, z + 2.4);
      this.thirdPersonCamera.lookAt(x, y, z);
      return;
    }

    if (this.viewMode !== 'third_person_back') {
      this.avatarGroup.visible = false;
      return;
    }

    this.avatarGroup.visible = true;

    // 1. 头身位置与水平朝向
    const euler = new THREE.Euler(0, 0, 0, 'YXZ').setFromQuaternion(this.camera.quaternion);
    this.avatarGroup.position.set(this.position.x, this.position.y - this.height, this.position.z);
    // The camera looks down -Z, while the shared character faces +Z.
    this.avatarGroup.rotation.y = euler.y + Math.PI;

    if (this.avatarJoints?.headGroup) {
      this.avatarJoints.headGroup.rotation.x = -euler.x;
    }

    // 2. 肢体摆动动画
    const moved = Math.hypot(this.velocity.x, this.velocity.z);
    this.workshopAvatar.model?.update(dt,moved,euler.x);
    if (moved > 0.2) {
      this.#avatarWalkPhase += dt * Math.min(12, moved * 2.3);
      const swing = Math.sin(this.#avatarWalkPhase) * 0.65;
      if (this.avatarJoints.leftLegPivot) this.avatarJoints.leftLegPivot.rotation.x = swing;
      if (this.avatarJoints.rightLegPivot) this.avatarJoints.rightLegPivot.rotation.x = -swing;
      if (this.avatarJoints.leftArmPivot) this.avatarJoints.leftArmPivot.rotation.x = -swing * 0.6;
    } else {
      if (this.avatarJoints.leftLegPivot) this.avatarJoints.leftLegPivot.rotation.x *= 0.85;
      if (this.avatarJoints.rightLegPivot) this.avatarJoints.rightLegPivot.rotation.x *= 0.85;
      if (this.avatarJoints.leftArmPivot) this.avatarJoints.leftArmPivot.rotation.x *= 0.85;
    }

    if (this.tool.animate) {
      const t = this.tool.animationSpeed * (performance.now() - this.tool.animationStart);
      if (this.avatarJoints.rightArmPivot) {
        this.avatarJoints.rightArmPivot.rotation.x = -0.35 - 1.25 * Math.abs(Math.sin(t));
      }
    } else if (this.avatarJoints.rightArmPivot) {
      this.avatarJoints.rightArmPivot.rotation.x = -0.25 + Math.sin(this.#avatarWalkPhase) * 0.15;
    }

    // 3. 第三人称摄像机追随与障碍物防穿模检测（对齐体素中心并检查最终抬升高度）
    const headPos = new THREE.Vector3(this.position.x, this.position.y - 0.2, this.position.z);
    const backDir = new THREE.Vector3(0, 0, 1).applyEuler(euler);
    // Leave room for boots above the hotbar, including the touch controls.
    const followDistance = 4.1;
    let targetDist = followDistance;

    for (let d = 0.6; d <= followDistance; d += 0.25) {
      const checkPos = headPos.clone().addScaledVector(backDir, d);
      const bx = Math.round(checkPos.x);
      const by = Math.round(checkPos.y);
      const bz = Math.round(checkPos.z);
      const block = this.world?.getBlock(bx, by, bz);
      if (block && isSolidBlockId(block.id)) {
        targetDist = Math.max(0.6, d - 0.28);
        break;
      }
    }

    this.thirdPersonCamera.position.copy(headPos).addScaledVector(backDir, targetDist);
    const raisedY = this.thirdPersonCamera.position.y + 0.35;
    const ceilBlock = this.world?.getBlock(
      Math.round(this.thirdPersonCamera.position.x),
      Math.round(raisedY + 0.12),
      Math.round(this.thirdPersonCamera.position.z)
    );
    if (!ceilBlock || !isSolidBlockId(ceilBlock.id)) {
      this.thirdPersonCamera.position.y = raisedY;
    }
    const framingOffset = 0.32 * targetDist / followDistance;
    this.thirdPersonCamera.lookAt(headPos.x, headPos.y - framingOffset, headPos.z);
  }

  selectSlot(slot) {
    if (!TOOLBAR_ORDER.includes(slot)) return;
    if (slot >= 1 && slot <= 8) this.#lastBuildSlot = slot;
    this.throwController?.cancel();
    if (slot !== this.activeSlot) this.bowCombat?.release();
    document.getElementById(`toolbar-${this.activeSlot}`)?.classList.remove('selected');
    this.activeSlot = slot;
    document.getElementById(`toolbar-${slot}`)?.classList.add('selected');

    this.activeBlockId = this.getSlotItem(slot)?.blockId ?? blocks.empty.id;
    this.selectedCoords = null;
    this.selectionHelper.visible = false;
    if (this.#placementGhost) this.#placementGhost.visible = false;
    this.#refreshEquippedTool();
    this.#updateAvatarHeldItem(slot);
    this.onSlotChange?.(slot);

    const slotLabel = slot === 9
      ? getSkin(this.currentSkinType).weaponName
      : slot === 0 ? '铁镐'
      : slot === BOW_SLOT ? '弓'
      : this.getSlotItem(slot)?.name ?? '空位';
    this.hud?.showHeldItemLabel?.(slotLabel);
  }

  updateToolAnimation() {
    if (this.tool.container.children.length > 0) {
      const t = this.tool.animationSpeed * (performance.now() - this.tool.animationStart);
      const child = this.tool.container.children[0];
      if (this.activeSlot === 9) {
        child.rotation.x = -0.85 * Math.abs(Math.sin(t));
        child.rotation.y = 0.2 * Math.sin(t);
      } else {
        child.rotation.x = 0;
        child.rotation.y = 0.5 * Math.sin(t);
      }
    }
  }

  #triggerToolSwing() {
    this.swingSeq += 1;
    if (!this.tool.animate) {
      this.tool.animate = true;
      this.tool.animationStart = performance.now();
    } else {
      this.tool.animationStart = performance.now();
    }
    clearTimeout(this.tool.animation);
    this.tool.animation = setTimeout(() => {
      this.tool.animate = false;
      if (this.tool.container.children.length > 0) {
        this.tool.container.children[0].rotation.set(0, 0, 0);
      }
    }, (3 * Math.PI) / this.tool.animationSpeed);
  }

  #wouldBlockOverlapPlayer(coords, topOffset = 0.5) {
    const closestX = Math.max(coords.x - 0.5, Math.min(this.position.x, coords.x + 0.5));
    const closestY = Math.max(coords.y - 0.5, Math.min(this.position.y - this.height / 2, coords.y + topOffset));
    const closestZ = Math.max(coords.z - 0.5, Math.min(this.position.z, coords.z + 0.5));

    const dx = closestX - this.position.x;
    const dy = closestY - (this.position.y - this.height / 2);
    const dz = closestZ - this.position.z;
    return Math.abs(dy) < this.height / 2 && dx * dx + dz * dz < this.radius * this.radius;
  }

  /**
   * 玩家受到伤害与击退
   */
  takeDamage(amount, knockbackDir, knockbackPower = 6, sourceName = '怪物', hitMeta = null) {
    if (this.isDead || !(amount > 0)) return;
    if (isInvulnerable(this.armor, this.potions.effects)) {
      this.hud?.showShield?.();
      return;
    }
    const { volleyId, arrowIndex } = hitMeta ?? {};
    // Workshop objects independently gate hits by entry and activation.
    const workshop = hitMeta?.kind === 'workshop';
    const isVolley = typeof volleyId === 'string' && volleyId.length > 0 &&
      Number.isInteger(arrowIndex) && arrowIndex >= 0 && arrowIndex < 3;
    const now = performance.now();
    for (const [id, entry] of this.#receivedVolleys) {
      if (entry.expiresAt <= now) this.#receivedVolleys.delete(id);
    }
    const previous = isVolley ? this.#receivedVolleys.get(volleyId) : null;
    const arrow = isVolley ? 1 << arrowIndex : 0;
    if (!workshop && (previous ? (previous.hits & arrow) !== 0 : this.hurtCooldown > 0)) return;
    if (isVolley) this.#receivedVolleys.set(volleyId, { hits: (previous?.hits ?? 0) | arrow, expiresAt: now + 5000 });

    const damage = damageAfterResistance(armorDamage(amount, this.armor), this.potions.effects);
    if (!damage) return;
    const beforeHit = this.health;
    this.health = Math.max(0, this.health - damage);
    const kind = sourceName === 'TNT 爆炸' ? 'tnt' : sourceName === '床爆炸' ? 'bed' :
      sourceName === '雷击' ? 'lightning' : 'monster';
    const source = workshop ? { kind: 'workshop', name: sourceName } : { kind };
    this.hud?.showHit?.({ ...source, amount: beforeHit - this.health }, this.health <= 0);
    if (!previous) {
      if (!workshop) this.hurtCooldown = 0.45;
      this.sound?.playPlayerHurt();
      let hitAngle = null;
      if (knockbackDir && (Math.abs(knockbackDir.x) > 0.001 || Math.abs(knockbackDir.z) > 0.001)) {
        const forward = this.camera.getWorldDirection(new THREE.Vector3());
        const attackerDirX = -knockbackDir.x;
        const attackerDirZ = -knockbackDir.z;
        const forwardAngle = Math.atan2(forward.x, forward.z);
        const attackerAngle = Math.atan2(attackerDirX, attackerDirZ);
        hitAngle = forwardAngle - attackerAngle;
      }
      this.hud?.flashDamage(hitAngle);
      this.addCameraShake(Math.min(0.24, 0.06 + damage * 0.005));
    }

    if (!previous && knockbackDir && knockbackPower > 0) {
      this.knockbackVelocity.x += knockbackDir.x * knockbackPower;
      this.knockbackVelocity.z += knockbackDir.z * knockbackPower;
      this.velocity.y = Math.max(this.velocity.y, 4.5);
      this.onGround = false;
    }

    if (this.health <= 0) this.#die(sourceName);
  }

  #die(sourceName) {
    if (this.isDead || this.teamView?.inRound()) return;
    this.isDead = true;
    this.throwController?.cancel();
    this.potions.reset();
    this.setCrouching(false);
    this.bowCombat?.release();
    this.fallbackActive = false;
    this.input.set(0, 0, 0);
    this.sprinting = false;
    this.holdingJump = false;
    if (this.controls.isLocked) this.controls.unlock();
    this.onDeath?.(sourceName);
  }

  applyRoomCombatHealth(health, dead, sourceName, initial) {
    if (!Number.isFinite(health)) return;
    this.health = Math.max(0, Math.min(this.maxHealth, health));
    if (!initial) {
      this.sound?.playPlayerHurt();
      this.hud?.flashDamage();
    }
    if (dead) this.#die(sourceName);
  }

  heal(amount) {
    if (this.isDead) return;
    this.health = Math.min(this.maxHealth, this.health + amount);
  }

  setBedRest(pose) {
    if (pose) {
      this.setCrouching(false);
      if (!this.bedRest) this.bedStandingPosition = this.position.clone();
      this.bedRest = pose;
      this.position.set(pose.x, pose.y + this.height * 0.5, pose.z);
      this.velocity.set(0, 0, 0);
      this.knockbackVelocity.set(0, 0, 0);
      this.input.set(0, 0, 0);
      this.sprinting = false;
      this.holdingJump = false;
      return;
    }
    if (!this.bedRest) return;
    this.bedRest = null;
    if (this.bedStandingPosition) this.position.copy(this.bedStandingPosition);
    this.bedStandingPosition = null;
    if (this.avatarGroup) setBedPose(this.avatarGroup, 0, false);
  }

  respawn(mobManager) {
    this.isDead = false;
    this.health = this.maxHealth;
    this.hurtCooldown = 1.0;
    this.#receivedVolleys.clear();
    this.velocity.set(0, 0, 0);
    this.knockbackVelocity.set(0, 0, 0);

    const groundY = mobManager?.findSafeGroundY(32, 32);
    const spawnY = groundY !== null && groundY !== undefined ? groundY + this.height + 0.25 : 24;
    const bed = this.onBedRespawn?.();
    if (bed) this.position.set(bed.x, bed.y + this.height, bed.z);
    else this.position.set(32, spawnY, 32);

    mobManager?.clearMobsNear(this.position, 14);
    this.hud?.hideDeathScreen();
    this.startPlaying(true);
  }

  get position() {
    return this.camera.position;
  }

  get worldVelocity() {
    this.#worldVelocity.copy(this.velocity);
    this.#worldVelocity.applyEuler(new THREE.Euler(0, this.camera.rotation.y, 0));
    return this.#worldVelocity;
  }

  applyWorldDeltaVelocity(dv) {
    dv.applyEuler(new THREE.Euler(0, -this.camera.rotation.y, 0));
    this.velocity.add(dv);
  }

  onWheel(event) {
    if (this.snowRide) return;
    if (!this.isActive || this.interactionModalOpen) return;
    const idx = TOOLBAR_ORDER.indexOf(this.activeSlot);
    const dir = event.deltaY > 0 ? 1 : -1;
    const nextIdx = (idx + dir + TOOLBAR_ORDER.length) % TOOLBAR_ORDER.length;
    this.selectSlot(TOOLBAR_ORDER[nextIdx]);
  }

  onKeyDown(event) {
    if (this.interactionModalOpen || event.key === '!' || event.isComposing ||
        event.target?.closest?.('input, textarea, select, [contenteditable]')) return;
    // Leave Enter to text input, IME confirmation and focused controls.
    if (event.code === 'Enter' || event.code === 'NumpadEnter') {
      if (!this.isActive || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
          event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
          event.target?.closest?.('input, textarea, select, [contenteditable], dialog, button, a[href], summary, [role="button"]')) return;
      event.preventDefault();
      if (!event.repeat) this.onReturnToSpawn?.();
      return;
    }
    const nonLockKeys = ['KeyU', 'KeyC', 'KeyF', 'KeyH', 'KeyI', 'F10', 'F1', 'F2', 'F5', 'F6', 'KeyN', 'KeyG', 'KeyB', 'KeyM', 'KeyX', 'Escape', 'Tab', 'Home'];
    if (!this.isActive && !this.isDead && !nonLockKeys.includes(event.code)) {
      this.startPlaying(true);
    }

    if (this.isDead || (this.bedRest && event.code !== 'Escape')) return;

    switch (event.code) {
      case 'KeyC':
        event.preventDefault();
        this.toggleForgeModal?.();
        break;
      case 'KeyE':
        event.preventDefault();
        if (!event.repeat && !this.onFeiyuInteract?.()) {
          this.interactTargetBlock({ throughDoorway: true });
        }
        break;
      case 'KeyQ':
        event.preventDefault();
        if (this.activeSlot === 9) this.selectSlot(0);
        else if (this.activeSlot === 0) this.selectSlot(this.#lastBuildSlot);
        else this.selectSlot(9);
        break;
      case 'F5':
        event.preventDefault();
        this.toggleViewMode();
        break;
      case 'KeyX':
        if (!event.repeat) this.setCrouching(true);
        break;
      case 'KeyV':
        this.selectSlot(BOW_SLOT);
        break;
      case 'Digit0':
      case 'Digit1':
      case 'Digit2':
      case 'Digit3':
      case 'Digit4':
      case 'Digit5':
      case 'Digit6':
      case 'Digit7':
      case 'Digit8':
      case 'Digit9':
        this.selectSlot(Number(event.key));
        break;
      case 'KeyW':
        this.#moveKeys.w = true;
        this.#syncMoveInput();
        break;
      case 'KeyA':
        this.#moveKeys.a = true;
        this.#syncMoveInput();
        break;
      case 'KeyS':
        this.#moveKeys.s = true;
        this.#syncMoveInput();
        break;
      case 'KeyD':
        this.#moveKeys.d = true;
        this.#syncMoveInput();
        break;
      case 'ArrowLeft':
        this.lookKeys.left = true;
        break;
      case 'ArrowRight':
        this.lookKeys.right = true;
        break;
      case 'ArrowUp':
        this.lookKeys.up = true;
        break;
      case 'ArrowDown':
        this.lookKeys.down = true;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        this.sprinting = !this.isCrouching;
        break;
      case 'Space':
        this.holdingJump = true;
        if (!event.repeat) this.jump();
        break;
      case 'Escape':
        if (this.fallbackActive && !this.controls.isLocked) {
          this.pauseGame();
        }
        break;
      case 'F10':
        this.setCrouching(false);
        this.debugCamera = true;
        this.fallbackActive = false;
        if (this.controls.isLocked) this.controls.unlock();
        break;
    }
  }

  onKeyUp(event) {
    switch (event.code) {
      case 'KeyX':
        this.setCrouching(false);
        break;
      case 'KeyW':
        this.#moveKeys.w = false;
        this.#syncMoveInput();
        break;
      case 'KeyA':
        this.#moveKeys.a = false;
        this.#syncMoveInput();
        break;
      case 'KeyS':
        this.#moveKeys.s = false;
        this.#syncMoveInput();
        break;
      case 'KeyD':
        this.#moveKeys.d = false;
        this.#syncMoveInput();
        break;
      case 'ArrowLeft':
        this.lookKeys.left = false;
        break;
      case 'ArrowRight':
        this.lookKeys.right = false;
        break;
      case 'ArrowUp':
        this.lookKeys.up = false;
        break;
      case 'ArrowDown':
        this.lookKeys.down = false;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        this.sprinting = false;
        break;
      case 'Space':
        this.holdingJump = false;
        break;
    }
  }

  /**
   * 尝试与准星正对的功能方块交互（开关木门 / 点燃 TNT）
   */
  lookupBedTarget(reach) {
    return this.lookupTarget(reach, isBedBlock);
  }

  lookupTarget(reach, matches) {
    this.#interactRaycaster.setFromCamera(CENTER_SCREEN, this.camera);
    const [hit] = this.#interactRaycaster.intersectObject(this.world, true);
    if (!hit || hit.distance > reach || !matches(hit.object.name)) return null;
    const matrix = new THREE.Matrix4();
    hit.object.getMatrixAt(hit.instanceId, matrix);
    const local = new THREE.Vector3().setFromMatrixPosition(matrix).add(hit.object.parent.position);
    return { x: Math.round(local.x), y: Math.round(local.y), z: Math.round(local.z) };
  }

  interactTargetBlock({ doors = true, tnt = true, throughDoorway = false } = {}) {
    if (!this.isActive || this.bedRest) return false;
    if (doors && this.onNoticeInteract?.()) return true;
    this.#interactRaycaster.setFromCamera(CENTER_SCREEN, this.camera);
    const intersections = this.#interactRaycaster.intersectObject(this.world, true);
    // Once the leaf swings aside, E or an empty-handed tap can still hit the opening.
    if (doors && throughDoorway) {
      const ray = this.#interactRaycaster;
      const limit = intersections[0]?.distance ?? ray.far;
      const cell = new THREE.Vector3();
      for (let d = 0; d < limit; d += 0.1) {
        ray.ray.at(d, cell).round();
        if (this.world.getBlock(cell.x, cell.y, cell.z)?.id === blocks.doorOpen.id) {
          this.#actOnDoor('toggle', cell);
          return true;
        }
      }
    }
    if (intersections.length === 0) return false;

    const hit = intersections[0];
    const chunk = hit.object.parent;
    const blockMatrix = new THREE.Matrix4();
    hit.object.getMatrixAt(hit.instanceId, blockMatrix);
    const localPos = new THREE.Vector3().setFromMatrixPosition(blockMatrix);

    const hx = Math.round(chunk.position.x + localPos.x);
    const hy = Math.round(chunk.position.y + localPos.y);
    const hz = Math.round(chunk.position.z + localPos.z);

    const block = this.world.getBlock(hx, hy, hz);
    if (!block) return false;

    // 城堡宝箱优先于一切方块自带交互（宝箱本体是铁矿石块，靠坐标识别）
    if (this.onChestInteract?.(hx, hy, hz)) return true;

    if (doors && block.id === blocks.sign.id) {
      this.onSignInteract?.({ x: hx, y: hy, z: hz });
      return true;
    }

    if (doors && isBedBlock(block.id)) {
      if (this.world.homeCanEdit?.(hx,hz,this.position)===false) return true;
      if (hit.distance <= BED_ACTION_REACH) this.onBedAction?.('sleep', { x: hx, y: hy, z: hz });
      return true;
    }

    if (doors && isDoorBlock(block.id)) {
      this.#actOnDoor('toggle', { x: hx, y: hy, z: hz });
      return true;
    }

    if (tnt && block.id === blocks.tnt.id) {
      if (this.world.homeCanEdit?.(hx,hz,this.position)===false) return true;
      return Boolean(this.toolEffects?.igniteTNT(hx, hy, hz));
    }

    return false;
  }

  /**
   * 主动作（左键 / 触屏主按钮）：挥剑砍怪、铁镐挖矿或放方块
   */
  primaryAction() {
    if (this.snowRide || this.teamView?.frozen()) return;
    if (!this.isActive || this.interactionModalOpen || this.bedRest) return;

    if (this.heldPotion) return this.throwController?.press();
    if (this.activeSlot !== 0 && this.world.signs?.entries.size) {
      const sign = this.lookupTarget(4.2, id => id === blocks.sign.id);
      if (sign) return this.onSignInteract?.(sign);
    }
    if (this.activeSlot === BOW_SLOT) {
      this.bowCombat?.press();
      return;
    }

    // 9 号栏位：铁剑/专属神兵挥砍攻击（未打到怪时可直接挥剑引爆准星瞄准的 TNT）
    if (this.activeSlot === 9) {
      this.#triggerToolSwing();
      if (this.attackCooldown <= 0) {
        this.attackCooldown = 0.32;
        this.sound?.playSwing();
        const result = this.combatHandler?.({
          ...getWeaponStats(this.weaponTier),
          weaponTier: this.weaponTier,
          awakened: this.isWeaponAwakened
        });
        if (result?.interaction) return;
        if (result?.hit) {
          this.hud?.flashHitMarker();
          if (this.weaponTier >= 2) this.addCameraShake(0.08);
        } else {
          const bed = this.lookupBedTarget(Math.min(getWeaponStats(this.weaponTier).reach, BED_ACTION_REACH));
          if (bed && this.world.homeCanEdit?.(bed.x,bed.z,this.position)!==false) this.onBedAction?.('claim', bed);
          else this.interactTargetBlock({ doors: false, tnt: true });
        }
      }
      return;
    }

    // 0 号栏位：镐子优先打怪，未命中怪物则破坏方块
    if (this.activeSlot === 0) {
      if (this.attackCooldown <= 0) {
        const result = this.combatHandler?.({ damage: 15, reach: 3.6, knockback: 6.0 });
        if (result?.hit) {
          this.attackCooldown = 0.38;
          this.hud?.flashHitMarker();
          this.#triggerToolSwing();
          return;
        }
      }

      if (this.selectedCoords) {
        const { x, y, z } = this.selectedCoords;
        if (y <= BEDROCK_Y) {
          const now = performance.now();
          if (now >= this.#bedrockHintUntil) {
            this.hud?.showToast?.('已到世界底部，基岩无法挖掘', 1500);
            this.#bedrockHintUntil = now + 1500;
          }
          return;
        }
        const coverTargetId = this.world.getBlock(x, y, z)?.id;
        if (this.onArenaCoverBreak?.({ x, y, z })) {
          if (coverTargetId) {
            this.toolEffects?.spawnBlockBreakParticles?.(x, y, z, coverTargetId);
            this.sound?.playBlockBreak(coverTargetId);
          }
          this.#triggerToolSwing();
          return;
        }
        if (!this.world.canEditTerrain(x, y, z, this.position)) return;

        // 镐子点中宝箱时走开箱交互，绝不能把宝箱挖掉
        if (
          this.onChestInteract?.(
            this.selectedCoords.x,
            this.selectedCoords.y,
            this.selectedCoords.z
          )
        ) {
          return;
        }

        const targetBlock = this.world.getBlock(
          this.selectedCoords.x,
          this.selectedCoords.y,
          this.selectedCoords.z
        );
        if (isBedBlock(targetBlock?.id)) {
          const bed = this.lookupBedTarget(BED_ACTION_REACH);
          if (bed) this.onBedAction?.('break', bed);
          return;
        }
        if (isDoorBlock(targetBlock?.id)) {
          this.#actOnDoor('break', this.selectedCoords);
          return;
        }
        if (targetBlock?.id === blocks.diamondOre.id) {
          this.#triggerToolSwing();
          const edited = hasWorldEdit(this.world,{x,y,z});
          void this.armorController.mineDiamond({ x, y, z }).then(result => {
            if (!result.ok) {
              this.hud?.showToast?.('未确认开采，请检查连接与矿石位置', 1800);
              return;
            }
            this.onWorkshopEdit?.({x,y,z,action:'pickaxe',before:blocks.diamondOre.id,
              natural:blocks.diamondOre.id,edited,after:0});
            this.toolEffects?.spawnBlockBreakParticles?.(x, y, z, blocks.diamondOre.id);
            this.sound?.playBlockBreak(blocks.diamondOre.id);
            this.hud?.showToast?.('💎 钻石 +1', 1500);
          });
          return;
        }
        if (targetBlock?.id === blocks.pollution.id) {
          this.#actOnPollution('break', this.selectedCoords);
          return;
        }
        if (targetBlock?.id === blocks.castleSpawner.id || targetBlock?.id === blocks.monsterBlock.id) {
          const { x, y, z } = this.selectedCoords;
          if (this.onMonsterBlockAction?.('break', { x, y, z })) this.#triggerToolSwing();
          return;
        }
        if (targetBlock && targetBlock.id !== blocks.empty.id) {
          // Removing a cell mutates targetBlock in place.
          const minedId=targetBlock.id;
          const natural=!hasWorldEdit(this.world, this.selectedCoords);
          const drops = getBlockDrops(targetBlock.id, { natural });
          if (!this.world.holdHomeEdit?.({x,y,z},{drops})) {
            for (const dropType of drops) this.dropManager?.spawnDrop(this.selectedCoords, dropType);
          }

          this.toolEffects?.spawnBlockBreakParticles?.(
            this.selectedCoords.x,
            this.selectedCoords.y,
            this.selectedCoords.z,
            targetBlock.id
          );
          if (this.world.getTerrainBlockId(x, y + 1, z) === CARPET_BLOCK_ID &&
              this.world.canEditTerrain(x, y + 1, z, this.position)) {
            const carpet = { x, y: y + 1, z };
            this.world.removeBlock(carpet.x, carpet.y, carpet.z);
            if (!this.world.holdHomeEdit?.(carpet,{drops:['carpet']})) this.dropManager?.spawnDrop(carpet, 'carpet');
          }
          this.world.removeBlock(x, y, z);
          if (natural && this.world.getTerrainBlockId(x,y,z) === 0)
            this.onWorkshopEdit?.({x,y,z,action:'pickaxe',before:minedId,natural:minedId,edited:false,after:0});
          if (natural && minedId===blocks.lucky.id && this.world.getTerrainBlockId(x,y,z)===0)
            this.onLuckyMined?.();

          this.sound?.playBlockBreak(minedId);
          this.#triggerToolSwing();
        }
      }
      return;
    }

    // 1-8 号栏位：如果近距离直接瞄准了怪物可空手推击，否则交互或放置方块
    if (this.attackCooldown <= 0) {
      const result = this.combatHandler?.({ damage: 8, reach: 3.0, knockback: 5.0 });
      if (result?.hit) {
        this.attackCooldown = 0.35;
        this.hud?.flashHitMarker();
        return;
      }
    }

    return this.secondaryAction();
  }

  /**
   * 副动作（右键 / 触屏放置按钮）：优先交互（开门/点 TNT），否则消耗库存放置 1-8 号方块或工具
   */
  secondaryAction() {
    if (this.lineBuild?.enabled || this.lineBuild?.pending || this.teamView?.frozen()) return;
    if (this.snowRide) return;
    if (!this.isActive || this.interactionModalOpen || this.bedRest) return;
    if (this.onFeiyuInteract?.()) return;
    if (this.interactTargetBlock({ throughDoorway: !this.getHeldPlacementKey() })) return true;

    const slotDef = this.getSlotItem(this.activeSlot);
    if (!slotDef || this.heldPotion) return;

    const count = this.inventory[slotDef.key] ?? 0;
    if (count <= 0) {
      const now = performance.now();
      if (now - this.#lastEmptyHintTime > 900) {
        this.#lastEmptyHintTime = now;
        const msg = this.arenaRestricted ? slotDef.name + '不足，请切换物品或离场补给'
          : slotDef.crafted
          ? `🛠️ ${slotDef.name}不足，按 C 打开制作工作台合成！`
          : `🧱 ${slotDef.name}不足，按 0 用铁镐挖掘收集！`;
        this.hud?.showToast?.(msg, 1800);
      }
      return;
    }

    if (!this.selectedCoords) return;
    const { x, y, z } = this.selectedCoords;
    if (!this.world.canEditTerrain(x, y, z, this.position)) return;
    if (slotDef.key === 'bed') {
      const aim = this.camera.getWorldDirection(new THREE.Vector3());
      if (this.position.distanceTo(this.selectedCoords) <= BED_ACTION_REACH) {
        this.onBedAction?.('place', { x, y, z, dx: aim.x, dz: aim.z });
      }
      return;
    }
    if (slotDef.key === 'door') {
      this.#actOnDoor('place', this.selectedCoords);
      return true;
    }
    const existing = this.world.getBlock(x, y, z);
    if (!existing || existing.id !== blocks.empty.id) return;
    const carpet = slotDef.blockId === CARPET_BLOCK_ID;
    if (carpet && !isCarpetSupport(this.world.getTerrainBlockId(x, y - 1, z), isSolidBlockId)) return;
    if (isSolidBlockId(slotDef.blockId) &&
        this.#wouldBlockOverlapPlayer(this.selectedCoords, carpet ? CARPET_TOP : 0.5)) return;
    if (slotDef.key === 'monsterBlock') {
      this.onMonsterBlockAction?.('place', { x, y, z });
      return;
    }
    if (slotDef.key === 'pollution') {
      this.#actOnPollution('place', this.selectedCoords);
      return;
    }

    this.world.holdHomeEdit?.({x,y,z},{placed:slotDef.key});
    this.world.addBlock(x, y, z, slotDef.blockId);
    const stock = this.inventory[slotDef.key];
    this.inventory[slotDef.key] -= 1;
    if (this.world.getTerrainBlockId(x,y,z) === slotDef.blockId)
      this.onWorkshopEdit?.({x,y,z,action:'place',before:0,after:slotDef.blockId,
        item:slotDef.key,stock,remaining:this.inventory[slotDef.key]});
    if (this.inventory[slotDef.key] === 0) {
      this.#updateAvatarHeldItem(this.activeSlot);
      this.#refreshEquippedTool();
      this.selectionHelper.visible = false;
    }
    this.#notifyInventoryChange();
    this.sound?.playBlockPlace(slotDef.blockId);
    this.#triggerToolSwing();
  }

  #actOnPollution(action, { x, y, z }) {
    this.onPollutionAction?.(action, { x, y, z });
  }

  changeMonsterBlockInventory(amount) {
    this.inventory.monsterBlock = Math.max(0, this.inventory.monsterBlock + amount);
    this.#updateAvatarHeldItem(this.activeSlot);
    this.#notifyInventoryChange();
  }

  changeBedInventory(amount) {
    this.inventory.bed = Math.max(0, this.inventory.bed + amount);
    this.#updateAvatarHeldItem(this.activeSlot);
    this.#notifyInventoryChange();
  }

  changePollutionInventory(amount) {
    this.inventory.pollution = Math.max(0, this.inventory.pollution + amount);
    this.#updateAvatarHeldItem(this.activeSlot);
    this.#notifyInventoryChange();
  }

  #actOnDoor(action, { x, y, z }) {
    const position = { x, y, z };
    const getId = this.world.getTerrainBlockId.bind(this.world);
    const getBase = (x, y, z) => this.world.doorBases.get(blockEditKey({ x, y, z }))?.doorBase;
    const height = this.world.chunkSize.height;
    const placing = action === 'place';
    const cells = placing
      ? getDoorPlacement(getId, position, height, cell => this.#wouldBlockOverlapPlayer(cell))
      : getDoorCells(getId, getBase, position, height);
    if (!cells?.length || cells.some(cell => !this.world.canEditTerrain(cell.x, cell.y, cell.z, this.position))) {
      this.showDoorFailure();
      return;
    }
    const open = !placing && getId(x, y, z) === blocks.doorClosed.id;
    if (action === 'toggle' && !open && cells.some(cell => this.#wouldBlockOverlapPlayer(cell))) {
      this.hud?.showToast?.('请先让开门口再关门', 1500);
      return;
    }
    const axis = placing
      ? doorAxis(getId, position, this.camera.getWorldDirection(new THREE.Vector3()))
      : this.world.doorBases.get(blockEditKey(cells[0]))?.doorAxis ?? doorAxis(getId, cells[0]);
    if (this.onRoomDoorAction?.(action, { ...position, doorAxis: axis })) return;

    const blockId = action === 'break' ? blocks.empty.id : open ? blocks.doorOpen.id : blocks.doorClosed.id;
    const edits = cells.map(cell => ({
      ...cell, blockId,
      ...(blockId ? { doorBase: getBase(cell.x, cell.y, cell.z) ?? cells[0].y, doorAxis: axis } : {})
    }));
    if (this.saveOfflineDoorAction?.(edits, placing) === false) {
      this.showDoorFailure();
      return;
    }
    for (const edit of edits) {
      if (edit.blockId) {
        this.world.addBlock(edit.x, edit.y, edit.z, edit.blockId, true, edit);
      } else {
        this.world.removeBlock(edit.x, edit.y, edit.z);
      }
    }
    this.completeDoorAction(action, position, open);
    this.onOfflineDoorCommitted?.();
  }

  showDoorFailure() {
    this.hud?.showToast?.('木门操作失败，请检查两格的空间后重试。', 2000);
  }

  completeDoorAction(action, position, open, durableDrop = false) {
    if (action === 'place') {
      this.inventory.door = Math.max(0, this.inventory.door - 1);
      this.#updateAvatarHeldItem(this.activeSlot);
      this.#notifyInventoryChange();
      this.onFullDoorPlaced?.();
      this.sound?.playBlockPlace();
    } else if (action === 'break') {
      if (!durableDrop) this.dropManager?.spawnDrop(position, 'door');
      this.sound?.playBlockBreak();
      this.#triggerToolSwing();
    } else {
      this.sound?.playDoorToggle?.();
      this.hud?.showToast?.(
        open ? '🚪 已打开木门' : '🚪 已关闭木门（怪物无法进入）',
        1500
      );
    }
  }

  applyDoorCollected(value) {
    const previous = this.doorCollected ?? 0;
    if (!Number.isSafeInteger(value) || value <= previous) return false;
    this.doorCollected = value;
    this.addResource('door', value - previous);
    return true;
  }

  applyPollutionLedger(value) {
    if (!value) return;
    const incoming = readPollutionLedger(value);
    const current = readPollutionLedger(this.pollutionLedger);
    const delta = pollutionLedgerDelta(incoming, current);
    this.pollutionLedger = {
      placed: Math.max(incoming.placed, current.placed),
      mined: Math.max(incoming.mined, current.mined)
    };
    if (delta) this.changePollutionInventory(delta);
  }

  applyMonsterBlockLedger(value) {
    if (!value) return;
    const incoming = readMonsterBlockLedger(value);
    const current = readMonsterBlockLedger(this.monsterBlockLedger);
    const delta = monsterBlockLedgerDelta(incoming, current);
    this.monsterBlockLedger = {
      placed: Math.max(incoming.placed, current.placed),
      mined: Math.max(incoming.mined, current.mined)
    };
    if (delta) this.changeMonsterBlockInventory(delta);
  }

  applyTntCollected(collected) {
    this.tntCollected ??= {};
    for (const [type, count] of Object.entries(collected ?? {})) {
      const delta = count - (this.tntCollected[type] ?? 0);
      if (delta <= 0) continue;
      this.tntCollected[type] = count;
      this.sound?.playPickup?.();
      this.addResource(type, delta);
    }
  }

  serializeProgress() {
    return {
      inventory: { ...this.inventory },
      arrowCraftCount: this.arrowCraftCount,
      salvageLedger: { ...this.salvageLedger },
      armor: { ...this.armor },
      hotbar: [...this.hotbar],
      castleRewardId: this.#castleRewardId,
      offlineCastleRewardId: this.#offlineCastleRewardId,
      tntCollected: { ...this.tntCollected },
      wildlifeHealing: this.wildlifeHealing ?? 0,
      doorCollected: this.doorCollected ?? 0,
      pollutionLedger: readPollutionLedger(this.pollutionLedger),
      monsterBlockLedger: readMonsterBlockLedger(this.monsterBlockLedger),
      offlineMonsterBlockReceipts: this.offlineMonsterBlockReceipts ?? [],
      offlinePollutionReceipts: this.offlinePollutionReceipts ?? [],
      offlineBedReceipts: this.offlineBedReceipts ?? [],
      pickupRoom: this.pickupRoom ?? null,
      offlineTntReceipts: readOfflineTntReceipts(this.offlineTntReceipts),
      weaponTier: this.weaponTier,
      bowTier: this.bowTier,
      potionEffects: readPotionEffects(this.potions.effects),
      isWeaponAwakened: this.isWeaponAwakened,
      maxHealth: this.maxHealth,
      health: Math.max(1, Math.min(this.maxHealth, Math.round(this.health))),
      activeSlot: this.activeSlot,
      position: {
        x: Number(this.position.x.toFixed(2)),
        y: Number(this.position.y.toFixed(2)),
        z: Number(this.position.z.toFixed(2))
      }
    };
  }

  applyCastleInventory(savedProfile) {
    const { inventory, castleRewardId } = reconcileCastleInventory(this.serializeProgress(), savedProfile);
    const receiptChanged = this.#castleRewardId !== castleRewardId;
    this.#castleRewardId = castleRewardId;
    return this.#updateCastleInventory(inventory) || receiptChanged;
  }

  applyOfflineCastleInventory(hasKey, rewardId) {
    const inventory = { ...this.inventory, castleKey: hasKey ? 1 : 0 };
    const newReward = Boolean(rewardId && this.#offlineCastleRewardId !== rewardId);
    if (newReward) {
      addCastleRewards(inventory);
      this.#offlineCastleRewardId = rewardId;
    }
    return this.#updateCastleInventory(inventory) || newReward;
  }

  #updateCastleInventory(inventory) {
    const changed = Object.keys(this.inventory).some((key) => this.inventory[key] !== inventory[key]);
    if (!changed) return false;
    Object.assign(this.inventory, inventory);
    this.#updateAvatarHeldItem(this.activeSlot);
    this.#notifyInventoryChange();
    return true;
  }

  restoreProgress(data, options = {}) {
    if (!data || typeof data !== 'object') return false;
    this.onProgressLoaded?.();
    for (const key of Object.keys(this.inventory)) {
      this.inventory[key] = 0;
    }
    this.#castleRewardId = data.castleRewardId ?? null;
    this.#offlineCastleRewardId = data.offlineCastleRewardId ?? null;
    this.offlineBedReceipts = Array.isArray(data.offlineBedReceipts) ? data.offlineBedReceipts.slice(-64) : [];
    this.tntCollected = { ...data.tntCollected };
    this.pickupRoom = data.pickupRoom ?? null;
    this.pollutionLedger = readPollutionLedger(data.pollutionLedger);
    this.monsterBlockLedger = readMonsterBlockLedger(data.monsterBlockLedger);
    this.offlineMonsterBlockReceipts = Array.isArray(data.offlineMonsterBlockReceipts)
      ? data.offlineMonsterBlockReceipts.filter(isMonsterBlockRequestId).slice(-64) : [];
    this.offlinePollutionReceipts = Array.isArray(data.offlinePollutionReceipts)
      ? data.offlinePollutionReceipts.filter(isPollutionRequestId).slice(-64) : [];
    this.doorCollected = Number.isSafeInteger(data.doorCollected) && data.doorCollected > 0 ? data.doorCollected : 0;
    this.wildlifeHealing = Number.isSafeInteger(data.wildlifeHealing) && data.wildlifeHealing > 0
      ? data.wildlifeHealing : 0;
    this.offlineTntReceipts = readOfflineTntReceipts(data.offlineTntReceipts);
    if (data.inventory && typeof data.inventory === 'object') {
      for (const key of Object.keys(this.inventory)) {
        const val = Number(data.inventory[key]);
        if (Number.isFinite(val) && val >= 0) {
          this.inventory[key] = Math.floor(val);
        }
      }
    }
    this.arrowCraftCount = readArrowCraftCount(data.arrowCraftCount);
    this.salvageLedger = readSalvageLedger(data.salvageLedger);
    this.armor = normalizeArmor(data.armor);
    this.hotbar = normalizeHotbar(data.hotbar);
    this.weaponTier = readWeaponTier(data);
    this.bowTier = readBowTier(data);
    this.potions.reset(data.potionEffects);
    this.maxHealth = readMaxHealth(data.maxHealth);
    this.health = this.maxHealth;
    if (Number.isFinite(Number(data.health)) && Number(data.health) > 0) {
      this.health = Math.min(this.maxHealth, Math.max(1, Number(data.health)));
      this.isDead = false;
    }
    let restoredPos = false;
    if (options.restorePosition !== false && data.position && typeof data.position === 'object') {
      const px = Number(data.position.x);
      const py = Number(data.position.y);
      const pz = Number(data.position.z);
      if (Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz) && py >= BEDROCK_Y + 0.5 + this.height && py <= 64) {
        this.position.set(px, py, pz);
        this.velocity.set(0, 0, 0);
        this.knockbackVelocity.set(0, 0, 0);
        restoredPos = true;
      }
    }
    const activeSlot = Number(data.activeSlot);
    this.selectSlot(TOOLBAR_ORDER.includes(activeSlot) ? activeSlot : this.activeSlot);
    this.refreshSkinAndWeapons();
    this.#notifyInventoryChange();
    return restoredPos;
  }

  resetProgress() {
    this.onProgressLoaded?.();
    for (const key of Object.keys(this.inventory)) {
      this.inventory[key] = 0;
    }
    this.#castleRewardId = null;
    this.#offlineCastleRewardId = null;
    this.tntCollected = {};
    this.wildlifeHealing = 0;
    this.doorCollected = 0;
    this.pickupRoom = null;
    this.pollutionLedger = readPollutionLedger();
    this.monsterBlockLedger = readMonsterBlockLedger();
    this.offlineMonsterBlockReceipts = [];
    this.offlinePollutionReceipts = [];
    this.offlineTntReceipts = [];
    this.hotbar = [...DEFAULT_HOTBAR];
    this.weaponTier = 0;
    this.bowTier = 0;
    this.potions.reset();
    this.arrowCraftCount = 0;
    this.salvageLedger = {};
    this.armor = normalizeArmor();
    this.setCrouching(false);
    this.maxHealth = BASE_HEALTH;
    this.health = this.maxHealth;
    this.isDead = false;
    this.velocity.set(0, 0, 0);
    this.knockbackVelocity.set(0, 0, 0);
    this.position.set(32, 32, 32);
    this.selectSlot(0);
    this.refreshSkinAndWeapons();
    this.#notifyInventoryChange();
  }

  onMouseDown(event) {
    if (this.snowRide) return;
    if (!this.isActive || this.interactionModalOpen) return;
    if (performance.now() - this.#lastTouchActionTime < 450) return;
    if (event.target?.closest?.('.lil-gui, #overlay, #death-overlay, #toolbar, #touch-controls, [data-team-damage]')) return;
    if (event.button !== 0 && event.button !== 2) return;

    if (event.button === 2) this.secondaryAction();
    else {
      this.primaryAction();
      if (this.activeSlot === 0) {
        this.#holdingMine = true;
        this.#mineRepeatTimer = 0.26;
      }
    }

    // 开商店这一击需要保留鼠标，其他世界操作仍可恢复指针锁定。
    if (this.fallbackActive && !this.controls.isLocked && !this.isTouchMode && !this.interactionModalOpen) {
      this.#requestPointerLockSafe();
    }
  }

  toString() {
    let str = '';
    str += `X: ${this.position.x.toFixed(1)} `;
    str += `Y: ${this.position.y.toFixed(1)} `;
    str += `Z: ${this.position.z.toFixed(1)}`;
    return str;
  }
}
