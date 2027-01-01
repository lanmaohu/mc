import { describeCard, isShared, restriction, toRule } from './rules.js';
import { examples, v2Examples } from './draft.js';
import { tunerMarkup } from './panelTune.js';

export const samples = [...v2Examples, ...examples];
const sampleButtons = start => samples.slice(start,start+3).map(({name},i) =>
  '<button data-act="sample" data-index="' + (i+start) + '">' + name + '</button>').join('');
export const modeNames = {solo:'单机',freeplay:'自由试玩',survival:'生存房'};

// Only static labels and built-in examples go into HTML. Player and model text use textContent.
export const markup = `
 <div class="village" aria-hidden="true"></div>
 <header class="row">
  <h2 id="ww-title">AI 创造工坊</h2>
  <span class="tag wide">主世界</span><span class="tag mint" id="ww-mode"></span>
  <button data-act="status" hidden></button>
  <button data-act="close" autofocus aria-label="返回主世界">×</button>
 </header>
 <nav aria-label="工坊分区">
   <button data-act="prompt">创造玩法</button>
   <button data-act="draft">草稿</button>
   <button data-act="add">手调</button>
   <button data-act="works">本机作品</button>
   <span class="wide">编辑时仍可能受到攻击</span>
 </nav>
 <div class="panes">
  <section data-page="prompt" aria-label="描述与建议">
   <div class="scroll">
    <div class="compose stack">
     <div class="row">
       <h3><label for="ww-prompt">玩法描述</label></h3>
       <span id="ww-quota"></span>
     </div>
     <div class="prompt-box">
       <textarea id="ww-prompt" rows="3" maxlength="2048" placeholder="每句一条规则，试试下方示例。" spellcheck="false" autocomplete="off"></textarea>
       <span id="ww-count"></span>
     </div>
     <div class="row"><span>从示例开始</span><span>只填文字，不会启用</span></div>
     <div class="examples">${sampleButtons(0)}</div>
     <div class="row request">
       <button data-act="generate" class="primary">生成 AI 建议</button>
       <button data-act="local">本地解析</button>
     </div>
     <p id="ww-help"></p>
    </div>
    <div class="preview stack">
     <div class="row">
       <h3 id="ww-source">建议预览</h3><span class="tag gold" id="ww-picked"></span><span class="tag">未应用</span>
     </div>
     <p id="ww-feedback" role="status"></p>
     <div class="stack" id="ww-suggestions"></div>
     <div class="empty" id="ww-empty-preview">
      <h4>让规则跟着你的行动触发</h4>
      <p>击杀回血、挖矿寻宝、建造高跳，也可以让雷暴和怪物在入夜时一起到来。</p>
     </div>
    </div>
     <details><summary>经典示例</summary><div class="examples">${sampleButtons(3)}</div></details>
   </div>
   <footer>
     <p id="ww-add-hint"></p>
     <button data-act="apply" class="primary">应用到草稿</button>
   </footer>
  </section>
  <section data-page="draft" hidden aria-label="当前草稿">
   <div class="scroll">
    <div class="row">
     <h3>当前草稿</h3><span id="ww-name"></span><span class="tag mint" id="ww-total"></span>
    </div>
    <div id="ww-empty" class="empty">
      <h4>给冒险添一条规则</h4>
      <p>在「创造玩法」试试雷夜守村，或从一张手调卡开始。</p>
    </div>
    <div id="ww-cards" class="stack"></div>
    <div class="row actions">
      <button data-act="undo">撤销</button>
      <button data-act="add">＋ 添加规则</button>
      <button data-act="works" id="ww-save-open">存到本机</button>
    </div>
    <p>同类增益取最强值。死亡、断线或离开探索时停用。修改草稿不影响运行中的规则。</p>
   </div>
   <footer>
    <p id="ww-state" role="status"></p>
    <button data-act="start" class="primary">在主世界启用</button>
   </footer>
  </section>
  <section data-page="add" hidden aria-label="手调规则卡">
   <div class="scroll">
    <div class="row"><h3 id="ww-tune-title"></h3><button data-act="draft">取消</button></div>
    <form id="ww-tuner">${tunerMarkup}</form>
    <p class="note" id="ww-restriction"></p>
   </div>
   <footer>
    <p id="ww-check" role="status"></p>
    <button data-act="commit" class="primary">加入草稿</button>
   </footer>
  </section>
  <section data-page="works" hidden aria-label="本机作品">
   <div class="scroll">
    <div class="row"><h3>本机作品</h3><button data-act="draft">返回草稿</button></div>
    <p>仅保存在当前浏览器。载入只替换草稿，进入世界后需手动启用。</p>
    <div class="row">
      <input type="text" id="ww-work-name" aria-label="作品名称" placeholder="作品名称，最多 20 字" maxlength="256" autocomplete="off">
      <button data-act="save" class="primary">命名保存</button>
    </div>
    <p id="ww-work-message" role="status"></p>
    <div id="ww-works" class="stack"></div>
   </div>
   <footer hidden>
    <p id="ww-confirm-message"></p>
    <button data-act="cancel">取消</button>
    <button data-act="confirm" class="danger">确认</button>
   </footer>
  </section>
  <section data-page="review" hidden aria-label="确认影响">
   <div class="scroll">
    <h3 id="ww-review-title"></h3>
    <p id="ww-review-hint" class="note"></p>
    <div id="ww-review-cards" class="stack"></div>
    <div id="ww-blocked" class="stack"></div>
   </div>
   <footer>
    <p id="ww-review-error" role="status"></p>
    <button data-act="draft">返回编辑</button>
    <button data-act="accept" class="primary">确认启用</button>
   </footer>
  </section>
  <section data-page="status" hidden aria-label="工坊动态">
   <div class="scroll">
    <div class="row"><h3 id="ww-status-title">工坊动态</h3><button data-act="back">返回编辑</button></div>
    <p id="ww-message" class="note" role="status"></p>
    <div id="ww-room" class="stack" hidden>
     <div class="row"><h4 id="ww-author"></h4><span id="ww-room-name" class="tag gold"></span></div>
     <div id="ww-room-cards" class="stack"></div>
     <p>所有规则由发起人触发，个人效果只归发起人。启用后，任何成员都能停止共享玩法。</p>
    </div>
    <div id="ww-personal" class="stack" hidden>
     <div class="row"><h4>我的运行进度</h4><button data-act="stop" class="danger">停止个人玩法</button></div>
     <p id="ww-live"></p>
     <div id="ww-details" class="stack"></div>
    </div>
   </div>
   <footer hidden id="ww-room-controls">
    <div id="ww-voting">
     <div class="row"><span class="tag mint" id="ww-tally"></span><span class="tag gold" id="ww-time"></span><span>总时限 20 秒</span></div>
     <progress max="20" value="20" id="ww-timer" aria-label="剩余投票时间"></progress>
     <p id="ww-vote-hint"></p>
    </div>
    <button data-act="agree" class="primary">同意</button>
    <button data-act="decline" class="danger">拒绝</button>
    <button data-act="stop-shared" class="danger">停止共享玩法</button>
   </footer>
  </section>
 </div>`;

