import { CRAFTING_RECIPES, RESOURCE_NAMES } from './blocks';
import { WEAPON_TIERS } from './weaponTiers.js';

const tierNames = ['普通', '一阶', '二阶', '三阶'];
const tierEffects = ['基础攻击', '提高攻击力', '命中时向后顶飞', '命中附火 4 秒，每秒扣 5 点生命'];
const failureText = {
  insufficient_materials: '煤炭或铁矿石不足。',
  save_failed: '升阶保存失败，请重试。',
  not_ready: '联机存档同步完成后再升阶。',
  disconnected: '重连后再升阶。',
  timeout: '确认超时，请重试。'
};

/**
 * 制作工作台 & 西游神兵强化台 UI 控制器
 */
export class ForgeUI {
  #isUpgrading = false;
  #craftCards = new Map();

  constructor(player, mpClient) {
    this.player = player;
    this.mpClient = mpClient;
    this.onOpenBackpack = null;

    this.modal = document.getElementById('forge-modal');
    this.btnClose = document.getElementById('btn-forge-close');
    this.btnOpen = document.getElementById('btn-forge-open');
    this.btnAwaken = document.getElementById('btn-forge-awaken');
    this.upgradeResult = document.getElementById('forge-upgrade-result');

    this.resCoal = document.getElementById('res-coal');
    this.resIron = document.getElementById('res-iron');

    this.resBarTree = document.getElementById('forge-res-tree');
    this.resBarStone = document.getElementById('forge-res-stone');
    this.resBarDirt = document.getElementById('forge-res-dirt');
    this.resBarLeaves = document.getElementById('forge-res-leaves');
    this.resBarSand = document.getElementById('forge-res-sand');
    this.resBarCoal = document.getElementById('forge-res-coal');
    this.resBarIron = document.getElementById('forge-res-iron');
    this.craftGrid = document.getElementById('craft-grid');
    this.craftHint = document.getElementById('forge-craft-hint');
    this.btnGoBackpack = document.getElementById('btn-forge-go-backpack');

    this.weaponIcon = document.getElementById('forge-weapon-icon');
    this.weaponName = document.getElementById('forge-weapon-name');
    this.statDamage = document.getElementById('forge-stat-damage');
    this.statNextDamage = document.getElementById('forge-stat-next-damage');
    this.statArrow = document.getElementById('forge-stat-arrow');
    this.statDesc = document.getElementById('forge-stat-desc');

    this.costCoalText = document.getElementById('cost-coal-text');
    this.costIronText = document.getElementById('cost-iron-text');
    this.costCoalItem = document.getElementById('cost-coal-item');
    this.costIronItem = document.getElementById('cost-iron-item');

    this.btnTouchForge = document.getElementById('btn-touch-forge');

    this.#bindEvents();
    this.updateInventoryHUD(this.player.inventory);
  }

  #bindEvents() {
    const stopBubble = (el) => {
      if (!el) return;
      for (const evt of ['mousedown', 'touchstart', 'touchend', 'click']) {
        el.addEventListener(evt, (e) => e.stopPropagation());
      }
    };

    stopBubble(this.modal?.querySelector('.forge-modal-content'));
    stopBubble(this.btnOpen);
    stopBubble(this.btnTouchForge);

    this.btnOpen?.addEventListener('click', (e) => {
      e.preventDefault();
      this.open();
    });

    this.btnTouchForge?.addEventListener('click', (e) => {
      e.preventDefault();
      this.open();
    });

    this.btnClose?.addEventListener('click', (e) => {
      e.preventDefault();
      this.close();
    });

    this.modal?.addEventListener('click', (e) => {
      if (e.target === this.modal) {
        this.close();
      }
    });

    this.btnAwaken?.addEventListener('click', (e) => {
      e.preventDefault();
      void this.#upgradeWeapon();
    });

    this.btnGoBackpack?.addEventListener('click', (e) => {
      e.preventDefault();
      this.close();
      this.onOpenBackpack?.();
    });

