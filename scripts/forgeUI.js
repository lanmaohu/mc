import { ARMOR_ITEM_KEYS, DIAMOND_ARMOR, IRON_ARMOR, armorReduction } from './armorRules.js';
import { CRAFTING_RECIPES, RESOURCE_NAMES } from './blocks';
import { previewSalvage } from './craftingRules.js';
import { getSkin } from './characterModels.js';
import { POTION_KEYS } from './potions.js';
import { BOW_TIERS, WEAPON_TIERS } from './weaponTiers.js';

const tierNames = ['普通', '一阶', '二阶', '三阶'];
const tierEffects = ['基础攻击', '提高攻击力', '命中时向后顶飞', '命中附火 4 秒，每秒扣 5 点生命'];
const failureText = {
  insufficient_materials: '煤炭或铁矿石不足。',
  save_failed: '升阶保存失败，请重试。',
  not_ready: '联机存档同步完成后再升阶。',
  disconnected: '重连后再升阶。',
  timeout: '确认超时，请重试。'
};

const salvageFailureText = {
  stock: '背包中的数量不足。',
  empty: '没有可返还的材料。',
  save_failed: '分解保存失败，请重试。',
  not_ready: '请在存档同步完成后重试。',
  disconnected: '请重连后再分解。',
  timeout: '分解确认超时，请重试。'
};

/**
 * 制作工作台 & 西游神兵强化台 UI 控制器
 */
export class ForgeUI {
  #isUpgrading = false;
  #target = 'weapon';
  #isSalvaging = false;
  #isCraftingArmor = false;
  #inventoryMode = 'craft';
  #lastSalvageOptions = null;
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
    this.modeButtons = this.modal?.querySelectorAll('[data-forge-mode]') ?? [];
    this.craftPanel = document.getElementById('forge-craft-panel');
    this.salvagePanel = document.getElementById('forge-salvage-panel');
    this.salvageItem = document.getElementById('forge-salvage-item');
    this.salvageQuantity = document.getElementById('forge-salvage-quantity');
    this.salvageSteps = this.salvagePanel?.querySelectorAll('[data-salvage-step]') ?? [];
    this.salvagePreview = document.getElementById('forge-salvage-preview');
    this.salvageResult = document.getElementById('forge-salvage-result');
    this.btnSalvage = document.getElementById('btn-forge-salvage');

    this.enhancePanel = document.getElementById('forge-enhance-panel');
    this.targets = this.enhancePanel.querySelectorAll('[data-target]');
    this.armorButton = document.getElementById('btn-armor-upgrade');
    this.armorFeedback = document.getElementById('armor-feedback');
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

