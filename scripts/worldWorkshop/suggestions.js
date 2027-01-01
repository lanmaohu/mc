import { chatLength } from '../chatRules.js';
import { checkCards, parseLocal } from './rules.js';

function canDescribe(text) {
  const length = chatLength(text);
  return length > 0 && length <= 200;
}

export class Suggestions {
  constructor({ online, send, scope }, repaint) {
    this.online = online;
    this.send = send;
    this.scope = scope;
    this.repaint = repaint;
  }

  open() {
    this.close();
    this.refresh();
  }

  // A capability check for the copy must preserve the preview it came from.
  refresh() {
    if (this.owner !== this.scope()) this.close();
    this.cancel();
    this.owner = this.scope();
    this.enabled = false;
    this.remaining = 0;
    this.status = this.online() ? '正在连接 AI…' : '单机 · 本地解析';
    if (this.online()) this.request('status');
  }

  close() {
    this.cancel();
    this.owner = null;
    this.preview = null;
    this.message = '';
  }

  cancel() {
    clearTimeout(this.pending?.timer);
    this.pending = null;
  }

  clear() {
    if (this.pending?.action === 'suggest') this.cancel();
    else if (this.pending) this.pending.edited = true;
    this.preview = null;
    this.message = '';
  }

  get available() {
    return this.enabled && this.remaining > 0 && this.online() && this.scope() === this.owner;
  }

  local(text) {
    this.clear();
    const result = canDescribe(text) ? parseLocal(text) : { issues: ['请填写 1 至 200 字的描述。'] };
    if (result.cards?.length) this.show(result, '本地解析');
    else {
      this.message = result.issues[0];
      this.repaint();
    }
  }

  generate(text, cards) {
    const clean = checkCards(cards);
    if (!this.available || !clean || !canDescribe(text) || this.pending) return;
    this.clear();
    this.request('suggest', { text: text.trim(), cards: clean });
  }

  request(action, params = {}) {
    const requestId = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const timer = setTimeout(() => this.fail('AI 请求超时，请重试，或按示例免费生成。'), 12000);
    this.pending = { action, requestId, timer, edited: !!(this.preview || this.message) };
    let sent;
    try { sent = this.send({ action, requestId, ...params }); } catch { sent = false; }
    if (!sent) this.fail('连接中断，请按示例免费生成。');
    else this.repaint();
  }

  matches(msg) {
    return !!this.pending && msg?.requestId === this.pending.requestId &&
      msg.type === 'world_workshop' && msg.action === this.pending.action &&
      this.online() && this.owner === this.scope();
  }

  setQuota({enabled, remaining}) {
    this.enabled = enabled;
    this.remaining = remaining;
    this.status = !enabled ? 'AI 暂不可用' : 'AI 今日剩余 ' + remaining + ' 次';
  }

  receive(msg) {
    if (!this.matches(msg)) return;
    if (typeof msg.enabled !== 'boolean' || !Number.isSafeInteger(msg.remaining) || msg.remaining < 0) {
      return this.fail('AI 返回异常，请按示例免费生成或自己添加规则。');
    }
    this.setQuota(msg);
    if (msg.action === 'status' && msg.enabled && !msg.remaining) {
      this.cancel();
      this.repaint();
      return;
    }
    if (Object.hasOwn(msg, 'error')) {
      return this.fail(typeof msg.error === 'string' && msg.error ? msg.error.slice(0, 150) : 'AI 暂不可用。');
    }
    this.cancel();
    if (msg.action === 'suggest') this.show(msg, 'AI 建议');
    else this.repaint();
  }

  show({ cards, issues }, source) {
    const clean = checkCards(cards);
    if (!clean || !Array.isArray(issues) || issues.some(issue => typeof issue !== 'string')) {
      return this.fail('建议格式无效，请按示例免费生成或自己添加规则。');
    }
    if (!clean.length) return this.fail(issues[0]?.slice(0, 150) || '未识别规则，请点一个例子再试。');
    this.preview = { cards: clean, selected: clean.map(() => true), source };
    this.message = issues.join(' ').slice(0, 180);
    this.repaint();
  }

  fail(reason) {
    // A status reply arriving after local parsing must not replace that preview.
    if (this.pending?.action === 'status') {
      this.status = 'AI 暂不可用';
      if (!this.pending.edited) this.message = reason;
    } else this.message = reason;
    this.cancel();
    this.repaint();
  }
}
