import { updateFeedback } from './combatFeedback.js';
const NEARBY_MOB_RANGE_SQ = 50 ** 2;
const MOB_COUNT_INTERVAL_MS = 250;

const WEATHER_LABELS = {
  clear: '晴天',
  snow: '飘雪',
  rain: '小雨',
  storm: '雷暴'
};

const EXPOSURE_LABELS = {
  exposed: ' · 露天',
  sheltered: ' · 有遮蔽'
};

/**
 * 生存与战斗 HUD 控制器
 * 负责更新屏幕顶部昼夜状态、底部血条与击杀积分、准星命中反馈、横幅提示与死亡复活面板。
 */
export class SurvivalHUD {
  #bannerTimeout = null;
  #showingDusk = false;
  #deferredBanner = null;
  #damageTimeout = null;
  #damageArcTimeout = null;
  #hitTimeout = null;
  #toastTimeout = null;
  #heldLabelTimeout = null;
  #pickupState = null;
  #pickupTimer = null;
  #queuedMaterialHints = [];
  #queuedDiscoveries = [];
  #queuedAssistPoints = 0;
  #activePlayToast = null;
  #lastPhaseText = '';
  #lastTimerText = '';
  #lastMobText = '';
  #nextMobCountAt = 0;
  #lastHpWidth = '';
  #lastHpColor = '';
  #lastHpText = '';
  #lastKillsText = '';
  #lastPointsText = '';
  #lastBossKey = '';
  #lastCompassKey = '';

  constructor() {
    this.crosshair = document.getElementById('crosshair');
    this.damageFlash = document.getElementById('damage-flash');
    this.damageArc = document.getElementById('damage-arc');
    this.heldItemLabel = document.getElementById('held-item-label');
    this.compassBar = document.getElementById('compass-bar');
    this.compassTrack = document.getElementById('compass-track');
    this.bossBar = document.getElementById('boss-hp-bar');
    this.bossName = document.getElementById('boss-hp-name');
    this.bossFill = document.getElementById('boss-hp-fill');
    this.bossText = document.getElementById('boss-hp-text');

    this.survivalTop = document.getElementById('survival-top');
    this.phaseBadge = document.getElementById('phase-badge');
    this.phaseTimer = document.getElementById('phase-timer');
    this.nearbyMobs = document.getElementById('nearby-mobs');
    this.mobCounter = document.getElementById('mob-counter');
    this.castleKeyBadge = document.getElementById('castle-key-badge');
    this.weatherBadge = document.getElementById('weather-badge');
    this.lightningWarning = document.getElementById('lightning-warning');
    this.lightningCountdown = document.getElementById('lightning-countdown');
    this.lightningAnnouncement = document.getElementById('lightning-announcement');

    this.eventBanner = document.getElementById('event-banner');
    this.eventBannerTitle = document.getElementById('event-banner-title');
    this.eventBannerSub = document.getElementById('event-banner-sub');
    this.toastEl = document.getElementById('hud-toast');
    this.objective = document.getElementById('play-objective');
    this.objectiveText = document.getElementById('play-objective-text');
    this.skipGuide = document.getElementById('btn-skip-first-night');
    this.pauseSkipGuide = document.getElementById('btn-pause-skip-first-night');
    this.aimHint = document.getElementById('fist-status-hint');

    this.hpBarFill = document.getElementById('hp-bar-fill');
    this.hpText = document.getElementById('hp-text');
    this.scoreKills = document.getElementById('score-kills');
    this.scorePoints = document.getElementById('score-points');

    this.deathOverlay = document.getElementById('death-overlay');
    this.deathSummary = document.getElementById('death-summary');
    this.respawnBtn = document.getElementById('respawn-btn');
  }

  renderPlayHints({ guide, castle, aimHint, playing }) {
    const objective = playing ? castle?.text ?? guide?.text : null;
    if (this.objective) this.objective.hidden = !objective;
    if (objective && this.objectiveText && this.objectiveText.textContent !== objective) {
      this.objectiveText.textContent = objective;
    }
    if (this.skipGuide) this.skipGuide.hidden = !playing || !guide || Boolean(castle);
    if (this.pauseSkipGuide) this.pauseSkipGuide.hidden = !guide;
    if (this.aimHint) {
      this.aimHint.hidden = !playing || !aimHint;
      if (aimHint && this.aimHint.textContent !== aimHint) this.aimHint.textContent = aimHint;
    }
  }

