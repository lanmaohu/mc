export const RAINBOW_MS = 38_000;
export const LIGHTNING_RADIUS = 3;
export const LIGHTNING_DAMAGE = 12;

const FIRST_CLEAR_MS = 45_000;
const RAIN_MS = 30_000;
const STORM_MS = 30_000;
const FIRST_WARNING_MS = 2_000;
const WARNING_INTERVAL_MS = 10_000;
const WARNING_MS = 3_000;

export function pickLightningSpot(position, random = Math.random) {
  const angle = random() * Math.PI * 2;
  const distance = 2 * Math.sqrt(random());
  return {
    x: Math.round(position.x + Math.cos(angle) * distance),
    z: Math.round(position.z + Math.sin(angle) * distance)
  };
}

export class WeatherSchedule {
  #elapsed = 0;
  #rainbowEnd = 0;
  get rainbowMs() { return Math.max(0,this.#rainbowEnd-this.#elapsed); }
  #phase = 'clear';
  #phaseEndsAt = FIRST_CLEAR_MS;
  #firstRain = true;
  #nextWarningAt = Infinity;
  #warning = null;
  #nextStrikeId = 1;
  #natural = null;
  #revision = 0;

  constructor({ random = Math.random, initialPhase = 'clear' } = {}) {
    this.random = random;
    if (initialPhase === 'rain') {
      this.#phase = 'rain';
      this.#phaseEndsAt = RAIN_MS;
    } else if (initialPhase === 'storm') {
      this.#phase = 'storm';
      this.#phaseEndsAt = STORM_MS;
      this.#firstRain = false;
      this.#nextWarningAt = 0;
    }
  }

  get workshopActive() { return this.#natural !== null; }

  startWorkshop({ phase, duration }, runId) {
    if (this.#natural || !['clear', 'rain', 'storm'].includes(phase) ||
        ![10, 15, 20, 25].includes(duration) || runId == null) return false;
    // Freeze the natural clock, including any rainbow. Never retain a partly
    // displayed warning or rewind strike IDs when restoring that clock.
    this.#natural = {
      runId, phase: this.#phase, endsAt: this.#phaseEndsAt, elapsed: this.#elapsed,
      rainbowEnd: this.#rainbowEnd, nextWarningAt: this.#nextWarningAt
    };
    this.#revision++;
    this.#phase = phase;
    this.#phaseEndsAt = this.#elapsed + duration * 1000;
    this.#rainbowEnd = 0;
    this.#warning = null;
    this.#nextWarningAt = phase === 'storm' ? this.#elapsed + FIRST_WARNING_MS : Infinity;
    return true;
  }

  stopWorkshop(runId) {
    const saved = this.#natural;
    if (!saved || saved.runId !== runId) return false;
    this.#phase = saved.phase;
    this.#phaseEndsAt = saved.endsAt;
    this.#elapsed = saved.elapsed;
    this.#rainbowEnd = saved.rainbowEnd;
    this.#nextWarningAt = saved.nextWarningAt;
    this.#warning = null;
    this.#natural = null;
    this.#revision++;
    return true;
  }

  advance(dtMs, pickStrike) {
    let changed = false;
    let impact = null;
    if (!Number.isFinite(dtMs) || dtMs <= 0) return { changed, impact };

    if (this.#natural && this.#elapsed + dtMs >= this.#phaseEndsAt) {
      dtMs -= this.#phaseEndsAt - this.#elapsed;
      this.stopWorkshop(this.#natural.runId);
      changed = true;
    }
    this.#elapsed += dtMs;
    while (this.#elapsed >= this.#phaseEndsAt) {
      this.#advancePhase();
      changed = true;
    }

    if (this.#warning && this.#elapsed >= this.#warning.impactAt) {
      const { id, x, z } = this.#warning;
      impact = { id, x, z };
      this.#warning = null;
      changed = true;
    }

    if (this.#elapsed >= this.#nextWarningAt) {
      // Give the full warning even if a clock update arrives late.
      this.#nextWarningAt = this.#elapsed + WARNING_INTERVAL_MS;
      const impactAt = this.#elapsed + WARNING_MS;
      if (impactAt < this.#phaseEndsAt) {
        const spot = pickStrike();
        if (spot) {
          this.#warning = { id: this.#nextStrikeId++, x: spot.x, z: spot.z, impactAt };
          changed = true;
        }
      }
    }

    return { changed, impact };
  }

  snapshot() {
    const warning = this.#warning && {
      id: this.#warning.id,
      x: this.#warning.x,
      z: this.#warning.z,
      impactInMs: this.#warning.impactAt - this.#elapsed
    };
    return { phase: this.#phase, phaseRemainingMs: this.#phaseEndsAt - this.#elapsed, warning,
      ...(this.#natural ? { weatherRevision: this.#revision } : {}) };
  }

  #advancePhase() {
    this.#warning = null;
    this.#nextWarningAt = Infinity;

    if (this.#phase === 'clear') {
      this.#phase = 'rain';
      this.#phaseEndsAt += RAIN_MS;
    } else if (this.#phase === 'rain' && (this.#firstRain || this.random() < 1 / 3)) {
      this.#firstRain = false;
      this.#phase = 'storm';
      this.#nextWarningAt = this.#phaseEndsAt + FIRST_WARNING_MS;
      this.#phaseEndsAt += STORM_MS;
    } else {
      this.#phase = 'clear';
      const span=90_000 + Math.round(this.random() * 50_000);
      if (span<122_000) this.#rainbowEnd=this.#phaseEndsAt+RAINBOW_MS;
      this.#phaseEndsAt += span;
    }
  }
}
