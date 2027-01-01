import { BEDROCK_Y } from '../worldBounds.js';
import { directAttackDamage, hasAttackPotion, damageAfterResistance, isInvulnerable } from '../potions.js';
import { throwPotion, POISON_DAMAGE, POISON_TICKS } from '../throwPotions.js';
import { advanceThrow, splashTargets, startThrow } from '../throwFlight.js';
import { armorDamage } from '../armorRules.js';
import {
  BOW_SLOT, bowShotReady, consumeArrow, scoreTransfer, segmentIntersectsBox, sweepImpact
} from '../rangedCombatRules.js';
import {
  PLAYER_COMBAT_HEIGHT, PLAYER_COMBAT_RADIUS, MOB_COMBAT_HEIGHT, MOB_COMBAT_RADIUS,
  advanceArrowFlight, aimDirection, combatTarget, craftArrowInventory, createArrowFlight, translate
} from '../bowFlight.js';
import { readMaxHealth } from '../healthRules.js';
import { ARENA_DEPTH, ARENA_PRESENCE_TOP, ARENA_WIDTH, arenaContains } from '../arenaRules.js';
import { MOB_TYPES } from '../mobs/mobRegistry.js';
import { BOW_TIERS, readBowTier, getWeaponStats, readWeaponTier } from '../weaponTiers.js';
import { createCombatTerrainReader } from './combatTerrain.js';

export function readCombatReceipt(receipt, savedSequence) {
  if (!receipt || !/^[a-zA-Z0-9_-]{1,64}$/.test(receipt.id ?? '') ||
      !['craft', 'fire', 'throw'].includes(receipt.action) ||
      (receipt.action === 'throw' && !throwPotion(receipt.item)) ||
      !Number.isSafeInteger(receipt.sequence) || receipt.sequence <= 0 || receipt.sequence > savedSequence ||
      !Number.isSafeInteger(receipt.arrows) || receipt.arrows < 0) return undefined;
  return receipt;
}

// Yaw zero faces +Z. Camera right is the cross product of forward and up.
export function impactDirection(target, source, velocity) {
  const x = velocity ? -velocity.x : source.x - target.x;
  const z = velocity ? -velocity.z : source.z - target.z;
  if (!Number.isFinite(target.yaw) || !Number.isFinite(x + z) || Math.hypot(x, z) < 1e-6) return;
  const forward = aimDirection(target.yaw, 0);
  const front = x * forward.x + z * forward.z;
  const right = z * forward.x - x * forward.z;
  return Math.abs(front) >= Math.abs(right) ? (front >= 0 ? 'front' : 'back') : (right > 0 ? 'right' : 'left');
}

