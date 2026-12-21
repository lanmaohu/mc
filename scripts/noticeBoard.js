import * as THREE from 'three';
import { ARENA_INTERACTION_REACH, ARENA_LAYOUT_VERSION, arenaInReach, arenaSignAnchor } from './arenaRules.js';
import { appendNotice, normalizeNoticeText, NOTICE_MAX_LENGTH, readNoticeState } from './noticeRules.js';

const CENTER = new THREE.Vector2();
const ERRORS = {
  empty: '请输入留言。',
  too_long: '留言最多 60 字。',
  out_of_range: '请回到告示牌旁再发布。',
  not_ready: '连接暂未就绪，草稿已保留。',
  save_failed: '留言暂时无法保存，草稿已保留。'
};

function boardLines(context, text, width) {
  const lines = [''];
  for (const character of text.replace(/\s+/gu, ' ')) {
    const last = lines.length - 1;
    if (lines[last] && context.measureText(lines[last] + character).width > width) lines.push(character);
    else lines[last] += character;
  }
  return lines;
}

export class NoticeBoard {
  #scope = null;
  #roomReady = false;
  #state = readNoticeState();
  #anchor = null;
  #pending = null;
  #draftRequest = null;
  #timer = null;
  #raycaster = new THREE.Raycaster();
  #nextHintAt = 0;
  #composing = false;

