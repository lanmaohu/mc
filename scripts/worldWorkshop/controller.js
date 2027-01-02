import { WorldRules } from './runtime.js';
import { blockEvent, killEvent } from './events.js';
import { createDrops, inPickupRange, saveSoloDrop } from './drops.js';
import { triggerHints } from './panelStatus.js';
import { readSalvageLedger, reconcileSalvageInventory } from '../salvageLedger.js';

const forms = {
  wolf: {label:'狼 · 加速 30%', speed:1.3},
  rabbit: {label:'兔子 · 高跳 50%', jump:1.5},
  cat: {label:'猫 · 夜视', vision:true}
};

const idle = () => ({running:false, next:null, effects:[]});
const requestId = () => crypto.getRandomValues(new Uint32Array(3)).join('-');

// The running snapshot belongs to a player in this world, never to the save.
export class WorldWorkshop {
  limits = new Map();
  state = idle();
  room = {};
  drops = [];
  aura = [];
  serial = 0;

  constructor({ player, dayNight, mpClient, touchControls, createPanel, encounters, drawDrops, drawObjects }) {
    this.player = player;
    this.dayNight = dayNight;
    this.mp = mpClient;
    this.touch = touchControls;
    this.owner = this.scope();
    this.encounters = encounters;
    this.drawDrops = drawDrops;
    this.drawObjects = drawObjects;
    this.panel = createPanel({
      scope: () => this.scope(),
      // The studio uses this transport only for AI. Local generation and
      // multiplayer play/votes use the same panel with their own permissions.
      online: () => Boolean(mpClient.accountGame && !mpClient.accountGame.guest &&
        !mpClient.accountGame.ended && !mpClient.partyPaused && mpClient.connected),
      mode: () => mpClient.solo ? 'solo' : mpClient.worldMode ?? 'survival',
      send: payload => mpClient.sendWorldWorkshop(payload),
      onStart: (cards,name) => this.start(cards,name),
      onStop: () => this.stop(),
      onDrink: index => this.drink(index),
      onStopShared: runId => this.send('stop',{runId}),
      onVote: (proposalId,agree) => this.send('vote',{proposalId,agree}),
      onInspect: () => this.open(true),
      onClose: () => this.close(true)
    });
    globalThis.window?.addEventListener('keydown', e => {
      if ((e.code !== 'F8' && e.code !== 'F7') || e.repeat || e.isComposing || e.keyCode === 229 ||
          e.target?.closest?.('input, textarea, [contenteditable]') || !this.allowed()) return;
      if (e.code === 'F7') {
        const bottle = this.state.potions?.[e.shiftKey ? 1 : 0];
        if (!bottle || e.metaKey || e.ctrlKey || e.altKey || this.paused()) return;
        e.preventDefault();
        this.drink(bottle.index);
        return;
      }
      e.preventDefault();
      this.open(true);
    });
  }

  send(action,data) {
    return this.mp.sendWorldWorkshop({action,requestId:requestId(),...data});
  }

  scope() {
    const game = this.mp.accountGame;
    return JSON.stringify(game ? ['account', game.room, game.owner] :
      [this.mp.solo ? 'solo' : 'default', this.player.playerName?.trim().toUpperCase()]);
  }

  // Check even with no open panel or running game. A reconnect keeps its
  // account and room, while a logout invalidates the in-memory copy.
  syncOwner() {
    const owner = this.mp.accountGame?.ended ? null : this.scope();
    if (owner === this.owner) return;
    this.owner = owner;
    this.close(false);
    this.panel.clear?.();
    this.clearForm();
    this.claim = this.pendingStart = this.messageUntil = null;
    this.room = {};
    this.panel.roomState?.(this.room);
    if (this.running) this.clearRun();
  }

  allowed() {
    const { player, mp } = this;
    const game = mp.accountGame;
    return !player.isDead && !player.arenaRestricted && !player.snowRide &&
      !mp.arcade?.active && !mp.arcade?.page && !game?.paused && !mp.partyPaused && !game?.selecting && !game?.ended &&
      (mp.solo || mp.connected);
  }

