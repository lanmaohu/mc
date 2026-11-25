import { CRAFTING_RECIPES, RESOURCE_NAMES } from './blocks';

/**
 * 制作工作台 & 西游神兵强化台 UI 控制器
 */
export class ForgeUI {
  constructor(player, mpClient) {
    this.player = player;
    this.mpClient = mpClient;

    this.modal = document.getElementById('forge-modal');
    this.btnClose = document.getElementById('btn-forge-close');
    this.btnOpen = document.getElementById('btn-forge-open');
    this.btnAwaken = document.getElementById('btn-forge-awaken');

    this.resCoal = document.getElementById('res-coal');
    this.resIron = document.getElementById('res-iron');

    this.resBarTree = document.getElementById('forge-res-tree');
    this.resBarSand = document.getElementById('forge-res-sand');
    this.resBarCoal = document.getElementById('forge-res-coal');
    this.resBarIron = document.getElementById('forge-res-iron');
    this.craftGrid = document.getElementById('craft-grid');

    this.weaponIcon = document.getElementById('forge-weapon-icon');
    this.weaponName = document.getElementById('forge-weapon-name');
    this.statDamage = document.getElementById('forge-stat-damage');
    this.statNextDamage = document.getElementById('forge-stat-next-damage');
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
      this.#doAwaken();
    });

    this.craftGrid?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-craft-key]');
      if (!btn || btn.disabled) return;
      e.preventDefault();
      const key = btn.getAttribute('data-craft-key');
      if (this.player.craftTool?.(key)) {
        this.refreshModalContent();
      }
    });

    this.player.toggleForgeModal = () => this.toggle();
    this.player.addInventoryListener?.((inv) => this.updateInventoryHUD(inv));
  }

  isOpen() {
    return this.modal && !this.modal.classList.contains('forge-modal-hidden');
  }

  open() {
    if (!this.modal) return;
    if (this.player.controls?.isLocked) {
      this.player.controls.unlock();
    }

    this.refreshModalContent();
    this.modal.classList.remove('forge-modal-hidden');
  }

  close() {
    if (!this.modal) return;
    this.modal.classList.add('forge-modal-hidden');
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

  #renderCraftingGrid(inv) {
    if (!this.craftGrid) return;
    const html = CRAFTING_RECIPES.map((recipe) => {
      const owned = inv[recipe.key] ?? 0;
      const costs = Object.entries(recipe.cost);
      const canCraft = costs.every(([k, req]) => (inv[k] ?? 0) >= req);

      const costHtml = costs
        .map(([k, req]) => {
          const have = inv[k] ?? 0;
          const lackingClass = have < req ? ' lacking' : '';
          const label = RESOURCE_NAMES[k] || k;
          return `<span class="craft-cost-pill${lackingClass}">${label} ${have}/${req}</span>`;
        })
        .join('');

      return `
        <div class="craft-card">
          <div class="craft-card-top">
            <div class="craft-card-title">${recipe.icon} ${recipe.name} ×${recipe.outputCount}</div>
            <span class="craft-owned">已有 ${owned}</span>
          </div>
          <div class="craft-desc">${recipe.desc}</div>
          <div class="craft-cost-row">${costHtml}</div>
          <button type="button" class="craft-btn" data-craft-key="${recipe.key}" ${canCraft ? '' : 'disabled'}>
            ${canCraft ? `🔨 制作 ${recipe.name} ×${recipe.outputCount}` : '材料不足'}
          </button>
        </div>
      `;
    }).join('');
    this.craftGrid.innerHTML = html;
  }

  refreshModalContent() {
    const inv = this.player.inventory;
    if (this.resBarTree) this.resBarTree.textContent = String(inv.tree ?? 0);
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
    if (this.weaponName) {
      this.weaponName.textContent = this.player.isWeaponAwakened
        ? `✨ 觉醒·${baseName} (已强化)`
        : baseName;
    }

    if (this.statDamage) this.statDamage.textContent = '30';

    const coal = this.player.inventory.coal ?? 0;
    const iron = this.player.inventory.iron ?? 0;

    if (this.costCoalText) this.costCoalText.textContent = `${coal} / 6`;
    if (this.costIronText) this.costIronText.textContent = `${iron} / 6`;

    this.costCoalItem?.classList.toggle('cost-lacking', coal < 6);
    this.costIronItem?.classList.toggle('cost-lacking', iron < 6);

    if (this.player.isWeaponAwakened) {
      if (this.btnAwaken) {
        this.btnAwaken.disabled = true;
        this.btnAwaken.textContent = '✨ 神兵已觉醒至最高境界';
      }
      if (this.statNextDamage) {
        this.statNextDamage.textContent = '52 (当前生效中)';
      }
    } else {
      const canAfford = coal >= 6 && iron >= 6;
      if (this.btnAwaken) {
        this.btnAwaken.disabled = !canAfford;
        this.btnAwaken.textContent = canAfford
          ? '✨ 立即觉醒神兵 (消耗 6煤 + 6铁)'
          : '材料不足 (需 6 煤炭 + 6 铁矿)';
      }
      if (this.statNextDamage) {
        this.statNextDamage.textContent = '52 (+50% 觉醒)';
      }
    }
  }

  #doAwaken() {
    const success = this.player.awakenWeapon();
    if (success) {
      this.refreshModalContent();
      // 同步给联机队友
      this.mpClient?.sendWeaponAwakened?.();
      setTimeout(() => {
        this.close();
      }, 700);
    }
  }
}
