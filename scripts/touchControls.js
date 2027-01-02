import { getSkin } from './characterModels.js';
import { BOW_SLOT } from './rangedCombatRules.js';
/**
 * 检测当前设备是否需要启用触屏控制（包含 iPadOS Safari 伪装成 Mac UA 的情况）
 * 桌面端可通过 URL 参数 ?touch=1 预览触屏界面
 * @returns {boolean}
 */
export function isTouchDevice() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('touch') === '1') return true;
  } catch {
    // 忽略异常
  }
  return (
    (navigator.maxTouchPoints ?? 0) > 0 ||
    'ontouchstart' in window ||
    Boolean(window.matchMedia?.('(pointer: coarse)').matches)
  );
}

/**
 * 平板 / iPad 多点触控控制器
 * - 左下角虚拟摇杆控制前后左右移动与自动冲刺
 * - 右半屏单指滑动转动第一人称视角
 * - 右下角大按钮控制跳跃、挥剑/挖矿、放方块
 * - 顶部快捷胶囊按钮替代键盘 N / G / B / Esc 功能
 */
export class TouchControls {
  enabled = false;
  onTeleportTeammate = null;
  onSpawnAnimals = null;
  onSpawnMob = null;
  onOpenBackpack = null;
  onGreetFeiyu = null;
  onSummonFeiyu = null;
  onOpenFeiyuShop = null;
  onOpenFeiyuAi = null;

  #joystickTouchId = null;
  #lookTouchId = null;
  #lastLookX = 0;
  #lastLookY = 0;

  #holdingJump = false;
  #holdingAction = false;
  #holdingPlace = false;
  #actionRepeatTimer = 0;
  #placeRepeatTimer = 0;
  #lastButtonTouchTime = 0;

  #maxRadius = 46;

  /**
   * @param {import('./player').Player} player
   * @param {import('./dayNightCycle').DayNightCycle} dayNight
   * @param {import('./hud').SurvivalHUD} hud
   */
  constructor(player, dayNight, hud) {
    this.player = player;
    this.dayNight = dayNight;
    this.hud = hud;

    this.joystickZone = document.getElementById('touch-joystick-zone');
    this.joystickBase = document.getElementById('touch-joystick-base');
    this.joystickKnob = document.getElementById('touch-joystick-knob');

    this.btnJump = document.getElementById('btn-touch-jump');
    this.btnCrouch = document.getElementById('btn-touch-crouch');
    this.btnAction = document.getElementById('btn-touch-action');
    this.btnPlace = document.getElementById('btn-touch-place');

    this.btnNight = document.getElementById('btn-touch-night');
    this.btnDay = document.getElementById('btn-touch-day');
    this.btnSpawn = document.getElementById('btn-touch-spawn');
    this.btnAnimals = document.getElementById('btn-touch-animals');
    this.btnPause = document.getElementById('btn-touch-pause');
    this.btnTeleport = document.getElementById('btn-touch-tp');
    this.btnCam = document.getElementById('btn-touch-cam');

    this.setEnabled(isTouchDevice());
    this.#bindEvents();
    window.addEventListener('resize', () => { if (this.enabled) this.cancelInput(); });
    window.addEventListener('blur', () => { if (this.enabled) this.cancelInput(); });
  }

  cancelInput() {
    this.#resetJoystick();
    this.#lookTouchId = null;
    this.#holdingJump = this.#holdingAction = this.#holdingPlace = false;
    this.player.holdingJump = false;
    this.player.setCrouching(false);
    this.player.throwController?.cancel();
    this.player.bowCombat?.release();
  }

  setEnabled(enabled) {
    const wasEnabled = this.enabled;
    this.enabled = Boolean(enabled);
    document.body.classList.toggle('touch-mode', this.enabled);
    this.player.isTouchMode = this.enabled;
    if (!this.enabled) {
      this.#resetJoystick();
      this.#holdingJump = false;
      this.#holdingAction = false;
      this.#holdingPlace = false;
      this.player.holdingJump = false;
      this.#lookTouchId = null;
      if (wasEnabled) this.player.setCrouching(false);
    }
    this.#updateCrouchButton();
  }