  queueMaterialHint(text) {
    if (text !== this.#activePlayToast?.text && !this.#queuedMaterialHints.includes(text)) {
      this.#queuedMaterialHints.push(text);
    }
    this.#advancePlayToast();
  }

  queueDiscovery(text) {
    if (!this.toastEl || !text || this.#activePlayToast?.discovery === text ||
        this.#queuedDiscoveries.includes(text)) return;
    // Limit to four receipts including the one that may be interrupted by a warning.
    const limit = this.#activePlayToast?.discovery ? 3 : 4;
    if (this.#queuedDiscoveries.length >= limit) this.#queuedDiscoveries.shift();
    this.#queuedDiscoveries.push(text);
    this.#advancePlayToast();
  }

  clearDiscoveries() {
    this.#queuedDiscoveries.length = 0;
    if (this.#activePlayToast?.discovery) {
      clearTimeout(this.#toastTimeout);
      this.#finishToast();
    }
  }

  queueAssistAward(points) {
    this.#queuedAssistPoints += points;
    this.#advancePlayToast();
  }

  #advancePlayToast() {
    if (this.#toastTimeout || !this.toastEl) return;
    const text = this.#queuedMaterialHints.shift();
    if (text) {
      this.#activePlayToast = { text };
      this.#displayToast(text, 4000);
    } else if (this.#queuedAssistPoints > 0) {
      const points = this.#queuedAssistPoints;
      this.#queuedAssistPoints = 0;
      this.#activePlayToast = { points };
      this.#displayToast(`助攻 +${points} 积分`, 1800);
    } else if (this.#queuedDiscoveries.length) {
      const discovery = this.#queuedDiscoveries.shift();
      this.#activePlayToast = { discovery };
      this.#displayToast(discovery, 3000);
    }
  }

  updateWeather({ phase, exposure, warningSeconds }) {
    if (this.weatherBadge) {
      const weatherText = WEATHER_LABELS[phase] + (phase === 'clear' ? '' : EXPOSURE_LABELS[exposure] ?? '');
      if (this.weatherBadge.textContent !== weatherText) this.weatherBadge.textContent = weatherText;
      if (this.weatherBadge.dataset.phase !== phase) this.weatherBadge.dataset.phase = phase;
    }

    if (!this.lightningWarning) return;
    const hasWarning = warningSeconds !== null;
    if (hasWarning) {
      const countdownText = `落雷 ${warningSeconds} 秒`;
      if (this.lightningCountdown.textContent !== countdownText) {
        this.lightningCountdown.textContent = countdownText;
      }
    }

    if (this.lightningWarning.hidden === hasWarning) {
      this.lightningWarning.hidden = !hasWarning;
      this.lightningAnnouncement.textContent = hasWarning
        ? `附近即将落雷，剩余 ${warningSeconds} 秒。请离开标记区或找掩体。`
        : '';
    }
  }

  /**
   * 同步玩家血量、昼夜阶段和怪物统计到 HUD
   */
  update(player, dayNight, mobManager) {
    const info = dayNight.getPhaseInfo();
    const icon = info.isNight ? '🌙' : info.isDusk ? '🌅' : '☀️';

    if (this.phaseBadge) {
      const nextPhase = `${icon} 第 ${info.dayCount} 天 · ${info.phaseName}`;
      if (nextPhase !== this.#lastPhaseText) {
        this.#lastPhaseText = nextPhase;
        this.phaseBadge.textContent = nextPhase;
      }
      this.survivalTop?.classList.toggle('night', info.isNight);
      this.survivalTop?.classList.toggle('dusk', info.isDusk && !info.isNight);
    }

    if (this.phaseTimer) {
      const mins = Math.floor(info.secondsRemaining / 60);
      const secs = String(info.secondsRemaining % 60).padStart(2, '0');
      const nextTimer = `${mins}:${secs}`;
      if (nextTimer !== this.#lastTimerText) {
        this.#lastTimerText = nextTimer;
        this.phaseTimer.textContent = nextTimer;
      }
    }

    this.#updateNearbyMobs(player, mobManager);

    if (this.castleKeyBadge) {
      const keys = player.inventory?.castleKey ?? 0;
      this.castleKeyBadge.hidden = keys <= 0;
      if (keys > 0) {
        const label = `🗝️ 城堡钥匙 ×${keys}`;
        if (this.castleKeyBadge.textContent !== label) this.castleKeyBadge.textContent = label;
      }
    }

    if (this.hpBarFill && this.hpText) {
      const ratio = Math.max(0, Math.min(1, player.health / player.maxHealth));
      const nextWidth = `${Math.round(ratio * 100)}%`;
      const nextColor = ratio > 0.5 ? '#6decbe' : ratio > 0.25 ? '#f59e0b' : '#fb7185';
      const nextText = `${Math.ceil(player.health)} / ${player.maxHealth}`;
      if (nextWidth !== this.#lastHpWidth) {
        this.#lastHpWidth = nextWidth;
        this.hpBarFill.style.width = nextWidth;
      }
      if (nextColor !== this.#lastHpColor) {
        this.#lastHpColor = nextColor;
        this.hpBarFill.style.backgroundColor = nextColor;
      }
      if (nextText !== this.#lastHpText) {
        this.#lastHpText = nextText;
        this.hpText.textContent = nextText;
      }
    }

    if (this.scoreKills) {
      const nextKills = `击杀: ${mobManager.kills}`;
      if (nextKills !== this.#lastKillsText) {
        this.#lastKillsText = nextKills;
        this.scoreKills.textContent = nextKills;
      }
    }
    if (this.scorePoints) {
      const nextPoints = `队伍积分: ${mobManager.score}`;
      if (nextPoints !== this.#lastPointsText) {
        this.#lastPointsText = nextPoints;
        this.scorePoints.textContent = nextPoints;
      }
    }

    this.#updateBossBar(player, mobManager);
  }

  #updateNearbyMobs(player, mobManager) {
    if (!this.nearbyMobs || !this.mobCounter) return;
    const now = performance.now();
    if (now < this.#nextMobCountAt) return;
    this.#nextMobCountAt = now + MOB_COUNT_INTERVAL_MS;

    let count = 0;
    for (const mob of mobManager.mobs) {
      if (mob.state !== 'dead' && mob.hp > 0 &&
          mob.position.distanceToSquared(player.position) <= NEARBY_MOB_RANGE_SQ) count++;
    }

    this.nearbyMobs.hidden = count === 0;
    const text = count > 0 ? `附近怪物: ${count}` : '';
    if (text !== this.#lastMobText) {
      this.#lastMobText = text;
      this.mobCounter.textContent = text;
    }
    this.mobCounter.classList.toggle('danger', count > 0);
  }

  #updateBossBar(player, mobManager) {
    if (!this.bossBar) return;
    let nearestBoss = null;
    let bestDistSq = 28 * 28;
    for (const mob of mobManager.mobs ?? []) {
      if (mob.state === 'dead' || !mob.config?.visual?.hasCrown) continue;
      const dSq = mob.position.distanceToSquared(player.position);
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        nearestBoss = mob;
      }
    }
    if (!nearestBoss) {
      if (!this.bossBar.hidden) this.bossBar.hidden = true;
      this.#lastBossKey = '';
      return;
    }
    const maxHp = Math.max(1, nearestBoss.config.maxHealth ?? 1);
    const hp = Math.max(0, Math.ceil(nearestBoss.hp));
    const key = `${nearestBoss.config.name}:${hp}/${maxHp}`;
    if (this.bossBar.hidden) this.bossBar.hidden = false;
    if (key === this.#lastBossKey) return;
    this.#lastBossKey = key;
    if (this.bossName) this.bossName.textContent = `👑 ${nearestBoss.config.name}`;
    if (this.bossFill) this.bossFill.style.width = `${Math.round((hp / maxHp) * 100)}%`;
    if (this.bossText) this.bossText.textContent = `${hp} / ${maxHp}`;
  }

  updateCompass(markers, visible = true) {
    if (!this.compassBar || !this.compassTrack) return;
    this.compassBar.hidden = !visible;
    if (!visible) return;
    const key = markers.map((m) => `${m.id}:${m.offset.toFixed(2)}:${m.distance ?? ''}:${m.visible ? 1 : 0}`).join('|');
    if (key === this.#lastCompassKey) return;
    this.#lastCompassKey = key;
    const fragment = document.createDocumentFragment();
    for (const m of markers) {
      if (!m.visible) continue;
      const span = document.createElement('span');
      span.className = `compass-marker compass-${m.kind}`;
      if (m.clamped) span.classList.add('clamped');
      span.style.left = `${(50 + m.offset * 40).toFixed(1)}%`;
      span.textContent = m.distance !== null ? `${m.label}${m.distance}m` : m.label;
      fragment.appendChild(span);
    }
    this.compassTrack.replaceChildren(fragment);
  }

  showHeldItemLabel(text, duration = 1600) {
    if (!this.heldItemLabel) return;
    clearTimeout(this.#heldLabelTimeout);
    this.heldItemLabel.textContent = text;
    this.heldItemLabel.classList.add('visible');
    this.#heldLabelTimeout = setTimeout(() => {
      this.heldItemLabel.classList.remove('visible');
    }, duration);
  }

  showPickupToast(itemName, delta, total) {
    if (!this.toastEl) return;
    if (this.#activePlayToast) return;
    if (this.#pickupState && this.#pickupState.itemName === itemName) {
      this.#pickupState.count += delta;
    } else {
      this.#pickupState = { itemName, count: delta };
    }
    const { count } = this.#pickupState;
    clearTimeout(this.#pickupTimer);
    this.#displayToast(`+${count} ${itemName} (当前: ${total})`, 1400);
    this.#pickupTimer = setTimeout(() => {
      this.#pickupState = null;
    }, 1500);
  }

  /**
   * 在屏幕上方显示事件通知横幅（例如入夜警告、迎战提示、黎明存活奖励）
   */
  showDuskWarning(title, subtitle) {
    if (!this.eventBanner) return;
    this.#showingDusk = true;
    this.#displayBanner(title, subtitle, 'warn', 4000);
  }

  showBanner(title, subtitle = '', tone = 'info', duration = 3500) {
    if (!this.eventBanner) return;
    if (this.#showingDusk) {
      this.#deferredBanner = [title, subtitle, tone, duration];
      return;
    }
    this.#displayBanner(title, subtitle, tone, duration);
  }

  #displayBanner(title, subtitle, tone, duration) {
    clearTimeout(this.#bannerTimeout);
    this.eventBannerTitle.textContent = title;
    this.eventBannerSub.textContent = subtitle;
    this.eventBanner.className = `visible tone-${tone}`;

    this.#bannerTimeout = setTimeout(() => {
      this.eventBanner.className = '';
      this.#showingDusk = false;
      const pending = this.#deferredBanner;
      this.#deferredBanner = null;
      if (pending) this.#displayBanner(...pending);
    }, duration);
  }