const effects = { speed:'加速', jump:'高跳', vision:'夜视', heal:'回血', drop:'额外掉落', spawn:'召唤敌怪', weather:'天气' };
const phases = {clear:'晴天',rain:'下雨',storm:'雷暴'};
export function effectLabel(card) {
  const e = typeof card.effect === 'string' ? {...card,kind:card.effect} : card.effect;
  return phases[e.phase] || effects[e.kind] + (e.percent ? ' +' + e.percent + '%' : '');
}

export function impact(card, mode, guest = false) {
  const {effect:e, trigger:t} = toRule(card);
  if (guest && !isShared(card)) return '仅发起人受益';
  if (e.kind === 'weather') return e.phase === 'storm' ? '落雷可能伤人，提前 3 秒预警' : '覆盖当前世界的自然天气';
  if (e.kind === 'spawn') return mode === 'solo' ? '怪物会攻击你' : '怪物会攻击所有人';
  if (e.kind === 'drop') return (guest ? '仅发起人' : '仅你') + '可拾取，30 秒消失，捡到后留在本世界';
  if (e.kind === 'heal') return t.kind === 'kill' ? '击杀回血' : '回复生命';
  return effectLabel(card);
}

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function action(key, text, index, label) {
  const button = node('button', text);
  button.dataset.act = key;
  button.dataset.index = index;
  button.setAttribute('aria-label', label);
  return button;
}

export function cardNode(card, mode, {index, selected, preview, guest, notice} = {}) {
  const item = node(preview ? 'label' : 'article', '', 'card');
  const main = node('div', '', 'details');
  const rule = toRule(card);
  if (!rule) return node('p', '无法识别的卡片。', 'warning');
  const shared = isShared(card);
  const blocked = restriction(card,mode);
  const scope = shared ? (mode === 'solo' ? '本世界' : '全房') : (guest ? '仅发起人' : '仅自己');
  const badge = node('span',blocked ? '受限' : scope,'tag ' + (blocked || shared ? 'gold' : 'mint'));
  const title = node('strong',impact(card,mode,guest));
  const icon = node('span','','icon ' + (rule.trigger.kind === 'build' ? 'build' : rule.effect.kind));
  icon.setAttribute('aria-hidden','true');
  const text = describeCard(card).replace('在我附近',guest ? '在发起人附近' : '在我附近');
  main.append(title, node('p',text));
  if (blocked) main.append(node('p',blocked,'warning'));
  if (notice) main.append(node('p',notice,'result'));
  if (index != null) {
    const check = node('input');
    check.type = 'checkbox';
    check.dataset.index = index;
    check.dataset.act = preview ? 'pick' : 'toggle';
    check.checked = selected;
    check.setAttribute('aria-label', (preview ? '选择建议 ' : '选用规则 ') + (index + 1) + '，' + text);
    if (preview) item.append(check);
    else {
      const label = node('label', '', 'toggle');
      label.append(check);
      item.append(label);
    }
  }
  item.append(icon,main,badge);
  if (!preview && index != null) {
    const controls = node('div', '', 'actions');
    controls.append(action('edit', '编辑', index, '编辑规则 ' + (index + 1)), action('remove', '删除', index, '删除规则 ' + (index + 1)));
    item.append(controls);
  }
  return item;
}

export function workNode(work, i) {
  const item = node('article', '', 'row work');
  const summary = node('div');
  summary.append(node('strong', work.name), node('p', work.cards.length + ' 张 · ' + work.cards.map(effectLabel).join('、')));
  item.append(summary, action('load','载入',i,'载入作品 ' + work.name), action('delete','删除',i,'删除作品 ' + work.name));
  return item;
}
