import { changedRules, DEFAULT_RULES, FIELDS } from '../sky/workshopRules.js';
import { CONDITIONS, EFFECTS, MAX_CARDS, TARGETS, CONDITION_LABELS, TARGET_LABELS, EVENT_LABELS,
  cardText, cardTimes, cardLines, applyEdits } from '../sky/workshopCards.js';
import { examples, selectedProposal } from './workshopDraft.js';
import { escape, art, button, hint, row, actions, clock, count, tag, value } from './workshopUI.js';

const giant = new URL('./workshopGiant.svg', import.meta.url).href;
const icons = {
  giant:'<path fill="#fda635" d="M2 5h3v3h3V3h4v5h3V5h3v9H2z"/><path fill="#ffe58a" d="M2 5h3v2H2zm6-2h4v3H8zm7 2h3v2h-3zM2 13h16v3H2z"/><path fill="#76fff4" d="M9 8h2v1h1v2h-1v1H9v-1H8V9h1z"/>',
  veil:'<path fill="#b192ff" d="M7 2h6v2h3v2h2v12h-3v-2h-3v2H8v-2H5v2H2V6h2V4h3z"/><path fill="#efedff" d="M7 2h6v2H7zM4 4h3v2H4zM2 6h2v9H2z"/><path fill="#3e316b" d="M5 8h4v4H5zm6 0h4v4h-4z"/><path fill="#fff" d="M6 8h2v2H6zm6 0h2v2h-2z"/>',
  speed:'<path fill="#57d8b8" d="M2 4h5l5 6-5 6H2l5-6z"/><path fill="#b6fff0" d="M9 4h5l5 6-5 6H9l5-6z"/><path fill="#f9df77" d="M0 9h5v2H0z"/>',
  double:'<path fill="#a7e7ff" d="M2 10 10 2l8 8h-5l-3-3-3 3Z"/><path fill="#ffdd73" d="m2 18 8-8 8 8h-5l-3-3-3 3Z"/>',
  heal:'<path fill="#8dffb2" d="M7 2h6v5h5v6h-5v5H7v-5H2V7h5z"/><path fill="#fff" d="M7 2h6v2H7zM2 7h5v2H2z"/>',
  lightning:'<path fill="#ffbd36" d="M10 1h7l-6 7h6L5 20l3-9H3z"/><path fill="#fff6a7" d="m10 1 6 0-9 8H5z"/>'
};

const highlight = s => escape(s).replace(/[+]?\d+(?:%| 秒| 点)?/g,'<em>$&</em>');
const headline = s => '<b class="ws-head">'+s+'</b>';
const stack = s => '<div class="ws-stack">'+s+'</div>';
const panel = s => '<div class="ws-tile ws-deck">'+s+'</div>';
const issue = s => '<div class="ws-issue">'+escape(s)+'</div>';
const times = c => '<div class="ws-times">'+cardTimes(c).map(t=>'<em>'+clock(t)+'</em>').join('')+'</div>';
const icon = effect => '<span class="ws-icon ws-'+effect+'"><svg viewBox="0 0 20 20" aria-hidden="true">'+icons[effect]+'</svg></span>';

function hero(name,showGiant,subtitle='天空守床大战 · 神通') {
  return '<div class="ws-hero"><img src="'+art+'" alt="">'+(showGiant?'<img src="'+giant+'" alt="">':'')+
    '<div>'+escape(subtitle)+'<b>'+escape(name)+'</b></div></div>';
}

function cardBody(card,before='') {
  const [title,detail] = cardLines(card);
  return icon(card.effect)+'<span class="ws-description">'+before+'<b>'+highlight(title)+'</b><small>'+highlight(detail)+'</small></span>';
}

export function cardList(cards=[],editable=false) {
  return cards.map((c,i)=>editable
    ? '<button type="button" class="ws-card" data-k="ws/card/'+i+'">'+cardBody(c)+'<span class="ws-arrow">›</span></button>'
    : '<div class="ws-card">'+cardBody(c)+'</div>').join('');
}

function prompt(s) {
  const waiting = s.pending?.action==='suggest', preview = !!s.suggestion;
  const quota = s.enabled===false?'AI 暂不可用':s.remaining==null?(s.error?'暂时无法生成':'正在读取额度'):'今日还可生成 '+s.remaining+' 次';
  const disabled = !!s.pending || !s.enabled || !s.remaining;
  const message = waiting ? '正在整理你的想法，已计入今日次数。最多等待 8 秒。' :
    s.enabled===false ? '可以免费手调、保存、试玩和邀请。' : s.remaining===0
      ? '北京时间零点恢复，仍可手动编辑。' : '只发送描述和当前规则，请勿填写个人信息。';
  const samples = !preview && !waiting ? '<div class="ws-samples">'+examples.map((e,i)=>
    button('sample/'+i,e.name,s.example===e?'chosen':'')).join('')+'</div>' : '';
  const cta = button('generate',waiting?'生成中…':preview?'重新生成':'生成建议',preview?'ws-link':'gold',disabled);
  return samples+'<div class="ws-prompt">'+row('<label for="ws-text">这局想怎么玩？</label>'+tag(count(s.text)+' / 200 字','ws-count'))+
    '<textarea id="ws-text" data-ws="text" maxlength="4096" rows="3" placeholder="'+
    (s.cards.length?'试试「只把第一条改为每 45 秒」':'比如「每 30 秒随机一人变成巨人 10 秒」')+'"'+(preview?' readonly':'')+'>'+
    escape(s.text)+'</textarea>'+row('<span class="ws-quota">'+escape(quota)+'</span>'+cta)+'</div>'+
    row(hint(message)+tag('大厅仍会受伤'));
}