  open(inspect = false) {
    this.syncOwner();
    const p = this.player;
    if (this.editing || !this.allowed() || p.interactionModalOpen || p.bedRest) return;
    this.editing = this.scope();
    this.touch.cancelInput();
    p.startPlaying(false);
    p.setInteractionModalOpen(true);
    this.panel.open(this.form ? {...this.state, form:this.form} : this.state,inspect);
  }

  close(resume) {
    if (!this.editing) return;
    this.editing = null;
    this.panel.close();
    if (this.mp.accountGame?.transferring) {
      this.mp.accountGame.previousModal = false;
      return;
    }
    if (this.mp.arcade?.active || this.mp.arcade?.page) return;
    this.player.setInteractionModalOpen(false);
    if (resume && this.allowed()) this.player.startPlaying(!this.touch.enabled);
  }

  receive(msg) {
    this.syncOwner();
    if (this.mp.accountGame?.ended) return;
    if (msg.action === 'pickup') {
      if (this.claim?.requestId !== msg.requestId || this.claim.scope !== this.scope()) return;
      this.claim = null;
      if (!msg.ok) {
        if (msg.reason === 'save_failed') this.player.hud?.showToast?.('存档失败，靠近掉落物可重试',2200);
        return;
      }
      const p = this.player;
      const ledger = readSalvageLedger(msg.salvageLedger);
      const patch = reconcileSalvageInventory(p.inventory,p.salvageLedger,ledger);
      delete patch.arrow;
      p.salvageLedger = ledger;
      p.applyInventoryChange(patch);
      if (patch[msg.item] !== undefined) p.hud?.showToast?.('工坊奖励已拾取 ×'+msg.amount,1400);
      return;
    }
    if (msg.action === 'room') {
      if (!this.mp.worldRulesV2 || msg.revision <= (this.room.revision ?? -1)) return;
      if (msg.requestId === this.pendingStart?.requestId) this.pendingStart = null;
      if (this.form && msg.shared?.runId !== this.form.runId) this.clearForm();
      this.room = msg;
      this.messageUntil = msg.message ? Date.now()+4500 : null;
      this.panel.roomState(msg);
      if (msg.ownRun?.runId !== this.runId) {
        this.clearRun();
        if (msg.ownRun && this.allowed()) {
          const isNewRun = Boolean(msg.ownRun.runId);
          this.running = this.scope();
          this.runId = msg.ownRun.runId;
          this.cards = msg.ownRun.cards;
          this.apply({...idle(),running:true});
          if (isNewRun) this.announceStart(msg.ownRun.name || (msg.shared?.runId === msg.ownRun.runId ? msg.shared.name : ''),this.cards);
        }
      }
      return;
    }
    if (msg.action === 'runtime') {
      if (this.running !== this.scope() || msg.runId !== this.runId || !this.allowed()) return;
      this.drops = msg.drops;
      this.drawDrops?.(this.drops);
      this.apply({...msg.state,encounters:msg.encounters});
      return;
    }
    if (this.editing ? this.editing === this.owner && this.allowed() : msg.action === 'revise') {
      this.panel.receive(msg);
    }
  }

  sample() {
    return { night: this.dayNight.isNight, health: this.player.health, maxHealth: this.player.maxHealth };
  }

  announceStart(name,cards) {
    const hints = triggerHints(cards,2);
    const msg = '已开启' + (name ? '「' + name + '」' : '玩法') +
      (hints.length ? '：' + hints.join(' · ') : '，按 F8 查看或关闭');
    this.player.hud?.showToast?.(msg,3200);
  }

  start(cards,name) {
    if (!this.allowed() || this.editing !== this.scope()) return false;
    if (this.mp.worldRulesV2) {
      if (this.pendingStart?.until > Date.now()) return false;
      const id = requestId();
      this.pendingStart = {requestId:id,until:Date.now()+12000};
      if (this.mp.sendWorldWorkshop({action:'start',requestId:id,cards,name})) return 'pending';
      this.pendingStart = null;
      return false;
    }
    if (!this.mp.solo && cards.some(card => card.format === 2)) return false;
    const limits = this.limits.get(this.editing) ?? {};
    this.limits.set(this.editing,limits);
    const runId = requestId();
    const loot = createDrops({runId,limits});
    const rules = new WorldRules({limits,apply:(effect,event) => {
      if (effect.kind === 'heal') {
        const previous = this.player.health;
        this.player.heal(effect.amount);
        return {ok:true,amount:this.player.health-previous};
      }
      if (effect.kind === 'drop') return loot.roll(effect,event);
      return this.encounters?.apply(effect,{runId,event});
    }});
    if (!rules.start(cards, this.sample())) return false;
    this.clearRun();
    Object.assign(this,{running:this.editing,runId,rules,loot,cards:structuredClone(cards)});
    this.encounters?.beginPowers?.(runId,this.cards);
    this.apply(rules.state());
    this.announceStart(name,this.cards);
    return true;
  }

