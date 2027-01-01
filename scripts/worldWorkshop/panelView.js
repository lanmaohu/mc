import { describeCard, isInvention, isShared, restriction, toRule } from './rules.js';
import { baseNames, describeEffects, inventionExamples, shapeNames } from './inventions.js';
import { paintShape, shapeMarkup } from './panelArt.js';
import { examples, v2Examples } from './draft.js';
import { tunerMarkup } from './panelTune.js';
import { presets } from './playOptions.js';

export const samples = [
  ...inventionExamples,
  {name:'天黑能看清', text:'天黑时夜视 20 秒。'},
  {name:'受伤跑得快', text:'受伤时加速 30% 持续 5 秒。'},
  presets.find(item => item.id === 'classic-heal'),
  ...v2Examples, ...examples,
];
export const powerExamples = [
  {kind:'teleport',title:'传送',name:'风门',text:'创造方块「风门」，放置石头，蓝色圆环，靠近 1 格向前传送 6 格。'},
  {kind:'transform',title:'变身',name:'月影',text:'制作药水「月影」，紫色圆瓶，喝下变成狼 15 秒，冷却 10 秒。'},
  {kind:'rewind',title:'时间倒流',name:'回溯',text:'设计玩法「回溯」，受伤时回到 3 秒前的位置和生命。'},
];
export const allExamples = [...samples,...powerExamples];
export function previewName(cards, text) {
  if (cards.length === 1 && isInvention(cards[0])) return cards[0].effect.name;
  return samples.find(item => item.text === text)?.name ?? '';
}
const illustrations = [
  {kind:'block',title:'方块',shape:'crystal'},
  {kind:'potion',title:'药水',shape:'round'},
  {kind:'combo',title:'玩法',shape:'combo'},
];
const artwork = ({kind,shape}) => '<span class="pixel-art ' + kind + '">' + shapeMarkup(shape) + '</span>';
const powerButtons = powerExamples.map(({kind,title,name},i) =>
  '<button data-act="sample" data-index="' + (samples.length+i) + '" data-power="' + kind + '">' +
  artwork({kind,shape:kind}) + '<span>' + title + '<small>' + name + '</small></span></button>').join('');
const inventionButtons = illustrations.map((item,i) =>
  '<button data-act="sample" data-index="' + i + '">' + artwork(item) +
  '<span>' + item.title + '<small>' + inventionExamples[i].name + '</small></span></button>').join('');
const sampleButtons = (start,end) => samples.slice(start,end).map(({name},i) =>
  '<button data-act="sample" data-index="' + (i+start) + '">' + name + '</button>').join('');
export const modeNames = {solo:'单机',freeplay:'自由试玩',survival:'生存房'};

const choices = presets.map(({id,name,summary},i) => `
  <button data-act="choose" data-index="${i}" data-preset="${id}" aria-pressed="false">
    <span class="scene" aria-hidden="true"></span>
    <span class="caption"><strong>${name}</strong><span>${summary}</span></span>
  </button>`).join('');

