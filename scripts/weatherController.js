import { inPark } from './snow/layout.js';
import { LIGHTNING_DAMAGE, LIGHTNING_RADIUS, pickLightningSpot, WeatherSchedule } from './weatherSchedule.js';
import { getWeatherSurfaceY } from './weatherTerrain.js';

const NOTICE_DISTANCE = 12;
const MIN_NOTICE_MS = 2_000;
const SPEED = { clear: 1, rain: 0.9, storm: 0.85 };

function distanceSquared(position, strike) {
  return (position.x - strike.x) ** 2 + (position.z - strike.z) ** 2;
}

export class WeatherController {
  phase = 'clear';
  rainbowMs = 0;
  get rainbowRemaining() { return this.#room ? this.rainbowMs : this.#schedule.rainbowMs; }
  get rainbow() { return this.phase==='clear' && this.rainbowRemaining>0; }
  #schedule;
  #room = false;
  #weatherRevision = 0;
  #running = true;
  #warning = null;
  #warningTimeMs = 0;
  #warningDeadline = 0;
  #noticeStartedAt = null;
  #lastImpactId = 0;
  #queuedImpact = null;

  constructor(world, player, { initialPhase } = {}) {
    this.world = world;
    this.player = player;
    this.#schedule = new WeatherSchedule({ initialPhase });
    this.#applySnapshot(this.#schedule.snapshot());
  }

  get workshopActive() { return !this.#room && this.#schedule.workshopActive; }

  startWorkshop(effect, runId) {
    if (this.#room || !this.#schedule.startWorkshop(effect, runId)) return false;
    this.#applySnapshot(this.#schedule.snapshot());
    return true;
  }

  stopWorkshop(runId) {
    if (this.#room || !this.#schedule.stopWorkshop(runId)) return false;
    this.#applySnapshot(this.#schedule.snapshot());
    return true;
  }

  useRoom(snapshot) {
    this.#room = true;
    this.#resetStrikes();
    this.#applySnapshot(snapshot);
  }

  syncRoom(snapshot) {
    if (this.#room) this.#applySnapshot(snapshot);
  }

  queueRoomImpact(impact) {
    if (this.#room) this.#queueImpact(impact);
  }

  useOffline() {
    if (!this.#room) return;
    this.#room = false;
    this.#schedule = new WeatherSchedule();
    this.#resetStrikes();
    this.#applySnapshot(this.#schedule.snapshot());
  }

  resetNotice() {
    this.#noticeStartedAt = null;
    if (this.#queuedImpact) this.#queuedImpact.hasNotice = false;
  }

  update(dt, active) {
    const dtMs = dt * 1000;
    const { position } = this.player;

    if (!active) this.resetNotice();
    if (this.#room && this.#running) {
      this.rainbowMs=Math.max(0,this.rainbowMs-dtMs);
      this.#warningTimeMs = Math.max(0, this.#warningDeadline - performance.now());
    } else if (!this.#room && active) {
      this.#warningTimeMs = Math.max(0, this.#warningTimeMs - dtMs);
    }
    if (!this.#room && active) {
      const { changed, impact } = this.#schedule.advance(dtMs, () => pickLightningSpot(position));
      if (impact) this.#queueImpact(impact);
      if (changed) this.#applySnapshot(this.#schedule.snapshot());
    }

    const warning = active && this.#warning && distanceSquared(position, this.#warning) <= NOTICE_DISTANCE ** 2
      ? this.#warning
      : null;
    if (warning && this.#running) {
      this.#noticeStartedAt ??= performance.now();
    } else {
      this.#noticeStartedAt = null;
    }

    const queued = this.#queuedImpact;
    this.#queuedImpact = null;
    const impact = active && queued && distanceSquared(position, queued.strike) <= 48 ** 2 ? queued.strike : null;
    const surface = this.phase !== 'clear' || impact ? getWeatherSurfaceY(this.world, position.x, position.z) : undefined;
    let exposure = 'unknown';
    if (surface !== undefined) {
      exposure = surface !== null && position.y < surface ? 'sheltered' : 'exposed';
    }

    if (!inPark(position.x, position.z) && impact && queued.hasNotice && exposure === 'exposed' &&
        distanceSquared(position, impact) <= LIGHTNING_RADIUS ** 2 &&
        Number.isFinite(getWeatherSurfaceY(this.world, impact.x, impact.z))) {
      if (this.player.armor?.head === 'diamondHelmet') {
        this.player.hud?.showToast?.('钻石头盔 · 免疫落雷', 1600);
      } else {
        this.player.takeDamage(LIGHTNING_DAMAGE, null, 0, '雷击');
      }
    }

    return {
      phase: this.phase,
      exposure,
      speedMultiplier: exposure === 'exposed' ? SPEED[this.phase] : 1,
      warning,
      impact,
      warningSeconds: warning ? Math.max(1, Math.ceil(this.#warningTimeMs / 1000)) : null
    };
  }

  #applySnapshot(snapshot) {
    const revision = snapshot?.weatherRevision ?? 0;
    if (revision !== this.#weatherRevision) {
      this.#weatherRevision = revision;
      this.#queuedImpact = null;
      this.#noticeStartedAt = null;
    }
    this.rainbowMs=snapshot?.rainbowMs ?? 0;
    this.phase = snapshot?.phase ?? 'clear';
    this.#running = snapshot?.running ?? true;
    const warning = snapshot?.warning ?? null;
    if (warning?.id !== this.#warning?.id || !this.#running) {
      this.#noticeStartedAt = null;
    }
    this.#warning = warning;
    this.#warningTimeMs = warning?.impactInMs ?? 0;
    this.#warningDeadline = performance.now() + this.#warningTimeMs;
  }

  #queueImpact(strike) {
    if (strike.id <= this.#lastImpactId || this.#warning?.id !== strike.id) return;
    this.#lastImpactId = strike.id;
    const hasNotice = this.#noticeStartedAt !== null && performance.now() - this.#noticeStartedAt >= MIN_NOTICE_MS;
    this.#queuedImpact = { strike, hasNotice };
  }

  #resetStrikes() {
    this.resetNotice();
    this.#lastImpactId = 0;
    this.#queuedImpact = null;
  }
}