  drink(index) {
    if (this.running !== this.scope() || !this.allowed() || this.paused()) return false;
    const bottle = this.state.potions?.find(p => p.index === index);
    if (!bottle || bottle.remaining) return false;
    if (this.mp.worldRulesV2) return this.send('drink',{runId:this.runId,index});
    if (!this.rules) return false;
    const used = this.rules.drink(index,this.sample());
    this.apply({...this.rules.state(), encounters:this.encounters?.state()});
    return used;
  }

  clearRun() {
    if (this.runId) this.encounters?.stop(this.runId);
    if (this.form && this.form.runId === this.runId) this.clearForm();
    this.runId = this.running = this.rules = this.loot = this.cards = null;
    this.drops = [];
    this.drawDrops?.([]);
    this.apply(idle());
  }

  stop() {
    if (this.mp.worldRulesV2 && this.runId) this.send('stop',{runId:this.runId});
    this.clearRun();
  }

  reset({death = false} = {}) {
    this.syncOwner();
    this.close(false);
    if (this.running) this.stop();
    this.claim = this.pendingStart = null;
    this.clearForm();
    // A guest respawns into the same shared run. Its hazards and stop button
    // must remain visible even when their own, private effects have ended.
    if (death && this.mp.connected && this.room.shared && !this.room.shared.own) return;
    this.drawObjects?.([]);
    this.setAura([]);
    this.room = {};
    this.messageUntil = null;
    this.panel.roomState?.(this.room);
  }

  paused() {
    return !this.player.isActive || this.player.interactionModalOpen || this.player.bedRest || document.hidden;
  }

  edit(change) {
    if (!this.running || !this.allowed() || this.paused()) return;
    if (this.mp.worldRulesV2) this.mp.markWorkshopEdit(change,this.runId);
    else this.rules?.event(blockEvent({...change,id:++this.serial}),this.sample());
  }

  killed(mob,credited) {
    if (!this.rules) return;
    const {mobId,config,position,workshopSource} = mob;
    if (workshopSource === 'workshop' && !this.encounters?.kill({mobId,typeKey:config.id})) return;
    if (!credited || !this.allowed() || this.paused()) return;
    this.rules.event(killEvent({id:mobId,target:config.id,source:workshopSource,...position}),this.sample());
  }

  pickup() {
    const now = Date.now();
    if (this.claim) {
      // A delayed ACK must still match the original save session and sequence.
      if (now >= this.claim.until && this.claim.scope === this.scope()) {
        this.claim.until = now+4000;
        this.mp.sendWorldWorkshop(this.claim.payload);
      }
      return;
    }
    if (now < this.nextPickup) return;
    const {player,mp} = this;
    const drop = this.drops.find(d => inPickupRange(d,player.position));
    if (!drop) return;
    this.nextPickup = now+600;
    if (this.loot) {
      const result = this.loot.pickup(drop.id,player.position,d=>saveSoloDrop(mp,player,d));
      if (!result.ok) player.hud?.showToast?.('存档失败，靠近掉落物可重试',1500);
      return;
    }
    if (mp.isBlockInventoryActionPending() || mp.isDoorActionPending() ||
        mp.isWeaponUpgradePending() || mp.isProfileSaveBlocked(player.playerName)) return;
    const id = requestId();
    const payload = mp.prepareProfileSave({...player.serializeProgress(),name:player.playerName,updatedAt:now});
    const request = {...payload,action:'pickup',runId:this.runId,dropId:drop.id,requestId:id};
    if (mp.sendWorldWorkshop(request))
      this.claim = {requestId:id,scope:this.scope(),until:now+4000,payload:request};
  }