    for (const target of this.targets) {
      target.addEventListener('click', () => {
        this.#target = target.dataset.target;
        this.upgradeResult.textContent = '';
        this.armorFeedback.textContent = '';
        this.refreshModalContent();
      });
    }
    this.armorButton.addEventListener('click', () => void this.#upgradeArmor());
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
      if (ARMOR_ITEM_KEYS.includes(key)) {
        void this.#craftArmor(key);
        return;
      }
      if (this.player.craftTool?.(key)) {
        this.player.sound?.playUiClick?.();
        let placedSlot = this.player.hotbar?.indexOf(key) ?? -1;
        const potion = POTION_KEYS.includes(key);
        if (!potion && placedSlot === -1) {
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
            this.craftHint.textContent = potion ? `已放入背包，点击饮用${RESOURCE_NAMES[key]}`
              : `已放入背包：${RESOURCE_NAMES[key] ?? key}（快捷栏已满）`;
            if (this.btnGoBackpack) {
              this.btnGoBackpack.textContent = potion ? '去背包饮用' : '去背包装备';
              this.btnGoBackpack.hidden = false;
            }
          }
        }
        this.refreshModalContent();
      }
    });

    for (const button of this.modeButtons) {
      button.addEventListener('click', () => this.#setInventoryMode(button.dataset.forgeMode));
    }
    this.salvageItem?.addEventListener('change', () => {
      this.salvageQuantity.value = '1';
      this.salvageResult.textContent = '';
      this.#renderSalvage(this.player.inventory);
    });
    this.salvageQuantity?.addEventListener('input', () => {
      this.salvageResult.textContent = '';
      this.#renderSalvage(this.player.inventory);
    });
    for (const button of this.salvageSteps) {
      button.addEventListener('click', () => {
        const stock = this.player.inventory[this.salvageItem.value] ?? 0;
        const quantity = this.salvageQuantity.valueAsNumber;
        const next = (Number.isSafeInteger(quantity) ? quantity : 0) + Number(button.dataset.salvageStep);
        this.salvageQuantity.value = String(Math.max(1, Math.min(stock, next)));
        this.salvageResult.textContent = '';
        this.#renderSalvage(this.player.inventory);
      });
    }
    this.btnSalvage?.addEventListener('click', () => {
      void this.#salvageSelectedItem();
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
    if (!this.#isUpgrading) this.armorFeedback.textContent = '';
    if (this.upgradeResult && !this.#isUpgrading) this.upgradeResult.textContent = '';
    if (this.salvageResult && !this.#isSalvaging) this.salvageResult.textContent = '';
    this.refreshModalContent();
    if (this.guideDoor) this.#setInventoryMode('craft');
    this.modal.classList.remove('forge-modal-hidden');
    this.modal.querySelector('.forge-modes [aria-pressed="true"]')?.focus();
    const card = this.#craftCards.get('door')?.button.closest('.craft-card');
    card?.classList.toggle('guide-door', !!this.guideDoor);
    if (this.guideDoor) card?.scrollIntoView({block:'center'});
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

  #setInventoryMode(mode) {
    if (!['craft', 'salvage', 'enhance'].includes(mode)) return;
    this.enhancePanel.hidden = mode !== 'enhance';
    this.modal.querySelector('.forge-res-bar').hidden = mode === 'enhance';
    this.armorFeedback.textContent = '';
    this.#inventoryMode = mode;
    for (const button of this.modeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.forgeMode === mode));
    }
    if (this.craftPanel) this.craftPanel.hidden = mode !== 'craft';
    if (this.salvagePanel) this.salvagePanel.hidden = mode !== 'salvage';
    this.refreshModalContent();
  }

  #renderSalvage(inv) {
    if (!this.salvageItem) return;
    const available = CRAFTING_RECIPES.filter(recipe => inv[recipe.key] > 0);
    const optionsKey = available.map(recipe => `${recipe.key}:${inv[recipe.key]}`).join(',');
    if (this.#lastSalvageOptions !== optionsKey) {
      const selected = this.salvageItem.value;
      this.#lastSalvageOptions = optionsKey;
      this.salvageItem.replaceChildren();
      if (available.length === 0) {
        this.salvageItem.add(new Option('暂无可分解物品', ''));
      }
      for (const recipe of available) {
        this.salvageItem.add(new Option(`${recipe.name} · 已有 ${inv[recipe.key]}`, recipe.key));
      }
      if (available.some(recipe => recipe.key === selected)) this.salvageItem.value = selected;
      else this.salvageQuantity.value = '1';
    }

    const recipe = available.find(item => item.key === this.salvageItem.value);
    const quantity = this.salvageQuantity.valueAsNumber;
    const stock = recipe ? inv[recipe.key] : 0;
    const validQuantity = Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= stock;
    this.salvageQuantity.max = String(Math.max(1, stock));
    const refunds = validQuantity ? previewSalvage(recipe, quantity) : null;
    const returned = Object.entries(refunds ?? {}).map(([key, amount]) => `${RESOURCE_NAMES[key] ?? key} ×${amount}`);
    this.salvageItem.disabled = !recipe || this.#isSalvaging;
    this.salvageQuantity.disabled = !recipe || this.#isSalvaging;
    for (const button of this.salvageSteps) {
      const atLimit = button.dataset.salvageStep === '-1' ? quantity <= 1 : quantity >= stock;
      button.disabled = this.salvageQuantity.disabled || atLimit;
    }
    this.btnSalvage.disabled = this.#isSalvaging || this.#isUpgrading || this.#isCraftingArmor ||
      Boolean(this.mpClient.isWeaponUpgradePending?.()) ||
      returned.length === 0;
    this.btnSalvage.textContent = this.#isSalvaging ? '正在确认分解…'
      : validQuantity ? `分解 ${quantity} 个` : '分解';
    if (!recipe) this.salvagePreview.textContent = '只能分解背包里有配方的物品。';
    else if (!validQuantity) this.salvagePreview.textContent = `请输入 1 到 ${stock} 之间的整数。`;
    else if (returned.length === 0) this.salvagePreview.textContent = '按 70% 返还后，没有可返还的材料。可增加数量。';
    else this.salvagePreview.textContent = `消耗 ${recipe.name} ×${quantity} · 返还 ${returned.join('、')}`;
  }

  async #salvageSelectedItem() {
    this.#renderSalvage(this.player.inventory);
    if (this.btnSalvage.disabled) return;
    const key = this.salvageItem.value;
    const quantity = this.salvageQuantity.valueAsNumber;
    this.#isSalvaging = true;
    this.salvageResult.textContent = '';
    this.refreshModalContent();
    let result;
    try {
      result = await this.player.salvageItem(key, quantity);
    } catch {
      result = { ok: false, reason: 'save_failed' };
    } finally {
      this.#isSalvaging = false;
    }

    if (result?.ok) {
      this.player.sound?.playUiClick?.();
      this.salvageQuantity.value = '1';
      this.salvageResult.textContent = `已分解 ${RESOURCE_NAMES[key] ?? key} ×${quantity}，材料已放入背包。`;
    } else {
      this.salvageResult.textContent = salvageFailureText[result?.reason] ?? '分解未完成，请重试。';
    }
    this.refreshModalContent();
  }

  async #craftArmor(key) {
    if (this.#isCraftingArmor) return;
    this.#isCraftingArmor = true;
    if (this.craftHint) this.craftHint.textContent = '';
    if (this.btnGoBackpack) this.btnGoBackpack.hidden = true;
    this.refreshModalContent();
    let result;
    try {
      result = await this.player.armorController?.request('craft', key);
    } catch {
      result = { ok: false, reason: 'save_failed' };
    } finally {
      this.#isCraftingArmor = false;
    }
    if (result?.ok) {
      this.player.sound?.playUiClick?.();
      if (this.craftHint) this.craftHint.textContent = `已放入背包：${RESOURCE_NAMES[key]}`;
      if (this.btnGoBackpack) this.btnGoBackpack.hidden = false;
    } else if (this.craftHint) {
      this.craftHint.textContent = result?.reason === 'materials'
        ? '铁矿石不足。'
        : result?.reason === 'save_failed' ? '盔甲制作保存失败，请重试。' : '待存档同步后再制作盔甲。';
    }
    this.refreshModalContent();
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
      if (ARMOR_ITEM_KEYS.includes(recipe.key)) {
        const icon = document.createElement('span');
        icon.className = 'backpack-armor-icon';
        icon.dataset.armorItem = recipe.key;
        icon.setAttribute('aria-hidden', 'true');
        title.append(icon, ` ${recipe.name} ×${recipe.outputCount}`);
      } else {
        title.textContent = `${recipe.icon} ${recipe.name} ×${recipe.outputCount}`;
      }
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
      card.dataset.recipe = recipe.key;
      this.#craftCards.set(recipe.key, { recipe, ownedEl, costPills, button });
    }
  }

  #renderCraftingGrid(inv) {
    if (!this.craftGrid) return;
    this.#ensureCraftingCards();
    const pending = this.#isUpgrading || this.#isSalvaging || this.#isCraftingArmor ||
      Boolean(this.mpClient.isWeaponUpgradePending?.());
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
      const btnText = canCraft ? `🔨 制作 ${recipe.name} ×${recipe.outputCount}` : pending ? '等待工作台确认' : '材料不足';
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

    document.getElementById('forge-diamond').textContent = inv.diamond ?? 0;
    this.#renderEnhancement(inv);
    this.#renderCraftingGrid(inv);
    if (this.#inventoryMode === 'salvage') this.#renderSalvage(inv);

    const skin = getSkin(this.player.currentSkinType);

    const bow = this.#target === 'bow';
    const names = bow ? ['一档', '二档', '三档', '四档'] : tierNames;
    if (this.weaponIcon) {
      this.weaponIcon.textContent = bow ? '🏹' : skin.icon;
    }

    const baseName = bow ? '弓' : skin.weaponName;
    const tier = bow ? this.player.bowTier : this.player.weaponTier;
    const tiers = bow ? BOW_TIERS : WEAPON_TIERS;
    const current = tiers[tier];
    const next = tiers[tier + 1];
    if (this.weaponName) {
      this.weaponName.textContent = `${baseName} · ${names[tier]}`;
    }

    const increasesDamage = Boolean(next && next.damage !== current.damage);
    if (this.statDamage) this.statDamage.textContent = String(current.damage);
    if (this.statArrow) this.statArrow.hidden = !increasesDamage;
    if (this.statNextDamage) {
      this.statNextDamage.hidden = !increasesDamage;
      this.statNextDamage.textContent = increasesDamage ? String(next.damage) : '';
    }
    if (bow) {
      const describe = stats => `箭速 ${stats.speed} 格/秒${stats.fireDuration ? '，点燃 4 秒，每秒扣 5 点生命' : ''}`;
      this.statDesc.textContent = describe(current) + (next ? ' → ' + describe(next) : '');
    } else if (this.statDesc) {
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
      const pending = this.#isUpgrading || this.#isSalvaging || this.#isCraftingArmor ||
        this.mpClient.isWeaponUpgradePending?.();
      this.btnAwaken.disabled = !next || !canAfford || Boolean(pending);
      if (pending) this.btnAwaken.textContent = '等待工作台确认';
      else if (!next) this.btnAwaken.textContent = bow ? '已升至四档' : '已升至三阶';
      else if (!canAfford) this.btnAwaken.textContent = '材料不足';
      else this.btnAwaken.textContent = `升到${names[tier + 1]} · 煤炭 ${cost} + 铁矿石 ${cost}`;
    }
  }

  #renderEnhancement(inv) {
    const slot = this.#target;
    const weapon = slot === 'weapon' || slot === 'bow';
    document.getElementById('forge-weapon').hidden = !weapon;
    document.getElementById('forge-armor').hidden = weapon;
    const pending = this.#isUpgrading || this.#isCraftingArmor || this.#isSalvaging ||
      Boolean(this.mpClient.isWeaponUpgradePending?.());
    for (const button of this.targets) {
      button.setAttribute('aria-pressed', String(button.dataset.target === slot));
      button.disabled = pending;
    }
    if (weapon || this.enhancePanel.hidden) return;

    const armor = this.player.armor;
    const iron = IRON_ARMOR.find(item => item.slot === slot);
    const target = DIAMOND_ARMOR.find(item => item.slot === slot);
    const done = armor[slot] === target.key;
    const empty = !armor[slot];
    const missing = !inv.diamond;
    const art = document.getElementById('armor-art');
    const figure = item => {
      const label = document.createElement('span');
      const icon = document.createElement('i');
      icon.className = 'backpack-armor-icon';
      icon.dataset.armorItem = item.key;
      label.append(icon, item.name);
      return label;
    };
    art.replaceChildren(...(done ? [] : [figure(iron), '→']), figure(target));
    const stat = (id, before, after) => {
      const value = document.createElement('b');
      value.textContent = after + '%';
      document.getElementById(id).replaceChildren(done || before === after ? '' : before + '% → ', value);
    };
    stat('armor-single', iron.reduction, target.reduction);
    const total = armorReduction(armor);
    stat('armor-total', total, empty ? total : armorReduction({ ...armor, [slot]: target.key }));
    document.getElementById('armor-effect').textContent =
      (done ? '已生效 · ' : '强化后 · ') + target.effect;
    document.getElementById('armor-hint').textContent = empty ? '请先穿戴' + iron.name + '，图示为强化所需装备。'
      : !done && missing ? '到地表下第 8 格或更深处，用铁镐挖钻石矿。' : '';
    this.armorButton.disabled = pending || done || (!empty && missing);
    this.armorButton.classList.toggle('complete', done);
    this.armorButton.textContent = pending ? '强化中…' : done ? '✓ 已强化 · 已穿戴'
      : empty ? '去背包装备' : missing ? '钻石不足 · 还差 1 颗' : '◆ 消耗 1 颗钻石强化';
  }

  async #upgradeArmor() {
    if (this.#isUpgrading || this.armorButton.disabled) return;
    const key = this.player.armor[this.#target];
    this.armorFeedback.textContent = '';
    if (!key) {
      this.close();
      this.onOpenBackpack?.();
      return;
    }
    this.#isUpgrading = true;
    this.refreshModalContent();
    try {
      const result = await this.player.armorController.request('upgrade', key);
      if (result.ok) {
        this.player.sound?.playUiClick?.();
        this.armorFeedback.textContent = '强化成功';
      } else {
        this.armorFeedback.textContent = ({
          save_failed: '保存失败，未扣钻石，请重试。',
          timeout: '确认超时，重连后请检查装备。',
          disconnected: '连接已断开，请重连后检查装备。',
          not_ready: '等待存档同步，请稍后重试。',
          materials: '钻石不足，请重新检查库存。'
        })[result.reason] ?? '装备已变化，请检查后重试。';
      }
    } catch {
      this.armorFeedback.textContent = '未收到强化结果，请检查装备后重试。';
    } finally {
      this.#isUpgrading = false;
      this.refreshModalContent();
    }
  }

  async #upgradeWeapon() {
    if (this.#isUpgrading || this.btnAwaken.disabled) return;
    const bow = this.#target === 'bow';
    const targetTier = (bow ? this.player.bowTier : this.player.weaponTier) + 1;
    this.#isUpgrading = true;
    if (this.upgradeResult) this.upgradeResult.textContent = '';
    this.refreshModalContent();
    let result;
    try {
      if (this.mpClient.connected) {
        result = await this.mpClient.requestWeaponUpgrade(targetTier, bow);
      } else if (this.mpClient.hasSharedWorld) {
        result = { ok: false, reason: 'disconnected' };
      } else {
        result = { ok: this.player.applyWeaponUpgrade(targetTier, (bow ? BOW_TIERS : WEAPON_TIERS)[targetTier].cost, bow) };
      }
    } catch {
      result = { ok: false, reason: 'save_failed' };
    } finally {
      this.#isUpgrading = false;
      this.refreshModalContent();
    }
    if (this.upgradeResult) {
      this.upgradeResult.textContent = result.ok ? `已升到${bow ? '第 ' + (targetTier + 1) + ' 档' : tierNames[targetTier]}。`
        : failureText[result.reason] ?? '升阶未完成，请重试。';
    }
  }
}
