const WEATHER_LABELS = {
  clear: '晴天',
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
  #hitTimeout = null;
  #toastTimeout = null;
  #queuedMaterialHints = [];
  #queuedAssistPoints = 0;
  #activePlayToast = null;

  constructor() {
    this.crosshair = document.getElementById('crosshair');
    this.damageFlash = document.getElementById('damage-flash');

    this.survivalTop = document.getElementById('survival-top');
    this.phaseBadge = document.getElementById('phase-badge');
    this.phaseTimer = document.getElementById('phase-timer');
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
    this.fistHint = document.getElementById('fist-status-hint');

    this.hpBarFill = document.getElementById('hp-bar-fill');
    this.hpText = document.getElementById('hp-text');
    this.scoreKills = document.getElementById('score-kills');
    this.scorePoints = document.getElementById('score-points');

    this.deathOverlay = document.getElementById('death-overlay');
    this.deathSummary = document.getElementById('death-summary');
    this.respawnBtn = document.getElementById('respawn-btn');
  }

  renderPlayHints({ guide, castle, fist, playing }) {
    const objective = playing ? castle?.text ?? guide?.text : null;
    if (this.objective) this.objective.hidden = !objective;
    if (objective && this.objectiveText && this.objectiveText.textContent !== objective) {
      this.objectiveText.textContent = objective;
    }
    if (this.skipGuide) this.skipGuide.hidden = !playing || !guide || Boolean(castle);
    if (this.pauseSkipGuide) this.pauseSkipGuide.hidden = !guide;
    if (this.fistHint) {
      this.fistHint.hidden = !playing || !fist;
      if (fist && this.fistHint.textContent !== fist) this.fistHint.textContent = fist;
    }
  }

  queueMaterialHint(text) {
    if (text !== this.#activePlayToast?.text && !this.#queuedMaterialHints.includes(text)) {
      this.#queuedMaterialHints.push(text);
    }
    this.#advancePlayToast();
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
      this.phaseBadge.textContent = `${icon} 第 ${info.dayCount} 天 · ${info.phaseName}`;
      this.survivalTop?.classList.toggle('night', info.isNight);
      this.survivalTop?.classList.toggle('dusk', info.isDusk && !info.isNight);
    }

    if (this.phaseTimer) {
      const mins = Math.floor(info.secondsRemaining / 60);
      const secs = String(info.secondsRemaining % 60).padStart(2, '0');
      this.phaseTimer.textContent = `${mins}:${secs}`;
    }

    if (this.mobCounter) {
      const aliveCount = mobManager.mobs.filter((m) => m.state !== 'dead').length;
      this.mobCounter.textContent = `怪物: ${aliveCount}`;
      this.mobCounter.classList.toggle('danger', aliveCount > 0);
    }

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
      this.hpBarFill.style.width = `${Math.round(ratio * 100)}%`;
      this.hpBarFill.style.backgroundColor =
        ratio > 0.5 ? '#22c55e' : ratio > 0.25 ? '#eab308' : '#ef4444';
      this.hpText.textContent = `${Math.ceil(player.health)} / ${player.maxHealth}`;
    }

    if (this.scoreKills) {
      this.scoreKills.textContent = `击杀: ${mobManager.kills}`;
    }
    if (this.scorePoints) {
      this.scorePoints.textContent = `队伍积分: ${mobManager.score}`;
    }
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
    this.#activePlayToast = null;
    this.#displayToast(message, duration);
  }

  #displayToast(message, duration) {
    clearTimeout(this.#toastTimeout);
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    this.#toastTimeout = setTimeout(() => {
      this.toastEl.classList.remove('visible');
      this.#toastTimeout = null;
      this.#activePlayToast = null;
      this.#advancePlayToast();
    }, duration);
  }

  flashDamage() {
    if (!this.damageFlash) return;
    clearTimeout(this.#damageTimeout);
    this.damageFlash.classList.add('active');
    this.#damageTimeout = setTimeout(() => {
      this.damageFlash.classList.remove('active');
    }, 220);
  }

  flashHitMarker() {
    if (!this.crosshair) return;
    clearTimeout(this.#hitTimeout);
    this.crosshair.classList.add('hit');
    this.#hitTimeout = setTimeout(() => {
      this.crosshair.classList.remove('hit');
    }, 150);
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
    if (this.deathOverlay) {
      this.deathOverlay.style.display = 'none';
    }
  }
}
