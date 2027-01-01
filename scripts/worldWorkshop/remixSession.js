import { chatLength } from '../chatRules.js';
import { openLibrary, workName } from './draft.js';
import { applyEdits, checkRows, freeChoices, validVisionTrigger } from './remixRules.js';
import { checkCards, describeCard, toRule } from './rules.js';

const randomId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
const invalidReply = 'AI 返回的修改无效，预览没有改变。';
const resendWarning = '再次发送可能再扣 1 次。';
const expiredReply = '这次请求已过期。' + resendWarning;
const replyHeader = ['type', 'action', 'requestId', 'sessionId', 'baseRevision', 'enabled', 'remaining'];
const questions = {
  vision: '什么时候能看清？想持续几秒？',
  difficulty: '想让怪物更多，还是更经常出现？',
  amount: '每次最多 3 只，要改成 3 只吗？',
  target: '你想改哪一条？',
};

function validQuota(msg) {
  return typeof msg?.enabled === 'boolean' && Number.isSafeInteger(msg.remaining) && msg.remaining >= 0;
}

function question({ reason, duration, trigger }) {
  if (reason === 'vision' && trigger) return '夜视要持续几秒？';
  return reason === 'vision' && duration !== undefined ? '什么时候能看清？' : questions[reason];
}

export function validRemixContext(value, rows, requireReason = false) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field.enumerable || !Object.hasOwn(field, 'value') || !['reason', 'targetId', 'duration', 'amount', 'mob', 'trigger'].includes(key)) return false;
  }
  const { reason, targetId, duration, amount, mob, trigger } = value;
  if (Object.hasOwn(value, 'mob') && (reason !== 'target' || Object.hasOwn(value, 'amount') ||
      !['boneArcher', 'patrolZombie', 'ironWarden'].includes(mob))) return false;
  if (Object.hasOwn(value, 'trigger') && (reason !== 'vision' || Object.hasOwn(value, 'duration') ||
      !validVisionTrigger(trigger))) return false;
  if (Object.hasOwn(value, 'reason')) {
    if (typeof reason !== 'string' || !Object.hasOwn(questions, reason)) return false;
  } else if (requireReason || !Object.hasOwn(value, 'targetId')) return false;
  return (!Object.hasOwn(value, 'targetId') || rows.some(row => row.id === targetId)) &&
    (!Object.hasOwn(value, 'duration') || (reason === 'vision' && Number.isInteger(duration) && duration >= 1 && duration <= 30)) &&
    (!Object.hasOwn(value, 'amount') || (reason === 'target' && Number.isInteger(amount) && amount >= 1 && amount <= 3));
}

function sameCard(a, b) {
  return JSON.stringify(toRule(a)) === JSON.stringify(toRule(b));
}

function differences(previous, rows) {
  const changes = [];
  for (const { id, card: before } of previous) {
    const after = rows.find(row => row.id === id)?.card ?? null;
    if (!after || !sameCard(before, after)) changes.push({ id, before, after });
  }
  for (const { id, card: after } of rows) {
    if (!previous.some(row => row.id === id)) changes.push({ id, before: null, after });
  }
  return changes;
}

// Only the cards and checkboxes belong to a saved work.
function contents({ rows, selected }) {
  return JSON.stringify([rows.map(row => row.card), selected]);
}

export class RemixSession {
  // Unlike the per-conversation wire revision, this also changes on load/reset.
  version = 0;

  constructor({ scope, online, send, repaint = () => {} }) {
    this.scope = scope;
    this.online = online;
    this.send = send;
    this.repaint = repaint;
    this.owner = scope();
    this.#offline();
    this.#reset();
  }

