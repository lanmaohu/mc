import { dragonSeat } from '../wonders/flight.js';
import { makeGear, resetPose, ridingPose } from '../snow/rider.js';
import { SEAT_OFFSET, sledSeat } from '../snow/rides.js';
import { PARK } from '../snow/layout.js';
import { attachAvatarArmor, showHeldItem } from '../avatarArmor.js';
import { WorkshopAvatar } from '../worldWorkshop/formModel.js';
import { BOW_SLOT } from '../rangedCombatRules.js';
import { createBowModel } from '../bowModel.js';
import { createThrowBottle } from '../throwBottle.js';
import { throwPotion } from '../throwPotions.js';
import * as THREE from 'three';
import { blocks } from '../blocks';
import { DEFAULT_HOTBAR, HOTBAR_KEYS } from '../inventoryModel.js';
import { createVoxelSword } from '../swordModel';
import { readWeaponTier } from '../weaponTiers.js';
import {
  getSkinType,
  getSkin,
  createExclusiveWeapon
} from '../characterModels';

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

/**
 * 联机队友 3D 方块角色模型（支持平滑插值移动、手持道具同步、挥砍动画、头顶队友铭牌与血条）
 */
export class RemotePlayer extends THREE.Group {
  height = 1.75;
  radius = 0.5;
  isRemote = true;
  isActive = true;

  hp = 100;
  maxHp = 100;
  isDead = false;
  isCrouching = false;
  isInvisible = false;
  slot = 0;
  heldItemKey = null;
  weaponTier = 0;
  isSleepingOnBed = false;

  targetPos = new THREE.Vector3(32, 16, 32);
  targetYaw = 0;
  targetPitch = 0;

  #lastSwingSeq = 0;
  #swingTimer = 0;
  #walkPhase = 0;
  #beaconPhase = 0;
  #materials = [];
  #heldMesh = null;
  #beaconMesh = null;
  #beaconMat = null;
  #nameCanvas = null;
  #nameCtx = null;
  #nameTexture = null;
  #nameSprite = null;
  #lastPlateKey = '';

  constructor(initialState) {
    super();
    this.frustumCulled = false;
    this.playerId = initialState.id;
    this.name = initialState.name || '队友';
    this.displayName = initialState.displayName;
    this.opponent = initialState.opponent === true;
    this.role = initialState.role;
    this.armorColor = initialState.color ?? 0xe11d48;

    this.#buildModel();
    this.#buildBeacon();
    this.#buildNameplate();
    this.applyNetworkState(initialState, true);
  }

