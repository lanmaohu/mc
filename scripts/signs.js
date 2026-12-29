import * as THREE from 'three';
import { SIGN_BLOCK_ID } from './inventoryModel.js';
import { blockEditKey } from './multiplayer/blockEdits.js';
import { NOTICE_MAX_LENGTH } from './noticeRules.js';

const geometry = new THREE.BoxGeometry(1.003, 1.003, 1.003);

function makeLabel({ x, y, z, text }) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 384;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#7b4827';
  ctx.fillRect(0, 0, 384, 384);
  ctx.fillStyle = '#edbf7a';
  ctx.fillRect(14, 14, 356, 356);
  ctx.fillStyle = '#c89051';
  for (let row = 1; row < 6; row++) ctx.fillRect(14, 14 + row * 59, 356, 3);
  ctx.fillStyle = '#452915';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const chars = Array.from(text);
  const width = Math.min(10, Math.max(4, Math.ceil(Math.sqrt(chars.length * 1.5))));
  const lines = Math.ceil(chars.length / width);
  const size = Math.floor(326 / width);
  ctx.font = `bold ${size}px sans-serif`;
  for (let i = 0; i < lines; i++) {
    const line = chars.slice(i * width, (i + 1) * width).join('');
    ctx.fillText(line, 192, 192 + (i - (lines - 1) / 2) * size * 1.35, 332);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map }));
  label.position.set(x, y, z);
  return label;
}

export class Signs {
  entries = new Map();
  labels = new Map();
  nextRender = 0;

  constructor(scene, world, player, connection) {
    Object.assign(this, { scene, world, player, connection });
    this.dialog = document.getElementById('sign-dialog');
    this.input = document.getElementById('sign-text');
    this.status = document.getElementById('sign-status');
    this.button = document.getElementById('sign-save');
    this.dialog.addEventListener('close', () => {
      this.editing = null;
      this.player.setInteractionModalOpen(false);
    });
    for (const type of ['keydown', 'keyup']) this.dialog.addEventListener(type, event => event.stopPropagation());
    this.dialog.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      this.save();
    });
    document.getElementById('sign-cancel').addEventListener('click', () => this.dialog.close());
    this.input.addEventListener('input', () => this.refresh());
    player.onSignInteract = cell => this.open(cell);
    world.addBlockChangeListener((x, y, z, blockId, notify) => {
      if (notify || blockId !== SIGN_BLOCK_ID) this.receive({ x, y, z, blockId });
    });
  }

  removeLabel(key) {
    const mesh = this.labels.get(key);
    if (!mesh) return;
    this.scene.remove(mesh);
    mesh.material.map.dispose();
    mesh.material.dispose();
    this.labels.delete(key);
  }

  replace(edits) {
    if (this.dialog.open) this.dialog.close();
    for (const key of this.labels.keys()) this.removeLabel(key);
    this.entries.clear();
    if (!Array.isArray(edits)) return;
    for (const edit of edits) {
      if (!edit || ![edit.x, edit.y, edit.z].every(Number.isSafeInteger)) continue;
      if (edit.blockId === SIGN_BLOCK_ID || this.entries.has(blockEditKey(edit))) this.receive(edit);
    }
  }

  receive(edit) {
    const key = blockEditKey(edit);
    if (edit.blockId === SIGN_BLOCK_ID) {
      const { x, y, z, signId } = edit;
      const text = typeof edit.text === 'string' ? Array.from(edit.text).slice(0, NOTICE_MAX_LENGTH).join('') : '';
      this.entries.set(key, { x, y, z, blockId: SIGN_BLOCK_ID, signId, text });
    } else {
      this.entries.delete(key);
    }
    this.removeLabel(key);
    this.nextRender = 0;
    if (this.editing?.key !== key) return;
    if (edit.blockId !== SIGN_BLOCK_ID) this.dialog.close();
    else if (!this.editing.signId) {
      this.editing.signId = edit.signId;
      this.editing.text = edit.text ?? '';
      this.refresh();
    }
  }

  update() {
    const time = performance.now();
    if (time < this.nextRender) return;
    this.nextRender = time + 300;
    for (const [key, sign] of this.entries) {
      const near = this.player.position.distanceToSquared(sign) <= 16 ** 2;
      if (!near || !sign.text || this.world.getBlock(sign.x, sign.y, sign.z)?.id !== SIGN_BLOCK_ID) {
        this.removeLabel(key);
      } else if (!this.labels.has(key)) {
        const mesh = makeLabel(sign);
        this.scene.add(mesh);
        this.labels.set(key, mesh);
      }
    }
  }

  open(cell) {
    if (this.world.homeCanEdit?.(cell.x,cell.z,this.player.position)===false) return;
    const key = blockEditKey(cell);
    this.editing = { key, ...cell, ...this.entries.get(key) };
    this.input.value = this.editing.text ?? '';
    this.player.setInteractionModalOpen(true);
    this.dialog.showModal();
    this.refresh();
    this.input.focus();
  }

  refresh() {
    const length = Array.from(this.input.value).length;
    const waiting = this.connection.hasSharedWorld && !this.editing?.signId;
    this.button.disabled = waiting || length > NOTICE_MAX_LENGTH || Boolean(this.editing?.pending);
    this.status.textContent = waiting ? '正在同步告示牌…' : `${length} / ${NOTICE_MAX_LENGTH} 字`;
  }

  save() {
    if (this.button.disabled || !this.editing) return;
    const { x, y, z, key, signId, text: original } = this.editing;
    const text = this.input.value.trim();
    if (this.world.getBlock(x, y, z)?.id !== SIGN_BLOCK_ID) return this.dialog.close();
    if (this.connection.hasSharedWorld) {
      if (!this.connection.sendSignText({ x, y, z, signId, text, original })) {
        this.status.textContent = '等待重连后再保存';
        return;
      }
      this.editing.pending = true;
      this.button.disabled = true;
      this.status.textContent = '正在保存…';
      return;
    }
    const previous = this.entries.get(key);
    this.receive({ x, y, z, blockId: SIGN_BLOCK_ID, text });
    if (this.connection.saveLocalCastleWorld()) this.dialog.close();
    else {
      this.receive(previous ?? { x, y, z, blockId: SIGN_BLOCK_ID });
      this.status.textContent = '保存失败，请重试';
    }
  }

  result(msg) {
    if (!this.editing?.pending || msg.signId !== this.editing.signId) return;
    if (msg.ok) return this.dialog.close();
    this.editing.pending = false;
    this.button.disabled = false;
    this.status.textContent = msg.conflict ? '文字已被修改，请重新打开查看' : '保存失败，请靠近后重试';
  }
}
