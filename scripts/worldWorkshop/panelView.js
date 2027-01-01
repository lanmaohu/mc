import { describeCard, isInvention, isShared, restriction, toRule } from './rules.js';
import { baseNames, describeEffects, inventionExamples, shapeNames } from './inventions.js';
import { paintShape, shapeMarkup } from './panelArt.js';
import { examples, v2Examples } from './draft.js';
import { featured, presets } from './playOptions.js';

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

const shortTitles = {jump:'跑酷',curse:'矿洞',storm:'雷暴',heal:'战神',mine:'矿工'};
const playButtons = featured.map(({id,name,summary}) => `
  <button data-act="play" data-play="${id}" aria-label="${name}" title="${name} · ${summary}">
    <span class="scene" aria-hidden="true"></span>
    <span class="full-name">${name}</span><span class="short-name">${shortTitles[id]}</span>
  </button>`).join('');
const classicButtons = presets.map(({id,name,summary}) =>
  '<button data-act="play" data-play="' + id + '" title="' + summary + '">' + name + '</button>').join('');

// Only built-in examples go into markup. Player and generated text use textContent.
export const markup = `
 <header class="row">
   <h2 id="ww-title">AI 创造工坊</h2>
   <span id="ww-mode" class="tag mint"></span>
   <button data-act="works" aria-controls="ww-tools">作品</button>
   <button data-act="status" aria-controls="ww-status" hidden>动态</button>
   <button data-act="close" aria-label="关闭工坊">×</button>
 </header>
 <div id="ww-body" class="stack">
   <div id="ww-compose">
     <div class="prompt-box">
       <textarea id="ww-prompt" rows="2" maxlength="2048" spellcheck="false" autocomplete="off"
         aria-label="用一句话创造或修改玩法" aria-describedby="ww-quota ww-count ww-feedback"></textarea>
       <div class="row"><span id="ww-quota"></span><span id="ww-count"></span></div>
     </div>
     <div class="row prompt-actions">
       <button data-act="more" class="quiet" aria-controls="ww-examples">更多例子</button>
       <button data-act="undo-empty" class="quiet" hidden>撤销</button>
       <button data-act="local" hidden>免费生成</button>
       <button data-act="generate" class="primary">免费生成</button>
     </div>
     <p id="ww-feedback" role="status"></p>
   </div>
   <div id="ww-featured" role="group" aria-label="选一个玩法">${playButtons}</div>
   <section id="ww-current" class="stack" aria-label="当前作品" hidden>
     <div class="row">
       <h3 id="ww-name"></h3>
       <button data-act="undo" class="quiet">撤销</button>
       <button data-act="new" class="quiet">新建</button>
     </div>
     <div id="ww-cards" class="stack"></div>
     <p id="ww-state" role="status"></p>
     <div class="row play-actions">
       <button data-act="quick" aria-controls="ww-quick">免费改</button>
       <button data-act="save" aria-controls="ww-tools">保存</button>
       <button data-act="start" class="primary">开始玩</button>
     </div>
   </section>
   <div id="ww-slots" hidden>
     <button data-act="dismiss" class="quiet">收起</button>
     <section id="ww-examples" class="stack" hidden>
       <h3>经典玩法</h3>
       <div class="examples">${classicButtons}</div>
       <div class="row"><h3>用例句创作</h3><button data-act="add">手动添加</button></div>
       <div class="examples invent">${powerButtons}${inventionButtons}</div>
       <details>
         <summary>其他例句</summary>
         <div class="examples">${sampleButtons(3)}</div>
       </details>
     </section>
     <section id="ww-quick" class="stack" hidden>
       <h3>选择一种改法</h3>
       <p id="ww-question"></p>
       <div id="ww-choices"></div>
       <div id="ww-history" class="stack"></div>
       <button data-act="restore">恢复原版</button>
     </section>
     <div id="ww-tools" hidden></div>
     <div id="ww-confirm" class="stack" hidden>
       <p id="ww-confirm-message"></p>
       <div class="row">
         <button data-act="cancel">取消</button>
         <button data-act="accept" class="primary">确认</button>
       </div>
     </div>
     <section id="ww-status" class="stack" hidden>
       <h3 id="ww-status-title">工坊动态</h3>
       <p id="ww-message" class="note" role="status"></p>
       <div id="ww-room" class="stack" hidden>
         <div class="row"><h4 id="ww-author"></h4><span id="ww-room-name" class="tag gold"></span></div>
         <div id="ww-room-cards" class="stack"></div>
         <p>药水、个人规则和额外掉落只归发起人。自创方块会影响靠近它的所有人，怪物和雷击也可能伤到大家。成员变化会取消投票，开始后任何人都能停止。</p>
       </div>
       <div id="ww-room-controls" class="stack" hidden>
         <div id="ww-voting">
           <div class="row"><span class="tag mint" id="ww-tally"></span><span id="ww-time" class="tag gold"></span><span>总时限 20 秒</span></div>
           <progress max="20" value="20" id="ww-timer" aria-label="剩余投票时间"></progress>
           <p id="ww-vote-hint"></p>
         </div>
         <div class="row">
           <button data-act="agree" class="primary">同意</button>
           <button data-act="decline" class="danger">拒绝</button>
           <button data-act="stop-shared" class="danger">停止共享玩法</button>
         </div>
       </div>
       <div id="ww-personal" class="stack" hidden>
         <div class="row"><h4>我的运行进度</h4><button data-act="stop" class="danger">停止个人玩法</button></div>
         <p id="ww-live"></p>
         <div id="ww-details" class="stack"></div>
       </div>
     </section>
   </div>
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

function summary(rule,text) {
  const {effect:e,trigger:t} = rule;
  if (!isInvention(rule)) return text;
  if (e.kind === 'combo') return text.replace('玩法「'+e.name+'」，',e.name+' · ');
  const trigger = e.kind === 'block' ? '放'+baseNames[t.target]+'，靠近 '+e.radius+' 格' : '喝下';
  return e.name + ' · ' + trigger + describeEffects(e.effects);
}

function ruleRow(index,selected,icon,rule,text,title,blocked,info) {
  const item = node('article','','card rule');
  const check = node('input');
  check.type = 'checkbox';
  check.dataset.index = index;
  check.dataset.act = 'toggle';
  check.checked = selected;
  check.setAttribute('aria-label','选用规则 '+(index+1)+'，'+text);
  const label = node('label','','toggle');
  label.append(check);
  const main = node('div','','rule-text');
  const kind = rule.effect.kind;
  if (isInvention(rule) || kind === 'drop') {
    const details = node('details');
    const heading = node('summary');
    heading.append(node('span',summary(rule,text)));
    details.append(heading,info);
    main.append(details);
  } else {
    main.append(node('span',text));
  }
  const danger = kind === 'spawn' || kind === 'block' || kind === 'weather';
  if (blocked || danger) main.append(node('p',blocked || title,'warning'));
  item.append(label,icon,main,action('edit','编辑',index,'编辑规则 '+(index+1)));
  return item;
}

export function cardNode(card, mode, {index, selected, guest, notice} = {}) {
  const rule = toRule(card);
  if (!rule) return node('p', '无法识别的卡片。', 'warning');
  const invented = isInvention(rule);
  const blocked = restriction(card,mode);
  const title = impact(card,mode,guest);
  const icon = node('span','',invented ? 'pixel-art' : 'icon ' + (rule.trigger.kind === 'build' ? 'build' : rule.effect.kind));
  icon.setAttribute('aria-hidden','true');
  const text = describeCard(card)
    .replace('在我附近',guest ? '在发起人附近' : '在我附近')
    .replace('每击杀','每打败').replace('每放置','每放')
    .replace('入夜时','下次天黑时').replace('夜视，持续','获得夜视');
  const main = node('div','','details');
  if (invented) {
    paintShape(icon,rule.effect);
    inventionDetails(main,rule,text,title,guest);
    const note = powerNote(rule.effect,guest);
    if (note) main.append(node('p',note,'note-line'));
  } else {
    main.append(node('strong',title),node('p',text));
  }
  if (index != null) {
    const limit = mode === 'survival' && invented ? '生存房只能预览和保存' : blocked;
    return ruleRow(index,selected,icon,rule,text,title,limit,main);
  }

  // Votes and live status show full details before anyone agrees.
  const item = node('article','','card');
  const personal = !isShared(card) || (invented && rule.effect.kind !== 'block');
  const scope = personal ? (guest ? '仅发起人' : '仅自己') : (mode === 'solo' ? '本世界' : '全房');
  const badge = node('span',blocked ? '受限' : scope,'tag ' + (blocked || !personal ? 'gold' : 'mint'));
  if (blocked) main.append(node('p',blocked,'warning'));
  if (notice) main.append(node('p',notice,'result'));
  item.append(icon,main,badge);
  return item;
}
