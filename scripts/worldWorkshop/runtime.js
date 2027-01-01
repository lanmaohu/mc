import { checkCards, restriction, toRule, hasPower } from './rules.js';
import { matchesEvent, progressLabel, validEvent } from './events.js';

// Correct accumulated frame rounding at whole seconds (e.g. 600 ticks of 1/60).
function seconds(value) {
  const nearest = Math.round(value);
  return Math.abs(value - nearest) < 1e-9 ? nearest : value;
}

const alive = value => Number.isFinite(value) && value > 0;
const buffs = { speed: '加速', jump: '高跳', vision: '夜视' };
const completed = { drop: '额外掉落', spawn: '已生成怪物', weather: '天气已改变' };

// These limits belong to the world and owner, not a particular saved work.
// Reconnecting or starting a new draft must not reset the owner's allowances.
function countBuild(limits, {x, y, z}, now) {
  const cells = limits.buildCells ??= new Map();
  const key = x + ',' + y + ',' + z;
  // Entries are inserted in time order; at most 60 cells survive the two caps.
  for (const [cell, time] of cells) {
    if (now - time < 60_000) break;
    cells.delete(cell);
  }
  if (cells.has(key)) return '同一位置 60 秒内只计一次';
  limits.buildTimes = (limits.buildTimes ?? []).filter(time => now - time < 10_000);
  if (limits.buildTimes.length >= 10) return '每 10 秒最多计 10 块建材';
  cells.set(key, now);
  limits.buildTimes.push(now);
  return '';
}

function firstReceipt(limits, {kind, id}) {
  // The server rejects old block sequences and already settled mob IDs.
  // Keep a bounded extra window here for duplicate deliveries to the runtime.
  const seen = limits.eventIds ??= new Set();
  const key = kind + ':' + id;
  if (seen.has(key)) return false;
  if (seen.size >= 2048) seen.delete(seen.values().next().value);
  seen.add(key);
  return true;
}

// A drink trigger can be drafted alone, but cannot ever fire without a bottle.
export function missingPotion(cards) {
  return cards.some(c => c.trigger?.kind === 'drink') && !cards.some(c => c.effect.kind === 'potion');
}

export class WorldRules {
  #entries = [];
  #night;
  #health;
  #mode;
  #now;
  #apply;
  #limits;
  #clockId = 0;
  #v2 = false;
  #notice = '';
  #noticeTime = 0;

  constructor({ mode = 'solo', now = Date.now, apply, limits = {} } = {}) {
    this.#mode = mode;
    this.#now = now;
    this.#apply = apply;
    this.#limits = limits;
  }

