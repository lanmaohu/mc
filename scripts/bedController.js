import { askBeforeDawn } from './sleepConfirm.js';
import { needsSleepConfirmation, sameSleepContext } from './questPrompts.js';
import { Vector3 } from 'three';
import { bedDirection } from './bedBlocks.js';
import { BedPresentation, setBedPose } from './bedPresentation.js';
import { bedSleepDecision, claimBed, sleepDawnDue } from './bedRules.js';
import {
  BED_ACTION_REACH, BED_WAIT_MS, bedEdits, bedIsIntact, bedOwner, bedParts, bedPose, bedTerrain,
  canMobUseBed, findBed, readBedState, removeBed, safeBedSpawn, selectBed, validBedPosition
} from './bedState.js';

const failure = {
  sleep_expired: '守城或床况已变化，请重新确认。',
  sleep_update: '守城中，请更新游戏后再睡觉。',
  day: '夜间才能睡觉',
  unclaimed: '用武器击床认主',
  claimed: '这张床已有主人',
  occupied: '这张床有人在睡觉',
  blocked: '床的两格需要空位和支撑'
};

const id = () => globalThis.crypto.randomUUID();

export class BedController {
  #online = null;
  #pending = null;
  #elapsed = 0;
  #nextMob = 0;
  #getBlock;
  #presentation;
  #pendingDawn = null;

  constructor({ world, player, mobManager, mpClient, saveManager, hud, dayNight, toolEffects, touchControls }) {
    Object.assign(this, { world, player, mobManager, mpClient, saveManager, hud, dayNight, toolEffects });
    this.#getBlock = world.getTerrainBlockId.bind(world);
    this.#presentation = new BedPresentation(touchControls.btnPlace);
    player.onBedAction = (action, target) => this.act(action, target);
    player.onBedRespawn = () => this.respawn();
  }

  get state() {
    if (this.mpClient.hasSharedWorld) return this.#online;
    return this.world.offlineBeds ??= readBedState();
  }

  get actionPending() { return Boolean(this.#pending); }

  receiveSnapshot(message) {
    if (message.edits?.length) this.mpClient.applyTntEdits(message.edits);
    this.#online = readBedState(message.state);
    if (Number.isFinite(message.now)) this.roomOffset = message.now - Date.now();
    if (!this.player.isActive || this.player.isDead) return;
    const own = this.#online.beds.find(bed => bed.sleeper?.kind === 'player' &&
      bed.sleeper.actor === bedOwner(this.player.playerName));
    if (own && !this.player.bedRest) {
      this.player.setBedRest(bedPose(own));
      this.#presentation.update('', own.sleeper,
        Math.ceil((BED_WAIT_MS + own.sleeper.startedAt - Date.now() - (this.roomOffset ?? 0)) / 1000));
    }
  }

  onInit(message) {
    this.dismissSleep?.();
    this.receiveSnapshot({ state: message.beds });
    const pending = this.#pending;
    if (!pending) return;
    const receipt = message.bedReceipt;
    if (message.saveSessionResumed && receipt?.id === pending.message.id &&
        receipt.sequence === pending.message.saveSequence) {
      this.receiveResult({ ...receipt, ok: true });
    } else this.#pending = null;
  }

  receiveResult(result) {
    const pending = this.#pending;
    if (!pending || result.id !== pending.message.id) return;
    this.#pending = null;
    if (pending.owner !== bedOwner(this.player.playerName)) return;
    if (result.reason === 'confirm_sleep' && result.token) {
      this.#confirm(pending.message, result, pending.socket);
      return;
    }
    if (result.ok && Number.isSafeInteger(result.count)) {
      this.player.changeBedInventory(result.count - pending.message.inventory.bed);
    }
    this.#feedback(result.action, result.ok ? null : result.reason);
  }

