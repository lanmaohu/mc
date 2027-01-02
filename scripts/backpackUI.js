import { LayoutView } from './layoutView.js';
import { HEALTH_STEP, MAX_HEALTH, readMaxHealth } from './healthRules.js';
import { ARMOR_ITEMS, ARMOR_ITEM_KEYS, armorReduction, normalizeArmor } from './armorRules.js';
import {
  armorPanelHasContent,
  resetArmorPanelState,
  syncArmorPanelState,
  toggleArmorPanelState,
} from './armorPanelState.js';
import { THROW_HINT, THROW_POTIONS } from './throwPotions.js';
import { POTIONS, POTION_KEYS, isInvulnerable } from './potions.js';
import { RESOURCE_NAMES } from './blocks.js';
import { DEFAULT_HOTBAR, INVENTORY_KEYS, HOTBAR_KEYS } from './inventoryModel.js';

const textureFiles = {
  dirt: 'dirt.png',
  tree: 'tree_side.png',
  stone: 'stone.png',
  sand: 'sand.png',
  grass: 'grass_side.png',
  leaves: 'leaves.png',
  peachLeaves: 'peach_leaves.svg',
  glowstone: 'glowstone.svg',
  thunderwood:'thunderwood.svg',
  snow: 'snow_side.png',
  fist: 'fist.png',
  pollution: 'pollution.png',
  monsterBlock: 'monster_block.png',
  bed: 'bed.png',
  sign: 'sign.svg',
  harmPotion: 'harmPotion.svg',
  poisonPotion: 'poisonPotion.svg',
};

function createItemIcon(key, className) {
  if (key === 'carpet') {
    const icon = document.createElement('span');
    icon.classList.add(className, 'carpet-item-icon');
    return icon;
  }

  const textureFile = textureFiles[key];
  if (textureFile) {
    const icon = document.createElement('img');
    icon.src = `textures/${textureFile}`;
    icon.alt = '';
    icon.className = className;
    return icon;
  }

  const icons = document.getElementById('backpack-utility-icons');
  const icon = icons?.content.querySelector(`[data-item-icon="${key}"]`)?.cloneNode(true);
  if (icon) icon.classList.add(className, 'tool-svg');
  return icon;
}