// Only static labels and built-in examples go into HTML. Player and model text use textContent.
export const markup = `
 <header class="row">
  <button data-act="home" aria-label="返回工坊首页">‹ 首页</button>
  <h2 id="ww-title">AI 创造工坊</h2>
  <span class="tag mint" id="ww-mode"></span>
  <button data-act="status" hidden></button>
  <button data-act="close" aria-label="返回主世界">×</button>
 </header>
 <nav aria-label="更多设置" hidden>
   <button data-act="draft">草稿</button>
   <button data-act="add">加规则</button>
   <button data-act="prompt">写玩法</button>
   <button data-act="works">我的作品</button>
   <span class="wide">游戏还在继续，注意安全</span>
 </nav>
 <div class="panes">
  <section data-page="home" aria-label="选一个玩法">
    <div id="ww-home"></div>
    <div id="ww-shortcuts"><button data-act="resume" hidden>继续修改</button></div>
  </section>
  <section data-page="remix" hidden aria-label="改成我喜欢的">
    <div id="ww-remix"></div>
    <p id="ww-remix-note" role="status"></p>
  </section>
  <section data-page="leave" hidden aria-label="副本还没有保存">
   <div class="scroll">
    <h3>副本还没有保存</h3>
    <p>放弃后，这次修改会丢失。原作品和草稿都会保留。</p>
    <button data-act="continue" class="primary">继续修改</button>
    <button data-act="save-copy">另存为新玩法</button>
    <button data-act="discard" class="danger">放弃修改</button>
   </div>
  </section>
  <section data-page="classic" hidden aria-labelledby="ww-welcome">
   <div class="scroll">
    <div class="welcome">
     <div><h3 id="ww-welcome">经典玩法</h3><p>还可以在「更多设置」里编辑草稿，或打开「我的作品」。</p></div>
     <button data-act="prompt" class="create">
       <span class="art-group">${illustrations.map(artwork).join('')}</span>
       <span>用一句话创造<small>传送、变身、时间倒流</small></span> <b aria-hidden="true">›</b>
     </button>
    </div>
    <div class="choices" role="group" aria-label="选一个玩法">${choices}</div>
   </div>
   <footer>
    <p id="ww-home-hint" role="status"></p>
    <button data-act="play" class="primary">开始玩</button>
    <button data-act="remix-classic">改成我喜欢的</button>
    <button data-act="settings">更多设置</button>
   </footer>
  </section>
  <section data-page="prompt" hidden aria-label="用一句话创造">
   <div class="scroll">
    <div class="compose stack">
     <div class="row">
       <h3><label for="ww-prompt">你想创造什么？</label></h3>
       <span id="ww-quota"></span>
     </div>
     <div class="prompt-box">
       <textarea id="ww-prompt" rows="3" maxlength="2048" spellcheck="false" autocomplete="off" aria-describedby="ww-help ww-count"></textarea>
       <span id="ww-count"></span>
     </div>
     <div class="examples invent" aria-label="免费创作例句">${powerButtons}${inventionButtons}</div>
     <details><summary>更多例子</summary><div class="examples">${sampleButtons(3)}</div></details>
     <div class="row request">
       <button data-act="generate" class="primary">请 AI 生成</button>
       <button data-act="local">按示例生成 · 免费</button>
     </div>
     <p id="ww-help"></p>
     <p id="ww-feedback" role="status"></p>
    </div>
    <div class="preview stack" hidden>
     <div class="row">
       <h3>玩起来是这样</h3>
       <span id="ww-source"></span>
     </div>
     <div class="stack" id="ww-suggestions"></div>
     <p id="ww-add-hint"></p>
    </div>
   </div>
   <footer hidden>
     <p id="ww-preview-hint" role="status"></p>
     <button data-act="apply">去编辑</button>
     <button data-act="remix-preview">改成我喜欢的</button>
     <button data-act="direct" class="primary">直接开始</button>
   </footer>
  </section>
  <section data-page="draft" hidden aria-label="当前草稿">
   <div class="scroll">
    <div class="row">
     <h3>当前草稿</h3><span id="ww-name"></span><span class="tag mint" id="ww-total"></span>
    </div>
    <div id="ww-empty" class="empty">
      <h4>把想法组合起来</h4>
      <p>点「写玩法」描述方块、药水或玩法，也可以点「加规则」自己设置。</p>
      <button data-act="create">创造我自己的玩法</button>
    </div>
    <div id="ww-cards" class="stack"></div>
    <div class="row actions">
      <button data-act="undo">撤销</button>
      <button data-act="add">＋ 添加规则</button>
      <button data-act="works" id="ww-save-open">存到本机</button>
    </div>
    <p>可以混搭 5 张卡，每种底座限一个方块，药水最多两瓶。修改草稿不影响当前玩法。</p>
   </div>
   <footer>
    <p id="ww-state" role="status"></p>
    <button data-act="remix-draft">改成我喜欢的</button>
    <button data-act="start" class="primary">在主世界启用</button>
   </footer>
  </section>
  <section data-page="add" hidden aria-label="自己设置规则">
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
    <div class="row"><h3>我的作品</h3><button data-act="draft">返回草稿</button></div>
    <p>仅保存在当前浏览器。「改成我喜欢的」只改副本。「载入」会替换草稿。</p>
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
    <p id="ww-skipped"></p>
    <div id="ww-blocked" class="stack"></div>
   </div>
   <footer>
    <p id="ww-review-error" role="status"></p>
    <button data-act="cancel-review">返回</button>
    <button data-act="accept" class="primary">确认启用</button>
   </footer>
  </section>
  <section data-page="status" hidden aria-label="工坊动态">
   <div class="scroll">
    <div class="row"><h3 id="ww-status-title">工坊动态</h3><button data-act="back">返回</button></div>
    <p id="ww-message" class="note" role="status"></p>
    <div id="ww-room" class="stack" hidden>
     <div class="row"><h4 id="ww-author"></h4><span id="ww-room-name" class="tag gold"></span></div>
     <div id="ww-room-cards" class="stack"></div>
     <p>药水、个人规则和额外掉落只归发起人。自创方块会影响靠近它的所有人，怪物和雷击也可能伤到大家。成员变化会取消投票，开始后任何人都能停止。</p>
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
  if (isInvention(card)) return card.effect.name;
  const e = typeof card.effect === 'string' ? {...card,kind:card.effect} : card.effect;
  return phases[e.phase] || effects[e.kind] + (e.percent ? ' +' + e.percent + '%' : '');
}

export function impact(card, mode, guest = false) {
  const {effect:e, trigger:t} = toRule(card);
  if (e.kind === 'block') return e.effects.some(p=>p.kind === 'damage') ? '范围内的玩家会受伤' : '对进入范围的玩家生效';
  if (e.kind === 'potion') return guest ? '只有发起人能饮用' : '只有你能饮用';
  if (e.kind === 'combo') return guest ? '只对发起人生效' : '只对你生效';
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

function powerNote(effect, guest) {
  const moving = effect.effects.find(p=>p.kind==='teleport' || p.kind==='rewind');
  const notes = [];
  if (moving) {
    notes.push('先离开出生点等保护区。两次位移至少间隔 1 秒。');
    if (moving.kind === 'rewind') notes.push('玩法启动后才开始记录。');
    if (effect.kind === 'potion') notes.push(effect.effects.length === 1
      ? '位移失败不扣冷却。' : '其他效果生效也会进入冷却。');
  }
  if ((!guest || effect.kind === 'block') && effect.effects.some(p=>p.kind==='transform'))
    notes.push('按 F5 或点「更多 → 视角」查看变身。');
  return notes.join('');
}

function inventionDetails(main, rule, text, scope, guest) {
  const {effect:e,trigger:t} = rule;
  const kind = {block:'方块',potion:'药水',combo:'玩法'}[e.kind];
  main.append(node('strong',e.name + ' · ' + kind));
  const who = guest ? '发起人' : '你';
  if (e.kind === 'combo') {
    main.append(node('p',text.replace('玩法「'+e.name+'」，','')),node('p',scope,'note-line'));
    return;
  }
  const info = node('div','','traits');
  info.append(node('span',shapeNames[e.shape] + ' ' + e.color));
  if (e.kind === 'block') {
    info.append(node('span',e.delay ? '等待 ' + e.delay + ' 秒' : '立即激活'));
    if (e.duration) info.append(node('span','激活 ' + e.duration + ' 秒'),node('span','休眠 ' + e.rest + ' 秒后再激活'));
    else info.append(node('span','常开'));
    main.append(info,
      node('p',who + '放 1 块' + baseNames[t.target] + '，上方留空 1 格。限 20 个，停用保留底座。同格 60 秒计一次，每 10 秒最多 10 块。'),
      node('p','进入 ' + e.radius + ' 格内，' + describeEffects(e.effects) + '。',e.effects.some(p=>p.kind==='damage') ? 'warning' : 'result'),
      node('p','每人进入时' + (e.duration ? '或重新激活时' : '') + '触发一次。' +
        (e.effects.some(p=>p.kind==='teleport' || p.kind==='rewind') ? '' : '保护区无效。'),'note-line'));
  } else {
    info.append(node('span','冷却 ' + e.cooldown + ' 秒'));
    main.append(info,node('p','喝下' + describeEffects(e.effects) + '。','result'),
      node('p',guest ? scope : '点局内药瓶饮用，或按 F7。第二瓶按 Shift + F7。','note-line'));
  }
}

export function cardNode(card, mode, {index, selected, preview, guest, notice} = {}) {
  const item = node(preview ? 'label' : 'article', '', 'card');
  const main = node('div', '', 'details');
  const rule = toRule(card);
  if (!rule) return node('p', '无法识别的卡片。', 'warning');
  const shared = isShared(card);
  const invented = isInvention(rule);
  const blocked = restriction(card,mode);
  const personal = !shared || (invented && rule.effect.kind !== 'block');
  const scope = personal ? (guest ? '仅发起人' : '仅自己') : (mode === 'solo' ? '本世界' : '全房');
  const badge = node('span',blocked ? '受限' : scope,'tag ' + (blocked || shared ? 'gold' : 'mint'));
  const title = impact(card,mode,guest);
  const icon = node('span','',invented ? 'pixel-art' : 'icon ' + (rule.trigger.kind === 'build' ? 'build' : rule.effect.kind));
  icon.setAttribute('aria-hidden','true');
  const text = describeCard(card)
    .replace('在我附近',guest ? '在发起人附近' : '在我附近')
    .replace('每击杀','每打败').replace('每放置','每放')
    .replace('入夜时','下次天黑时').replace('夜视，持续','能看清黑暗中的东西，持续');
  if (invented) {
    item.classList.add('invention');
    paintShape(icon,rule.effect);
    inventionDetails(main,rule,text,title,guest);
    const note = powerNote(rule.effect,guest);
    if (note) main.append(node('p',note,'note-line'));
  } else {
    if (!preview || shared) main.append(node('strong',title));
    main.append(node('p',text));
  }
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
  item.append(summary, action('remix-work','改成我喜欢的',i,'改成我喜欢的，' + work.name),
    action('load','载入',i,'载入作品 ' + work.name), action('delete','删除',i,'删除作品 ' + work.name));
  return item;
}