    this.craftGrid?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-craft-key]');
      if (!btn || btn.disabled || this.#isUpgrading || this.mpClient.isWeaponUpgradePending?.()) return;
      e.preventDefault();
      const key = btn.getAttribute('data-craft-key');
      if (this.player.craftTool?.(key)) {
        this.player.sound?.playUiClick?.();
        let placedSlot = this.player.hotbar?.indexOf(key) ?? -1;
        if (placedSlot === -1) {
          const emptyIdx = this.player.hotbar?.findIndex((entry) => entry === null) ?? -1;
          if (emptyIdx >= 0) {
            this.player.assignHotbar(emptyIdx + 1, key);
            placedSlot = emptyIdx;
          }
        }
        if (this.craftHint) {
          if (placedSlot >= 0) {
            this.craftHint.textContent = `已装备在快捷栏 ${placedSlot + 1} 号格`;
            if (this.btnGoBackpack) this.btnGoBackpack.hidden = true;
          } else {
            this.craftHint.textContent = `已放入背包：${RESOURCE_NAMES[key] ?? key}（快捷栏已满）`;
            if (this.btnGoBackpack) this.btnGoBackpack.hidden = false;
          }
        }
        this.refreshModalContent();
      }
    });

    this.player.toggleForgeModal = () => this.toggle();
    this.player.addInventoryListener?.((inv) => this.updateInventoryHUD(inv));
    document.addEventListener('keydown', (event) => {
      if (!this.isOpen() || event.defaultPrevented || event.repeat ||
          (event.code !== 'Escape' && event.code !== 'KeyC')) return;
      event.preventDefault();
      this.close();
    });
  }

  isOpen() {
    return this.modal && !this.modal.classList.contains('forge-modal-hidden');
  }

  open() {
    if (!this.modal || this.player.isDead || this.player.interactionModalOpen) return;

    this.player.setInteractionModalOpen(true);
    if (this.upgradeResult && !this.#isUpgrading) this.upgradeResult.textContent = '';
    this.refreshModalContent();
    this.modal.classList.remove('forge-modal-hidden');
  }

  close() {
    if (!this.isOpen()) return;
    this.modal.classList.add('forge-modal-hidden');
    this.player.setInteractionModalOpen(false);
  }

  toggle() {
    if (this.isOpen()) {
      this.close();
    } else {
      this.open();
    }
  }

  updateInventoryHUD(inv) {
    if (this.resCoal) this.resCoal.textContent = String(inv.coal ?? 0);
    if (this.resIron) this.resIron.textContent = String(inv.iron ?? 0);
    if (this.isOpen()) {
      this.refreshModalContent();
    }
  }

  #ensureCraftingCards() {
    if (!this.craftGrid || this.#craftCards.size > 0) return;
    for (const recipe of CRAFTING_RECIPES) {
      const card = document.createElement('div');
      card.className = 'craft-card';

      const top = document.createElement('div');
      top.className = 'craft-card-top';
      const title = document.createElement('div');
      title.className = 'craft-card-title';
      title.textContent = `${recipe.icon} ${recipe.name} ×${recipe.outputCount}`;
      const ownedEl = document.createElement('span');
      ownedEl.className = 'craft-owned';
      top.append(title, ownedEl);

      const desc = document.createElement('div');
      desc.className = 'craft-desc';
      desc.textContent = recipe.desc;

      const costRow = document.createElement('div');
      costRow.className = 'craft-cost-row';
      const costPills = Object.entries(recipe.cost).map(([k, req]) => {
        const pill = document.createElement('span');
        pill.className = 'craft-cost-pill';
        costRow.appendChild(pill);
        return { k, req, label: RESOURCE_NAMES[k] || k, pill };
      });

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'craft-btn';
      button.setAttribute('data-craft-key', recipe.key);

      card.append(top, desc, costRow, button);
      this.craftGrid.appendChild(card);
      this.#craftCards.set(recipe.key, { recipe, ownedEl, costPills, button });
    }
  }

  #renderCraftingGrid(inv) {
    if (!this.craftGrid) return;
    this.#ensureCraftingCards();
    const pending = this.#isUpgrading || Boolean(this.mpClient.isWeaponUpgradePending?.());
    for (const { recipe, ownedEl, costPills, button } of this.#craftCards.values()) {
      const owned = inv[recipe.key] ?? 0;
      const ownedText = `已有 ${owned}`;
      if (ownedEl.textContent !== ownedText) ownedEl.textContent = ownedText;

      let affordable = true;
      for (const item of costPills) {
        const have = inv[item.k] ?? 0;
        if (have < item.req) affordable = false;
        item.pill.classList.toggle('lacking', have < item.req);
        const text = `${item.label} ${have}/${item.req}`;
        if (item.pill.textContent !== text) item.pill.textContent = text;
      }

      const canCraft = !pending && affordable;
      button.disabled = !canCraft;
      const btnText = canCraft ? `🔨 制作 ${recipe.name} ×${recipe.outputCount}` : pending ? '升阶确认中' : '材料不足';
      if (button.textContent !== btnText) button.textContent = btnText;
    }
  }

  refreshModalContent() {
    const inv = this.player.inventory;
    if (this.resBarTree) this.resBarTree.textContent = String(inv.tree ?? 0);
    if (this.resBarStone) this.resBarStone.textContent = String(inv.stone ?? 0);
    if (this.resBarDirt) this.resBarDirt.textContent = String(inv.dirt ?? 0);
    if (this.resBarLeaves) this.resBarLeaves.textContent = String(inv.leaves ?? 0);
    if (this.resBarSand) this.resBarSand.textContent = String(inv.sand ?? 0);
    if (this.resBarCoal) this.resBarCoal.textContent = String(inv.coal ?? 0);
    if (this.resBarIron) this.resBarIron.textContent = String(inv.iron ?? 0);

    this.#renderCraftingGrid(inv);

    const skin = this.player.currentSkinType || 'steve';
    const isWukong = skin === 'wukong';
    const isBajie = skin === 'bajie';

    if (this.weaponIcon) {
      this.weaponIcon.textContent = isWukong ? '🐒' : isBajie ? '🐷' : '⚔️';
    }

    const baseName = isWukong ? '如意金箍棒' : isBajie ? '九齿钉耙' : '铁剑';
    const tier = this.player.weaponTier;
    const current = WEAPON_TIERS[tier];
    const next = WEAPON_TIERS[tier + 1];
    if (this.weaponName) {
      this.weaponName.textContent = `${baseName} · ${tierNames[tier]}`;
    }

    const increasesDamage = Boolean(next && next.damage !== current.damage);
    if (this.statDamage) this.statDamage.textContent = String(current.damage);
    if (this.statArrow) this.statArrow.hidden = !increasesDamage;
    if (this.statNextDamage) {
      this.statNextDamage.hidden = !increasesDamage;
      this.statNextDamage.textContent = increasesDamage ? String(next.damage) : '';
    }
    if (this.statDesc) {
      const currentEffects = [tier >= 2 ? tierEffects[2] : '', tier === 3 ? tierEffects[3] : ''].filter(Boolean);
      const active = currentEffects.length > 0 ? currentEffects.join(' · ') : '直接伤害';
      this.statDesc.textContent = next ? `${active}。升到${tierNames[tier + 1]}后${tierEffects[tier + 1]}。` : active;
    }

    const coal = inv.coal ?? 0;
    const iron = inv.iron ?? 0;
    const cost = next?.cost ?? 0;
    const costs = this.costCoalItem?.closest('.forge-cost-box');
    if (costs) costs.hidden = !next;
    if (this.costCoalText) this.costCoalText.textContent = `${coal} / ${cost}`;
    if (this.costIronText) this.costIronText.textContent = `${iron} / ${cost}`;
    this.costCoalItem?.classList.toggle('cost-lacking', coal < cost);
    this.costIronItem?.classList.toggle('cost-lacking', iron < cost);

    if (this.btnAwaken) {
      const canAfford = coal >= cost && iron >= cost;
      const pending = this.#isUpgrading || this.mpClient.isWeaponUpgradePending?.();
      this.btnAwaken.disabled = !next || !canAfford || Boolean(pending);
      if (pending) this.btnAwaken.textContent = '正在确认升阶…';
      else if (!next) this.btnAwaken.textContent = '已升至三阶';
      else if (!canAfford) this.btnAwaken.textContent = '材料不足';
      else this.btnAwaken.textContent = `升到${tierNames[tier + 1]} · 煤炭 ${cost} + 铁矿石 ${cost}`;
    }
  }

  async #upgradeWeapon() {
    if (this.#isUpgrading || this.btnAwaken.disabled) return;
    const targetTier = this.player.weaponTier + 1;
    this.#isUpgrading = true;
    if (this.upgradeResult) this.upgradeResult.textContent = '';
    this.refreshModalContent();
    let result;
    try {
      if (this.mpClient.connected) {
        result = await this.mpClient.requestWeaponUpgrade(targetTier);
      } else if (this.mpClient.hasSharedWorld) {
        result = { ok: false, reason: 'disconnected' };
      } else {
        result = { ok: this.player.applyWeaponUpgrade(targetTier, WEAPON_TIERS[targetTier].cost) };
      }
    } catch {
      result = { ok: false, reason: 'save_failed' };
    } finally {
      this.#isUpgrading = false;
      this.refreshModalContent();
    }
    if (this.upgradeResult) {
      this.upgradeResult.textContent = result.ok ? `已升到${tierNames[targetTier]}。`
        : failureText[result.reason] ?? '升阶未完成，请重试。';
    }
  }
}