  #feedback(action, reason) {
    if (reason) {
      this.hud.showToast(failure[reason] ?? '床操作未完成，请重试。', 2000);
    } else if (action === 'claim') {
      this.hud.showToast('已设为重生点', 1800);
    } else if (action === 'break') {
      this.player.sound?.playBlockBreak();
    } else if (action === 'place') {
      this.player.sound?.playBlockPlace();
    }
  }

  #confirm(message, ticket, socket = null) {
    const {player,mpClient:mp} = this;
    const name = player.playerName;
    const local = mp.quests?.local;
    const day = this.dayNight.dayCount;
    const valid = () => {
      if (player.playerName !== name || player.isDead || player.bedRest || !this.dayNight.isNight ||
          day !== this.dayNight.dayCount || !this.state) return false;
      const bed = findBed(this.state,message.target);
      if (!bed || bed.id !== message.bedId || bed.sleeper) return false;
      if (socket) return mp.connected && socket === mp.socket && mp.quests?.state?.round === ticket.round;
      return mp.quests?.local === local && local?.run?.id === ticket.round && !mp.connected;
    };
    this.dismissSleep = askBeforeDawn(player, {
      trapped:ticket.trapped,
      valid,
      secondsLeft:() => (ticket.expiresAt-Date.now()-(socket ? this.roomOffset ?? 0 : 0))/1000,
      finish:(yes,expired) => {
        this.dismissSleep = null;
        if (yes && valid()) this.act('sleep',message.target,ticket);
        else {
          if (socket && mp.connected && socket === mp.socket) {
            mp.sendTntAction({type:'bed_action',action:'cancel_sleep',confirmSleep:ticket.token});
          }
          if (expired) this.#feedback('sleep','sleep_expired');
        }
      }
    });
  }

  act(action, target, ticket) {
    if (action === 'sleep' && this.player.arenaRestricted) {
      this.hud?.showToast?.('竞技场内无法睡觉', 1700);
      return true;
    }
    const { player, mpClient } = this;
    if (this.dismissSleep || this.#pending || !player.isActive || player.isDead || player.bedRest || !this.saveManager.profileHydrated ||
        !validBedPosition(target) || !this.state) return false;
    const position = { x: target.x, y: target.y, z: target.z };
    const owner = bedOwner(player.playerName);
    const place = action === 'place';
    const bed = place ? null : findBed(this.state, position);
    if (!place && !bed) return false;
    const direction = place ? bedDirection(target.dx, target.dz) : bed.direction;
    const message = { type: 'bed_action', id: id(), action, target: position, direction, bedId: bed?.id };
    if (ticket?.token) message.confirmSleep = ticket.token;
    if (mpClient.connected || mpClient.hasSharedWorld) {
      if (!mpClient.isPollutionProfileReady() || mpClient.isBlockInventoryActionPending() ||
          mpClient.isDoorActionPending() || mpClient.isWeaponUpgradePending()) return true;
      const name = player.playerName;
      Object.assign(message, mpClient.prepareProfileSave({ ...player.serializeProgress(), name, updatedAt: Date.now() }));
      this.#pending = { message, owner, socket: mpClient.socket, next: Date.now() + 2800, count: 0 };
      mpClient.sendTntAction(message, true);
      return true;
    }

    if (!mpClient.canUseOfflineTnt()) return true;
    this.#actOffline(message, owner, ticket);
    return true;
  }

  #save(state, edits = []) {
    const previous = this.world.offlineBeds;
    this.world.offlineBeds = state;
    if (!this.mpClient.saveLocalCastleWorld(edits)) {
      this.world.offlineBeds = previous;
      return false;
    }
    this.mpClient.applyTntEdits(edits);
    return true;
  }

  #inventoryReceipt() {
    const owner = bedOwner(this.player.playerName);
    const receipt = this.state.receipts.find(entry => entry.owner === owner);
    if (!receipt) return true;
    if (this.saveManager.commitOfflineBed(receipt) === null) return false;
    const state = readBedState(this.state);
    state.receipts = state.receipts.filter(entry => entry.id !== receipt.id);
    return this.#save(state);
  }

  #actOffline(message, owner, ticket) {
    const { id: requestId, action, target, direction } = message;
    const place = action === 'place';
    if ((place || action === 'break') && !this.#inventoryReceipt()) return;
    const state = readBedState(this.state);
    const bed = place ? { ...target, direction, owner: null, id: requestId } : findBed(state, target);
    if (bedParts(bed).some(({ x, y, z }) => !this.world.canEditTerrain(x, y, z, this.player.position))) {
      return this.#feedback(action, 'blocked');
    }
    const terrain = bedTerrain(bed, this.#getBlock);
    if (action === 'claim') {
      if (claimBed(bed.owner, owner) !== owner) return this.#feedback(action, 'claimed');
      selectBed(state, bed, owner);
      return this.#feedback(action, this.#save(state) ? null : 'save_failed');
    }
    if (action === 'sleep') {
      if (!this.dayNight.isNight) return this.#feedback(action, 'day');
      if (bed.sleeper) return this.#feedback(action, 'occupied');
      if (bed.owner !== owner) return this.#feedback(action, bed.owner ? 'claimed' : 'unclaimed');
      if (!terrain.supported) return this.#feedback(action, 'blocked');
      const run = this.mpClient.quests?.local?.run;
      const outcome = bedSleepDecision({ night:true, available:true, ...terrain });
      const context = {owner,session:'solo',day:this.dayNight.dayCount,round:run?.id,bedId:bed.id,outcome};
      const now = Date.now();
      if (ticket) {
        const aim = this.player.lookupBedTarget(BED_ACTION_REACH);
        if (!sameSleepContext(ticket,context,now) || !aim || findBed(state,aim)?.id !== bed.id)
          return this.#feedback(action,'sleep_expired');
      } else if (needsSleepConfirmation(outcome,!!run)) {
        return this.#confirm(message,{...context,issuedAt:now,expiresAt:now+10000,trapped:outcome==='trapped'});
      }
      const result = this.#sleepOffline(state, bed, terrain, { kind: 'player', actor: owner });
      return this.#feedback(action, result ? null : 'save_failed');
    }
    if (place) {
      if (!terrain.supported || this.player.inventory.bed < 1 || bedParts(bed).some(cell =>
        this.#getBlock(cell.x, cell.y, cell.z) !== 0 ||
        (Math.abs(this.player.position.x - cell.x) < 0.95 && Math.abs(this.player.position.z - cell.z) < 0.95 &&
          this.player.position.y - this.player.height < cell.y - 0.07 && this.player.position.y > cell.y - 0.5)
      )) return this.#feedback(action, 'blocked');
      state.beds.push(bed);
    } else {
      removeBed(state, bed);
    }
    state.receipts.push({ id: requestId, owner, delta: place ? -1 : 1 });
    if (!this.saveManager.stageOfflineWorldItem() || !this.#save(state, bedEdits(bed, place))) {
      return this.#feedback(action, 'save_failed');
    }
    this.#inventoryReceipt();
    this.#feedback(action);
  }

  #sleepOffline(state, bed, terrain, sleeper) {
    const outcome = bedSleepDecision({ night: true, available: true, ...terrain });
    if (outcome === 'explode') {
      removeBed(state, bed);
      if (!this.#save(state, bedEdits(bed, false))) return false;
      const [a, b] = bedParts(bed);
      this.explode({ x: (a.x + b.x) / 2, y: a.y, z: (a.z + b.z) / 2 });
      return true;
    }
    const startedAt = Date.now();
    bed.sleeper = { ...sleeper, trapped: outcome === 'trapped', startedAt, day: this.dayNight.dayCount };
    if (!this.#save(state)) return false;
    if (sleeper.kind === 'player') {
      this.#pendingDawn = { startedAt, day: this.dayNight.dayCount };
      this.player.setBedRest(bedPose(bed));
      this.#presentation.update('', bed.sleeper, 3);
    }
    return true;
  }

  explode({ x, y, z }) {
    this.toolEffects.showBedExplosion(new Vector3(x, y, z), this.player, this.mobManager.isHost);
  }

  death() {
    if (this.mpClient.connected) {
      this.mpClient.sendTntAction({ type: 'bed_death' }, true);
    } else if (!this.mpClient.hasSharedWorld) {
      const state = readBedState(this.state);
      const own = state.beds.find(bed => bed.sleeper?.kind === 'player' &&
        bed.sleeper.actor === bedOwner(this.player.playerName));
      if (own) {
        delete own.sleeper;
        this.#pendingDawn = null;
        this.#save(state);
      }
    }
    this.player.setBedRest(null);
  }

  respawn() {
    const owner = bedOwner(this.player.playerName);
    const state = this.state;
    const selected = state?.claims.find(entry => entry.owner === owner);
    const bed = selected && state.beds.find(entry => entry.id === selected.bed && entry.owner === owner);
    if (!bed) return null;
    return safeBedSpawn(bed, this.#getBlock);
  }

  #offlineTick(now) {
    if (!this.#inventoryReceipt()) return;
    const state = readBedState(this.state);
    let changed = false;
    const edits = [];
    for (const bed of state.beds.slice()) {
      const terrain = bedTerrain(bed, this.#getBlock);
      if (!bedIsIntact(bed, this.#getBlock) || !terrain.supported) {
        edits.push(...bedEdits(bed, false).filter((edit, index) =>
          this.#getBlock(edit.x, edit.y, edit.z) === bedEdits(bed, true)[index].blockId));
        removeBed(state, bed);
        changed = true;
      } else if (bed.sleeper && !bed.sleeper.trapped && (terrain.covered || !this.dayNight.isNight)) {
        if (terrain.covered) bed.sleeper.trapped = true;
        else delete bed.sleeper;
        changed = true;
      }
    }
    const ready = this.#pendingDawn;
    if (sleepDawnDue({ now, startedAt: ready?.startedAt, nightDay: ready?.day,
      currentDay: this.dayNight.dayCount, isNight: this.dayNight.isNight,
      eligible: this.player.isActive && !this.player.isDead && state.beds.some(bed =>
        bed.sleeper?.kind === 'player' && bed.sleeper.actor === bedOwner(this.player.playerName)) })) {
      for (const bed of state.beds) if (bed.sleeper && !bed.sleeper.trapped) delete bed.sleeper;
      if (this.#save(state, edits)) {
        this.#pendingDawn = null;
        this.dayNight.onQuestSkip?.('sleep');
        this.dayNight.timeOfDay = 0;
        this.dayNight.update(0, this.player.position, false);
      }
    } else if (changed) this.#save(state, edits);
  }

  #sendMob(action, bed, mob, dead = false) {
    const { x, y, z } = mob.position;
    if (this.mpClient.connected) {
      this.mpClient.sendTntAction({ type: 'bed_mob', action, bedId: bed.id,
        mob: { id: String(mob.mobId), x, y, z, typeKey: mob.config?.id, hp: mob.hp }, dead });
      return;
    }
    const state = readBedState(this.state);
    const current = state.beds.find(entry => entry.id === bed.id);
    if (!current) return;
    if (action === 'wake') {
      delete current.sleeper;
      this.#save(state);
    } else {
      this.#sleepOffline(state, current, bedTerrain(current, this.#getBlock),
        { kind: 'mob', actor: String(mob.mobId), mobType: mob.config.id, hp: mob.hp });
    }
  }

  #mobs(now) {
    const { mobs } = this.mobManager;
    const occupied = new Map(this.state.beds.filter(bed => bed.sleeper?.kind === 'mob')
      .map(bed => [bed.sleeper.actor, bed]));
    const host = this.mobManager.isHost && (this.mpClient.connected || !this.mpClient.hasSharedWorld);
    if (host && this.player.isActive) {
      for (const [actor, bed] of occupied) {
        const sleeper = bed.sleeper;
        if (!sleeper.trapped || !sleeper.mobType || mobs.some(mob => String(mob.mobId) === actor) ||
            Math.hypot(this.player.position.x - bed.x, this.player.position.z - bed.z) > 56) continue;
        const { x, y, z } = bedPose(bed);
        this.mobManager.restoreSleepingMob(sleeper.mobType, new Vector3(x, y, z), actor, sleeper.hp);
      }
    }
    for (const mob of mobs) {
      // Temporary workshop entities must never become persistent sleepers.
      if (mob.workshopSource === 'workshop') continue;
      const bed = occupied.get(String(mob.mobId));
      mob.bedGoal = null;
      if (bed && mob.state !== 'dead') {
        const pose = bedPose(bed);
        mob.bedBaseline ??= mob.hp;
        if (host && now >= this.#nextMob && !bed.sleeper.trapped && mob.hp < mob.bedBaseline) {
          this.#nextMob = now + 500;
          this.#sendMob('wake', bed, mob);
        }
        mob.bedRest = true;
        mob.position.set(pose.x, pose.y, pose.z);
        mob.rotation.y = 0;
        setBedPose(mob.bodyGroup, pose.direction, true);
      } else {
        if (bed && host && mob.state === 'dead' && !mob.bedDeathSent) {
          mob.bedDeathSent = true;
          this.#sendMob('wake', bed, mob, true);
        }
        if (mob.bedRest && mob.state !== 'dead') setBedPose(mob.bodyGroup, 0, false);
        mob.bedRest = false;
        mob.bedBaseline = undefined;
        if (!host || !this.dayNight.isNight || !mob.onGround || mob.state !== 'patrol' ||
            !canMobUseBed(mob.config.id) || mob.onHealthChanged) continue;
        const candidates = this.state.beds.filter(candidate => !candidate.owner && !candidate.sleeper &&
          Math.abs(mob.position.y - candidate.y) < 1.7 &&
          Math.hypot(mob.position.x - candidate.x, mob.position.z - candidate.z) < 10);
        const nearest = candidates.sort((a, b) =>
          Math.hypot(mob.position.x - a.x, mob.position.z - a.z) -
          Math.hypot(mob.position.x - b.x, mob.position.z - b.z))[0];
        if (!nearest) continue;
        mob.bedGoal = nearest;
        if (now >= this.#nextMob && bedParts(nearest).some(cell =>
          Math.hypot(mob.position.x - cell.x, mob.position.z - cell.z) < 1.15)) {
          this.#nextMob = now + 700;
          this.#sendMob('sleep', nearest, mob);
        }
      }
    }
  }

  update(dt) {
    const now = Date.now();
    const pending = this.#pending;
    if (pending && pending.socket === this.mpClient.socket && this.mpClient.connected && now >= pending.next) {
      pending.next = now + 2800;
      if (pending.count++ === 0) this.mpClient.sendTntAction(pending.message, true);
      else pending.socket.close();
    }
    if (!this.state || !this.saveManager.profileHydrated) return;
    this.#elapsed += dt;
    if (this.#elapsed >= 0.16 && this.mpClient.canUseOfflineTnt()) {
      this.#elapsed = 0;
      this.#offlineTick(now);
    }
    const owner = bedOwner(this.player.playerName);
    const sleepers = new Map(this.state.beds.filter(bed => bed.sleeper?.kind === 'player')
      .map(bed => [bed.sleeper.actor, bed]));
    const own = sleepers.get(owner);
    const alive = this.player.isActive && !this.player.isDead && !this.player.interactionModalOpen;
    this.player.setBedRest(own && !this.player.isDead ? bedPose(own) : null);
    for (const remote of this.mpClient.remotePlayersMap.values()) {
      const bed = sleepers.get(bedOwner(remote.name));
      if (bed && !remote.isDead) {
        const pose = bedPose(bed);
        remote.position.set(pose.x, pose.y, pose.z);
        remote.rotation.y = 0;
        setBedPose(remote.bodyGroup, pose.direction, true);
        remote.inBed = true;
        remote.isSleepingOnBed = true;
      } else if (remote.inBed) {
        setBedPose(remote.bodyGroup, 0, false);
        remote.inBed = false;
        remote.isSleepingOnBed = false;
      }
    }
    this.#mobs(now);
    let prompt = '';
    if (alive && !own && this.state.beds.length > 0) {
      const target = this.player.lookupBedTarget(BED_ACTION_REACH);
      const bed = target && findBed(this.state, target);
      if (bed) {
        const terrain = bedTerrain(bed, this.#getBlock);
        if (bed.sleeper) prompt = '这张床有人在睡觉';
        else if (!bed.owner) prompt = '用武器击床认主';
        else if (bed.owner !== owner) prompt = '这张床已有主人';
        else if (!this.dayNight.isNight) prompt = '夜间才能睡觉';
        else if (terrain.sand) prompt = '沙地上的床会爆炸';
        else if (terrain.covered) prompt = '床被压住，睡下后起不来';
        else if (this.mpClient.quests?.state?.active) prompt = '守城中 · 睡觉前需确认跳夜';
        else prompt = this.player.isTouchMode ? '点「交互」睡觉' : 'E / 右键 · 睡觉';
      }
    }
    const timer = own?.sleeper;
    this.#presentation.update(prompt, own && alive ? timer : null,
      Math.ceil((BED_WAIT_MS + (timer?.startedAt ?? 0) - now - (this.roomOffset ?? 0)) / 1000));
  }
}