function choices(s) {
  const choices=s.suggestion.changes;
  const {size,error} = selectedProposal(s.rules,s.cards,s.suggestion);
  const options = choices.map(({key,value:to,edit,before,selected},i)=>{
    let body;
    if (key) {
      body = '<span class="ws-description"><b>基础设置 · '+escape(FIELDS[key].label)+'</b><small><s>'+
        value(key,s.rules[key])+'</s> → <em>'+value(key,to)+'</em></small></span>';
    } else if (edit.op==='remove') {
      body = cardBody(before,'<strong>删除 · 需再次确认</strong>');
    } else {
      const previous = before?'<small>修改前　<s>'+escape(cardText(before))+'</s></small>':choices.some(c=>c.edit?.op!=='add')?'<small>新增规则</small>':'';
      body = cardBody(edit.card,previous);
    }
    return '<button type="button" data-k="ws/toggle/'+i+'" class="ws-card ws-option" aria-pressed="'+selected+'">'+
      body+'<span class="ws-check" aria-hidden="true">'+(selected?'✓':'')+'</span></button>';
  }).join('');
  const mobile = '<div class="ws-phone-only">'+row('<strong>'+escape(s.example?.name||s.work?.name||'本次描述')+'</strong>'+
    button('viewText',s.viewText?'收起描述':'查看描述 ›'))+(s.viewText?hint(s.text):'')+'</div>';
  const invalid = s.suggestion.issues.length?hint('暂不能应用')+s.suggestion.issues.map(issue).join(''):'';
  return panel(row(headline('待应用的规则')+tag('已选 '+size+' / '+choices.length,'ws-mint'))+
    mobile+options+invalid+(error?issue(error):hint('可逐条取消。应用后写入草稿，原作品保持不变。'))+
    row(button('reject','放弃建议','ws-quiet')+button('apply','应用 '+size+(choices.some(c=>c.key)?' 项':' 条'),'gold',!!error || !size)));
}

function deck(s) {
  const n=s.cards.length;
  const empty = '<div class="ws-intro"><b>从一个点子开始</b>'+hint('选示例或自己写一段话，生成后再决定保留哪些规则。')+
    '<div>'+['giant','veil','speed','double','heal','lightning'].map(k=>'<span>'+icon(k)+EFFECTS[k].label+'</span>').join('')+
    '</div>'+hint('也可以手动拼一条规则，免费试玩。')+'</div>';
  const canInvite=s.work&&!s.dirty;
  return panel(row(headline('玩法规则　<em>'+n+' / '+MAX_CARDS+'</em>')+
    actions(button('undo','撤销','ws-quiet',!s.undo),button('add','＋ 添加规则')))+
    (n?cardList(s.cards,true):empty)+
    hint(n===MAX_CARDS?'已满 5 条。点卡片可修改或删除，腾出位置后再添加。':n?'点规则可以修改或删除。邀请好友前先保存玩法。':'未添加规则时按六项基础设置开局。')+
    row((canInvite?button('invite','邀请好友','gold'):button('save',s.work?'保存新版本':'保存玩法'))+
      button('try','和电脑试玩',canInvite?'':'gold')));
}

function schedule(s) {
  const timed = s.cards.filter(c=>c.event==='timer');
  const changes = Object.keys(changedRules(DEFAULT_RULES,s.rules)).length;
  const status=s.dirty||!s.work?tag('草稿 · 未保存','ws-sun'):tag('已保存 v'+s.work.version,'ws-mint');
  return row(headline(escape(s.name||s.example?.name||'我的草稿'))+status)+
    timed.map(c=>row('<b>'+EFFECTS[c.effect].label+(c.effect==='lightning'?'预警':'')+'</b>'+hint('预计前 3 次'))+times(c)).join('')+
    (s.cards.length>timed.length?'<div class="ws-events">'+hint('击杀、拆床和复活按实际事件触发。')+'</div>':'')+
    '<div class="ws-basics">'+row('<b>基础设置</b>'+button('base',changes?'已调整 '+changes+' 项 ›':'6 项均为默认值 ›'))+'</div>'+
    button('prompt','继续用 AI 调整','ws-link');
}

