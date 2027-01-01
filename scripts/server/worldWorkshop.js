import { isDeepStrictEqual } from 'node:util';
import { openArcadeDatabase } from './arcadeStore.js';
import { canUseWorkshopAI, createWorkshopModel, guestWorkshopMessage } from './workshopModel.js';
import { validWorkshopId, validRevision } from './worldRemixModel.js';

const offline = { enabled: false, remaining: 0 };
const unavailable = 'AI 生成记录暂时不可用，请使用本地解析或手动调整。';

// One lazy connection per server. The world does not need an arcade seat,
// the arcade feature flag, or a live room coordinator to request suggestions.
export function createWorldWorkshop({ saveDir, sendJson }) {
  let db, model, closed = false;
  const pending = new Map();

  async function handle(player, message, canUse, stillLoggedIn) {
    const { action, requestId, text, cards, sessionId, baseRevision, rows, nextId, context } = message;
    if (closed || !validWorkshopId(requestId)) return;
    const { grant, socket, worldRulesV2, worldInventions, worldPowers } = player;
    const owner = grant?.user?.account, room = grant?.user?.room;
    const revise = action === 'revise';
    const version = revise && validRevision(sessionId,baseRevision) ? {sessionId,baseRevision} : null;
    const reply = data => sendJson(socket, { type: 'world_workshop', action, requestId, ...version, ...data });
    if (action !== 'status' && action !== 'suggest' && !revise)
      return reply({ ...offline, action: undefined, error: '不支持这项工坊操作。' });
    if (!owner || !player.joined || !stillLoggedIn())
      return reply({ ...offline, error: '请先登录并进入主世界。' });
    if (!canUse())
      return reply({ ...offline, error: '请回到主世界探索时再使用 AI 生成。' });
    if (!canUseWorkshopAI(grant.user))
      return reply({ ...offline, ...(action === 'status' ? {} : {error:guestWorkshopMessage}) });
    if (revise && worldRulesV2 !== true)
      return reply({ ...offline, error: '当前版本不支持 AI 修改，请手动调整。' });
    if (revise && !version)
      return reply({ ...offline, error: '修改会话或版本无效。' });
    if (!model) {
      try {
        db = openArcadeDatabase(saveDir);
        model = createWorkshopModel(db);
      } catch {
        db?.close();
        db = null;
        return reply({ ...offline, error: unavailable });
      }
    }
    if (action === 'status') {
      const status = model.status(owner);
      if (worldRulesV2 === true) status.reviseV1 = true;
      if (!status.enabled) status.error = 'AI 服务暂未开放，请使用本地解析或手动调整。';
      return reply(status);
    }
    const input = { owner, requestId, text, worldRulesV2, worldInventions, worldPowers,
      ...(revise ? {sessionId,baseRevision,rows,nextId,context} : {cards}) };
    const ongoing = pending.get(player);
    if (ongoing) {
      if (ongoing.input.requestId !== requestId)
        reply({ ...model.status(owner), error: '已有请求正在生成，请稍候。' });
      else if (!isDeepStrictEqual(ongoing.input,input))
        reply({ ...model.status(owner), error: '草稿已变更，请重新生成。' });
      return;
    }
    const controller = new AbortController();
    pending.set(player, { input, controller });
    try {
      const generate = revise ? model.reviseWorld : model.suggestWorld;
      const result = await generate({ ...input, user:grant.user, signal: controller.signal })
        .catch(() => ({ ...offline, error: unavailable }));
      if (!controller.signal.aborted && player.joined && player.socket === socket && player.grant === grant &&
          grant.user.account === owner && grant.user.room === room && player.worldRulesV2 === worldRulesV2 &&
          player.worldInventions === worldInventions && player.worldPowers === worldPowers &&
          canUse() && stillLoggedIn() && canUseWorkshopAI(grant.user))
        reply(result);
    } finally {
      pending.delete(player);
      if (closed && !pending.size) db.close();
    }
  }

  return {
    handle,
    remove(player) { pending.get(player)?.controller.abort(); },
    close() {
      if (closed) return;
      closed = true;
      for (const {controller} of pending.values()) controller.abort();
      if (!pending.size) db?.close();
    }
  };
}