  #recordTouch() {
    this.#lastButtonTouchTime = performance.now();
    this.player.markTouchInteraction();
  }

  #bindHoldButton(el, onDown, onUp) {
    if (!el) return;

    el.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.#recordTouch();
        onDown(e.changedTouches?.[0]);
      },
      { passive: false }
    );
    const handleActionEnd = touches => {
      for (const touch of touches) if (touch.identifier === this.#lookTouchId) this.#lookTouchId = null;
    };
    const endTouch = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (el === this.btnAction && e.changedTouches) handleActionEnd(e.changedTouches);
      onUp(e.type === 'touchcancel');
    };
    el.addEventListener('touchend', endTouch, { passive: false });
    el.addEventListener('touchcancel', endTouch, { passive: false });

    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      if (performance.now() - this.#lastButtonTouchTime < 450) return;
      onDown();
    });
    el.addEventListener('mouseup', () => onUp());
    el.addEventListener('mouseleave', () => onUp(true));
  }

  #bindTapButton(el, onTap) {
    if (!el) return;

    el.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.#recordTouch();
        onTap();
      },
      { passive: false }
    );
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (performance.now() - this.#lastButtonTouchTime < 450) return;
      onTap();
    });
  }

  #bindEvents() {
    // 兼容外接键盘的 iPad：第一次触摸屏幕时自动切换为触屏模式
    const onFirstTouch = () => {
      if (!this.enabled) {
        this.setEnabled(true);
      }
      window.removeEventListener('touchstart', onFirstTouch);
    };
    window.addEventListener('touchstart', onFirstTouch, { passive: true });

    // 左下角虚拟摇杆
    if (this.joystickZone) {
      this.joystickZone.addEventListener(
        'touchstart',
        (e) => {
          if (!this.enabled || !this.player.isActive || this.player.interactionModalOpen || this.#joystickTouchId !== null) return;
          e.preventDefault();
          e.stopPropagation();
          this.#recordTouch();
          const touch = e.changedTouches[0];
          this.#joystickTouchId = touch.identifier;
          this.#updateJoystick(touch.clientX, touch.clientY);
        },
        { passive: false }
      );
    }

    window.addEventListener(
      'touchmove',
      (e) => {
        if (!this.enabled || this.player.interactionModalOpen) return;
        for (const touch of e.changedTouches) {
          if (touch.identifier === this.#joystickTouchId) {
            e.preventDefault();
            this.#updateJoystick(touch.clientX, touch.clientY);
          } else if (touch.identifier === this.#lookTouchId && this.player.isActive) {
            e.preventDefault();
            const dx = touch.clientX - this.#lastLookX;
            const dy = touch.clientY - this.#lastLookY;
            this.#lastLookX = touch.clientX;
            this.#lastLookY = touch.clientY;
            this.player.rotateCamera(-dx * 0.0048, -dy * 0.0048);
          }
        }
      },
      { passive: false }
    );

    const handleTouchEnd = (e) => {
      for (const touch of e.changedTouches) {
        if (touch.identifier === this.#joystickTouchId) {
          this.#resetJoystick();
        }
        if (touch.identifier === this.#lookTouchId) {
          this.#lookTouchId = null;
        }
      }
    };
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    // 空白区域单指滑动转动第一人称视角（non-passive 防止 iOS Safari 触发边缘侧滑返回或下拉刷新）
    document.addEventListener(
      'touchstart',
      (e) => {
        if (!this.enabled || !this.player.isActive || this.player.interactionModalOpen || this.#lookTouchId !== null) return;
        for (const touch of e.changedTouches) {
          if (touch.target?.closest?.('#touch-controls, #toolbar, #overlay, #death-overlay, #forge-modal, .lil-gui, #survival-header button, #survival-bottom button, dialog, .teammate-waypointer, #center-prompts button')) {
            continue;
          }
          e.preventDefault();
          this.#lookTouchId = touch.identifier;
          this.#lastLookX = touch.clientX;
          this.#lastLookY = touch.clientY;
          break;
        }
      },
      { passive: false }
    );

    // 跳跃 / 主动作 / 放方块与交互按钮
    this.#bindHoldButton(
      this.btnJump,
      () => {
        this.#holdingJump = true;
        this.player.holdingJump = true;
        this.player.jump();
      },
      () => {
        this.#holdingJump = false;
        this.player.holdingJump = false;
      }
    );

    this.#bindHoldButton(
      this.btnAction,
      (touch) => {
        if (touch && this.player.heldPotion && this.#lookTouchId === null) {
          this.#lookTouchId = touch.identifier;
          this.#lastLookX = touch.clientX;
          this.#lastLookY = touch.clientY;
        }
        this.#holdingAction = !this.player.heldPotion;
        this.#actionRepeatTimer = 0.28;
        if (this.player.primaryAction() === true) this.#holdingAction = false;
      },
      (cancelled) => {
        this.#holdingAction = false;
        if (cancelled) this.player.throwController?.cancel();
        else this.player.throwController?.release();
        this.player.bowCombat?.release();
      }
    );

    this.#bindHoldButton(
      this.btnPlace,
      () => {
        this.#holdingPlace = true;
        this.#placeRepeatTimer = 0.26;
        if (this.player.secondaryAction() === true) this.#holdingPlace = false;
      },
      () => {
        this.#holdingPlace = false;
      }
    );

    // 顶部便捷按钮：入夜 / 白天 / 刷怪 / 菜单
    this.#bindTapButton(this.btnCrouch, () => {
      if (this.enabled && this.player.isActive && !this.player.isDead &&
          !this.player.bedRest && !this.player.interactionModalOpen) {
        this.player.setCrouching(!this.player.isCrouching);
        this.#updateCrouchButton();
      }
    });

    this.#bindTapButton(this.btnNight, () => {
      this.dayNight.skipToNight(this.player.position);
    });

    this.#bindTapButton(this.btnDay, () => {
      if (this.dayNight.skipToDay(this.player.position) === false) return;
      this.hud.showBanner('☀️ 已切换至白天', '阳光会让露天怪物持续着火掉血', 'info', 2200);
    });

    this.#bindTapButton(this.btnSpawn, () => {
      this.onSpawnMob?.();
    });

    this.#bindTapButton(this.btnPause, () => {
      this.player.pauseGame();
    });

    this.#bindTapButton(this.btnAnimals, () => {
      this.onSpawnAnimals?.();
    });

    this.#bindTapButton(this.btnTeleport, () => {
      this.onTeleportTeammate?.();
    });

    // A swipe through the scrollable drawer must not teleport the player.
    const returnSpawn = document.getElementById('btn-touch-return-spawn');
    returnSpawn.addEventListener('click', () => this.player.onReturnToSpawn?.());

    this.#bindTapButton(this.btnCam, () => {
      this.player.toggleViewMode();
    });

    this.#bindTapButton(document.getElementById('btn-feiyu-greet'), () => {
      this.onGreetFeiyu?.();
    });
    this.#bindTapButton(document.getElementById('btn-feiyu-shop'), () => {
      this.onOpenFeiyuShop?.();
    });
    this.#bindTapButton(document.getElementById('btn-touch-feiyu'), () => {
      this.onSummonFeiyu?.();
    });
    this.#bindTapButton(document.getElementById('btn-touch-feiyu-ai'), () => {
      this.onOpenFeiyuAi?.();
    });
    this.#bindTapButton(document.getElementById('btn-feiyu-chat'), () => {
      this.onOpenFeiyuAi?.();
    });
    this.#bindTapButton(document.getElementById('btn-touch-backpack'), () => {
      this.onOpenBackpack?.();
    });
    const btnMore = document.getElementById('btn-touch-more');
    const drawer = this.drawer = document.getElementById('touch-more-drawer');
    this.detail = document.getElementById('touch-detail');
    this.detailNodes = ['mp-status','phase-badge','phase-timer','weather-badge','nearby-mobs',
      'score-wrap','resource-wrap','info-player-position','feiyu-status','castle-key-badge']
      .map(id => document.getElementById(id)).filter(Boolean);
    const toggle = open => {
      drawer.hidden = !open;
      btnMore.setAttribute('aria-expanded', String(open));
      if (open) {
        this.cancelInput();
        this.updateDetails();
      } else btnMore.focus({preventScroll:true});
    };
    this.#bindTapButton(btnMore, () => toggle(drawer.hidden));
    for (const event of ['click','touchstart']) {
      drawer.addEventListener(event, e => {
        const button = e.target.closest('button');
        // The team toggle handles native clicks. Keep it visible for the server reply.
        if (!button || button.disabled || button.hasAttribute('data-team-damage')) return;
        if ((button === returnSpawn || button.id === 'btn-touch-home' || button.id === 'btn-touch-workshop') && event === 'touchstart') return;
        queueMicrotask(() => toggle(false));
      }, true);
      document.addEventListener(event, e => {
        if (drawer.hidden || drawer.contains(e.target) || btnMore.contains(e.target)) return;
        toggle(false);
        if (!e.target.closest('button')) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, {capture:true, passive:false});
    }
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !drawer.hidden) {
        toggle(false);
        e.stopPropagation();
      }
    }, true);
  }

  updateDetails() {
    if (!this.enabled || this.drawer.hidden) return;
    const text = this.detailNodes.filter(el => !el.hidden)
      .map(el => el.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean).join(' · ');
    if (this.detail.textContent !== text) this.detail.textContent = text;
  }

  #updateJoystick(clientX, clientY) {
    if (!this.joystickBase || !this.joystickKnob) return;
    const rect = this.joystickBase.getBoundingClientRect();
    const knobRect = this.joystickKnob.getBoundingClientRect();
    const dynamicMax = Math.max(24, (rect.width - knobRect.width) * 0.5);
    this.#maxRadius = dynamicMax;
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    let dx = clientX - centerX;
    let dy = clientY - centerY;
    const dist = Math.hypot(dx, dy);
    const deadzone = this.#maxRadius * 0.1;
    if (dist < deadzone) {
      this.joystickKnob.style.transform = 'translate(0px, 0px)';
      this.player.input.set(0, 0, 0);
      this.player.sprinting = false;
      return;
    }
    if (dist > this.#maxRadius) {
      dx = (dx / dist) * this.#maxRadius;
      dy = (dy / dist) * this.#maxRadius;
    }

    this.joystickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    this.player.input.x = (dx / this.#maxRadius) * this.player.maxSpeed;
    this.player.input.z = (-dy / this.#maxRadius) * this.player.maxSpeed;
    this.player.sprinting = !this.player.isCrouching && dist > this.#maxRadius * 0.82;
  }

  #resetJoystick() {
    this.#joystickTouchId = null;
    if (this.joystickKnob) {
      this.joystickKnob.style.transform = 'translate(0px, 0px)';
    }
    this.player.input.set(0, 0, 0);
    this.player.sprinting = false;
  }

  /**
   * 根据当前选中的工具栏槽位动态更新右下角主动作按钮文案与样式
   * @param {number} slot
   */
  updateActionButtonLabel(slot) {
    if (!this.btnAction) return;
    this.btnAction.classList.remove('mode-sword', 'mode-pickaxe', 'mode-block', 'mode-bow');

    const potion = this.player.heldPotion;
    this.btnAction.classList.toggle('mode-throw', Boolean(potion));
    if (potion) {
      this.btnAction.innerHTML = `${potion.icon}<br>投掷`;
    } else if (slot === BOW_SLOT) {
      this.btnAction.innerHTML = '🏹<br>射箭';
      this.btnAction.classList.add('mode-bow');
    } else if (slot === 9) {
      const skin = getSkin(this.player.currentSkinType);
      this.btnAction.innerHTML = `${skin.icon}<br>${skin.action}`;
      this.btnAction.classList.add('mode-sword');
    } else if (slot === 0) {
      this.btnAction.innerHTML = '⛏️<br>挖矿';
      this.btnAction.classList.add('mode-pickaxe');
    } else {
      this.btnAction.innerHTML = '🧱<br>放块';
      this.btnAction.classList.add('mode-block');
    }

    if (this.btnPlace) {
      const slotDef = this.player.getSlotItem(slot);
      const count = slotDef ? (this.player.inventory[slotDef.key] ?? 0) : 0;
      const isBlockSlot = slot >= 1 && slot <= 8;
      if (isBlockSlot && !this.btnPlace.classList.contains('bed-interact')) {
        this.btnPlace.innerHTML = '✋<br>交互';
      } else if (!isBlockSlot && !this.btnPlace.classList.contains('bed-interact')) {
        this.btnPlace.innerHTML = '🧱<br>放置';
      }
      this.btnPlace.classList.toggle('dimmed', !slotDef || count <= 0);
    }
  }

  #updateCrouchButton() {
    if (!this.btnCrouch) return;
    const pressed = this.player.isCrouching ? 'true' : 'false';
    if (this.btnCrouch.getAttribute('aria-pressed') !== pressed) {
      this.btnCrouch.setAttribute('aria-pressed', pressed);
    }
    this.btnCrouch.disabled = !this.enabled || !this.player.isActive || this.player.isDead ||
      Boolean(this.player.bedRest || this.player.interactionModalOpen);
  }

  /**
   * 每帧处理长按连续跳跃 / 连续挖矿与挥砍 / 长按连续放置
   * @param {number} dt
   */
  update(dt) {
    this.#updateCrouchButton();
    // A disabled touch pad must not release a keyboard-held drift.
    if (!this.enabled && this.player.snowRide === 'sled') return;
    if (!this.enabled || !this.player.isActive || this.player.interactionModalOpen) {
      this.#holdingJump = false;
      this.#holdingAction = false;
      this.#holdingPlace = false;
      this.player.holdingJump = false;
      return;
    }

    if (this.#holdingAction && !this.player.heldPotion && this.player.activeSlot !== BOW_SLOT) {
      this.#actionRepeatTimer -= dt;
      if (this.#actionRepeatTimer <= 0) {
        if (this.player.primaryAction() === true) this.#holdingAction = false;
        this.#actionRepeatTimer = this.player.activeSlot === 0 ? 0.26 : 0.34;
      }
    }

    if (this.#holdingPlace && this.player.activeSlot >= 1 && this.player.activeSlot <= 8) {
      this.#placeRepeatTimer -= dt;
      if (this.#placeRepeatTimer <= 0) {
        if (this.player.secondaryAction() === true) this.#holdingPlace = false;
        this.#placeRepeatTimer = 0.24;
      }
    }
  }
}
