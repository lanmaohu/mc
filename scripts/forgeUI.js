import { potionDescription } from './combatFeedback.js';
import { THROW_HINT, THROW_KEYS } from './throwPotions.js';
import { ARMOR_ITEM_KEYS, DIAMOND_ARMOR, IRON_ARMOR, armorReduction } from './armorRules.js';
import { CRAFTING_RECIPES, RESOURCE_NAMES } from './blocks';
import { getSalvageChange, maxCraftCount, minimumSalvageCount, previewCraft, previewSalvage, recipeCategory } from './craftingRules.js';
import { getSkin } from './characterModels.js';
import { POTION_KEYS } from './potions.js';
import { BOW_TIERS, WEAPON_TIERS } from './weaponTiers.js';

function unit(key) {
  if (recipeCategory(key) === 'potion') return '瓶';
  return ({ torch: '支', arrow: '支', door: '扇', ironHelmet: '顶', ironBoots: '双', ironLeggings: '条',
    ironChestplate: '件', ladder: '架', bed: '张', sign: '块' })[key] ?? '个';
}

function product(recipe, amount) {
  return amount + ' ' + unit(recipe.key) + (recipe.key === 'arrow' ? '箭' : recipe.name);
}

function validInput(input) {
  return /^[1-9][0-9]*$/.test(input.value) && Number.isSafeInteger(input.valueAsNumber)
    ? input.valueAsNumber : 0;
}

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
  #isCrafting = false;
  #inventoryMode = 'craft';
  #lastSalvageOptions = null;
  #craftCards = new Map();
  #category = 'all';
  #selected = null;
  #guide = false;
  #returnFocus;
  #available = false;
  #refundable = false;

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

    this.count = document.getElementById('craft-count');
    this.confirm = document.getElementById('craft-confirm');
    this.maximum = document.getElementById('craft-max');
    this.categories = this.modal.querySelectorAll('[data-category]');
    this.steps = this.modal.querySelectorAll('[data-step]');
    this.affordable = document.getElementById('craft-available');
    this.refundable = document.getElementById('salvage-available');
    this.minimum = document.getElementById('salvage-select-min');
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

    for (const button of this.categories) {
      const category = button.dataset.category;
      const total = CRAFTING_RECIPES.filter(r => category === 'all' || recipeCategory(r.key) === category).length;
      button.textContent += ' ' + total;
      button.addEventListener('click', () => this.#filter(category, this.#guide ? false : this.#available));
    }
    this.affordable.addEventListener('click', () =>
      this.#filter(this.#guide ? 'all' : this.#category, this.#guide || !this.#available));
    document.getElementById('craft-clear').addEventListener('click', () => {
      this.#filter('all', false);
      this.categories[0].focus();
    });
    this.craftGrid.addEventListener('click', event => {
      const card = event.target.closest('[data-craft-key]');
      if (!card || card.hidden || this.#isCrafting) return;
      this.#selected = card.dataset.craftKey;
      this.#changeQuantity(1);
      if (matchMedia('(max-width: 600px), (max-height: 480px)').matches) {
        this.confirm.scrollIntoView({ block: 'nearest' });
      }
    });
    this.count.addEventListener('input', () => this.#changeQuantity());
    this.maximum.addEventListener('click', () => this.#changeQuantity(maxCraftCount(this.player.inventory, this.#selected)));
    for (const step of this.steps) {
      step.addEventListener('click', () => this.#changeQuantity(Math.max(1, validInput(this.count) + Number(step.dataset.step))));
    }
    this.track=document.createElement('button');
    this.track.type='button';
    this.track.className='p4-button';
    this.track.id='supply-track';
    this.track.onclick=()=>{
      const recipe=this.#craftCards.get(this.#selected)?.recipe;
      if (!recipe || !this.onTrack || !validInput(this.count)) return;
      this.craftHint.textContent=this.onTrack(recipe,validInput(this.count));
    };
    this.confirm.parentNode.after(this.track);
    this.confirm.addEventListener('click', () => void this.#craft());
    this.minimum.addEventListener('click', () => {
      this.salvageQuantity.value = String(minimumSalvageCount(this.salvageItem.value));
      this.salvageResult.textContent = '';
      this.#renderSalvage(this.player.inventory);
    });
    const toggleRefund = () => {
      this.#refundable = !this.#refundable;
      this.salvageResult.textContent = '';
      this.#renderSalvage(this.player.inventory);
      this.refundable.focus();
    };
    this.refundable.addEventListener('click', toggleRefund);
    document.getElementById('salvage-clear').addEventListener('click', toggleRefund);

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
      if (this.isOpen() && event.key === 'Tab') {
        const elements = [...this.modal.querySelectorAll('button:enabled, input:enabled, select:enabled')]
          .filter(el => el.getClientRects().length);
        const first = elements[0], last = elements.at(-1);
        if (!this.modal.contains(document.activeElement) || document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
      if (!this.isOpen() || event.defaultPrevented || event.repeat ||
          (event.code !== 'Escape' && event.code !== 'KeyC')) return;
      event.preventDefault();
      this.close();
    });
  }

  isOpen() {
    return this.modal && !this.modal.classList.contains('forge-modal-hidden');
  }

  previewSupply(key,back) {
    if (this.#busy() || this.player.isDead) return back();
    const prior={category:this.#category,available:this.#available,key:this.#selected,
      mode:this.#inventoryMode,top:this.craftGrid.scrollTop};
    this.open();
    if (!this.isOpen()) return back();
    this.#setInventoryMode('craft');
    this.#filter('all',false);
    this.#selected=key;
    this.#changeQuantity(1);
    this.#craftCards.get(key).button.focus();
    this.track.scrollIntoView({block:'nearest'});
    this.afterSupply=()=>{
      this.restoreSupply=prior;
      this.#category=prior.category;
      this.#available=prior.available;
      this.#selected=prior.key;
      this.#setInventoryMode(prior.mode);
      this.craftGrid.scrollTop=prior.top;
      back();
    };
  }

  previewArrows() {
    if (this.#busy()) return;
    this.open();
    if (!this.isOpen()) return;
    this.#setInventoryMode('craft');
    this.#filter('combat', false);
    this.#selected = 'arrow';
    this.#changeQuantity(Math.max(1, maxCraftCount(this.player.inventory, 'arrow')));
    this.#craftCards.get('arrow')?.button.focus();
  }

  open() {
    if (!this.modal || this.player.arenaRestricted || this.player.isDead || this.player.interactionModalOpen) return;

    this.#returnFocus = document.activeElement;
    const restore=this.restoreSupply;
    this.restoreSupply=null;
    this.#guide = !restore && Boolean(this.guideDoor) && !this.#isCrafting;
    if (this.#guide) this.#selected = 'door';
    this.count.value = '1';
    this.player.setInteractionModalOpen(true);
    if (!this.#isCrafting) { this.craftHint.textContent = ''; this.btnGoBackpack.hidden = true; }
    if (!this.#isUpgrading) this.armorFeedback.textContent = '';
    if (this.upgradeResult && !this.#isUpgrading) this.upgradeResult.textContent = '';
    if (this.salvageResult && !this.#isSalvaging) this.salvageResult.textContent = '';
    this.refreshModalContent();
    if (this.#guide) this.#setInventoryMode('craft');
    this.modal.classList.remove('forge-modal-hidden');
    this.modal.querySelector('.forge-modes [aria-pressed="true"]')?.focus();
    const card = this.#craftCards.get('door')?.button;
    card?.classList.toggle('guide-door', this.#guide);
    const chosen = this.#craftCards.get(this.#selected)?.button;
    if (restore) this.craftGrid.scrollTop=restore.top;
    else chosen?.scrollIntoView({block:'nearest'});
    this.modal.querySelector('.forge-body').scrollTop = 0;
  }

  close() {
    if (!this.isOpen()) return;
    this.modal.classList.add('forge-modal-hidden');
    this.player.setInteractionModalOpen(false);
    this.#returnFocus?.focus?.({ preventScroll: true });
    const back=this.afterSupply;
    this.afterSupply=null;
    back?.();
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
    const available = CRAFTING_RECIPES.filter(({ key }) => inv[key] > 0 &&
      (!this.#refundable || inv[key] >= minimumSalvageCount(key)));
    this.refundable.setAttribute('aria-pressed', String(this.#refundable));
    this.refundable.disabled = this.#isSalvaging;
    document.getElementById('salvage-clear').hidden = !this.#refundable;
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
    const quantity = validInput(this.salvageQuantity);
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
    const min = recipe && minimumSalvageCount(recipe.key);
    const label = recipe ? unit(recipe.key) : '';
    const enough = stock >= min;
    this.minimum.disabled = !recipe || !enough || this.#isSalvaging;
    document.getElementById('salvage-minimum').textContent = !recipe ? '' :
      '至少 ' + min + ' ' + label + ' 才有返还' + (!enough ? ' · 背包还差 ' + (min - stock) + ' ' + label :
        quantity < min ? ' · 再选 ' + (min - quantity) + ' ' + label : '');
    const allowed = recipe && validQuantity && getSalvageChange(inv, recipe.key, quantity).ok;
    this.btnSalvage.disabled = !allowed || this.#busy();
    this.btnSalvage.textContent = this.#isSalvaging ? '正在确认分解…' : '确认分解' +
      (allowed ? ' · ' + product(recipe, quantity) : '');
    if (!recipe) this.salvagePreview.textContent = this.#refundable ? '没有数量足够返还材料的物品。' : '背包里还没有可分解的物品。';
    else if (!validQuantity) this.salvagePreview.textContent = '请输入 1 到 ' + stock + ' 之间的整数。';
    else if (!returned.length) this.salvagePreview.textContent = '没有可返还的材料，请增加数量。';
    else this.salvagePreview.textContent = allowed ? '预计返还 ' + returned.join('、') : '背包数量超过上限。';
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

  #busy() {
    return this.#isUpgrading || this.#isCrafting || this.#isSalvaging || this.mpClient.isWeaponUpgradePending?.();
  }

  #filter(category, available) {
    this.#guide = false;
    this.#selected = null;
    this.#craftCards.get('door')?.button.classList.remove('guide-door');
    this.#category = category;
    this.#available = available;
    this.#changeQuantity(1);
    this.craftGrid.scrollTop = 0;
  }

  #changeQuantity(count) {
    if (count !== undefined) this.count.value = String(count);
    this.craftHint.textContent = '';
    this.btnGoBackpack.hidden = true;
    this.#renderCraftingGrid(this.player.inventory);
  }

  async #craft() {
    const key = this.#selected;
    const count = validInput(this.count);
    this.#renderCraftingGrid(this.player.inventory);
    if (this.confirm.disabled || key !== this.#selected || !count) return;
    const recipe = this.#craftCards.get(key).recipe;
    this.#isCrafting = true;
    this.craftHint.textContent = '正在确认制作…';
    this.btnGoBackpack.hidden = true;
    this.refreshModalContent();
    try {
      const result = await this.mpClient.salvageController.craft(key, count);
      if (result.legacy) {
        this.craftHint.textContent = '单次制作已交给旧版服务器确认。';
      } else if (result.ok) {
        const slot = this.player.hotbar.indexOf(key);
        const drink = POTION_KEYS.includes(key);
        const armor = ARMOR_ITEM_KEYS.includes(key);
        const location = key === 'arrow' ? '计入弹药' : slot >= 0 ? '快捷栏 ' + (slot + 1) + ' 号格'
          : armor || drink ? '已放入背包' : '已放入背包，快捷栏已满';
        this.craftHint.textContent = '已制作 ' + product(recipe, count * recipe.outputCount) + ' · ' + location;
        this.btnGoBackpack.hidden = slot >= 0 || key === 'arrow';
        this.btnGoBackpack.textContent = drink ? '去背包饮用' : '去背包装备';
        this.count.value = '1';
        this.player.sound?.playCraft?.();
      } else {
        this.craftHint.textContent = ({ materials: '材料不足，请重新选择次数。', invalid: '数量超出范围。',
          save_failed: '保存失败，未扣材料，可以重试。', disconnected: '连接中断，正在核对结果，请勿重复制作。'
        })[result.reason] ?? '请等待存档同步后重试。';
      }
    } catch {
      this.craftHint.textContent = '未收到制作确认，请先核对背包。';
    } finally {
      this.#isCrafting = false;
      this.refreshModalContent();
    }
  }

  #ensureCraftingCards() {
    if (this.#craftCards.size) return;
    for (const recipe of CRAFTING_RECIPES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'craft-card';
      button.dataset.craftKey = recipe.key;
      const title = document.createElement('span');
      title.className = 'craft-card-title';
      if (ARMOR_ITEM_KEYS.includes(recipe.key)) {
        const icon = document.createElement('span');
        icon.className = 'backpack-armor-icon';
        icon.dataset.armorItem = recipe.key;
        title.append(icon, recipe.name);
      } else title.textContent = recipe.icon + ' ' + recipe.name;
      const owned = document.createElement('span');
      button.append(title, owned);
      this.craftGrid.append(button);
      this.#craftCards.set(recipe.key, { recipe, button, owned });
    }
  }

  #renderCraftingGrid(inv) {
    this.#ensureCraftingCards();
    const category = this.#guide ? 'all' : this.#category;
    const only = !this.#guide && this.#available;
    for (const button of this.categories) {
      button.setAttribute('aria-pressed', String(button.dataset.category === category));
      button.disabled = this.#isCrafting;
    }
    this.affordable.setAttribute('aria-pressed', String(only));
    this.affordable.disabled = this.#isCrafting;
    let first;
    for (const [key, { button, owned }] of this.#craftCards) {
      const max = maxCraftCount(inv, key);
      const hide = (category !== 'all' && recipeCategory(key) !== category) || (only && !max);
      if (hide && document.activeElement === button) this.affordable.focus();
      button.hidden = hide;
      if (hide) continue;
      first ??= key;
      button.disabled = this.#isCrafting;
      owned.textContent = '已有 ' + inv[key] + (max ? ' · 可做 ' + max + ' 次' : ' · 缺料');
      owned.className = max ? 'wb-ready' : 'wb-short';
    }
    if (!this.#selected || this.#craftCards.get(this.#selected)?.button.hidden) {
      this.#selected = first;
      this.count.value = '1';
    }
    this.craftGrid.hidden = !first;
    document.getElementById('craft-empty').hidden = !!first;
    document.getElementById('craft-details').hidden = !first;
    this.confirm.disabled = true;
    for (const [key, { button }] of this.#craftCards) {
      button.setAttribute('aria-pressed', String(this.#selected === key));
    }
    this.track.hidden=!first;
    if (!first) return;
    const key = this.#selected;
    const { recipe } = this.#craftCards.get(key);
    const legacy = this.mpClient.salvageController?.singleOnly;
    const max = maxCraftCount(inv, key);
    const count = validInput(this.count);
    const preview = previewCraft(inv, key, count);
    const busy = this.#busy();
    this.count.disabled = legacy || busy;
    this.count.max = '99';
    this.track.disabled=busy || !count || count>99;
    this.track.textContent=this.trackLabel?.(key,count) ?? '追踪材料';
    this.maximum.disabled = legacy || !max || busy;
    this.maximum.textContent = '最大 ' + max;
    this.steps[0].disabled = legacy || count <= 1 || busy;
    this.steps[1].disabled = legacy || count >= 99 || busy;
    document.getElementById('craft-title').textContent = recipe.name + ' · 每次 ' + recipe.outputCount + ' ' + unit(key);
    document.getElementById('craft-desc').textContent = (legacy ? '旧版服务器仅支持单次制作。' : '') +
      potionDescription(recipe.key, THROW_KEYS.includes(recipe.key) ? THROW_HINT : recipe.desc);
    const costs = document.getElementById('craft-costs');
    costs.replaceChildren();
    if (preview) {
      for (const [item, amount] of Object.entries(preview.cost)) {
        const row = document.createElement('div');
        const shortage = preview.missing[item];
        row.className = shortage ? 'wb-short' : 'wb-ready';
        row.textContent = (RESOURCE_NAMES[item] ?? item) + ' ' + inv[item] + ' − ' + amount +
          (shortage ? ' · 还差 ' + shortage : ' → 剩 ' + (inv[item] - amount));
        costs.append(row);
      }
    }
    const output = document.getElementById('craft-output');
    output.textContent = preview?.ok ? '本次产出 ' + product(recipe, preview.output) :
      !count ? '请输入正整数次数' : preview && Object.keys(preview.missing).length ? '材料不足' : '数量超出上限';
    output.className = preview?.ok ? 'wb-ready' : 'wb-short';
    this.confirm.disabled = busy || !preview?.ok || (legacy && count !== 1);
    this.confirm.textContent = this.#isCrafting ? '正在确认…' : '确认制作' + (preview?.ok ? ' · ' + count + ' 次' : '');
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
      const pending = this.#isUpgrading || this.#isSalvaging || this.#isCrafting ||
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
    const pending = this.#isUpgrading || this.#isCrafting || this.#isSalvaging ||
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
