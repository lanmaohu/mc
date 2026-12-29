import { FEIYU_MODE_PRICES } from './feiyuState.js';

const modeNames = { idle: '普通', battle: '战斗', defense: '防御' };
const failureMessages = {
  insufficient_points: '个人积分不足。',
  same_mode: '肥鱼已在使用该模式。',
  cooldown: '肥鱼复活后才能兑换。',
  no_companion: '请先召唤肥鱼。',
  staff_required: '请装备 9 号武器。',
  out_of_reach: '请靠近肥鱼后再兑换。',
  save_failed: '积分保存失败，请重试。',
  not_ready: '连接就绪后再兑换。'
};

function writeText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

export class FeiyuShop {
  #confirmBy = 0;

  constructor(player, companions, purchase) {
    this.player = player;
    this.companions = companions;
    this.dialog = document.getElementById('feiyu-shop');
    this.balance = document.getElementById('feiyu-shop-balance');
    this.shopStatus = document.getElementById('feiyu-shop-status');
    this.result = document.getElementById('feiyu-shop-result');
    this.score = document.getElementById('feiyu-personal-score');
    this.status = document.getElementById('feiyu-status');
    this.buttons = [...this.dialog.querySelectorAll('[data-feiyu-mode]')];

    this.dialog.addEventListener('close', () => this.player.setInteractionModalOpen(false));
    for (const button of this.buttons) {
      const mode = button.dataset.feiyuMode;
      button.textContent = '兑换 · ' + FEIYU_MODE_PRICES[mode] + ' 分';
      button.addEventListener('click', () => {
        if (button.disabled) return;
        this.player.sound?.playUiClick?.();
        const outcome = purchase(mode);
        if (outcome?.pending) {
          this.#confirmBy = Date.now() + 8000;
          writeText(this.result, '正在兑换…');
          this.update();
        } else if (outcome) {
          this.showResult(outcome);
        }
      });
    }
  }

  isOpen() {
    return this.dialog.open;
  }

  open() {
    if (this.player.arenaRestricted || this.isOpen() || !this.companions.own?.hp) return false;
    this.dialog.showModal();
    this.player.setInteractionModalOpen(true);
    if (!this.#confirmBy) writeText(this.result, '');
    this.update();
    return true;
  }

  showResult(result) {
    this.#confirmBy = 0;
    writeText(this.result, result.ok ? '兑换成功。' : failureMessages[result.reason] ?? '暂时无法兑换，请重试。');
    this.update();
  }

  update() {
    const now = Date.now();
    const { own, personalScore } = this.companions;
    writeText(this.score, '个人积分: ' + personalScore);
    this.status.toggleAttribute('hidden', !own);
    if (own) {
      const timer = own.hp === 0 ? own.respawnAt : own.mode === 'battle' ? own.battleEndsAt : 0;
      const seconds = timer ? Math.max(0, Math.ceil((timer - now) / 1000)) : 0;
      const status = own.hp > 0
        ? '肥鱼 ' + Math.ceil(own.hp) + '/100 · ' + (modeNames[own.mode] ?? '普通') + (seconds ? ' ' + seconds + '秒' : '')
        : '肥鱼复活 · ' + (seconds ? seconds + '秒' : '等待安全站位');
      writeText(this.status, status);
    }

    if (!this.isOpen()) return;
    if (this.player.arenaRestricted || this.player.isDead || !own?.hp) {
      this.dialog.close();
      return;
    }
    if (this.#confirmBy && now >= this.#confirmBy) {
      this.#confirmBy = 0;
      writeText(this.result, '暂未收到确认，请重试。');
    }
    writeText(this.balance, '可用个人积分 ' + personalScore);
    if (this.shopStatus && this.status) {
      writeText(this.shopStatus, this.status.textContent);
    }
    for (const button of this.buttons) {
      const mode = button.dataset.feiyuMode;
      const price = FEIYU_MODE_PRICES[mode];
      const activeSame = own.mode === mode && (mode !== 'battle' || own.battleEndsAt > now);
      const pending = Boolean(this.#confirmBy);
      const lacking = personalScore < price;
      button.disabled = pending || lacking || activeSame;
      if (pending) writeText(button, '正在兑换…');
      else if (activeSame) writeText(button, '当前已激活');
      else if (lacking) writeText(button, `积分不足 (差 ${price - personalScore} 分)`);
      else writeText(button, `兑换 · ${price} 分`);
    }
  }
}