  update(dt) {
    this.syncOwner();
    if (this.messageUntil && Date.now() >= this.messageUntil) {
      this.messageUntil = null;
      this.room.message = '';
      this.panel.roomState?.(this.room);
    }
    if (this.claim && this.allowed() && !this.paused()) this.pickup();
    if (!this.running && !this.editing) return;
    if (!this.allowed() || (this.running || this.editing) !== this.scope()) return this.reset();
    if (!this.running) return;
    if (this.paused()) {
      this.rules?.sync(this.sample());
      return;
    }
    if (this.rules) {
      this.rules.tick(dt, this.sample());
      const drops = this.loot.list();
      if (drops.length || this.drops.length) this.drawDrops?.(drops);
      this.drops = drops;
      this.apply(this.encounters ? {...this.rules.state(),encounters:this.encounters.state()} : this.rules.state());
    }
    if (this.drops.length && !this.claim) this.pickup();
  }

  onPower(msg) {
    // A visitor can enter a shared block while running an unrelated personal work.
    if (!msg.runId || (msg.runId !== this.runId && msg.runId !== this.room.shared?.runId)) return;
    if (msg.form === null) {
      if (this.form?.runId === msg.runId) this.clearForm();
    } else {
      if (!this.allowed()) return;
      if (msg.position) {
        const {x,y,z} = msg.position;
        if (![x,y,z].every(Number.isFinite)) return;
        const p = this.player;
        p.position.set(x,y,z);
        p.velocity.set(0,0,0);
        p.knockbackVelocity.set(0,0,0);
        p.onGround = false;
        if (msg.kind === 'rewind' && this.mp.solo && msg.health > 0) {
          p.health = Math.min(p.maxHealth,msg.health);
          this.rules?.sync(this.sample());
        }
      }
      if (Object.hasOwn(forms,msg.form) && msg.remaining > 0) {
        if (msg.form !== this.form?.kind) this.player.setWorkshopForm(msg.form);
        this.form = {...forms[msg.form], kind:msg.form, runId:msg.runId, remaining:msg.remaining};
        this.applyBuffs(this.state.effects);
        this.updatePanel();
      }
    }
    if (msg.message) this.player.hud?.showToast?.(msg.message,2000);
  }

  clearForm() {
    if (!this.form) return;
    this.form = null;
    this.player.setWorkshopForm(null);
    this.applyBuffs(this.state.effects);
    this.updatePanel();
  }

  updatePanel() {
    this.panel.update(this.form ? {...this.state, form:this.form} : this.state);
  }

  setAura(effects) {
    const fresh = effects.filter(next => !this.aura.some(previous => previous.effect === next.effect &&
      previous.percent === next.percent && previous.remaining >= next.remaining));
    if (fresh.length) {
      const names = {vision:'夜视',speed:'加速',jump:'高跳'};
      const labels = fresh.map(b => names[b.effect] + (b.percent ? ' ' + b.percent + '%' : '') + ' · ' + b.remaining + ' 秒');
      this.player.hud?.showToast?.(labels.join('，'),1800);
    }
    this.aura = effects;
    this.applyBuffs(this.state.effects);
  }

  applyBuffs(personal) {
    let {speed = 1, jump = 1, vision = false} = this.form ?? {};
    for (const buff of [...personal, ...this.aura]) {
      if (buff.effect === 'speed') speed = Math.max(speed, 1 + buff.percent / 100);
      if (buff.effect === 'jump') jump = Math.max(jump, 1 + buff.percent / 100);
      if (buff.effect === 'vision') vision = true;
    }
    this.player.workshopSpeed = speed;
    this.player.workshopJump = jump;
    this.dayNight.workshopVision = vision;
  }

  apply(state) {
    if (!state.running) this.running = null;
    this.applyBuffs(state.effects);
    this.state = !this.cards?.some(c=>c.format === 2) ? state : {...state,details:this.cards?.map((card,index) =>
      ({card,notice:state.results?.find(r=>r.index===index)?.message}))};
    this.updatePanel();
  }
}