  constructor(scene, world, player, connection) {
    Object.assign(this, { world, player, connection });
    this.hint = document.getElementById('notice-hint');
    this.dialog = document.getElementById('notice-dialog');
    this.input = document.getElementById('notice-text');
    this.history = document.getElementById('notice-history');
    this.status = document.getElementById('notice-status');
    this.count = document.getElementById('notice-count');
    this.publish = document.getElementById('notice-publish');
    this.canvas = document.createElement('canvas');
    this.canvas.width = 768;
    this.canvas.height = 480;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    this.board = new THREE.Group();
    this.board.visible = false;
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.83, 1.23),
      new THREE.MeshLambertMaterial({ color: 0x765035 }));
    this.face = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.8),
      new THREE.MeshBasicMaterial({ map: this.texture }));
    this.face.rotation.y = Math.PI / 2;
    this.face.position.x = 0.048;
    this.board.add(back, this.face);
    scene.add(this.board);

    this.input.addEventListener('input', () => this.#renderCount());
    this.input.addEventListener('compositionstart', () => { this.#composing = true; });
    this.input.addEventListener('compositionend', () => { this.#composing = false; });
    document.getElementById('notice-touch').addEventListener('click', event => {
      event.stopPropagation();
      this.openIfTargeted();
    });
    this.publish.addEventListener('click', () => this.#post());
    document.getElementById('notice-close').addEventListener('click', () => this.close());
    this.dialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (!this.#composing) this.close();
    });
    for (const type of ['keydown', 'keyup']) this.dialog.addEventListener(type, event => event.stopPropagation());
  }

  #isTargeted() {
    const anchor = this.#anchor;
    if (!anchor || !this.board.visible || !this.player.isActive || this.player.interactionModalOpen ||
        !arenaInReach(this.player.position, anchor)) return false;
    this.#raycaster.setFromCamera(CENTER, this.player.camera);
    const [hit] = this.#raycaster.intersectObject(this.face, false);
    if (!hit || hit.distance > ARENA_INTERACTION_REACH) return false;
    const [obstacle] = this.#raycaster.intersectObject(this.world, true);
    return !obstacle || obstacle.distance >= hit.distance;
  }

  openIfTargeted() {
    if (!this.#isTargeted()) return false;
    this.hint.hidden = true;
    this.player.setInteractionModalOpen(true);
    this.dialog.showModal();
    this.input.focus();
    return true;
  }

  close() {
    if (!this.dialog.open) return;
    this.#composing = false;
    this.dialog.close();
    this.player.setInteractionModalOpen(false);
  }

  useOffline(raw) {
    this.#switchScope('offline');
    this.#roomReady = false;
    this.#setState(readNoticeState(raw));
  }

  useRoom(roomKey, raw) {
    this.#switchScope('room:' + roomKey);
    this.#roomReady = raw != null;
    if (this.#roomReady) this.receive(raw);
  }

  disconnect() {
    this.#roomReady = false;
    if (this.#pending) this.#finish(false, 'not_ready');
  }

  receive(raw) {
    const state = readNoticeState(raw);
    if (state.revision < this.#state.revision) return;
    this.#setState(state);
  }

  receiveResult(result) {
    if (result.requestId !== this.#pending) return;
    this.#finish(result.ok === true, result.reason);
  }

  update() {
    const next = this.connection.arenaController.version === ARENA_LAYOUT_VERSION && this.#scope
      ? arenaSignAnchor(this.world.arenaSite) : null;
    this.board.visible = Boolean(next);
    if (!next) {
      this.hint.hidden = true;
      return;
    }
    if (this.#anchor?.x !== next.x || this.#anchor?.y !== next.y || this.#anchor?.z !== next.z) {
      this.#anchor = next;
      this.board.position.set(next.x - 0.42, next.y, next.z + 0.16);
      this.board.updateMatrixWorld(true);
      this.#paintBoard();
    }
    const now = performance.now();
    if (now >= this.#nextHintAt) {
      this.#nextHintAt = now + 125;
      this.hint.hidden = !this.#isTargeted();
    }
  }

  #switchScope(scope) {
    if (scope === this.#scope) return;
    this.close();
    this.#scope = scope;
    this.#state = readNoticeState();
    clearTimeout(this.#timer);
    this.#pending = null;
    this.#draftRequest = null;
    this.input.value = '';
    this.status.textContent = '';
    this.publish.disabled = false;
    this.#renderCount();
    this.#renderHistory();
    this.#paintBoard();
  }

  #setState(state) {
    this.#state = state;
    this.#paintBoard();
    this.#renderHistory();
  }

  #renderCount() {
    const length = Array.from(this.input.value.trim()).length;
    this.count.textContent = length + ' / ' + NOTICE_MAX_LENGTH;
  }

  #renderHistory() {
    const messages = this.#state.messages;
    const entries = messages.map(({ text, authorName }) => {
      const entry = document.createElement('li');
      const author = document.createElement('strong');
      const message = document.createElement('span');
      author.textContent = authorName;
      message.textContent = text;
      entry.append(author, message);
      return entry;
    });
    if (!entries.length) {
      const empty = document.createElement('li');
      empty.textContent = '还没有留言。';
      entries.push(empty);
    }
    this.history.replaceChildren(...entries);
  }

  #paintBoard() {
    const context = this.canvas.getContext('2d');
    context.fillStyle = '#734427';
    context.fillRect(0, 0, 768, 480);
    context.strokeStyle = '#edcd8f';
    context.lineWidth = 9;
    context.strokeRect(14, 14, 740, 452);
    context.fillStyle = '#fce7ba';
    context.textAlign = 'center';
    const latest = this.#state.messages[0];
    context.font = 'bold 48px sans-serif';
    context.fillText('公用告示牌', 384, 85);
    let size = 52;
    let lines;
    do {
      context.font = 'bold ' + size + 'px sans-serif';
      lines = boardLines(context, latest?.text ?? '靠近查看或留言', 650);
      size -= 4;
    } while (lines.length > 5 && size >= 32);
    for (const [index, line] of lines.slice(0, 5).entries()) context.fillText(line, 384, 156 + 51 * index, 650);
    if (latest) {
      context.font = '34px sans-serif';
      context.fillText(latest.authorName, 384, 426, 650);
    }
    this.texture.needsUpdate = true;
  }

  #post() {
    if (this.#pending || this.#composing) return;
    const normalized = normalizeNoticeText(this.input.value);
    if (!normalized.ok) {
      this.status.textContent = ERRORS[normalized.reason] ?? ERRORS.not_ready;
      return;
    }
    if (!this.player.isActive || !arenaInReach(this.player.position, this.#anchor)) {
      this.status.textContent = ERRORS.out_of_range;
      return;
    }

    const { text } = normalized;
    if (this.#draftRequest?.text !== text) {
      const key = crypto.getRandomValues(new Uint32Array(4));
      this.#draftRequest = { text, requestId: Array.from(key, value => value.toString(16).padStart(8, '0')).join('') };
    }
    const { requestId } = this.#draftRequest;
    this.#pending = requestId;
    this.publish.disabled = true;
    this.status.textContent = '正在发布…';
    if (this.#scope === 'offline' && this.connection.canUseOfflineTnt()) {
      this.#postOffline(requestId, text);
      return;
    }
    if (!this.#roomReady || !this.connection.sendArenaNotice({ requestId, text })) {
      this.#finish(false, 'not_ready');
      return;
    }
    this.#timer = setTimeout(() => this.#finish(false, 'not_ready'), 5500);
  }

  #postOffline(requestId, text) {
    const authorName = this.player.playerName.trim() || '玩家';
    const previous = this.world.offlineNotice;
    const result = appendNotice(readNoticeState(previous), {
      requestId, text, authorName, authorKey: authorName.toUpperCase()
    });
    if (!result.ok) return this.#finish(false, result.reason);
    this.world.offlineNotice = result.state;
    if (!this.connection.saveLocalCastleWorld()) {
      this.world.offlineNotice = previous;
      return this.#finish(false, 'save_failed');
    }
    this.#setState(result.state);
    this.#finish(true);
  }

  #finish(ok, reason) {
    clearTimeout(this.#timer);
    this.#pending = null;
    this.publish.disabled = false;
    this.status.textContent = ok ? '已发布。' : ERRORS[reason] ?? '发布失败，草稿已保留。';
    if (!ok) return;
    if (normalizeNoticeText(this.input.value).text === this.#draftRequest?.text) this.input.value = '';
    this.#draftRequest = null;
    this.#renderCount();
  }
}
