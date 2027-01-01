import { missingPotion } from '../worldWorkshop/runtime.js';
import { randomUUID } from 'node:crypto';
import { workName } from '../worldWorkshop/draft.js';
import { checkCards, isShared, restriction, isInvention, hasPower } from '../worldWorkshop/rules.js';

const validId = id => typeof id === 'string' && /^[\w.:-]{1,128}$/.test(id);
const supported = p => p.worldRulesV2 === true;
// A vote is meaningful only when everyone can preview every effect.
function compatible(members, cards) {
  return members.every(supported) && (!cards.some(isInvention) ||
    members.every(p => p.worldInventions === true)) &&
    (!cards.some(hasPower) || members.every(p => p.worldPowers === true));
}
const ownerKey = p => p.grant?.user?.account ?? p.id;

// Keep only gameplay fields in a request receipt. Transport metadata such as
// login credentials must not enter the cache or a room snapshot.
function command(msg) {
  if (msg.action === 'start') {
    const cards = checkCards(msg.cards);
    const name = msg.name == null || msg.name === '' ? '未命名作品' : workName(msg.name);
    if (!cards?.length || !name) return null;
    for (const card of cards) {
      if (card.format === 2) {
        Object.freeze(card.trigger);
        if (card.effect.effects) {
          for (const effect of card.effect.effects) Object.freeze(effect);
          Object.freeze(card.effect.effects);
        }
        Object.freeze(card.effect);
      }
      Object.freeze(card);
    }
    return { action: 'start', name, cards: Object.freeze(cards) };
  }
  if (msg.action === 'vote' && validId(msg.proposalId) && typeof msg.agree === 'boolean')
    return { action: 'vote', proposalId: msg.proposalId, agree: msg.agree };
  if (msg.action === 'stop' && (msg.runId === undefined || validId(msg.runId)) &&
      (msg.proposalId === undefined || validId(msg.proposalId)) &&
      !(msg.runId && msg.proposalId))
    return { action: 'stop', runId: msg.runId, proposalId: msg.proposalId };
  return null;
}