  // Stop listening without losing the ID of a request that may already have cost a turn.
  #stop() {
    clearTimeout(this.pending?.timer);
    this.pending = null;
  }

  #offline() {
    this.enabled = this.reviseV1 = false;
    this.remaining = 0;
  }

  #reset() {
    this.version++;
    this.#stop();
    this.unanswered = new Map();
    this.original = this.current = this.saved = this.clarify = null;
    this.sourceName = '';
    this.name = this.input = this.message = '';
    this.stack = [];
    this.changes = [];
    this.history = [];
    this.revision = 0;
    this.nextId = 1;
    this.sessionId = null;
  }

  syncScope() {
    const owner = this.scope();
    const changed = owner !== this.owner;
    if (changed) {
      this.#reset();
      this.owner = owner;
    }
    if (changed || !this.online()) {
      this.#offline();
      this.#stop();
    }
    return !!this.current && (!this.openedOnline || this.online());
  }

  open(source, { allowEmpty = false } = {}) {
    this.syncScope();
    const { name, cards } = source ?? {};
    const clean = checkCards(cards);
    const selected = source?.selected === undefined ? clean?.map(() => true) : source.selected;
    if (!this.owner || !clean || (!allowEmpty && !clean.length) || !Array.isArray(selected) || selected.length !== clean.length ||
        !clean.every((_, i) => typeof selected[i] === 'boolean')) {
      return this.#notice('请先选择有规则的有效玩法。');
    }
    this.#reset();
    this.sourceName = this.name = workName(name) || '';
    this.openedOnline = this.online();
    this.sessionId = randomId();
    const rows = clean.map((card, i) => ({
      id: 'r' + this.nextId++, card: cards[i].format === 2 ? toRule(card) : card,
    }));
    this.original = this.current = { rows, selected: [...selected] };
    this.saved = contents(this.current);
    this.repaint();
    return true;
  }

  pause() {
    this.syncScope();
    this.#stop();
  }

  clear() {
    this.#reset();
    this.#offline();
    this.repaint();
  }

  cancel() {
    this.pause();
    this.repaint();
  }

  setStatus(status) {
    this.syncScope();
    if (!this.online()) return;
    const valid = validQuota(status);
    this.reviseV1 = valid && status.reviseV1 === true;
    this.enabled = valid && status.enabled;
    this.remaining = valid ? status.remaining : 0;
    if (!this.reviseV1) this.#stop();
    this.repaint();
  }

  get #canRevise() {
    return !!(this.current?.rows.length && this.reviseV1 && this.enabled && this.online());
  }

  get available() {
    return this.#canRevise && this.remaining > 0;
  }

  #choices() {
    return freeChoices(this.current.rows, this.clarify ?? {});
  }

  view() {
    const editable = this.syncScope();
    const { rows = [], selected = [] } = this.current ?? {};
    const retry = this.#canRevise && !this.pending && this.unanswered.get(this.input.trim());
    const expired = retry && Date.now() >= retry.expires;
    return structuredClone({
      active: !!this.current, name: this.name, dirty: !!this.current && contents(this.current) !== this.saved,
      rows, selected, changes: this.changes, history: this.history, choices: editable ? this.#choices() : [],
      canUndo: editable && this.stack.length > 0, busy: !!this.pending, available: this.available,
      remaining: this.reviseV1 && this.enabled ? this.remaining : null,
      input: this.input, canRetry: !!retry && !expired,
      message: this.current && !editable ? '连接已断开，重连后可以继续改。'
        : expired ? expiredReply : this.message,
      question: this.clarify ? question(this.clarify) : '',
    });
  }

  snapshot() {
    this.syncScope();
    if (!this.current) return null;
    const { rows, selected } = this.current;
    return structuredClone({ name: this.name, cards: rows.map(row => row.card), selected });
  }

  #notice(message) {
    this.message = message;
    this.repaint();
    return false;
  }

  setInput(text) {
    if (this.syncScope() && typeof text === 'string') this.input = text;
  }

  submit() {
    if (!this.syncScope() || this.pending) return false;
    if (!this.#canRevise) return this.#notice('');
    const text = this.input.trim();
    const attempt = this.unanswered.get(text);
    // The server may have cached the reply that used the last turn.
    if (attempt && Date.now() < attempt.expires) return this.#request(attempt);
    if (this.remaining === 0) return this.#notice('');
    if (new TextEncoder().encode(text).length > 4096 || chatLength(text) > 200 ||
        /[\p{Cs}\u0000]/u.test(text) || !text.replace(/[\p{Cc}\p{Default_Ignorable_Code_Point}\s\p{Mn}\p{Me}\u2800]/gu, '')) {
      return this.#notice('请输入 1 至 200 字的改法，最多 4096 字节。');
    }
    const { rows, targetId } = this.current;
    const context = this.clarify ?? (targetId ? { targetId } : undefined);
    const payload = {
      action: 'revise', requestId: randomId(), sessionId: this.sessionId, baseRevision: this.revision,
      text, rows, nextId: this.nextId, ...(context && { context }),
    };
    // Keep the player's exact wording in memory. Only send a reference to the
    // work when they repeat its title, including after saving under a new name.
    let wireText = text.normalize('NFC');
    for (const name of [this.sourceName, this.name].filter(Boolean).sort((a, b) => b.length - a.length)) {
      // A short title like “回血” may itself be the rule the player wants to edit.
      const row = rows.findIndex(({card}) => card.effect?.name === name);
      if (row >= 0 && chatLength(name) >= 3) wireText = wireText.replaceAll(name, '第' + (row + 1) + '条');
      else if (chatLength(name) <= 2) {
        for (const ref of ['「' + name + '」', '《' + name + '》', name + '里', name + '中', name + '这套']) {
          wireText = wireText.replaceAll(ref, '这里');
        }
      } else wireText = wireText.replaceAll(name, '本作');
    }
    return this.#request({ payload, wireText, expires: Date.now() + 60000 });
  }

  retry() {
    if (!this.syncScope() || this.pending || !this.#canRevise) return false;
    const attempt = this.unanswered.get(this.input.trim());
    if (!attempt) return false;
    if (Date.now() >= attempt.expires) {
      this.unanswered.delete(attempt.payload.text);
      return this.#notice(expiredReply);
    }
    return this.#request(attempt);
  }

  #request(attempt) {
    for (const [text, old] of this.unanswered) {
      if (Date.now() >= old.expires) this.unanswered.delete(text);
    }
    this.unanswered.set(attempt.payload.text, attempt);
    this.message = '';
    this.pending = attempt;
    attempt.timer = setTimeout(() => {
      if (this.syncScope() && this.pending === attempt) this.#interrupted('AI 请求超时，请重试或选一个免费改法。');
    }, 12000);
    let sent;
    try {
      sent = this.send(structuredClone({ ...attempt.payload, text: attempt.wireText }));
    } catch {
      sent = false;
    }
    if (!sent && this.pending === attempt) return this.#interrupted('连接中断，请稍后重试。');
    this.repaint();
    return true;
  }

  #interrupted(message) {
    this.#stop();
    return this.#notice(message);
  }

  #fail(message) {
    // A definitive response is cached by the server, including model errors.
    this.unanswered.delete(this.pending.payload.text);
    this.#stop();
    return this.#notice(message + ' ' + resendWarning);
  }

  #remember(text, reply) {
    this.history.push({ text, reply });
    if (this.history.length > 20) this.history.shift();
  }

  receive(msg) {
    this.syncScope();
    if (msg?.type !== 'world_workshop' || !this.online()) return;
    // The panel matches these shared quota replies to its own requests.
    if (msg.action === 'status') return this.setStatus(msg);
    if (msg.action === 'suggest') return this.setStatus({ ...msg, reviseV1: this.reviseV1 });
    if (msg.action !== 'revise' || msg.sessionId !== this.sessionId || msg.baseRevision !== this.revision) return;
    const request = this.pending?.payload;
    if (!request || msg.requestId !== request.requestId) {
      // A late error retires only its own retry. Never apply a paused reply to the preview or quota.
      if (Object.hasOwn(msg, 'error')) {
        for (const [text, attempt] of this.unanswered) {
          if (attempt.payload.requestId !== msg.requestId) continue;
          this.unanswered.delete(text);
          if (!request && this.input.trim() === text) this.#notice('上次修改失败。' + resendWarning);
          break;
        }
      }
      return;
    }
    if (!validQuota(msg)) return this.#fail(invalidReply);
    this.enabled = msg.enabled;
    this.remaining = msg.remaining;
    const fields = Object.keys(msg).filter(key => !replyHeader.includes(key));
    if (fields.length === 1 && fields[0] === 'error') {
      return this.#fail(typeof msg.error === 'string' && msg.error.trim() ? msg.error.slice(0, 150) : invalidReply);
    }
    const { rows } = this.current;
    if (fields.length === 1 && fields[0] === 'clarify' && validRemixContext(msg.clarify, rows, true)) {
      if (msg.clarify.reason === 'vision' && rows.length === 5) {
        return this.#fail('每套玩法最多 5 条规则，请先删除一条。');
      }
      if (!freeChoices(rows, msg.clarify).length) return this.#fail('没有可用的改法，请换个要求。');
      this.#stop();
      this.unanswered.clear();
      this.clarify = { ...msg.clarify };
      this.#remember(request.text, question(this.clarify));
      if (this.input.trim() === request.text) this.input = '';
      this.message = '';
      this.repaint();
      return;
    }
    if (fields.length !== 3 || !fields.every(key => ['ops', 'rows', 'nextId'].includes(key))) {
      return this.#fail(invalidReply);
    }
    const result = applyEdits(rows, msg.ops, this.nextId);
    if (result.issue) return this.#fail(result.issue);
    if (result.nextId !== msg.nextId || !checkRows(msg.rows) || result.rows.length !== msg.rows.length ||
        result.rows.some(({ id, card }, i) => id !== msg.rows[i].id || !sameCard(card, msg.rows[i].card))) {
      return this.#fail(invalidReply);
    }
    if (this.input.trim() === request.text) this.input = '';
    this.#apply(result, request.text);
  }

  choose(index) {
    if (!this.syncScope() || this.pending || !Number.isInteger(index)) return false;
    const choice = this.#choices()[index];
    if (!choice) return false;
    const result = applyEdits(this.current.rows, choice.ops, this.nextId);
    if (result.issue) return this.#notice(result.issue);
    this.#apply(result, choice.label);
    return true;
  }

  #apply({ rows, changedIds, nextId }, text) {
    const previous = this.current;
    const selected = rows.map(({ id }) => {
      const i = previous.rows.findIndex(row => row.id === id);
      return i < 0 || previous.selected[i];
    });
    const targetId = changedIds.length === 1 && rows.some(row => row.id === changedIds[0]) ? changedIds[0] : undefined;
    this.nextId = nextId;
    this.#change({ rows, selected, targetId });
    if (text) {
      const reply = this.changes.map(({ before, after }) =>
        after ? describeCard(after) : '已去掉「' + describeCard(before) + '」').join('');
      this.#remember(text, reply);
    }
    this.repaint();
  }

  // A hand edit or a generated batch shares the same undo stack, target IDs
  // and selection as conversation edits. Only an explicit edit may go to zero.
  editCards(index, additions, initialName = '') {
    if (!this.syncScope() || !Number.isInteger(index)) return false;
    const rows = [...this.current.rows];
    const clean = checkCards(additions);
    if (!clean || (index === -1 ? !clean.length : !rows[index] || clean.length > 1)) {
      return this.#notice('规则无效，请检查后重试。');
    }
    if (index === -1 && rows.length + clean.length > 5) return this.#notice('每件作品最多 5 条规则。');
    let nextId = this.nextId;
    const changedIds = [];
    if (index === -1) {
      for (const card of clean) {
        const id = 'r' + nextId++;
        rows.push({ id, card });
        changedIds.push(id);
      }
    } else {
      const { id } = rows[index];
      if (clean.length) {
        if (sameCard(rows[index].card, clean[0])) return true;
        rows[index] = { id, card: clean[0] };
      } else rows.splice(index, 1);
      changedIds.push(id);
    }
    if (!checkCards(rows.map(row => row.card))) {
      return this.#notice('规则重复或冲突，请调整后重试。');
    }
    if (!this.original.rows.length && !this.current.rows.length) {
      this.sourceName = this.name = workName(initialName) || '';
      this.original = { rows, selected: rows.map(() => true) };
    }
    this.#apply({ rows, changedIds, nextId });
    return true;
  }

  // Snapshots are immutable. Rewinding never rewinds the revision or ID allocator.
  #change(next, record = true) {
    this.#stop();
    this.unanswered.clear();
    this.version++;
    this.revision++;
    this.clarify = null;
    this.message = '';
    if (record) {
      this.stack.push(this.current);
      if (this.stack.length > 20) this.stack.shift();
    }
    this.changes = differences(this.current.rows, next.rows);
    this.current = next;
  }

  toggle(index) {
    if (!this.syncScope() || !Number.isInteger(index) || !this.current.rows[index]) return false;
    const selected = [...this.current.selected];
    selected[index] = !selected[index];
    this.#change({ ...this.current, selected });
    this.repaint();
    return true;
  }

  undo() {
    if (!this.syncScope() || !this.stack.length) return false;
    this.#change(this.stack.pop(), false);
    this.repaint();
    return true;
  }

  restore() {
    if (!this.syncScope()) return false;
    this.#change(this.original, contents(this.current) !== contents(this.original));
    this.repaint();
    return true;
  }

  saveAs(value) {
    if (!this.syncScope()) return false;
    const name = workName(value);
    if (!name) return this.#notice('请输入 1 至 20 字的新名字。');
    try {
      const library = openLibrary(this.owner);
      if (library.damagedCount) return this.#notice('作品中有损坏的数据，未能另存。当前副本已保留。');
      if (library.works.some(work => work.name === name)) return this.#notice('已有同名作品，请换个名字。');
      library.save({ ...this.snapshot(), name });
    } catch {
      return this.#notice('无法另存，作品可能已更改、损坏或空间不足。请检查后重试。');
    }
    this.message = '已另存为「' + name + '」。';
    return this.markSaved(name);
  }

  markSaved(value) {
    const name = workName(value);
    if (!this.syncScope() || !name || !this.current.rows.length) return false;
    this.name = name;
    this.saved = contents(this.current);
    this.version++;
    this.repaint();
    return true;
  }
}