  start(cards, snapshot) {
    const clean = checkCards(cards);
    if (!clean?.length || missingPotion(clean) || typeof snapshot?.night !== 'boolean' || !alive(snapshot.health) ||
        !['solo','freeplay','survival'].includes(this.#mode) ||
        clean.some(card => restriction(card, this.#mode))) return false;
    this.stop();
    this.#v2 = clean.some(card => card.format === 2);
    let slot = 0;
    this.#entries = clean.map((value, index) => {
      const card = toRule(value);
      const bottle = card.effect.kind === 'potion' ? slot++ : null;
      return { index, card, bottle, next: card.trigger.interval ?? 0, active: new Map(), count: 0, message: '' };
    });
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
    this.#v2 = false;
    this.#notice = '';
    this.#noticeTime = 0;
  }

  #report(entry, message) {
    if (!this.#v2) return;
    entry.message = message;
    this.#notice = message;
    this.#noticeTime = 4;
  }

  #heal(entry, effect, event, {health, maxHealth}) {
    const survival = this.#mode === 'survival';
    const now = this.#now();
    const heals = this.#limits.heals = (this.#limits.heals ?? []).filter(h => now - h.at < 60_000);
    if (health >= maxHealth) return '生命已满，跳过回血';
    if (heals.length && now - heals.at(-1).at < (survival ? 3000 : 2000)) return '回血冷却中';
    const available = (survival ? 30 : 60) - heals.reduce((sum, h) => sum + h.amount, 0);
    if (available <= 0) return '已达每分钟回血上限';
    const amount = Math.min(effect.amount, available, maxHealth - health);
    const result = this.#apply?.({kind: 'heal', amount}, event, entry.index);
    if (!result?.ok) return result?.message || '本次未能回血';
    const actual = Math.min(amount, result.amount ?? amount);
    if (!alive(actual)) return '本次未能回血';
    heals.push({at: now, amount: actual});
    return result.message || '回复 ' + actual + ' 点生命';
  }

  #resolve(due, snapshot) {
    // All conditions and the single largest heal use the pre-trigger snapshot.
    const actions = [];
    let bestHeal;
    for (const item of due) {
      const {entry} = item;
      const {condition, effect} = entry.card;
      if (condition === 'half' && snapshot.health > snapshot.maxHealth / 2) {
        this.#report(entry,'生命高于一半，本次跳过');
        continue;
      }
      if ((condition === 'night' && !snapshot.night) || (condition === 'day' && snapshot.night)) {
        this.#report(entry,condition === 'night' ? '只在夜间触发' : '只在白天触发');
        continue;
      }
      // A block's payload belongs to whoever enters its radius later.
      const parts = effect.kind === 'combo' || effect.kind === 'potion' ? effect.effects : [effect];
      item.messages = [];
      for (const part of parts) {
        const action = {item, part};
        actions.push(action);
        if (part.kind === 'heal' && (!bestHeal || part.amount > bestHeal.part.amount)) bestHeal = action;
      }
    }

    for (const action of actions) {
      const {part, item} = action;
      const {entry, event, age = 0, messages} = item;
      if (Object.hasOwn(buffs, part.kind)) {
        const remaining = Math.max(0, part.duration - age);
        if (remaining) {
          entry.active.set(part.kind, {percent:part.percent ?? 0, remaining});
          messages.push(buffs[part.kind] + '已生效');
        }
      } else if (part.kind === 'heal') {
        messages.push(action === bestHeal
          ? this.#heal(entry, part, event, snapshot) : '同时触发多次回血，仅取最高值');
      } else {
        const result = this.#apply?.({...part}, event, entry.index);
        messages.push(result?.message || (result?.ok ? completed[part.kind] : '当前无法执行，本次跳过'));
      }
    }
    for (const {entry,messages} of due) {
      if (!messages?.length) continue;
      const {effect} = entry.card;
      const label = effect.kind === 'potion' ? '喝下' + effect.name : effect.kind === 'combo' ? effect.name : '';
      this.#report(entry, [label,...messages].filter(Boolean).join(' · '));
    }
  }

  drink(index, snapshot) {
    if (!Number.isSafeInteger(index) || !alive(snapshot?.health) || !alive(snapshot.maxHealth) ||
        typeof snapshot.night !== 'boolean') return false;
    const entry = this.#entries[index];
    if (entry?.card.effect.kind !== 'potion') return false;
    const time = this.#now();
    // Per-owner slots survive renames and restarts without an unbounded name cache.
    const until = this.#limits.bottles ??= [];
    if (until[entry.bottle] > time) return false;
    const event = {kind:'drink'};
    const {effects, name, cooldown} = entry.card.effect;
    const due = [];
    // A blocked move or missing history is not a drink. Resolve the single
    // power once, before consuming cooldown or advancing drink triggers.
    if (effects.length === 1 && hasPower(entry.card)) {
      const result = this.#apply?.({...effects[0]},event,index);
      if (!result?.ok) {
        this.#report(entry, result?.message || '本次未能使用，药水可重试');
        return false;
      }
      this.#report(entry, ['喝下' + name, result.message].filter(Boolean).join(' · '));
    } else due.push({entry,event});
    until[entry.bottle] = time + cooldown * 1000;
    for (const other of this.#entries) {
      const {trigger} = other.card;
      if (trigger.kind !== 'drink' || ++other.count < trigger.count) continue;
      other.count = 0;
      due.push({entry:other, event});
    }
    this.#resolve(due, snapshot);
    return true;
  }

  event(event, snapshot, {paused = false} = {}) {
    if (!this.#entries.length) return false;
    if (!alive(snapshot?.health) || !alive(snapshot.maxHealth)) {
      this.stop();
      return false;
    }
    if (!validEvent(event) || !firstReceipt(this.#limits, event)) return false;
    const entries = this.#entries.filter(({card}) =>
      (!paused || card.effect.kind === 'block') && matchesEvent(card, event));
    if (!entries.length) return false;
    if (event.kind === 'build') {
      const reason = countBuild(this.#limits, event, this.#now());
      if (reason) {
        for (const entry of entries) this.#report(entry, reason);
        return false;
      }
    }

    const due = [];
    for (const entry of entries) {
      if (++entry.count < entry.card.trigger.count) continue;
      // Consume the threshold even when the condition, cooldown or roll fails.
      entry.count = 0;
      due.push({entry, event});
    }
    if (due.length) this.#resolve(due, snapshot);
    return true;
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
    this.#noticeTime = Math.max(0, seconds(this.#noticeTime - dt));

    const due = [];
    for (const entry of this.#entries) {
      const {kind, interval} = entry.card.trigger;
      for (const [kind,buff] of entry.active) {
        buff.remaining = seconds(buff.remaining - dt);
        if (buff.remaining <= 0) entry.active.delete(kind);
      }
      let age = 0;
      if (kind === 'every') {
        entry.next = seconds(entry.next - dt);
        if (entry.next > 0) continue;
        // Preserve the phase even when a frame crosses multiple intervals.
        age = -entry.next % interval;
        entry.next = seconds(interval - age);
      } else if (kind !== transition && !(kind === 'hurt' && hurt)) continue;
      due.push({entry, event: {kind, id: 'clock:' + this.#clockId}, age});
    }
    if (due.length) {
      this.#clockId++;
      this.#resolve(due, snapshot);
    }
  }

  state() {
    let next = null;
    const active = new Map();
    const progress = [], results = [], potions = [];
    for (const { card, index, message, count, next: due, bottle, active: effects } of this.#entries) {
      if (bottle !== null) {
        const {name,color,shape} = card.effect;
        const until = this.#limits.bottles?.[bottle] ?? 0;
        potions.push({index,name,color,shape,remaining:Math.max(0, Math.ceil((until-this.#now()) / 1000))});
      }
      if (card.trigger.count && card.effect.kind !== 'block') {
        const label = card.trigger.kind === 'drink' ? '饮药' : progressLabel(card.trigger);
        progress.push({label, count, total:card.trigger.count});
      }
      if (message) results.push({index, message});
      if (due > 0 && (next === null || due < next)) next = Math.ceil(due);
      for (const [effect,{percent,remaining}] of effects) {
        const current = active.get(effect);
        if (!current || percent > current.percent || (percent === current.percent && remaining > current.remaining)) {
          active.set(effect, { effect, percent, remaining: Math.ceil(remaining) });
        }
      }
    }
    const state = { running: this.#entries.length > 0, next, effects: [...active.values()] };
    if (potions.length) state.potions = potions;
    if (progress.length) state.progress = progress;
    if (results.length) state.results = results;
    if (this.#noticeTime > 0) state.notice = this.#notice;
    return state;
  }
}