  #makePart(w, h, d, material) {
    const mesh = new THREE.Mesh(UNIT_BOX, material);
    mesh.scale.set(w, h, d);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    if (!this.#materials.includes(material)) {
      this.#materials.push(material);
    }
    return mesh;
  }

  #trackMaterialsFrom(object3d) {
    object3d?.traverse((child) => {
      if (!child.material) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (mat && !this.#materials.includes(mat)) this.#materials.push(mat);
      }
    });
  }

  #disposeTrackedMaterials(object3d) {
    const mats = new Set();
    object3d?.traverse((child) => {
      if (!child.material) return;
      const list = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of list) {
        if (mat && this.#materials.includes(mat)) mats.add(mat);
      }
    });
    for (const mat of mats) {
      mat.dispose?.();
      const idx = this.#materials.indexOf(mat);
      if (idx >= 0) this.#materials.splice(idx, 1);
    }
  }

  #buildModel() {
    if (!this.bodyGroup) {
      this.bodyGroup = new THREE.Group();
      this.add(this.bodyGroup);
      this.workshopAvatar = new WorkshopAvatar(this.bodyGroup);
    } else {
      this.avatarArmor.dispose();
      this.#disposeTrackedMaterials(this.workshopAvatar.skin);
      this.workshopAvatar.skin.clear();
    }

    this.skinType = this.role ?? getSkinType(this.name);
    const body = this.workshopAvatar.skin;
    const joints = getSkin(this.skinType).build(body, this.armorColor);

    this.leftLegPivot = joints.leftLegPivot;
    this.rightLegPivot = joints.rightLegPivot;
    this.leftArmPivot = joints.leftArmPivot;
    this.rightArmPivot = joints.rightArmPivot;
    this.headGroup = joints.headGroup;
    this.handMount = joints.handMount;

    body.traverse((child) => {
      child.frustumCulled = false;
    });
    this.#trackMaterialsFrom(body);
    this.avatarArmor = attachAvatarArmor(body, joints, this.skinType);
    this.avatarArmor.update(this.armorAppearance);

    this.#updateHeldItem();
  }

  #updateHeldItem() {
    if (!this.handMount) return;
    if (this.#heldMesh && this.slot !== 1 && this.slot !== 2 && this.slot !== 3 && this.slot !== 4 &&
        this.slot !== 5 && this.slot !== 6 && this.slot !== 7 && this.slot !== 8) {
      this.#disposeTrackedMaterials(this.#heldMesh);
    }
    this.handMount.clear();
    this.#heldMesh = null;

    const slot = this.slot;
    if (slot === 9) {
      const weapon = createExclusiveWeapon(this.skinType, this.weaponTier) || createVoxelSword(this.weaponTier);
      const s = getSkin(this.skinType).weapon ? 0.78 : 0.45;
      weapon.scale.setScalar(s);
      weapon.rotation.set(Math.PI / 3.2, 0, 0);
      weapon.traverse((child) => {
        child.frustumCulled = false;
      });
      this.#trackMaterialsFrom(weapon);
      this.#heldMesh = weapon;
      this.handMount.add(weapon);
    } else if (slot === BOW_SLOT) {
      this.bowModel ??= createBowModel();
      this.bowModel.scale.setScalar(0.65);
      this.bowModel.rotation.set(Math.PI / 3.2, 0, 0);
      this.handMount.add(this.bowModel);
    } else if (slot === 0) {
      const pick = new THREE.Group();
      const handleMat = new THREE.MeshLambertMaterial({ color: 0x6b4423 });
      const headMat = new THREE.MeshLambertMaterial({ color: 0xb0c4de });
      const handle = new THREE.Mesh(UNIT_BOX, handleMat);
      handle.scale.set(0.08, 0.55, 0.08);
      handle.position.set(0, 0.2, 0);
      handle.frustumCulled = false;
      const head = new THREE.Mesh(UNIT_BOX, headMat);
      head.scale.set(0.08, 0.1, 0.42);
      head.position.set(0, 0.45, 0.05);
      head.frustumCulled = false;
      pick.add(handle, head);
      pick.rotation.set(Math.PI / 2.8, 0, 0);
      this.#trackMaterialsFrom(pick);
      this.#heldMesh = pick;
      this.handMount.add(pick);
    } else if (this.heldItemKey) {
      const potion = throwPotion(this.heldItemKey);
      if (potion) {
        this.handMount.add(createThrowBottle(potion));
        return;
      }
      const block = this.heldItemKey === 'door' ? blocks.doorClosed : blocks[this.heldItemKey];
      if (!block?.material) return;
      const cube = new THREE.Mesh(UNIT_BOX, block.material);
      cube.scale.setScalar(0.32);
      cube.position.set(0, 0, 0.08);
      cube.frustumCulled = false;
      this.#heldMesh = cube;
      this.handMount.add(cube);
    }
  }

  #buildBeacon() {
    this.#beaconMat = new THREE.MeshBasicMaterial({
      color: this.armorColor,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      fog: false
    });
    this.#beaconMesh = new THREE.Mesh(UNIT_BOX, this.#beaconMat);
    this.#beaconMesh.scale.set(0.22, 12, 0.22);
    this.#beaconMesh.position.set(0, this.height + 7.0, 0);
    this.#beaconMesh.frustumCulled = false;
    this.#beaconMesh.renderOrder = 5;
    this.add(this.#beaconMesh);
  }

  #buildNameplate() {
    this.#nameCanvas = document.createElement('canvas');
    this.#nameCanvas.width = 256;
    this.#nameCanvas.height = 72;
    this.#nameCtx = this.#nameCanvas.getContext('2d');

    this.#nameTexture = new THREE.CanvasTexture(this.#nameCanvas);
    this.#nameTexture.minFilter = THREE.LinearFilter;

    const spriteMat = new THREE.SpriteMaterial({
      map: this.#nameTexture,
      transparent: true,
      depthTest: false,
      fog: false
    });
    this.#nameSprite = new THREE.Sprite(spriteMat);
    this.#nameSprite.position.set(0, this.height + 0.62, 0);
    this.#nameSprite.scale.set(2.1, 0.58, 1);
    this.#nameSprite.renderOrder = 10;
    this.#nameSprite.frustumCulled = false;
    this.add(this.#nameSprite);
  }

  #redrawNameplate() {
    const key = `${this.guardian}|${this.displayName ?? this.name}|${Math.ceil(this.hp)}|${this.maxHp}|${this.isDead}|${this.armorColor}|${this.teamDamage}`;
    if (key === this.#lastPlateKey) return;
    this.#lastPlateKey = key;

    const ctx = this.#nameCtx;
    const w = this.#nameCanvas.width;
    const h = this.#nameCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
    ctx.fillRect(6, 4, w - 12, h - 8);
    ctx.strokeStyle = `#${this.armorColor.toString(16).padStart(6, '0')}`;
    ctx.lineWidth = 3;
    ctx.strokeRect(6, 4, w - 12, h - 8);

    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 22px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`★ ${this.guardian ? '南门守护者 · ' : ''}${this.displayName ?? this.name} ${this.opponent ? '[对手]' : this.teamDamage ? '[友伤开启]' : '[队友]'}`, w / 2, 31, w - 18);

    if (this.isDead) {
      ctx.fillStyle = '#fca5a5';
      ctx.font = 'bold 16px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('阵亡 · 正在复活...', w / 2, 55);
    } else {
      const barX = 22;
      const barY = 42;
      const barW = w - 44;
      const barH = 14;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
      ctx.fillRect(barX, barY, barW, barH);
      const ratio = Math.max(0, Math.min(1, this.hp / Math.max(1, this.maxHp)));
      ctx.fillStyle = ratio > 0.5 ? '#38bdf8' : ratio > 0.25 ? '#facc15' : '#ef4444';
      ctx.fillRect(barX + 2, barY + 2, (barW - 4) * ratio, barH - 4);
    }

    this.#nameTexture.needsUpdate = true;
  }

  get targetPosition() {
    return new THREE.Vector3(this.position.x, this.position.y + this.height, this.position.z);
  }

  get workshopForm() {
    return this.workshopAvatar.form;
  }

  // A crouching teammate can be seen directly, but can't be tracked by the HUD.
  get isLocatable() {
    return !this.isCrouching && !this.isInvisible;
  }

  #updateBeaconVisibility() {
    this.#beaconMesh.visible = this.isLocatable && this.#beaconMat.opacity > 0.01;
  }

  applyNetworkState(state, snap = false) {
    // A partial update may omit equipment. A full legacy snapshot means no armor.
    if (snap || Object.hasOwn(state, 'armorAppearance')) {
      this.armorAppearance = state.armorAppearance ?? null;
      this.avatarArmor.update(this.armorAppearance);
    }
    if (Object.hasOwn(state,'guardian')) this.guardian = state.guardian === true;
    if (typeof state.name === 'string' && state.name) {
      const oldSkin = this.skinType;
      this.name = state.name;
      this.displayName = state.displayName ?? this.displayName;
      this.role = state.role ?? this.role;
      const newSkin = this.role ?? getSkinType(this.name);
      if (oldSkin !== newSkin) {
        this.#buildModel();
      }
    }
    if (Number.isFinite(state.color) && state.color !== this.armorColor) {
      this.armorColor = state.color;
      if (this.#beaconMat) {
        this.#beaconMat.color.setHex(this.armorColor);
      }
    }
    if (Number.isFinite(state.hp)) this.hp = state.hp;
    if (Number.isFinite(state.maxHp)) this.maxHp = state.maxHp;
    if (typeof state.isDead === 'boolean') this.isDead = state.isDead;
    this.teamDamage = state.teamDamage === true;
    if (typeof state.isActive === 'boolean') this.isActive = state.isActive;
    if (snap || !this.isActive || this.isDead || Object.hasOwn(state, 'isCrouching')) {
      this.isCrouching = this.isActive && !this.isDead && state.isCrouching === true;
    }
    if (snap || this.isDead || Object.hasOwn(state, 'isInvisible')) {
      this.isInvisible = !this.isDead && state.isInvisible === true;
    }
    this.#nameSprite.visible = this.isLocatable;
    this.#updateBeaconVisibility();

    if (Number.isFinite(state.x) && Number.isFinite(state.y) && Number.isFinite(state.z)) {
      this.targetPos.set(state.x, state.y - this.height, state.z);
      if (snap) {
        this.position.copy(this.targetPos);
      }
    }

    if (Number.isFinite(state.yaw)) {
      this.targetYaw = state.yaw;
      if (snap) this.rotation.y = state.yaw;
    }
    if (Number.isFinite(state.pitch)) {
      this.targetPitch = state.pitch;
    }
    const hasSlot = Number.isInteger(state.slot);
    const slot = hasSlot ? state.slot : this.slot;
    const heldItemKey = Object.hasOwn(state, 'heldItemKey')
      ? (HOTBAR_KEYS.includes(state.heldItemKey) ? state.heldItemKey : null)
      : (hasSlot ? DEFAULT_HOTBAR[slot - 1] ?? null : this.heldItemKey);
    const weaponTier = Object.hasOwn(state, 'weaponTier') || typeof state.weaponAwakened === 'boolean'
      ? readWeaponTier(state)
      : this.weaponTier;
    const weaponAppearanceChanged = slot === 9 && weaponTier !== this.weaponTier;
    const itemChanged = slot !== this.slot || heldItemKey !== this.heldItemKey || weaponAppearanceChanged;
    this.slot = slot;
    this.heldItemKey = heldItemKey;
    this.weaponTier = weaponTier;
    if (itemChanged) this.#updateHeldItem();
    if (Number.isFinite(state.swingSeq) && state.swingSeq !== this.#lastSwingSeq) {
      this.#lastSwingSeq = state.swingSeq;
      this.#swingTimer = 0.28;
    }

    if (snap || this.isDead || Object.hasOwn(state, 'snowRide')) {
      const mode = this.isDead ? null : state.snowRide;
      this.sledSeat = mode === 'sled' ? state.sledSeat : null;
      this.sledOffer = this.sledSeat === 'front' ? state.sledOffer : null;
      const gear = this.sledSeat === 'front' ? 'tandem' : this.sledSeat === 'rear' ? null : mode;
      if (this.snowGear && this.snowGear.name !== gear) {
        this.remove(this.snowGear);
        this.snowGear = null;
      }
      if (!mode && this.snowRide) {
        this.bodyGroup.position.y = 0;
        resetPose(this.bodyGroup, this);
      }
      this.snowRide = mode;
      if (!this.snowGear && ['slide', 'ski', 'sled', 'tandem'].includes(gear)) {
        this.snowGear = makeGear(gear);
        this.add(this.snowGear);
      }
    }
    this.bodyGroup.visible = !this.isDead;
    this.avatarArmor.setInvisible(this.isInvisible);
    this.workshopAvatar.setForm(this.isDead || !this.isActive ? null : state.workshopForm,this.isInvisible);
    const held = this.handMount?.children[0];
    if (held) held.visible = showHeldItem(this.isInvisible, this.slot, getSkin(this.skinType));
    if (this.snowGear) this.snowGear.visible = !this.isInvisible && !this.isDead;
    this.#redrawNameplate();
  }

  update(dt, localPlayerPos = null) {
    if (this.onDragon && (!this.dragonPose || this.snowRide || this.isSleepingOnBed || this.isDead)) {
      dragonSeat(this,null);
      this.onDragon=false;
    }
    if (this.isSleepingOnBed) {
      this.leftLegPivot.rotation.x = 0;
      this.rightLegPivot.rotation.x = 0;
      this.leftArmPivot.rotation.x = 0;
      this.rightArmPivot.rotation.x = 0;
      this.#beaconMat.opacity = 0;
      this.#updateBeaconVisibility();
      return;
    }

    const prevX = this.position.x;
    const prevZ = this.position.z;

    const lerpAlpha = 1 - Math.exp(-14 * dt);
    this.position.lerp(this.targetPos, lerpAlpha);

    // 最短角度差平滑转向
    let diff = ((this.targetYaw - this.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    this.rotation.y += diff * lerpAlpha;
    this.headGroup.rotation.x += (-this.targetPitch - this.headGroup.rotation.x) * lerpAlpha;

    const moved = Math.hypot(this.position.x - prevX, this.position.z - prevZ) / Math.max(0.001, dt);
    this.workshopAvatar.model?.update(dt,moved,this.targetPitch);
    if (moved > 0.2) {
      this.#walkPhase += dt * Math.min(12, moved * 2.3);
      const swing = Math.sin(this.#walkPhase) * 0.65;
      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      this.leftArmPivot.rotation.x = -swing * 0.6;
    } else {
      this.leftLegPivot.rotation.x *= 0.85;
      this.rightLegPivot.rotation.x *= 0.85;
      this.leftArmPivot.rotation.x *= 0.85;
    }

    if (this.#swingTimer > 0) {
      this.#swingTimer = Math.max(0, this.#swingTimer - dt);
      this.rightArmPivot.rotation.x = -0.35 - 1.25 * Math.sin((this.#swingTimer / 0.28) * Math.PI);
    } else {
      this.rightArmPivot.rotation.x = -0.25 + Math.sin(this.#walkPhase) * 0.15;
    }

    if (this.dragonPose && !this.isDead && !this.snowRide) {
      dragonSeat(this,this.dragonPose);
      this.onDragon=true;
    }
    if (this.snowRide) {
      this.bodyGroup.position.y = ridingPose(this, this.snowRide);
      this.bodyGroup.rotation.x = -this.targetPitch;
      if (this.snowGear) {
        this.snowGear.visible = !this.isInvisible && !this.isDead;
        this.snowGear.rotation.x = -this.targetPitch;
        if (this.sledSeat === 'front') {
          this.snowGear.position.set(0, 0, -SEAT_OFFSET).applyQuaternion(this.snowGear.quaternion);
        }
      }
    }
    this.#nameSprite.visible = this.isLocatable;

    if (this.#beaconMat) {
      this.#beaconPhase += dt * 3.0;
      let distFactor = 1;
      if (localPlayerPos) {
        const d = this.position.distanceTo(localPlayerPos);
        distFactor = d < 10 ? 0 : Math.min(1, (d - 10) / 8);
      }
      this.#beaconMat.opacity = (0.22 + 0.1 * Math.sin(this.#beaconPhase)) * distFactor;
      this.#updateBeaconVisibility();
    }
  }

  // Both riders use the same interpolated frame, not two lagging avatars.
  sitWithLocalPlayer(run, seat) {
    const point = sledSeat(run, seat);
    this.position.set(PARK.x + point.x, point.y, PARK.z + point.z);
    this.rotation.y = run.yaw;
    this.bodyGroup.position.y = ridingPose(this, 'sled', run.lean);
    this.bodyGroup.rotation.set(run.pitch - 0.1, 0, run.lean * 0.23);
    if (this.snowGear) this.snowGear.visible = false;
    this.#nameSprite.visible = false;
  }

  dispose() {
    this.workshopAvatar.setForm(null);
    this.avatarArmor.dispose();
    for (const mat of this.#materials) {
      mat.dispose();
    }
    if (this.#beaconMat) this.#beaconMat.dispose();
    if (this.#nameTexture) this.#nameTexture.dispose();
    if (this.#nameSprite?.material) this.#nameSprite.material.dispose();
  }
}