  /**
   * 在底部工具栏上方显示轻量浮动提示（拾取、视角切换、材料不足等）
   * @param {string} message
   * @param {number} duration
   */
  showToast(message, duration = 1800) {
    if (!this.toastEl) return;
    if (this.#activePlayToast?.text) this.#queuedMaterialHints.unshift(this.#activePlayToast.text);
    if (this.#activePlayToast?.points) this.#queuedAssistPoints += this.#activePlayToast.points;
    if (this.#activePlayToast?.discovery) this.#queuedDiscoveries.unshift(this.#activePlayToast.discovery);
    this.#activePlayToast = null;
    this.#displayToast(message, duration);
  }

  #displayToast(message, duration) {
    clearTimeout(this.#toastTimeout);
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    this.#toastTimeout = setTimeout(() => this.#finishToast(), duration);
  }

  #finishToast() {
    this.toastEl.classList.remove('visible');
    this.#toastTimeout = null;
    this.#activePlayToast = null;
    this.#advancePlayToast();
  }

  flashDamage(angleRad = null) {
    if (this.damageFlash) {
      clearTimeout(this.#damageTimeout);
      this.damageFlash.classList.add('active');
      this.#damageTimeout = setTimeout(() => {
        this.damageFlash.classList.remove('active');
      }, 220);
    }
    if (this.damageArc && Number.isFinite(angleRad)) {
      clearTimeout(this.#damageArcTimeout);
      this.damageArc.style.transform = `translate(-50%, -50%) rotate(${Math.round((-angleRad * 180) / Math.PI)}deg)`;
      this.damageArc.classList.add('active');
      this.#damageArcTimeout = setTimeout(() => {
        this.damageArc.classList.remove('active');
      }, 360);
    }
  }

