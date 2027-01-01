import { checkCards } from './rules.js';

// Correct accumulated frame rounding at whole seconds (e.g. 600 ticks of 1/60).
function seconds(value) {
  const nearest = Math.round(value);
  return Math.abs(value - nearest) < 1e-9 ? nearest : value;
}

const alive = value => Number.isFinite(value) && value > 0;

export class WorldRules {
  #entries = [];
  #night;
  #health;

  start(cards, snapshot) {
    const clean = checkCards(cards);
    if (!clean?.length || typeof snapshot?.night !== 'boolean' || !alive(snapshot.health)) return false;
    this.#entries = clean.map(card => ({ card, next: card.interval, remaining: 0 }));
    this.sync(snapshot);
    return true;
  }

  // A paused player can still take damage or see the shared clock advance.
  // Track those edges without firing them on the first frame after resuming.
  sync({ night, health }) {
    this.#night = night;
    this.#health = health;
  }

  stop() {
    this.#entries = [];
    this.#night = this.#health = undefined;
  }

  tick(dt, snapshot) {
    if (!this.#entries.length) return;
    const { night, health, maxHealth } = snapshot ?? {};
    if (typeof night !== 'boolean' || !alive(health) || !alive(maxHealth)) {
      this.stop();
      return;
    }
    if (!Number.isFinite(dt) || dt <= 0) return;

    const transition = night === this.#night ? null : night ? 'night' : 'dawn';
    const hurt = health < this.#health;
    this.sync(snapshot);

    for (const entry of this.#entries) {
      const { card } = entry;
      const allowed = !card.half || health <= maxHealth / 2;
      entry.remaining = Math.max(0, seconds(entry.remaining - dt));
      if (card.when === 'every') {
        entry.next = seconds(entry.next - dt);
        if (entry.next > 0) continue;
        // Preserve the phase, including when a frame crosses several intervals.
        // A skipped half-health check must still consume its scheduled trigger.
        const age = -entry.next % card.interval;
        entry.next = card.interval - age;
        if (allowed) entry.remaining = Math.max(0, card.duration - age);
      } else if (allowed && (card.when === 'hurt' ? hurt : card.when === transition)) {
        entry.remaining = card.duration;
      }
    }
  }

  state() {
    let next = null;
    const active = new Map();
    for (const { card, next: due, remaining } of this.#entries) {
      if (due > 0 && (next === null || due < next)) next = Math.ceil(due);
      if (remaining <= 0) continue;
      const { effect, percent } = card;
      const current = active.get(effect);
      if (!current || percent > current.percent || (percent === current.percent && remaining > current.remaining)) {
        active.set(effect, { effect, percent, remaining: Math.ceil(remaining) });
      }
    }
    return { running: this.#entries.length > 0, next, effects: [...active.values()] };
  }
}