export function cardEditor(s) {
  const preview=!!s.suggestion;
  const describe=preview||s.promptOpen||!!s.text||(!s.cards.length&&!s.work);
  const title=s.name||s.example?.name||(s.cards.length?'我的草稿':'你的天空守床大战');
  const giant=s.cards.some(c=>c.effect==='giant')||s.example===examples[0]||(!s.example&&!s.work&&!s.cards.length);
  const left='<div class="ws-stack ws-entry">'+hero(title,giant)+(describe?prompt(s):schedule(s))+'</div>';
  return '<div class="ws-grid ws-v2'+(preview?' ws-preview':describe?'':' ws-applied')+'">'+left+(preview?choices(s):deck(s))+'</div>';
}

function field(label,content) {
  return '<div class="ws-field"><span>'+label+'</span><div class="ws-fields">'+content+'</div></div>';
}

function choicesFor(c,key,options,labels,disabled=()=>false) {
  return actions(...options.map(k=>button('field/'+key+'/'+k,labels[k],c[key]===k?'chosen':'',disabled(k))));
}

function step(c,key,label,[min,max,step],unit) {
  return '<div class="ws-stepper">'+label+actions(
    button('field/'+key+'/less','−','',c[key]<=min,'减少'+label+step+unit),
    '<em>'+c[key]+unit+'</em>',button('field/'+key+'/more','＋','',c[key]>=max,'增加'+label+step+unit)
  )+'</div>';
}

const help = {
  giant:'体型放大 1.5 倍，生命上限翻倍，结束按原比例还原。攻击距离和碰撞范围不变。',
  veil:'隐身时不能夺旗或开宝箱，攻击和受击会提前现身。',
  speed:'加速保留下蹲和减速，多个效果同时存在时取最高速度。',
  double:'每次离地后可额外跳一次，重复触发不会增加空中次数。',
  heal:'按目标当前生命上限计算，刚好达到阈值也会触发。无法复活已阵亡的队员。',
  lightning:'锁定目标脚下位置，2 秒后圈内双方都可能受伤。跑出圈可以躲开。'
};

const when = {
  kill:'以本局确认的击杀归属为准。无击杀归属时不触发。',
  break:'床必须被对手拆掉。定时消床不会触发。',
  respawn:'在出生点成功复活时触发，开局和重连不算。'
};

export function cardForm(s) {
  const c=s.editing, spec=EFFECTS[c.effect];
  const original=s.cards.find(it=>it.id===c.id);
  const {error}=applyEdits(s.cards,[{op:original?'replace':'add',card:c}]);
  const thunder=c.effect==='lightning';
  const hasThunder=s.cards.some(it=>it.effect==='lightning'&&it.id!==c.id);
  const canThunder=c.event==='timer'&&c.target==='random'&&!hasThunder;
  const targetLabels=c.event==='break'?{...TARGET_LABELS,self:'拆床者',team:'拆床方全队'}:TARGET_LABELS;
  const left=stack(hero(s.name||s.example?.name||spec.label,c.effect==='giant','规则预览 · 神通')+
    panel(hint('按选项拼成的规则')+'<div class="ws-sentence">'+cardLines(c).map(highlight).join('<br>')+'。</div>'+hint(help[c.effect]))+
    (c.event==='timer'?row(headline('预计触发时间')+tag('按比赛计时'))+times(c):hint(when[c.event])));
  const magnitude=c.effect==='speed'?'提速':c.effect==='lightning'?'伤害':'回复';
  const explain=thunder?'落雷固定为定时、随机一人。选其他效果后可更改。':
    hasThunder?'每局只能添加一条落雷规则。':'落雷仅支持「定时 → 随机一人」。';
  const right=panel(row(headline(original?'修改规则':'添加规则')+tag('手动编辑 · 免费','ws-mint'))+
    field('何时',choicesFor(c,'event',Object.keys(EVENT_LABELS),EVENT_LABELS,k=>thunder&&k!=='timer')+
      (c.event==='timer'?step(c,'every','每隔',[15,120,5],' 秒'):''))+
    field('对谁',choicesFor(c,'target',TARGETS[c.event],targetLabels,k=>thunder&&k!=='random'))+
    field('满足条件',choicesFor(c,'condition',CONDITIONS,CONDITION_LABELS))+
    field('发生什么',choicesFor(c,'effect',Object.keys(EFFECTS),Object.fromEntries(
      Object.entries(EFFECTS).map(([key,e])=>[key,e.label])),k=>k==='lightning'&&!canThunder)+
      (spec.amount?step(c,'amount',magnitude,spec.amount,c.effect==='speed'?'%':' 点'):'')+
      (spec.seconds?step(c,'seconds','持续',spec.seconds,' 秒'):''))+
    (error?issue(error):hint(explain)));
  return {
    body:'<div class="ws-grid ws-v2 ws-builder">'+left+right+'</div>',
    foot:(original?button('remove','删除规则','danger'):button('back','取消','ws-quiet'))+
      button('commit',original?'保存修改':'加入草稿','gold',!!error)
  };
}