  flashHitMarker() {
    if (!this.crosshair) return;
    clearTimeout(this.#hitTimeout);
    this.crosshair.classList.add('hit');
    this.#hitTimeout = setTimeout(() => {
      this.crosshair.classList.remove('hit');
    }, 150);
  }

  showShield(target = false) {
    const badge = document.getElementById('shield-feedback');
    if (!badge) return;
    const label = target ? '对方无敌' : '无敌';
    const text = badge.querySelector('span');
    // Multiple impacts from a volley should produce a single flash.
    if (!badge.hidden && text.textContent === label && performance.now() - this.shieldStart < 300) return;
    this.shieldStart = performance.now();
    text.textContent = label;
    badge.hidden = false;
    clearTimeout(this.shieldTimer);
    this.shieldTimer = setTimeout(() => { badge.hidden = true; }, 850);
  }

  clearHits() {
    clearTimeout(this.shieldTimer);
    const badge = document.getElementById('shield-feedback');
    if (badge) badge.hidden = true;
    clearTimeout(this.hitTimer);
    this.hits = null;
    const root = document.getElementById('hit-feedback');
    if (root) root.hidden = true;
    const fatal = document.getElementById('fatal-hit');
    if (fatal) fatal.textContent = '';
  }

  showHit(hit, dead = false) {
    const now = performance.now();
    const root = document.getElementById('hit-feedback');
    if (!root) return;
    if (dead) this.clearHits();
    const model = updateFeedback(this.hits, hit, now);
    const fatal = document.getElementById('fatal-hit');
    clearTimeout(this.hitTimer);
    if (dead) {
      if (fatal) fatal.textContent = model.rows[0]?.text ?? '';
      this.hitTimer = setTimeout(() => this.clearHits(), 1500);
      return;
    }
    this.hits = model;
    const list = root.querySelector('.hit-lines');
    list.replaceChildren(...model.rows.map(({ text, kind }) => {
      const line = document.createElement('span');
      line.textContent = text;
      line.dataset.kind = kind;
      return line;
    }));
    root.dataset.direction = model.direction ?? '';
    root.hidden = !model.rows.length;
    if (!root.hidden) {
      const deadline = Math.min(model.directionUntil || Infinity, ...model.rows.map(r => r.expiresAt));
      this.hitTimer = setTimeout(() => this.showHit(null), Math.ceil(deadline - now));
    }
  }

  showDeathScreen(stats, onRespawn) {
    if (!this.deathOverlay) return;
    const cause = document.createElement('strong');
    cause.textContent = stats.killerName;
    this.deathSummary.replaceChildren(
      '阵亡原因：',
      cause,
      document.createElement('br'),
      `存活天数：第 ${stats.dayCount} 天  |  击杀怪物：${stats.kills} 只  |  战斗积分：${stats.score}`
    );

    this.deathOverlay.style.display = 'flex';
    if (this.respawnBtn) {
      this.respawnBtn.onclick = () => {
        onRespawn?.();
      };
    }
  }

  hideDeathScreen() {
    this.clearHits();
    if (this.deathOverlay) {
      this.deathOverlay.style.display = 'none';
    }
  }
}
