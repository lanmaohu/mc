import { baseNames, describeInvention, formNames } from './inventions.js';
import { readInvention } from './inventionText.js';

// Shared by the local editor, model response validator and simulation.
const fields = ['when', 'interval', 'half', 'effect', 'percent', 'duration'];
const events = { night: '入夜时', dawn: '天亮时', hurt: '受伤时' };
const effects = { speed: '加速', jump: '跳跃高度提升', vision: '夜视' };
const inRange = (n, min, max, step = 1) =>
  Number.isInteger(n) && n >= min && n <= max && n % step === 0;

function legacyCard(value) {
  if (!value || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
      Reflect.ownKeys(value).length !== fields.length ||
      !fields.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'))) return null;

  const { when, interval, half, effect, percent, duration } = value;
  if (typeof half !== 'boolean' || !inRange(duration, 1, 30)) return null;
  if (when === 'every') {
    if (!inRange(interval, 5, 120, 5) || duration >= interval) return null;
  } else if (typeof when !== 'string' || !Object.hasOwn(events, when) || interval !== 0) return null;
  if (typeof effect !== 'string' || !Object.hasOwn(effects, effect) ||
      (effect === 'vision' ? percent !== 0 : !inRange(percent, 10, 50, 5))) return null;
  return { when, interval, half, effect, percent, duration };
}

// Canonical cards have a tagged trigger and effect. Keep old cards byte-compatible on the wire.
const mobNames = {patrolZombie:'亡灵巡逻兵', boneArcher:'暗影骨弓手', ironWarden:'铁甲重盾亡灵'};
const targets = {
  kill: {any:'怪', ...mobNames},
  mine: {any:'矿', coalOre:'煤矿', ironOre:'铁矿', diamondOre:'钻石矿'},
  build: {any:'基础建材', ...baseNames}
};
const materials = {coal:'煤炭', iron:'铁矿', tree:'原木', stone:'石头'};
const phases = {clear:'晴天', rain:'下雨', storm:'雷暴'};
const named = (names, key) => typeof key === 'string' && Object.hasOwn(names, key);
const plain = v => !!v && typeof v === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v));
const own = (v,k) => Object.getOwnPropertyDescriptor(v,k)?.value;
function exact(v, ...keys) {
  return plain(v) && Reflect.ownKeys(v).length === keys.length &&
    keys.every(k => Object.hasOwn(Object.getOwnPropertyDescriptor(v,k) ?? {},'value'));
}

export function isInvention(card) {
  return ['block','potion','combo'].includes(card?.effect?.kind);
}

export function hasPower(card) {
  const parts = card?.effect?.effects;
  return Array.isArray(parts) && parts.some(e => ['teleport','transform','rewind'].includes(e?.kind));
}