// One coordinator per room, never per socket or simulation host. The room's
// update loop supplies tick() and owns the lifetime of actual game effects.
export function createWorldRuleRoom(room, {
  sendJson, now = Date.now, canUse, canStay = canUse, apply, cleanup, nextProposal = new Map(),
}) {
  const runs = new Map();
  const receipts = new WeakMap();
  const members = () => [...room.players.values()].filter(p => p.joined);
  const joined = p => p.joined && room.players.get(p.id) === p;
  const current = p => runs.get(p.id)?.owner === p ? runs.get(p.id).run : null;
  let proposal = null, shared = null;
  let revision = 0, lastSent = -Infinity, closed = false;

  function send(p, message, requestId) {
    if (!supported(p)) return;
    sendJson(p.socket, {
      type: 'world_workshop', action: 'room', revision, message,
      ...(requestId ? { requestId } : {}),
      proposal: proposal && {
        proposalId: proposal.proposalId, author: proposal.author, name: proposal.name, cards: proposal.cards,
        agreed: proposal.yes.size, total: proposal.members.size,
        remaining: Math.max(0, Math.ceil((proposal.deadline - now()) / 1000)),
        voted: proposal.yes.has(p), own: proposal.owner === p,
      },
      shared: shared && {
        runId: shared.runId, author: shared.author, name: shared.name, cards: shared.cards,
        own: shared.owner === p,
      },
      ownRun: current(p),
    });
  }

  function publish(message = '', requester, requestId, toRoom = true) {
    revision++;
    if (!toRoom) return send(requester, message, requestId);
    lastSent = now();
    for (const p of members()) send(p, message, p === requester ? requestId : undefined);
  }

  function end(owner) {
    const run = current(owner);
    if (!run) return;
    runs.delete(owner.id);
    if (shared?.runId === run.runId) shared = null;
    cleanup(owner, run.runId);
  }

  function cancel() {
    proposal = null;
    if (shared) end(shared.owner);
  }

  // A vote does not replace anything until it is unanimous. Only the author's
  // runner receives the approved cards, including any personal cards in them.
  function activate(owner, { name, cards }, consent) {
    if (consent) proposal = null;
    end(owner);
    const run = Object.freeze({ runId: randomUUID(), name, cards });
    if (apply(owner, run) === false) {
      cleanup(owner, run.runId);
      return { message: '规则未能启动，请返回主世界后重试。', toRoom: !!consent };
    }
    runs.set(owner.id, { owner, run, mode: room.worldMode });
    if (consent) shared = { ...run, owner, members: consent.members, author: consent.author };
    return { message: consent ? '全员同意，共享作品已启用。' : '个人作品已启用。', toRoom: !!consent };
  }

  function start(p, cmd) {
    if (!['freeplay', 'survival'].includes(room.worldMode)) return { message: '正在确认房间模式。' };
    for (const card of cmd.cards) {
      const reason = restriction(card, room.worldMode);
      if (reason) return { message: reason };
    }
    if (missingPotion(cmd.cards)) return { message:'请同时勾选一瓶工坊药水。' };
    if (shared?.owner === p || proposal?.owner === p)
      return { message: '请先停止自己的共享作品或取消提案。' };
    if (!cmd.cards.some(isShared)) return activate(p, cmd);
    if (shared || proposal) return { message: '房间已有共享作品或待表决的提案。' };
    const online = members();
    if (!compatible(online, cmd.cards)) return { message: '有成员尚未更新工坊版本，无法发起共享。' };
    if (!online.every(canUse)) return { message: '请等待所有成员都回到主世界再试。' };
    const time = now(), key = ownerKey(p);
    const wait = (nextProposal.get(key) ?? 0) - time;
    if (wait > 0) return { message: '请在 ' + Math.ceil(wait / 1000) + ' 秒后再发起共享。' };
    nextProposal.set(key, time + 30_000);
    const consent = {
      ...cmd, owner: p, author: p.displayName ?? p.name, members: new Set(online),
      proposalId: randomUUID(), deadline: time + 20_000, yes: new Set([p]),
    };
    if (online.length === 1) return activate(p, cmd, consent);
    proposal = consent;
    return { message: '有新的共享提案，等待全员同意。', toRoom: true };
  }

  function vote(p, cmd) {
    if (proposal?.proposalId !== cmd.proposalId || !proposal.members.has(p))
      return { message: '这项提案已经失效。' };
    if (proposal.yes.has(p)) return { message: '你已经投过票了。' };
    if (!cmd.agree) {
      proposal = null;
      return { message: '有成员拒绝，共享提案已取消。', toRoom: true };
    }
    proposal.yes.add(p);
    if (proposal.yes.size === proposal.members.size) return activate(proposal.owner, proposal, proposal);
    return { message: '已记录同意票，等待其他成员。', toRoom: true };
  }

  function stop(p, cmd) {
    if (cmd.runId && shared?.runId === cmd.runId) {
      end(shared.owner);
      return { message: '有成员停止了共享作品。', toRoom: true };
    }
    if (!cmd.runId && proposal?.owner === p && (!cmd.proposalId || cmd.proposalId === proposal.proposalId)) {
      proposal = null;
      return { message: '发起人已取消共享提案。', toRoom: true };
    }
    const own = current(p);
    if (!cmd.proposalId && own && (!cmd.runId || own.runId === cmd.runId)) {
      const toRoom = shared?.owner === p;
      end(p);
      return { message: toRoom ? '共享作品已停止。' : '个人作品已停止。', toRoom };
    }
    return { message: '该作品已停止或无权停止。' };
  }

  function invalidation(consent, time) {
    if (room.worldMode !== 'freeplay') return '房间模式已变更';
    const online = members();
    if (consent.members.size !== online.length || !online.every(p => consent.members.has(p)))
      return '房间成员已变更';
    if (!compatible(online, consent.cards)) return '有成员尚未更新工坊版本';
    if (!canUse(consent.owner)) return '发起人已死亡或离开主世界';
    if (!online.every(proposal ? canUse : canStay)) return '有成员无法参与主世界玩法';
    if (proposal && time >= proposal.deadline) return '20 秒表决时间已到';
    return '';
  }

  function tick() {
    if (closed) return;
    const time = now();
    for (const [key, next] of nextProposal) if (time >= next) nextProposal.delete(key);
    const consent = proposal ?? shared;
    const reason = consent && invalidation(consent, time);
    let message = '';
    if (reason) {
      message = reason + (proposal ? '，共享提案已取消。' : '，共享作品已停止。');
      cancel();
    }
    for (const entry of runs.values()) {
      const {owner, run} = entry;
      const invalidMode = entry.mode !== room.worldMode && (
        !['survival', 'freeplay'].includes(room.worldMode) ||
        run.cards.some(card => restriction(card, room.worldMode))
      );
      if (!joined(owner) || !supported(owner) || !canUse(owner) || invalidMode) {
        end(owner);
        if (joined(owner)) publish('当前无法运行个人作品，已停止。', owner, undefined, false);
      } else entry.mode = room.worldMode;
    }
    if (message || (proposal && time - lastSent >= 1000)) publish(message);
  }

  function request(p, msg) {
    if (closed || !joined(p) || msg?.type !== 'world_workshop' || !validId(msg.requestId)) return;
    // Close the gap between room ticks, especially for a last vote at expiry.
    tick();
    if (!supported(p)) return;
    const cmd = command(msg);
    const requestId = msg.requestId;
    const reply = message => publish(message, p, requestId, false);
    const seen = receipts.get(p) ?? new Map();
    const cached = seen.get(requestId);
    const signature = JSON.stringify(cmd);
    if (cached) return reply(cached.signature === signature ? cached.message : '请求编号已被其他操作使用。');
    let result;
    if (!cmd) result = { message: '规则或操作格式无效，请检查后重试。' };
    else if (cmd.action === 'stop') result = stop(p, cmd);
    else if (!canUse(p)) result = { message: '请先登录并回到主世界。' };
    else result = cmd.action === 'start' ? start(p, cmd) : vote(p, cmd);
    if (seen.size >= 128) seen.delete(seen.keys().next().value);
    seen.set(requestId, { signature, message: result.message });
    receipts.set(p, seen);
    publish(result.message, p, requestId, !!result.toRoom);
  }

  function join(p) {
    if (closed || !(proposal || shared) || (proposal ?? shared).members.has(p)) return;
    cancel();
    publish('有新成员加入，共享玩法已结束。');
  }

  function leave(p) {
    if (closed) return;
    const changed = (proposal ?? shared)?.members.has(p);
    if (changed) cancel();
    end(p);
    if (changed) publish('有成员离开，共享玩法已结束。');
  }

  function close() {
    closed = true;
    cancel();
    for (const {owner} of runs.values()) end(owner);
  }

  return { request, tick, current, join, leave, close };
}
