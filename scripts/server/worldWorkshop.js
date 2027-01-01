import { openArcadeDatabase } from './arcadeStore.js';
import { createWorkshopModel } from './workshopModel.js';

const offline = { enabled: false, remaining: 0 };
const unavailable = 'AI 生成记录暂时不可用，请使用本地解析或手动调整。';

// One lazy connection per server. The world does not need an arcade seat,
// the arcade feature flag, or a live room coordinator to request suggestions.
export function createWorldWorkshop({ saveDir, sendJson }) {
  let db, model, closed = false;
  const pending = new Map();

  async function handle(player, { action, requestId, text, cards }, canUse, stillLoggedIn) {
    if (closed || typeof requestId !== 'string' || !/^[\w.:-]{1,128}$/.test(requestId)) return;
    const owner = player.grant?.user?.account;
    const reply = data => sendJson(player.socket, { type: 'world_workshop', action, requestId, ...data });
    if (action !== 'status' && action !== 'suggest')
      return reply({ ...offline, action: undefined, error: '不支持这项工坊操作。' });
    if (!owner || !player.joined)
      return reply({ ...offline, error: '请先登录并进入主世界。' });
    if (!canUse())
      return reply({ ...offline, error: '请回到主世界探索时再使用 AI 生成。' });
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
      if (!status.enabled) status.error = 'AI 服务暂未开放，请使用本地解析或手动调整。';
      return reply(status);
    }
    const ongoing = pending.get(player);
    if (ongoing) {
      if (ongoing.requestId !== requestId)
        reply({ ...model.status(owner), error: '已有请求正在生成，请稍候。' });
      return;
    }
    const controller = new AbortController();
    pending.set(player, { requestId, controller });
    try {
      const result = await model.suggestWorld({ owner, requestId, text, cards, worldRulesV2:player.worldRulesV2,
        worldInventions:player.worldInventions, signal:controller.signal })
        .catch(() => ({ ...offline, error: unavailable }));
      if (!controller.signal.aborted && player.grant?.user?.account === owner && canUse() && stillLoggedIn())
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
      closed = true;
      for (const {controller} of pending.values()) controller.abort();
      if (!pending.size) db?.close();
    }
  };
}
