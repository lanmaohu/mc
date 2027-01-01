import { WorldRules } from './runtime.js';

// The running snapshot belongs to a player in this world, never to the save.
export class WorldWorkshop {
  constructor({ player, dayNight, mpClient, touchControls, createPanel }) {
    this.player = player;
    this.dayNight = dayNight;
    this.mp = mpClient;
    this.touch = touchControls;
    this.rules = new WorldRules();
    this.panel = createPanel({
      scope: () => this.scope(),
      online: () => Boolean(mpClient.accountGame && mpClient.connected),
      send: payload => mpClient.sendWorldWorkshop(payload),
      onStart: cards => this.start(cards),
      onStop: () => this.stop(),
      onClose: () => this.close(true)
    });
  }

  scope() {
    const game = this.mp.accountGame;
    return JSON.stringify(game ? ['account', game.room, game.owner] :
      [this.mp.solo ? 'solo' : 'default', this.player.playerName?.trim().toUpperCase()]);
  }

  allowed() {
    const { player, mp } = this;
    const game = mp.accountGame;
    return !player.isDead && !player.arenaRestricted && !player.snowRide &&
      !mp.arcade?.active && !mp.arcade?.page && !game?.paused && !game?.selecting && !game?.ended &&
      (mp.solo || mp.connected);
  }

  open() {
    const p = this.player;
    if (this.editing || !this.allowed() || p.interactionModalOpen || p.bedRest) return;
    this.editing = this.scope();
    this.touch.cancelInput();
    p.startPlaying(false);
    p.setInteractionModalOpen(true);
    this.panel.open(this.rules.state());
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
    if (this.editing && this.editing === this.scope() && this.allowed()) this.panel.receive(msg);
  }

  sample() {
    return { night: this.dayNight.isNight, health: this.player.health, maxHealth: this.player.maxHealth };
  }

  start(cards) {
    if (!this.allowed() || this.editing !== this.scope() || !this.rules.start(cards, this.sample())) return false;
    this.running = this.editing;
    this.apply(this.rules.state());
    return true;
  }

  stop() {
    this.running = null;
    this.rules.stop();
    this.apply(this.rules.state());
  }

  reset() {
    this.close(false);
    if (this.running) this.stop();
  }

  update(dt) {
    if (!this.running && !this.editing) return;
    if (!this.allowed() || (this.running || this.editing) !== this.scope()) return this.reset();
    if (!this.running) return;
    if (!this.player.isActive || this.player.interactionModalOpen || this.player.bedRest || document.hidden) {
      this.rules.sync(this.sample());
      return;
    }
    this.rules.tick(dt, this.sample());
    this.apply(this.rules.state());
  }

  apply(state) {
    if (!state.running) this.running = null;
    let speed = 1, jump = 1, vision = false;
    for (const buff of state.effects) {
      if (buff.effect === 'speed') speed += buff.percent / 100;
      if (buff.effect === 'jump') jump += buff.percent / 100;
      if (buff.effect === 'vision') vision = true;
    }
    this.player.workshopSpeed = speed;
    this.player.workshopJump = jump;
    this.dayNight.workshopVision = vision;
    this.panel.update(state);
  }
}