function writeText(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function updateItemIcon(element, key, className) {
  const itemKey = key ?? '';
  if (element.dataset.itemKey === itemKey) return;
  element.dataset.itemKey = itemKey;
  const icon = key && createItemIcon(key, className);
  if (icon) element.replaceChildren(icon);
  else element.replaceChildren();
}

export function renderHotbar(player) {
  for (let slot = 1; slot <= DEFAULT_HOTBAR.length; slot++) {
    const element = document.getElementById(`toolbar-${slot}`);
    const countLabel = document.getElementById(`toolbar-count-${slot}`);
    if (!element || !countLabel) continue;

    const item = player.getSlotItem(slot);
    const count = item ? (player.inventory[item.key] ?? 0) : 0;
    element.title = item?.name ?? '空位（在背包中分配）';
    element.classList.toggle('slot-empty', count === 0);
    countLabel.hidden = !item;
    writeText(countLabel, count);
    updateItemIcon(element.querySelector('.toolbar-item-icon'), item?.key, 'toolbar-icon');
  }
}

const ITEM_DESCRIPTIONS = {
  peachLeaves: '粉色树冠可采集做装饰。挖带果的树叶还能获得仙桃，拾取回复 20 点生命。',
  thunderwood:'落雷击中天然树干时有机会生成，带着浅蓝电纹的建材。',
  glowstone: '青色晶簇下方一格藏着萤石。可做夜间路标，只有石头本身发光，不会阻止刷怪。',
  ...Object.fromEntries(THROW_POTIONS.map(item => [item.key, `${THROW_HINT}。${item.effect}，无视护甲与抗性，无敌时免疫。`])),
  sign: '放置后点击写字，也可以右键或按 E 编辑。用铁镐挖下回收。',
  carpet: '铺在承重方块上，厚度为 1/5 格。站在上面每完整一秒恢复 1 点生命。',
  bed: '横占两格；拿 9 号武器击床认主设重生点，夜晚可跳过黑夜（沙地上会爆炸）。',
  fist: '自动攻击 4.5 格内怪物的防御炮台；放置后拿 9 号武器击打认主。',
  pollution: '放置 1 秒后会把相邻普通方块同化为同一种材料。',
  monsterBlock: '每隔 5 秒刷出 1 只巡逻兵；紧贴火把或附近 ≥4 只怪时暂停。',
  tnt: '按 E / 右键 / 挥剑点燃，2.5 秒后炸毁半径 5 格内的方块。关闭「我可攻击队友」也会炸伤自己和队友！',
  door: '自动建造两格高木门；按 E / 右键开关，关门可阻挡怪物。',
  torch: '提供照明并阻止封闭房间自然刷怪，也可暂停紧贴的怪兽方块。',
  ladder: '贴墙放置，靠近按 W / 空格攀爬。'
};

export class BackpackUI {
  #selection;
  #materials = [];
  #resources = [];
  #slots = [];
  #armorCards = [];
  #potions = [];
  #armorPending = false;
  #ownsModalLock = false;
  #armorGrid;
  #armorToggle;
  #armorPanelState = resetArmorPanelState();

  constructor(player) {
    this.player = player;
    this.onOpenForge = null;
    this.dialog = document.getElementById('backpack-dialog');
    this.result = document.getElementById('backpack-result');
    this.itemDesc = document.getElementById('backpack-item-desc');
    this.dialog.addEventListener('close', () => this.#releaseModalLock());

    document.getElementById('btn-backpack-go-forge')?.addEventListener('click', () => {
      if (this.#armorPending || this.player.arenaRestricted) return;
      if (!this.isOpen()) return;
      this.close();
      this.onOpenForge?.();
    });

    this.healthButton = document.getElementById('health-upgrade');
    this.healthLimit = document.getElementById('health-limit');
    this.healthCost = document.getElementById('health-cost');
    this.healthResult = document.getElementById('health-result');
    this.healthButton?.addEventListener('click', () => void this.#changeArmor('health', { key: 'diamond' }));
    this.#armorGrid = document.getElementById('backpack-armor-grid');
    this.#armorToggle = document.getElementById('backpack-armor-toggle');
    this.armorTotal = document.getElementById('backpack-armor-total');
    if (this.#armorGrid) this.#buildArmorCards(this.#armorGrid);
    if (this.#armorGrid && this.#armorToggle) {
      this.#armorToggle.addEventListener('click', () => this.#toggleArmorPanel());
      this.#armorPanelState = resetArmorPanelState(this.#armorHasContent());
      this.#applyArmorPanelState();
    }

    const materials = document.getElementById('backpack-materials');
    for (const key of [...HOTBAR_KEYS, null]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'backpack-material';
      const badge = key ? document.createElement('span') : null;
      if (badge) {
        badge.className = 'backpack-slot-badge';
        badge.hidden = true;
        button.append(badge);
      }
      const icon = key ? createItemIcon(key, 'backpack-icon') : document.createElement('span');
      if (icon) {
        icon.setAttribute('aria-hidden', 'true');
        if (!key) {
          icon.className = 'backpack-icon backpack-clear-icon';
          icon.textContent = '−';
        }
        button.append(icon);
      }

      const name = document.createElement('span');
      name.textContent = key ? RESOURCE_NAMES[key] : '清空格子';
      button.append(name);
      const count = key ? document.createElement('strong') : null;
      if (count) button.append(count);
      button.addEventListener('click', () => this.#select(key));
      if (key) {
        button.addEventListener('dblclick', () => this.#quickEquip(key));
      }
      materials.append(button);
      this.#materials.push({ key, button, count, badge });
    }

    this.shelf = document.getElementById('potion-shelf');
    this.potionHud = document.getElementById('potion-hud');
    const list = document.getElementById('potion-list');
    for (const potion of POTIONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.potion = potion.key;
      const title = document.createElement('strong');
      const detail = document.createElement('small');
      detail.textContent = potion.effect + (potion.key === 'healthPotion' ? '' : ' · 60 秒');
      const action = document.createElement('span');
      action.textContent = '饮用';
      button.append(title, detail, action);
      button.addEventListener('click', () => {
        if (!this.player.potions.start(potion.key, this.player)) return;
        this.close();
        this.updatePotions();
      });
      list.append(button);
      this.#potions.push({ ...potion, button, title });
    }

    const resources = document.getElementById('backpack-resources');
    for (const key of INVENTORY_KEYS.filter(item => !HOTBAR_KEYS.includes(item) && !ARMOR_ITEM_KEYS.includes(item) && !POTION_KEYS.includes(item))) {
      const row = document.createElement('div');
      const name = document.createElement('dt');
      const count = document.createElement('dd');
      name.textContent = RESOURCE_NAMES[key];
      row.append(name, count);
      resources.append(row);
      this.#resources.push({ key, count });
    }

    const hotbar = document.getElementById('backpack-hotbar');
    for (let slot = 1; slot <= DEFAULT_HOTBAR.length; slot++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'backpack-slot';
      const number = document.createElement('span');
      number.className = 'backpack-slot-number';
      number.textContent = slot;
      const icon = document.createElement('span');
      icon.className = 'backpack-slot-icon';
      icon.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      button.append(number, icon, name);
      button.addEventListener('click', () => this.#assign(slot));
      hotbar.append(button);
      this.#slots.push({ slot, button, name, icon });
    }

    this.player.addInventoryListener(() => {
      if (this.isOpen()) this.#render();
    });
  }

  bindLayouts(personal) {
    this.layouts = new LayoutView(personal,createItemIcon,()=>{
      this.#selection = undefined;
      this.#render();
    });
    this.dialog.addEventListener('cancel',event=>{
      if (!this.layouts.confirm) return;
      event.preventDefault();
      this.layouts.action('cancel');
    });
  }

  isOpen() {
    return this.dialog.open;
  }

  open() {
    if (this.isOpen() || this.player.arenaRestricted || this.player.isDead || this.player.interactionModalOpen) return false;
    this.#selection = undefined;
    if (this.healthResult) writeText(this.healthResult, '');
    writeText(this.result, '');
    this.#armorPanelState = resetArmorPanelState(this.#armorHasContent());
    this.#render();
    this.layouts?.open();
    this.dialog.showModal();
    this.#ownsModalLock = true;
    this.player.setInteractionModalOpen(true);
    return true;
  }

  close() {
    if (!this.isOpen()) return;
    this.dialog.close();
    // Native dialog.close() queues its close event. Release synchronously so
    // the workbench can open, without letting that event unlock the next modal.
    this.#releaseModalLock();
  }

  #releaseModalLock() {
    if (!this.#ownsModalLock || this.isOpen()) return;
    this.#ownsModalLock = false;
    this.player.setInteractionModalOpen(false);
  }

  #buildArmorCards(grid) {
    for (const item of ARMOR_ITEMS) {
      const card = document.createElement('div');
      card.className = 'backpack-armor-card';
      card.dataset.armorSlot = item.slot;
      const copy = document.createElement('div');
      copy.className = 'backpack-armor-copy';
      const icon = document.createElement('span');
      icon.className = 'backpack-armor-icon';
      icon.dataset.armorItem = item.key;
      icon.setAttribute('aria-hidden', 'true');
      const title = document.createElement('strong');
      title.textContent = item.name;
      const reduction = document.createElement('small');
      reduction.textContent = `减伤 ${item.reduction}%`;
      const description = document.createElement('div');
      description.append(title, reduction);
      copy.append(icon, description);

      const meta = document.createElement('div');
      meta.className = 'backpack-armor-meta';
      const status = document.createElement('span');
      const count = document.createElement('span');
      meta.append(status, ' · ', count);

      const button = document.createElement('button');
      button.className = 'backpack-armor-action';
      button.type = 'button';
      button.addEventListener('click', () => void this.#changeArmor(button.dataset.armorAction, item));
      card.append(copy, meta, button);
      grid.append(card);
      this.#armorCards.push({ item, card, status, count, button });
    }
  }

  #renderArmor() {
    if (this.healthButton) {
      const limit = readMaxHealth(this.player.maxHealth);
      const full = limit >= MAX_HEALTH;
      const diamonds = this.player.inventory.diamond ?? 0;
      writeText(this.healthLimit, '永久生命上限 ' + limit + (full ? ' · 已满' : ' → ' + (limit + HEALTH_STEP)));
      writeText(this.healthCost, full ? '已永久强化至上限' : '消耗 1 钻石（持有 ' + diamonds + '）· 回血 ' + HEALTH_STEP);
      writeText(this.healthButton, full ? '已满级' : '强化生命');
      this.healthButton.disabled = full || diamonds < 1 || this.#armorPending;
    }
    const armor = normalizeArmor(this.player.armor);
    if (this.armorTotal) writeText(this.armorTotal, `总减伤 ${armorReduction(armor)}%`);
    this.#armorPanelState = syncArmorPanelState(
      this.#armorPanelState,
      armorPanelHasContent(armor, this.player.inventory),
    );
    this.#applyArmorPanelState();
    for (const { item, card, status, count, button } of this.#armorCards) {
      const equipped = armor[item.slot] === item.key;
      const available = this.player.inventory[item.key] ?? 0;
      const action = equipped ? '脱下' : '穿上';
      card.classList.toggle('is-equipped', equipped);
      card.hidden = !equipped && !available && Boolean(item.effect || armor[item.slot]);
      writeText(status, equipped ? '已装备' : armor[item.slot] ? '可换装' : '空槽');
      writeText(count, `库存 ${available}`);
      writeText(button, action);
      button.setAttribute('aria-label', `${action}${item.name}`);
      button.dataset.armorAction = equipped ? 'unequip' : 'equip';
      button.disabled = this.#armorPending || (!equipped && available < 1);
    }
  }

  #armorHasContent() {
    return armorPanelHasContent(this.player.armor, this.player.inventory);
  }

  #toggleArmorPanel() {
    this.#armorPanelState = toggleArmorPanelState(
      this.#armorPanelState,
      this.#armorHasContent(),
    );
    this.#applyArmorPanelState();
  }

  #applyArmorPanelState() {
    if (!this.#armorGrid || !this.#armorToggle) return;
    this.#armorGrid.hidden = !this.#armorPanelState.expanded;
    this.#armorToggle.setAttribute('aria-expanded', String(this.#armorPanelState.expanded));
    writeText(this.#armorToggle, this.#armorPanelState.expanded ? '收起' : '展开');
  }

  async #changeArmor(action, item) {
    if (this.#armorPending) return;
    this.#armorPending = true;
    this.#renderArmor();
    writeText(this.result, '');
    const upgrading = action === 'health';
    if (upgrading) writeText(this.healthResult, '');
    let result;
    try {
      result = await this.player.armorController?.request(action, item.key);
    } catch {
      result = { ok: false, reason: 'save_failed' };
    } finally {
      this.#armorPending = false;
    }
    if (upgrading) {
      if (result?.ok) this.player.sound?.playUiClick?.();
      writeText(this.healthResult, result?.ok ? '强化成功，生命上限已升至 ' + this.player.maxHealth : '强化未完成，请检查钻石和存档状态。');
    } else if (result?.ok) {
      this.player.sound?.playUiClick?.();
      writeText(this.result, `已${action === 'unequip' ? '脱下' : '穿上'}${item.name}。`);
    } else {
      writeText(this.result, result?.reason === 'save_failed' ? '穿戴保存失败，请重试。' : '穿戴未完成，请重试。');
    }
    this.#renderArmor();
  }

  #select(key) {
    this.#selection = key;
    this.player.sound?.playUiClick?.();
    writeText(this.result, key ? `已选${RESOURCE_NAMES[key]}，请选择快捷栏格子（或双击快装）。` : '请选择要清空的格子。');
    if (this.itemDesc) {
      const desc = key ? (ITEM_DESCRIPTIONS[key] ?? '可放置到 1–8 号快捷栏进行建造。') : '选中一个快捷栏格子以清空它。';
      writeText(this.itemDesc, desc);
    }
    this.#render();
  }

  #quickEquip(key) {
    const existing = this.player.hotbar?.indexOf(key) ?? -1;
    if (existing >= 0) {
      writeText(this.result, `${RESOURCE_NAMES[key]}已在 ${existing + 1} 号格。`);
      return;
    }
    const emptyIdx = this.player.hotbar?.findIndex((entry) => entry === null) ?? -1;
    const targetSlot = emptyIdx >= 0 ? emptyIdx + 1 : 8;
    this.player.assignHotbar(targetSlot, key);
    this.#selection = undefined;
    this.player.sound?.playUiClick?.();
    writeText(this.result, `已将${RESOURCE_NAMES[key]}装入 ${targetSlot} 号格。`);
    this.#render();
  }

  #assign(slot) {
    if (this.#selection === undefined) {
      writeText(this.result, '请先选择材料或「清空格子」。');
      return;
    }

    const key = this.#selection;
    this.player.assignHotbar(slot, key);
    this.player.sound?.playUiClick?.();
    this.#selection = undefined;
    writeText(this.result, key ? `${slot} 号格已设为${RESOURCE_NAMES[key]}。` : `${slot} 号格已清空。`);
    this.#render();
  }

  updatePotions() {
    const { potions } = this.player;
    const now = Date.now();
    const finished = potions.update(this.player, now);
    if (finished) {
      this.player.hud?.showToast?.(`${RESOURCE_NAMES[finished]}已生效`, 1600);
      if (this.isOpen()) this.#render();
    }
    const captions = [];
    const compact = [];
    for (const { key, name, icon } of POTIONS) {
      if (potions.drinking?.key === key) {
        const time = Math.ceil((potions.drinking.endsAt - now) / 100) / 10;
        captions.push(`正在喝${name} · ${time.toFixed(1)} 秒`);
        compact.push(`喝${icon}${time.toFixed(1)}`);
      }
      if (potions.active(key, now)) {
        const seconds = Math.ceil((potions.effects[key] - now) / 1000);
        const immune = key === 'resistancePotion' && isInvulnerable(this.player.armor, potions.effects, now);
        captions.push(`${icon} ${immune ? '无敌' : name.replace('药水', '')} ${seconds}s`);
        compact.push(`${immune ? '无敌' : icon}${seconds}s`);
      }
    }
    this.potionHud.hidden = captions.length === 0;
    const label = captions.join('  ·  ');
    if (this.potionHud.getAttribute('aria-label') === label) return;
    this.potionHud.setAttribute('aria-label', label);
    this.potionHud.replaceChildren();
    const full = document.createElement('span');
    full.className = 'potion-full';
    full.textContent = label;
    this.potionHud.append(full);
    for (const text of compact) {
      const chip = document.createElement('span');
      chip.className = 'potion-chip';
      chip.textContent = text;
      this.potionHud.append(chip);
    }
  }

  #render() {
    this.layouts?.render();
    this.#renderArmor();
    this.shelf.hidden = !this.#potions.some(({ key }) => this.player.inventory[key] > 0);
    for (const { key, name, icon, button, title } of this.#potions) {
      const quantity = this.player.inventory[key] ?? 0;
      button.hidden = quantity === 0;
      button.disabled = Boolean(this.player.potions.drinking || this.player.bedRest);
      writeText(title, `${icon} ${name} ×${quantity}`);
    }
    const awaiting = this.#selection !== undefined;
    for (const { key, button, count, badge } of this.#materials) {
      const qty = key ? (this.player.inventory[key] ?? 0) : 1;
      button.setAttribute('aria-pressed', String(key === this.#selection));
      button.classList.toggle('is-zero', Boolean(key) && qty <= 0);
      if (count) writeText(count, qty);
      if (badge) {
        const slotIndex = this.player.hotbar?.indexOf(key) ?? -1;
        badge.hidden = slotIndex < 0;
        if (slotIndex >= 0) writeText(badge, `${slotIndex + 1}号格`);
      }
    }
    for (const { key, count } of this.#resources) {
      writeText(count, this.player.inventory[key] ?? 0);
    }
    for (const { slot, button, name, icon } of this.#slots) {
      const item = this.player.getSlotItem(slot);
      button.classList.toggle('awaiting-assign', awaiting);
      writeText(name, item?.name ?? '空位');
      updateItemIcon(icon, item?.key, 'backpack-icon');
    }
  }
}