export function createRoomCombat({
  room, sendJson, broadcast, saveRoom, ownsProfileWrite, readProfileForSave, activeOwner, publishScores,
  publishPlayer, arena, random = Math.random, now = () => performance.now()
}) {
  const solidAt = createCombatTerrainReader(() => room.blockChanges);
  const projectiles = new Map();
  const burns = new Map();
  const poisons = new Map();
  let mobTargets = [];
  let sequence = 0;

  const teamDamageEnabled = (player) => arenaSpace(player)
    ? Boolean(arena?.inArena(player))
    : Boolean(player.teamDamage);
  const sendState = (player, fields = {}) => sendJson(player.socket, {
    type: 'combat_state', version: player.combatVersion, enabled: Boolean(player.teamDamage),
    arenaInside: Boolean(arena?.inArena(player)),
    hp: player.hp, maxHp: player.maxHp, dead: Boolean(player.isDead), ...fields
  });

  function arenaSpace({ x, y, z }) {
    return arenaContains(room.arena?.site, x, y, z);
  }

  function crossesArena(from, to) {
    const site = room.arena?.site;
    if (!site) return false;
    const startInside = arenaSpace(from);
    const endInside = arenaSpace(to);
    if (startInside || endInside) return startInside !== endInside;
    return segmentIntersectsBox(from, to, {
      min: { x: site.x + 0.5, y: site.y + 0.5, z: site.z + 0.5 },
      max: {
        x: site.x + ARENA_WIDTH + 0.5,
        y: site.y + ARENA_PRESENCE_TOP,
        z: site.z + ARENA_DEPTH + 0.5
      }
    });
  }

  const clearDraw = (player) => { player.bowStartedAt = null; };
  const setEnabled = (player, enabled) => {
    if (player.teamDamage === enabled) return;
    player.teamDamage = enabled;
    player.teamDamageGeneration = (player.teamDamageGeneration ?? 0) + 1;
  };

  function loadPlayer(player, profile) {
    if (!player.combatSupported) return;
    clearDraw(player);
    burns.delete(player);
    poisons.delete(player);
    setEnabled(player, false);
    player.bowLastShotAt = null;
    player.combatVersion = (player.combatVersion ?? 0) + 1;
    player.lastMeleeAt = -Infinity;
    player.lastMeleeSwing = player.swingSeq;
    player.pvpDead = Boolean(profile?.pvpDeath);
    player.isDead = player.pvpDead;
    player.maxHp = readMaxHealth(profile?.maxHealth);
    player.hp = player.pvpDead ? 0 : profile?.health ?? player.maxHp;
  }

  function validActor(player) {
    return player?.combatSupported && !player.isDead && player.hp > 0 &&
      Math.abs(player.x) <= 1e7 && Math.abs(player.z) <= 1e7 && player.y > BEDROCK_Y && player.y <= 128 &&
      activeOwner(player);
  }

  function eligible(player) {
    return player?.isActive && validActor(player);
  }

  function targetsFor(attacker, allowPlayers) {
    const targets = [...mobTargets, ...(room.questRuntime?.game.targets(activeOwner(attacker)) ?? [])];
    if (!allowPlayers) return targets;
    const inside = arenaSpace(attacker);
    for (const player of room.players.values()) {
      if (attacker === player || !validActor(player) || arenaSpace(player) !== inside ||
          (inside && !arena?.inArena(player))) continue;
      const feet = { x: player.x, y: player.y - PLAYER_COMBAT_HEIGHT, z: player.z };
      targets.push(combatTarget(player, feet, PLAYER_COMBAT_RADIUS, PLAYER_COMBAT_HEIGHT + 0.12));
    }
    return targets;
  }

  function melee(attacker, arenaRound) {
    const time = now();
    if (!teamDamageEnabled(attacker) && !room.questRuntime?.game.targets(activeOwner(attacker)).length) return;
    if (!eligible(attacker) || attacker.slot !== 9 ||
        (arenaSpace(attacker) && arenaRound !== room.arena.round) ||
        attacker.swingSeq <= attacker.lastMeleeSwing || time - attacker.lastMeleeAt < 300) return;
    attacker.lastMeleeSwing = attacker.swingSeq;
    attacker.lastMeleeAt = time;
    const profile = room.profiles.get(activeOwner(attacker));
    const stats = getWeaponStats(readWeaponTier(profile));
    const origin = { x: attacker.x, y: attacker.y, z: attacker.z };
    const direction = aimDirection(attacker.yaw, attacker.pitch);
    const target = sweepImpact(origin, translate(origin, direction, stats.reach), targetsFor(attacker, teamDamageEnabled(attacker)), solidAt);
    if (target?.kind === 'target' && typeof target.id === 'string') {
      room.questRuntime?.game.hit(activeOwner(attacker), target.id,
        directAttackDamage(stats.damage, hasAttackPotion(profile)));
      return;
    }
    if (target?.kind === 'target' && typeof target.id === 'object' &&
        !crossesArena(origin, translate(origin, direction, target.t * stats.reach))) {
      damagePlayer(attacker, target.id, directAttackDamage(stats.damage, hasAttackPotion(profile)), arenaRound);
    }
  }

  // An environmental hit has a display name but no player, counter or score.
  // Reuse the normal durable HP transaction, protection and respawn logic.
  function workshopDamage(victim, amount, name) {
    if (!eligible(victim) || victim.pvpDead || arenaSpace(victim) || room.team?.duelPlayer(victim) ||
        !Number.isInteger(amount) || amount < 1 || amount > 20) return false;
    return damagePlayer(null, victim, amount, undefined, 'workshop', 'workshop', undefined, name);
  }

  function damagePlayer(attacker, victim, damage, arenaRound, kind = 'direct', origin = 'melee', velocity, objectName) {
    const attackerKey = attacker && activeOwner(attacker);
    const victimKey = activeOwner(victim);
    if (!victimKey || victim.isDead) return;
    if (kind !== 'workshop' && (!attackerKey || attackerKey === victimKey || room.team?.canHit(attacker,victim)===false)) return;
    const direction = attacker && !['poison', 'burn'].includes(origin) && arena?.inArena(victim) && arena.inArena(attacker)
      ? impactDirection(victim, attacker, velocity) : undefined;
    const victimProfile = room.profiles.get(victimKey);
    const armor = victimProfile?.armor;
    if (isInvulnerable(armor, victimProfile?.potionEffects)) {
      // Consume ongoing ticks silently. A shield notice is never a damage event.
      if (origin === 'burn' || origin === 'poison') return true;
      sendJson(victim.socket, { type: 'combat_notice', shield: 'self' });
      // Don't turn splash damage into a detector for invisible players.
      if (attacker && !(victimProfile.potionEffects.invisibilityPotion > Date.now()) && !victim.isInvisible) {
        sendJson(attacker.socket, { type: 'combat_notice', shield: 'target' });
      }
      return false;
    }
    const attackerProfile = room.profiles.get(attackerKey);
    const counter = kind === 'direct' && armor?.chest === 'diamondChestplate' && !attacker.isDead && attacker.hp > 0 &&
      !isInvulnerable(attackerProfile?.armor, attackerProfile?.potionEffects) && random() < 0.1;
    const hits = [];
    const scores = room.personalScores;

    // Both deaths use pre-hit balances. Save and broadcast the pair as a single outcome.
    function stage(target, key, source, sourceKey, amount, impulse) {
      const previous = {
        hp: target.hp, isDead: target.isDead, pvpDead: target.pvpDead, combatVersion: target.combatVersion
      };
      const before = room.profiles.get(key);
      const profile = before ?? readProfileForSave(key, {
        health: target.hp, activeSlot: target.slot, position: { x: target.x, y: target.y, z: target.z }
      }, target.name);
      const received = kind === 'potion' ? amount : damageAfterResistance(amount, profile.potionEffects);
      const hp = Math.max(0, target.hp - received);
      const points = hp === 0 && sourceKey ? Math.min(scoreTransfer(scores.get(key) ?? 0),
        Number.MAX_SAFE_INTEGER - (scores.get(sourceKey) ?? 0)) : 0;
      const cause = source ? source.displayName ?? source.name : objectName;
      Object.assign(target, { hp, isDead: hp === 0, pvpDead: hp === 0, combatVersion: previous.combatVersion + 1 });
      room.profiles.set(key, { ...profile, health: hp || target.maxHp,
        ...(hp === 0 ? { potionEffects: {} } : {}), pvpDeath: hp === 0 ? cause : null });
      hits.push({ target, key, source, sourceKey, cause, previous, before, points, impulse, received });
    }

    stage(victim, victimKey, attacker, attackerKey,
      kind === 'direct' || kind === 'workshop' ? armorDamage(damage, armor) : damage);
    if (counter) {
      const dx = attacker.x - victim.x;
      const dz = attacker.z - victim.z;
      const distance = Math.hypot(dx, dz);
      stage(attacker, attackerKey, victim, victimKey, 10, distance
        ? { x: dx / distance, z: dz / distance }
        : { x: -Math.sin(attacker.yaw), z: -Math.cos(attacker.yaw) });
    }
    const deaths = hits.filter(hit => hit.target.isDead);
    const duel=room.team?.fighting(victim);
    if (duel && (deaths.length!==1 || !room.team.scored(victim))) {
      for (const hit of deaths) hit.points=0;
    }
    const changed = deaths.some(hit => hit.points > 0);
    if (changed) {
      const next = new Map(scores);
      for (const { key, sourceKey, points } of deaths) {
        next.set(key, (next.get(key) ?? 0) - points);
        next.set(sourceKey, (next.get(sourceKey) ?? 0) + points);
      }
      room.personalScores = next;
    }
    const cleanup = attacker && deaths.length ? arena?.stageDeath(deaths[0].target, arenaRound) : null;
    const journal = room.questRuntime?.stage(hits,origin,!!cleanup);
    if (saveRoom(room) === null) {
      journal?.rollback();
      cleanup?.rollback();
      room.personalScores = scores;
      for (const { target, previous, key, before } of hits) {
        Object.assign(target, previous);
        if (before) room.profiles.set(key, before);
        else room.profiles.delete(key);
      }
      sendJson((attacker ?? victim).socket, { type: 'combat_notice', reason: 'save_failed' });
      return;
    }
    journal?.commit();
    cleanup?.commit();
    if (duel && deaths.length) {
      room.team.settle(deaths.map(hit=>hit.key),!!cleanup);
      if (changed) publishScores();
      return true;
    }
    for (const { target, source, cause, points, impulse, received, previous } of hits) {
      if (target.isDead) {
        room.encounters?.clearPowers?.(target);
        burns.delete(target);
        poisons.delete(target);
        target.isCrouching = false;
        clearDraw(target);
      }
      const amount = previous.hp - target.hp;
      const hit = { kind: impulse ? 'counter' : origin, amount };
      if (objectName) hit.name = objectName;
      if (!impulse && direction) hit.direction = direction;
      sendState(target, { hit: amount > 0 ? hit : undefined,
        source: target.isDead ? cause : undefined, points: target.isDead && source ? -points : undefined,
        ...(impulse && !target.isDead ? { counter: impulse, counterDamage: received } : {}) });
      publishPlayer(target);
    }
    for (const { target, source, points } of deaths) {
      if (!source) continue;
      sendJson(source.socket, { type: 'combat_notice', points, victim: target.displayName ?? target.name });
    }
    if (changed) publishScores();
    return true;
  }

  // Only advance the combat version after the diamond and new cap have been saved.
  function upgradeHealth(player, { health, maxHealth }) {
    const previousHp = player.hp;
    player.maxHp = maxHealth;
    player.hp = health;
    player.combatVersion++;
    sendState(player, { healing: true, previousHp });
    publishPlayer(player);
  }

  function healPlayer(player, amount) {
    if (!eligible(player) || !Number.isFinite(amount) || amount <= 0 || player.hp >= player.maxHp) return false;
    const previousHp = player.hp;
    player.hp = Math.min(player.maxHp, previousHp + amount);
    player.combatVersion += 1;
    const profileKey = activeOwner(player);
    const profile = room.profiles.get(profileKey);
    if (profile) room.profiles.set(profileKey, { ...profile, health: player.hp });
    sendState(player, { healing: true, previousHp });
    publishPlayer(player);
    return true;
  }

  // A rewind can lower HP too. Send an absolute versioned health update, never
  // a heal delta or a hit, and leave all non-health save fields untouched.
  function rewindPlayer(player, health) {
    if (!eligible(player) || player.pvpDead || !Number.isFinite(health) || health <= 0) return false;
    const key = activeOwner(player);
    const profile = room.profiles.get(key);
    player.hp = Math.min(player.maxHp, health);
    player.combatVersion++;
    if (profile) room.profiles.set(key, { ...profile, health: player.hp });
    sendState(player, { rewind: true });
    return true;
  }

  function respawn(player) {
    const profileKey = activeOwner(player);
    if (!profileKey || !player.pvpDead) return;
    const profile = room.profiles.get(profileKey);
    room.profiles.set(profileKey, { ...profile, health: player.maxHp, pvpDeath: null });
    if (saveRoom(room) === null) {
      room.profiles.set(profileKey, profile);
      sendJson(player.socket, { type: 'combat_notice', reason: 'save_failed' });
      return;
    }
    player.hp = player.maxHp;
    player.combatVersion += 1;
    player.pvpDead = false;
    player.isDead = false;
    player.isActive = false;
    sendState(player);
    publishPlayer(player);
  }

  function inventoryAction(player, msg, action) {
    const { id, saveSequence } = msg;
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id ?? '')) return;
    const respond = (result) => sendJson(player.socket, { type: 'bow_result', id, action, ...result });
    const key = activeOwner(player);
    const session = player.saveSession;
    if (!key || !ownsProfileWrite(player, key, msg) || !Number.isSafeInteger(saveSequence)) {
      respond({ ok: false, reason: 'not_ready' });
      return;
    }
    const potion = action === 'throw' ? throwPotion(msg.item) : null;
    if (action === 'throw' && !potion) return respond({ ok: false, reason: 'empty' });
    const previousReceipt = session.combatReceipt;
    if (previousReceipt?.id === id && previousReceipt.action === action && previousReceipt.sequence === saveSequence) {
      const saved = room.profiles.get(key);
      if (potion) {
        const item = previousReceipt.item;
        return respond({ ok: true, item, count: saved?.inventory[item] ?? 0 });
      }
      respond({ ok: true, arrows: saved?.inventory.arrow ?? previousReceipt.arrows, craftCount: saved?.arrowCraftCount ?? 0 });
      return;
    }
    if (saveSequence <= session.savedSequence || previousReceipt?.id === id) {
      respond({ ok: false, reason: 'stale' });
      return;
    }
    if (action === 'craft' && arena?.inArena(player)) {
      return respond({ ok: false, reason: 'not_ready' });
    }
    if (action === 'fire' && (!eligible(player) || player.slot !== BOW_SLOT)) {
      respond({ ok: false, reason: 'not_ready' });
      return;
    }
    if (potion && (!eligible(player) || player.slot < 1 || player.slot > 8 || player.heldItemKey !== potion.key)) {
      return respond({ ok: false, reason: 'not_ready' });
    }
    if ((potion || action === 'fire') && arena?.inArena(player) && msg.arenaRound !== room.arena.round) {
      respond({ ok: false, reason: 'stale' });
      return;
    }
    const time = now();
    if (action === 'fire' && !bowShotReady(player.bowStartedAt, player.bowLastShotAt, time)) {
      respond({ ok: false, reason: 'charging' });
      return;
    }

    const previous = room.profiles.get(key);
    const saved = readProfileForSave(key, { ...msg, arrowCraftCount: msg.arrowCraftCount ?? 0 }, player.name);
    if (potion && saved.hotbar?.[player.slot - 1] !== potion.key) {
      return respond({ ok: false, reason: 'stale' });
    }
    if (potion) {
      const count = previous?.inventory[potion.key] ?? 0;
      if (!Number.isSafeInteger(count) || count <= 0 || saved.inventory[potion.key] !== count) {
        return respond({ ok: false, reason: count ? 'stale' : 'empty', item: potion.key, count });
      }
    }
    const arrowsLeft = action === 'fire' ? consumeArrow(saved.inventory.arrow) : null;
    const change = potion ? { [potion.key]: saved.inventory[potion.key] - 1 }
      : action === 'craft' ? craftArrowInventory(saved.inventory)
      : arrowsLeft !== null ? { arrow: arrowsLeft } : null;
    if (!change || (action === 'craft' && saved.arrowCraftCount >= Number.MAX_SAFE_INTEGER)) {
      respond({
        ok: false, reason: action === 'craft' ? 'materials' : 'empty',
        arrows: saved.inventory.arrow, craftCount: saved.arrowCraftCount
      });
      return;
    }

    Object.assign(saved.inventory, change);
    if (action === 'craft') saved.arrowCraftCount += 1;
    const oldSequence = session.savedSequence;
    session.savedSequence = saveSequence;
    session.combatReceipt = { id, action, sequence: saveSequence, arrows: saved.inventory.arrow, item: potion?.key };
    room.profiles.set(key, saved);
    if (saveRoom(room) === null) {
      session.savedSequence = oldSequence;
      session.combatReceipt = previousReceipt;
      if (previous) room.profiles.set(key, previous);
      else room.profiles.delete(key);
      respond({ ok: false, reason: 'save_failed' });
      return;
    }
    if (potion) respond({ ok: true, item: potion.key, count: saved.inventory[potion.key] });
    else respond({ ok: true, arrows: saved.inventory.arrow, craftCount: saved.arrowCraftCount });
    if (action === 'craft') return;

    if (!potion) player.bowLastShotAt = time;
    const bowTier = readBowTier(saved);
    const direction = aimDirection(player.yaw, player.pitch);
    const flight = potion ? startThrow(player, direction) : createArrowFlight(player, direction, BOW_TIERS[bowTier].speed);
    const shotId = `${player.id}-${++sequence}`;
    projectiles.set(shotId, {
      ...flight, potion, player, ownerKey: key, time, bowTier, attackBoosted: hasAttackPotion(saved),
      friendly: teamDamageEnabled(player),
      teamDamageGeneration: player.teamDamageGeneration,
      arenaGeneration: player.arenaGeneration,
      inside: arenaSpace(player), arenaRound: msg.arenaRound
    });
    broadcast({ type: potion ? 'combat_bottle' : 'bow_shot', item: potion?.key, id: shotId, shooter: player.id, ...flight });
  }

  function updateMobs(mobs) {
    mobTargets = mobs.slice(0, 256).flatMap((mob) => {
      if (!mob || typeof mob !== 'object') return [];
      const { id, x, y, z, hp, typeKey, state } = mob;
      const config = Object.hasOwn(MOB_TYPES, typeKey) ? MOB_TYPES[typeKey] : null;
      if (!config || (typeof id !== 'string' && !Number.isSafeInteger(id)) ||
          ![x, y, z, hp].every(Number.isFinite) || hp <= 0 || state === 'dead') return [];
      const scale = config.visual?.scale ?? 1;
      return [combatTarget(id, { x, y, z }, MOB_COMBAT_RADIUS * scale, MOB_COMBAT_HEIGHT * scale)];
    });
  }

  function splash(shot, hit, targets, time) {
    const { player: attacker, potion, arenaRound } = shot;
    for (const { id } of splashTargets(shot, hit, targets, solidAt)) {
      if (typeof id !== 'object') {
        if (room.questRuntime?.game.hit(shot.ownerKey, id, potion.damage)) continue;
        const host = room.players.get(room.hostId);
        if (host?.joined) sendJson(host.socket, {
          type: 'mob_damage', mobId: id, damage: potion.damage, knockback: 0, weapon: potion.key,
          attackerId: attacker.id, attackerName: attacker.displayName ?? attacker.name, attackerProfileKey: shot.ownerKey
        });
        continue;
      }
      if (!shot.friendly || crossesArena(shot.position, id) || (shot.inside && room.arena.round !== arenaRound)) continue;
      const applied = damagePlayer(attacker, id, potion.damage, arenaRound, 'potion', potion.key, shot.velocity);
      if (applied && !id.isDead && potion.key === 'poisonPotion') {
        poisons.set(id, {
          attacker, ownerKey: shot.ownerKey, victimKey: activeOwner(id),
          next: time + 1000, remaining: POISON_TICKS, damage: POISON_DAMAGE,
          generation: attacker.teamDamageGeneration, arenaRound,
          victimArena: id.arenaGeneration, attackerArena: attacker.arenaGeneration
        });
        sendJson(id.socket, { type: 'combat_notice', poisoned: true });
      }
    }
  }

  function tick(time = now()) {
    // A backgrounded client may stop sending poses while still connected.
    const wallTime = Date.now();
    for (const player of room.players.values()) {
      const effects = room.profiles.get(activeOwner(player))?.potionEffects;
      if (effects?.invisibilityPotion <= wallTime) {
        delete effects.invisibilityPotion;
        publishPlayer(player);
      }
    }
    tickEffects(burns, 'burn', time);
    tickEffects(poisons, 'potion', time);
    tickProjectiles(time);
  }

  function tickEffects(effects, kind, time) {
    for (const [victim, effect] of effects) {
      const { attacker, arenaRound } = effect;
      if (!validActor(victim) || activeOwner(attacker) !== effect.ownerKey ||
          activeOwner(victim) !== effect.victimKey || !teamDamageEnabled(attacker) ||
          attacker.teamDamageGeneration !== effect.generation ||
          victim.arenaGeneration !== effect.victimArena || attacker.arenaGeneration !== effect.attackerArena ||
          (arenaSpace(victim) && room.arena.round !== arenaRound)) {
        effects.delete(victim);
        continue;
      }
      while (time >= effect.next && effect.remaining > 0 && !victim.isDead) {
        if (!damagePlayer(attacker, victim, effect.damage, arenaRound, kind, kind === 'potion' ? 'poison' : 'burn')) break;
        effect.next += 1000;
        effect.remaining--;
      }
      if (effect.remaining === 0) effects.delete(victim);
    }
  }

  function tickProjectiles(time) {
    for (const [id, arrow] of projectiles) {
      const elapsed = Math.min(arrow.potion ? 6 : 0.15, Math.max(0, time - arrow.time) / 1000);
      if (elapsed === 0) continue;
      arrow.time = time;
      const attacker = arrow.player;
      const sameOwner = activeOwner(attacker) === arrow.ownerKey;
      arrow.friendly &&= sameOwner && teamDamageEnabled(attacker) && arrow.inside === arenaSpace(attacker) &&
        attacker.teamDamageGeneration === arrow.teamDamageGeneration &&
        attacker.arenaGeneration === arrow.arenaGeneration &&
        (!arrow.inside || arrow.arenaRound === room.arena?.round);
      if (arrow.potion) {
        const targets = targetsFor(attacker, arrow.friendly);
        const before = arrow.position;
        const hit = advanceThrow(arrow, elapsed, targets, solidAt);
        if (crossesArena(before, arrow.position)) arrow.friendly = false;
        if (!hit) continue;
        projectiles.delete(id);
        broadcast({ type: 'combat_splash', id, item: arrow.potion.key, position: arrow.position });
        if (sameOwner) splash(arrow, hit, targets, time);
        continue;
      }
      const previous = arrow.friendly
        ? { position: arrow.position, velocity: { ...arrow.velocity }, remaining: arrow.remaining }
        : null;
      let hit = advanceArrowFlight(arrow, elapsed, targetsFor(attacker, arrow.friendly), solidAt);
      if (previous && crossesArena(previous.position, arrow.position)) {
        arrow.friendly = false;
        if (hit?.kind === 'target' && typeof hit.id === 'object') {
          Object.assign(arrow, previous);
          hit = advanceArrowFlight(arrow, elapsed, mobTargets, solidAt);
        }
      }
      if (!hit) continue;
      projectiles.delete(id);
      broadcast({ type: 'bow_impact', id, position: arrow.position, hit: hit.kind !== 'range' });
      if (hit.kind !== 'target' || !sameOwner) continue;
      const stats = BOW_TIERS[arrow.bowTier];
      const damage = directAttackDamage(stats.damage, arrow.attackBoosted);
      if (room.questRuntime?.game.hit(arrow.ownerKey, hit.id, damage)) continue;
      if (typeof hit.id === 'object') {
        const victim = hit.id;
        const applied = damagePlayer(attacker, victim, damage, arrow.arenaRound, 'direct', 'arrow', arrow.velocity);
        if (applied && stats.fireDuration && !victim.isDead) {
          burns.set(victim, {
            attacker, ownerKey: arrow.ownerKey, victimKey: activeOwner(victim),
            next: burns.get(victim)?.next ?? time + 1000,
            damage: stats.fireDamage, remaining: stats.fireDuration,
            generation: attacker.teamDamageGeneration, arenaRound: arrow.arenaRound,
            victimArena: victim.arenaGeneration, attackerArena: attacker.arenaGeneration
          });
          sendJson(victim.socket, { type: 'combat_notice', burning: true });
        }
      } else {
        const host = room.players.get(room.hostId);
        if (host?.joined) sendJson(host.socket, {
          type: 'mob_damage', mobId: hit.id, damage, knockback: 0, attackBoosted: arrow.attackBoosted,
          weapon: 'bow', bowTier: arrow.bowTier,
          attackerId: attacker.id, attackerName: attacker.displayName ?? attacker.name, attackerProfileKey: arrow.ownerKey
        });
      }
    }
  }

  function handle(player, msg) {
    if (!player.combatSupported || !activeOwner(player)) return;
    switch (msg.type) {
      case 'combat_toggle':
      case 'combat_toggle_sync':
        if (msg.type === 'combat_toggle') {
          if (typeof msg.enabled !== 'boolean') return;
          if (!arena?.inArena(player)) setEnabled(player, msg.enabled);
        }
        sendJson(player.socket, {
          type: 'combat_toggle', requestId: typeof msg.requestId === 'string' ? msg.requestId.slice(0, 64) : undefined,
          enabled: player.teamDamage, arenaInside: Boolean(arena?.inArena(player))
        });
        publishPlayer(player);
        break;
      case 'combat_melee': melee(player, msg.arenaRound); break;
      case 'combat_respawn': respawn(player); break;
      case 'bow_start':
        if (eligible(player) && player.slot === BOW_SLOT && player.bowStartedAt == null) player.bowStartedAt = now();
        break;
      case 'bow_end': clearDraw(player); break;
      case 'bow_craft': inventoryAction(player, msg, 'craft'); break;
      case 'combat_throw': inventoryAction(player, msg, 'throw'); break;
      case 'bow_fire': inventoryAction(player, msg, 'fire'); break;
    }
  }

  function clearRound(player) {
    clearDraw(player);
    burns.delete(player);poisons.delete(player);
    for(const [id,shot] of projectiles) if (shot.player===player) projectiles.delete(id);
  }
  return { handle, tick, loadPlayer, clearDraw, clearRound, updateMobs, healPlayer, rewindPlayer,
    workshopDamage, upgradeHealth, teamDamageEnabled };
}