function inventionIssue({trigger,condition,effect:e}) {
  if (e.kind === 'block') {
    if (trigger.kind!=='build' || trigger.target==='any' || trigger.count!==1 || condition!=='any')
      return '方块要指定一种底材，每放置 1 块触发，不可加条件。';
    if (!exact(e,'kind','name','color','shape','delay','duration','rest','radius','effects') ||
        !['cube','crystal','plant','pillar','ring'].includes(e.shape)) return '请选择有效的方块造型和参数。';
    if (!inRange(e.radius,1,4)) return '方块范围限 1–4 整格。';
    if (!inRange(e.delay,0,60) || !(e.duration===0 && e.rest===0 ||
        inRange(e.duration,1,120) && inRange(e.rest,1,60)))
      return '等待 0–60 秒，激活 1–120 秒，休眠 1–60 秒。常开时激活和休眠均填 0。';
  } else if (e.kind === 'potion') {
    if (trigger.kind!=='use' || condition!=='any') return '药水只能主动饮用，不可加条件。';
    if (!exact(e,'kind','name','color','shape','cooldown','effects') ||
        !['round','flask','tall'].includes(e.shape)) return '请选择有效的药瓶和参数。';
    if (!inRange(e.cooldown,5,60)) return '药水冷却限 5–60 整秒。';
  } else if (!exact(e,'kind','name','effects') || trigger.kind==='use' ||
      !['any','half','night','day'].includes(condition)) return '请检查玩法的触发事件、条件和效果。';
  if (typeof e.name!=='string' || !/^[\p{Script=Han}a-zA-Z0-9 _·-]+$/u.test(e.name) ||
      !inRange(Array.from(e.name.trim()).length,1,16))
    return '名字限 1–16 个中英文、数字、空格、下划线、中点或短横线。';
  if (e.kind!=='combo' && (typeof e.color!=='string' || !/^#[a-fA-F0-9]{6}$/.test(e.color)))
    return '请用六位十六进制颜色，例如 #278CFF。';
  const list=e.effects, seen=new Set();
  if (!Array.isArray(list) || !inRange(list.length,1,3) || Reflect.ownKeys(list).length!==list.length+1)
    return '请选择 1–3 种效果。';
  for (let i=0; i<list.length; i++) {
    const part=own(list,i);
    if (!plain(part) || typeof own(part,'kind')!=='string') return '效果格式有误。';
    if (seen.has(part.kind)) return '同一张卡的效果不能重复。';
    seen.add(part.kind);
    if (part.kind==='damage' && e.kind==='block') {
      if (!exact(part,'kind','amount') || !inRange(part.amount,1,20)) return '扣血限 1–20 点。';
    } else if (part.kind==='heal') {
      if (!exact(part,'kind','amount') || !inRange(part.amount,5,20,5)) return '回血限 5、10、15 或 20 点。';
    } else if (part.kind==='teleport') {
      if (!exact(part,'kind','distance') || !inRange(part.distance,1,12)) return '只能向前传送 1–12 整格。';
    } else if (part.kind==='transform') {
      if (!exact(part,'kind','form','duration') || !named(formNames,part.form) || !inRange(part.duration,1,30))
        return '只能变身为狼、兔子或猫，持续 1–30 整秒。';
    } else if (part.kind==='rewind') {
      if (!exact(part,'kind','seconds') || !inRange(part.seconds,1,10)) return '时间倒流限 1–10 整秒。';
    } else if (named(effects,part.kind)) {
      const error=buffIssue(part);
      if (error) return error;
    } else return '支持加速、跳高、夜视、回血、传送、变身和时间倒流。只有方块能扣血。';
  }
  if (seen.has('rewind') && seen.has('teleport')) return '同一张卡不能同时传送和倒流。';
  if (seen.has('rewind') && (seen.has('heal') || seen.has('damage'))) return '时间倒流会恢复当时的生命，不能再搭配回血或扣血。';
  return seen.has('damage') && seen.has('heal') ? '不能同时回血和扣血。' : '';
}

function buffIssue(effect, interval) {
  const vision=effect.kind==='vision';
  if (!exact(effect,...(vision ? ['kind','duration'] : ['kind','duration','percent']))) return '请检查个人增益的参数。';
  if (!vision && !inRange(effect.percent,10,50,5)) return '提升幅度限 10%–50%，每档 5%。';
  if (!inRange(effect.duration,1,30) || (interval && effect.duration>=interval))
    return interval ? '持续时间须为 1–30 整秒，且短于触发间隔。' : '持续时间须为 1–30 整秒。';
  return '';
}

function issue(card) {
  const {trigger,effect}=card;
  const t = trigger.kind;
  if (named(targets,t)) {
    if (!exact(trigger,'kind','target','count') || !named(targets[t],trigger.target))
      return '请选择支持的敌怪、天然矿或建材。';
    if (!inRange(trigger.count,1,50)) return '次数限 1–50 的整数。';
  } else if (t==='every') {
    if (!exact(trigger,'kind','interval') || !inRange(trigger.interval,5,120,5))
      return '触发间隔须为 5–120 秒，每档 5 秒。';
  } else if (t==='drink' && effect.kind==='combo') {
    if (!exact(trigger,'kind','count') || !inRange(trigger.count,1,5)) return '每喝 1–5 瓶工坊药水触发一次。';
  } else if (!exact(trigger,'kind') || !(named(events,t) || t==='use' && effect.kind==='potion'))
    return '请选择有效的触发事件。';
  if (isInvention(card)) return inventionIssue(card);
  if (!['any','half'].includes(card.condition)) return '规则格式或条件不支持，请重新选择。';
  const e=effect.kind;
  if (named(effects,e)) {
    return buffIssue(effect,t==='every' ? trigger.interval : undefined);
  } else if (e==='heal') {
    if (!['kill','night','dawn'].includes(t)) return '只有击杀敌怪、入夜和天亮能回血。';
    if (!exact(effect,'kind','amount') || !inRange(effect.amount,5,20,5))
      return '每次回血限 5、10、15 或 20 点。';
  } else if (e==='drop') {
    if (!exact(effect,'kind','item','amount','chance') ||
        !inRange(effect.amount,1,3) || !inRange(effect.chance,10,100,10))
      return '每次额外掉落 1–3 个，概率为 10%–100%，每档 10%。';
    if (t==='mine') {
      const ore=trigger.target;
      if (!(ore==='ironOre' && effect.item==='iron' || ore==='coalOre' && effect.item==='coal'))
        return '挖矿额外掉落只支持煤矿掉煤炭、铁矿掉铁矿。';
    } else if (t!=='kill' || !['coal','tree','stone'].includes(effect.item))
      return '请用挖天然矿或击杀自然敌怪触发。自然敌怪可掉煤炭、原木或石头。';
  } else if (e==='spawn') {
    if (!['every','night','mine'].includes(t)) return '只有定时、入夜和挖矿能生成怪物。';
    if (!exact(effect,'kind','mob','amount') || !named(mobNames,effect.mob) || !inRange(effect.amount,1,3))
      return '请选择一种普通敌怪，每批 1–3 只。';
    if (t==='every' && trigger.interval<30) return '定时生成怪物至少间隔 30 秒。';
  } else if (e==='weather') {
    if (t==='hurt' || t==='build') return '受伤和建造不能改变天气。';
    if (!exact(effect,'kind','phase','duration') || !named(phases,effect.phase) || !inRange(effect.duration,10,25,5))
      return '请选择晴天、下雨或雷暴，持续 10–25 秒，每档 5 秒。';
    if (t==='every' && trigger.interval<effect.duration+45) return '天气结束后需冷却 45 秒，请调大间隔。';
  } else return '不支持这个效果。';
  return '';
}

function legacyRule(card) {
  const {when,interval,half,effect,percent,duration}=card;
  return {format:2,trigger:when==='every'?{kind:when,interval}:{kind:when},
    condition:half?'half':'any',effect:{kind:effect,...(effect==='vision'?{}:{percent}),duration}};
}

export function cardIssue(card) {
  if (legacyCard(card)) return '';
  if (!exact(card,'format','trigger','condition','effect') || card.format!==2 ||
      !plain(card.trigger) || !plain(card.effect) ||
      typeof own(card.trigger,'kind')!=='string' || typeof own(card.effect,'kind')!=='string')
    return '规则格式或条件不支持，请重新选择。';
  return issue(card);
}

function copyEffect(e) {
  const effect={kind:e.kind};
  for (const k of ['name','color','shape','delay','percent','duration','rest','radius','cooldown','mob','phase','item','amount','chance','distance','form','seconds'])
    if (Object.hasOwn(e,k)) effect[k]=k==='name' ? e[k].trim() : e[k];
  if (Object.hasOwn(e,'effects')) effect.effects=Array.from({length:e.effects.length},(_,i)=>copyEffect(e.effects[i]));
  return effect;
}

export function toRule(card) {
  const legacy=legacyCard(card);
  if (legacy) return legacyRule(legacy);
  if (cardIssue(card)) return null;
  // Emit only known keys, in stable order regardless of model output ordering.
  const t=card.trigger;
  const trigger={kind:t.kind};
  if (t.kind==='every') trigger.interval=t.interval;
  if (t.kind==='drink') trigger.count=t.count;
  if (named(targets,t.kind)) Object.assign(trigger,{target:t.target,count:t.count});
  return {format:2,trigger,condition:card.condition,effect:copyEffect(card.effect)};
}

export function checkCard(value) {
  const legacy=legacyCard(value);
  if (legacy) return legacy;
  const rule=toRule(value);
  if (!rule) return null;
  const {trigger:t,condition,effect:e}=rule;
  if (!named(targets,t.kind) && named(effects,e.kind)) return {
    when:t.kind, interval:t.interval??0, half:condition==='half',
    effect:e.kind, percent:e.percent??0, duration:e.duration
  };
  return rule;
}

export function isShared(card) {
  const rule=toRule(card);
  return isInvention(rule) || ['weather','drop','spawn'].includes(rule?.effect.kind);
}

export function restriction(card,mode) {
  const rule=toRule(card);
  if (!rule) return cardIssue(card);
  if (mode==='solo' || mode==='freeplay') return '';
  if (mode!=='survival') return '正在确认房间模式。';
  if (isInvention(rule)) return '自创方块、药水和玩法在生存房可预览保存，请在单机或自由试玩中启用。';
  const e=rule.effect;
  if (e.kind==='heal' && e.amount>10) return '生存房每次最多回复 10 点，请调低数值。';
  return ({drop:'生存房不开放额外掉落。',spawn:'生存房不能用工坊召唤怪物。',weather:'生存房沿用自然天气。'})[e.kind] ?? '';
}

export function inventionConflict(cards) {
  const names=new Set(), bases=new Set();
  let potions=0;
  for (const card of cards) {
    if (!isInvention(card)) continue;
    const {kind,name}=card.effect;
    if (names.has(name)) return '一件作品里的方块、药水和玩法不能重名。';
    names.add(name);
    if (kind==='potion' && ++potions>2) return '一件作品最多两瓶自创药水。';
    if (kind==='block') {
      if (bases.has(card.trigger.target)) return '同一种底材只能放置一种自创方块。';
      bases.add(card.trigger.target);
    }
  }
  return '';
}

export function checkCards(value) {
  if (!Array.isArray(value) || value.length > 5 || Reflect.ownKeys(value).length !== value.length+1) return null;
  const cards=[], seen=new Set();
  let weather=false;
  for (let i=0;i<value.length;i++) {
    const card=checkCard(own(value,i));
    if (!card) return null;
    if (card.effect.kind==='weather') {
      if (weather) return null;
      weather=true;
    }
    const key=JSON.stringify(card);
    if (seen.has(key)) return null;
    seen.add(key);
    cards.push(card);
  }
  return inventionConflict(cards) ? null : cards;
}

export function describeCard(card) {
  const rule=toRule(card);
  if (!rule) return '规则不可用';
  const {trigger:t,condition,effect:e}=rule;
  let label=events[t.kind];
  if (t.kind==='every') label='每隔 '+t.interval+' 秒';
  if (named(targets,t.kind)) {
    const [verb,unit]={kill:['每击杀','只'],mine:['每挖','块天然'],build:['每放置','块']}[t.kind];
    label=verb+' '+t.count+' '+unit+targets[t.kind][t.target];
  }
  if (isInvention(rule)) return describeInvention(rule,label);
  const prefix=label+(condition==='half'?'，若生命不高于一半':'')+'，';
  if (e.kind==='heal') return prefix+'回复 '+e.amount+' 点生命。';
  if (e.kind==='drop') return prefix+'有 '+e.chance+'% 概率额外掉落 '+e.amount+' 个'+materials[e.item]+'。';
  if (e.kind==='spawn') return prefix+'在我附近生成 '+e.amount+' 只'+mobNames[e.mob]+'。';
  if (e.kind==='weather') return prefix+phases[e.phase]+' '+e.duration+' 秒。';
  return prefix+effects[e.kind]+(e.kind==='vision'?'':' '+e.percent+'%')+'，持续 '+e.duration+' 秒。';
}

// Consume the entire clause. Never ignore an unknown condition or guess a missing amount.
const triggers = [
  ['every', /^每(?:隔|过)?(\d{1,3})秒(?:钟)?(?:一次)?/],
  ['night', /^(?:入夜|天黑|日落|夜幕降临|夜晚来临)(?:时(?!间|光)|后)?/],
  ['dawn', /^(?:天亮|日出|黎明|破晓|清晨)(?:时(?!间|光)|后)?/],
  ['hurt', /^(?:受伤|受到伤害|受击|掉血|被击中)(?:时(?!间|光)|后)?/],
];
const halfHealth = /^(?:若|如果|当|只在|仅在)?(?:半血(?:或以下|及以下|以下)?|(?:生命值?|血量)(?:不高于|不超过|小于等于|低于等于|≤|<=)(?:一半|50%|半血))(?:时)?(?:[,，]?(?:则|就))?[,，]?/;
const outcomes = [
  ['speed', /^(?:加速|提速|跑得更?快|(?:移动速度|移速|速度)(?:提升|增加|提高)?)\+?(\d{1,2})%/],
  ['jump', /^(?:跳得更?高|(?:跳跃高度|跳跃|跳高)(?:提升|增加|提高)?)\+?(\d{1,2})%/],
  ['vision', /^夜视(?:效果)?/],
];

// A count and target must be explicit. Do not turn a player's missing probability into a guaranteed reward.
const namedTargets = {
  怪:'any',怪物:'any',敌怪:'any',亡灵巡逻兵:'patrolZombie',暗影骨弓手:'boneArcher',铁甲重盾亡灵:'ironWarden',
  矿:'any',矿石:'any',铁矿:'ironOre',煤矿:'coalOre',钻石矿:'diamondOre',
  基础建材:'any',建材:'any',石头:'stone',原木:'tree',泥土:'dirt',沙子:'sand',
};
function readTrigger(text) {
  for (const [kind,pattern] of triggers) {
    const start=text.match(pattern);
    if (start) return [kind==='every'?{kind,interval:+start[1]}:{kind},start[0].length];
  }
  for (const [kind,pattern] of [
    ['mine',/^每(?:挖掘|挖掉|挖|采集)(\d{1,2})块(?:天然|原生)?(铁矿|煤矿|钻石矿|矿石|矿)/],
    ['kill',/^每(?:击杀|消灭|击败)(\d{1,2})只(怪物|敌怪|怪|亡灵巡逻兵|暗影骨弓手|铁甲重盾亡灵)/],
    ['build',/^每(?:放置|放下|放)(\d{1,2})块(基础建材|建材|石头|原木|泥土|沙子)/]
  ]) {
    const m=text.match(pattern);
    if (m) return [{kind,target:namedTargets[m[2]],count:+m[1]},m[0].length];
  }
  return [];
}

function readEffect(text) {
  let m=text.match(/^(?:回复|恢复|回血)(\d{1,2})点(?:生命值?|血量|血)?$/);
  if (m) return {kind:'heal',amount:+m[1]};
  m=text.match(/^(?:有)?(\d{1,3})%(?:的)?(?:概率|几率)额外掉落(\d{1,2})(?:个|块|份)(煤炭|铁矿|原木|石头)$/);
  if (m) return {kind:'drop',chance:+m[1],amount:+m[2],item:({煤炭:'coal',铁矿:'iron',原木:'tree',石头:'stone'})[m[3]]};
  m=text.match(/^(?:(?:在)?(?:我|我身边|我的)?附近|在我身边)?(?:生成|召唤|刷出)(\d{1,2})只(亡灵巡逻兵|暗影骨弓手|铁甲重盾亡灵)$/);
  if (m) return {kind:'spawn',amount:+m[1],mob:namedTargets[m[2]]};
  m=text.match(/^(?:切换为|变为)?(晴天|放晴|雨天|下雨|雷暴)[,，]?(?:持续)?(\d{1,2})秒$/);
  if (m) return {kind:'weather',phase:({晴天:'clear',放晴:'clear',下雨:'rain',雨天:'rain',雷暴:'storm'})[m[1]],duration:+m[2]};
  const prefix=text.match(/^(\d{1,2})秒(?:钟)?的?/);
  if (prefix) text=text.slice(prefix[0].length);
  for (const [kind,pattern] of outcomes) {
    const outcome=text.match(pattern);
    if (!outcome) continue;
    const tail=text.slice(outcome[0].length);
    if (prefix && tail) return null;
    const duration=prefix??tail.match(/^[,，]?(?:持续|维持)?(\d{1,2})秒(?:钟)?$/);
    if (duration) return {kind,...(kind==='vision'?{}:{percent:+outcome[1]}),duration:+duration[1]};
  }
  return null;
}

function parseClause(text) {
  const before=text.match(halfHealth);
  if (before) text=text.slice(before[0].length);
  const [trigger,length]=readTrigger(text);
  if (!trigger) return null;
  text=text.slice(length).replace(/^[,，]/,'');
  const after=!before&&text.match(halfHealth);
  if (after) text=text.slice(after[0].length);
  const effect=readEffect(text.replace(/^(?:获得|开启|触发)/,''));
  if (!effect) return null;
  return {format:2,trigger,condition:before||after?'half':'any',effect};
}

export function parseLocal(text) {
  const fail=issue=>({cards:[],issues:[issue]});
  if (typeof text!=='string' || !text.trim()) return fail('请先写下想要的规则，或选择一个示例。');
  const clauses=[];
  for (const part of text.split(/[；;。\n\r]+/)) {
    const clause=part.trim();
    if (!clause) continue;
    if (clauses.length && /方块|药水|玩法/.test(clauses.at(-1)) &&
        !/^(?:靠近\s*(?:这个)?方块|喝下[^，,]*药水)/.test(clause) &&
        /^(?:它|过|再过|靠近|你离|挨着|成熟|激活|休眠|喝下(?:后|时)?|冷却|\d+\s*秒后)/.test(clause))
      clauses[clauses.length-1]+='，'+clause;
    else clauses.push(clause);
  }
  if (!clauses.length || clauses.length>5) return fail('每次请写 1 至 5 条规则，每句一条。');
  const cards=[];
  for (const clause of clauses) {
    const normalized=clause.replace(/\s+/g,'').replace(/[０-９％＋]/g,ch=>String.fromCharCode(ch.charCodeAt(0)-0xfee0));
    const proposal=parseClause(normalized) ?? readInvention(clause,readTrigger,halfHealth);
    const card=checkCard(proposal);
    if (!card) return fail('第 '+(cards.length+1)+' 条'+(proposal?' '+cardIssue(proposal):'的句式不支持，请参照示例或手动调整。'));
    cards.push(card);
  }
  if (cards.filter(c=>c.effect.kind==='weather').length>1) return fail('一件作品只能有一张天气卡。');
  const conflict=inventionConflict(cards);
  if (conflict) return fail(conflict);
  return checkCards(cards) ? {cards,issues:[]} : fail('规则重复了，请合并相同的描述。');
}
