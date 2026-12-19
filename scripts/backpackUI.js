import { RESOURCE_NAMES } from './blocks.js';
import { DEFAULT_HOTBAR, INVENTORY_KEYS, PLACEABLE_ITEM_KEYS } from './inventoryModel.js';

const textureFiles = {
  dirt: 'dirt.png',
  tree: 'tree_side.png',
  stone: 'stone.png',
  sand: 'sand.png',
  grass: 'grass_side.png',
  leaves: 'leaves.png',
  snow: 'snow_side.png',
  fist: 'fist.png',
  pollution: 'pollution.png',
  monsterBlock: 'monster_block.png',
  bed: 'bed.png',
};

function createItemIcon(key, className) {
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

export class BackpackUI {
  #selection;
  #materials = [];
  #resources = [];
  #slots = [];

  constructor(player) {
    this.player = player;
    this.dialog = document.getElementById('backpack-dialog');
    this.result = document.getElementById('backpack-result');
    this.dialog.addEventListener('close', () => {
      if (!this.isOpen()) this.player.setInteractionModalOpen(false);
    });

    const materials = document.getElementById('backpack-materials');
    for (const key of [...PLACEABLE_ITEM_KEYS, null]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'backpack-material';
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
      materials.append(button);
      this.#materials.push({ key, button, count });
    }

    const resources = document.getElementById('backpack-resources');
    for (const key of INVENTORY_KEYS.filter((item) => !PLACEABLE_ITEM_KEYS.includes(item))) {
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
      this.#slots.push({ slot, name, icon });
    }

    this.player.addInventoryListener(() => {
      if (this.isOpen()) this.#render();
    });
  }

  isOpen() {
    return this.dialog.open;
  }

  open() {
    if (this.isOpen() || this.player.isDead || this.player.interactionModalOpen) return false;
    this.#selection = undefined;
    writeText(this.result, '');
    this.#render();
    this.dialog.showModal();
    this.player.setInteractionModalOpen(true);
    return true;
  }

  close() {
    if (this.isOpen()) this.dialog.close();
  }

  #select(key) {
    this.#selection = key;
    writeText(this.result, key ? `已选${RESOURCE_NAMES[key]}，请选择快捷栏格子。` : '请选择要清空的格子。');
    this.#render();
  }

  #assign(slot) {
    if (this.#selection === undefined) {
      writeText(this.result, '请先选择材料或「清空格子」。');
      return;
    }

    const key = this.#selection;
    this.player.assignHotbar(slot, key);
    this.#selection = undefined;
    writeText(this.result, key ? `${slot} 号格已设为${RESOURCE_NAMES[key]}。` : `${slot} 号格已清空。`);
    this.#render();
  }

  #render() {
    for (const { key, button, count } of this.#materials) {
      button.setAttribute('aria-pressed', String(key === this.#selection));
      if (count) writeText(count, this.player.inventory[key] ?? 0);
    }
    for (const { key, count } of this.#resources) {
      writeText(count, this.player.inventory[key] ?? 0);
    }
    for (const { slot, name, icon } of this.#slots) {
      const item = this.player.getSlotItem(slot);
      writeText(name, item?.name ?? '空位');
      updateItemIcon(icon, item?.key, 'backpack-icon');
    }
  }
}
