import { cardIssue, checkCard, checkCards, inventionConflict, isInvention, isShared, restriction, toRule } from './rules.js';
import { mobs, ranges, select, setChoices, targets, triggers } from './panelFields.js';
import { fillInvention, inventionFields, readInvention } from './panelInventionTune.js';
const effects = { speed:'加速', jump:'高跳', vision:'夜视', heal:'回血', drop:'额外掉落', spawn:'生成怪物', weather:'控制天气' };
const items = { coal:'煤炭', iron:'铁矿', tree:'原木', stone:'石头' };

export const tunerMarkup =
  '<div class="category">' + select('category','想添加什么？',{rule:'普通规则',block:'新方块',potion:'新药水',combo:'组合玩法'}) +
  '<span class="pixel-art" id="ww-art" hidden></span></div>' +
  '<p id="ww-category-tip" class="hint"></p>' + inventionFields +
  '<fieldset data-rule><legend>1. 什么时候？</legend>' +
  select('when','选择时机',triggers) +
  select('interval','每隔多久',ranges(5,120,5,' 秒')) +
  select('target','指定目标',{}) +
  select('count','每满多少次',ranges(1,50,1,' 次')) +
  select('condition','需要检查血量吗？',{ any:'不限', half:'生命不高于一半' }) +
  '<p id="ww-when-tip"></p></fieldset>' +
  '<fieldset data-rule><legend>2. 会发生什么？</legend>' +
  select('effect','选择效果',effects) +
  select('percent','提升幅度',ranges(10,50,5,'%')) +
  select('duration','持续时间',ranges(1,30,1,' 秒')) +
  select('heal','回复生命',ranges(5,20,5,' 点')) +
  select('item','额外物品',items) +
  select('chance','掉落概率',ranges(10,100,10,'%')) +
  select('mob','怪物类型',mobs) +
  select('amount','每次数量',ranges(1,3,1,'')) +
  select('phase','天气类型',{ clear:'晴天', rain:'下雨', storm:'雷暴' }) +
  select('weather','天气时长',ranges(10,25,5,' 秒')) +
  '<p id="ww-effect-tip"></p></fieldset>';

const categoryTips = {
  rule:'普通规则：满足时机自动触发（如放方块加速、天黑夜视、打怪回血）。',
  block:'新方块：放指定方块就会变出带特效的机关（靠近的人都会触发）。',
  potion:'新药水：开始后点屏幕药瓶或按 F7 饮用，只对自己生效。',
  combo:'组合玩法：同时触发 1–3 种效果，还可以搭配「喝工坊药水」。',
};

const triggerTips = {
  kill:'以本人击杀为准，助攻、玩家、动物、首领不计。掉落和天气只计自然敌怪。',
  mine:'仅本人用镐挖掉天然矿才算。额外掉落只支持煤矿掉煤炭、铁矿掉铁矿。',
  build:'同一位置 60 秒只计一次，每 10 秒最多 10 块。建造只触发个人增益。',
  every:'增益须短于间隔。刷怪至少间隔 30 秒，天气至少间隔持续时间加 45 秒。',
  hurt:'受伤只触发加速、高跳或夜视。',
  dawn:'下次天亮触发，可选个人增益、回血或天气。',
  night:'下次入夜触发，可选个人增益、回血、刷怪或天气。',
};

export function effectTip(kind, mode) {
  switch (kind) {
    case 'heal': return mode === 'survival' ? '生存房每次至多回 10 点，冷却 3 秒，每分钟最多 30 点。'
      : '冷却 2 秒，每分钟最多回 60 点。满血不积攒。';
    case 'drop': return '保留原掉落。额外物品仅触发者可拾取，30 秒消失，每分钟最多 12 次、24 件。';
    case 'spawn': return '在身边 6–16 格安全位置生成，会攻击其他人。每 30 秒一批，最多存活 45 秒。';
    case 'weather': return '每件作品限一张天气卡。结束后恢复自然天气，冷却 45 秒。雷暴可能伤人。';
    default: return '相同增益同时触发时取最强值。计数达标后检查生命条件，无论成功与否都重新计数。';
  }
}

export function fillTuner(form, card) {
  const rule = toRule(card);
  const invented = isInvention(rule);
  form.elements.namedItem('category').value = invented ? rule.effect.kind : 'rule';
  fillInvention(form,invented ? rule : {
    trigger:{kind:'every',interval:10},condition:'any',effect:{kind:'combo',effects:[{kind:'speed'}]},
  });
  const {trigger:t,condition,effect:e} = !invented && rule ? rule : {
    trigger:{kind:'every',interval:10}, condition:'any', effect:{kind:'speed',percent:20,duration:4},
  };
  setChoices(form.elements.target,t.kind,targets[t.kind] || {});
  const values = {
    when:t.kind, condition, interval:t.interval ?? 10, count:t.count ?? 1, target:t.target ?? 'any',
    effect:e.kind, percent:e.percent ?? 20, duration:e.kind === 'weather' ? 4 : e.duration ?? 4,
    heal:e.kind === 'heal' ? e.amount : 10, item:e.item ?? 'coal', chance:e.chance ?? 50,
    mob:e.mob ?? 'patrolZombie', amount:e.kind === 'heal' ? 1 : e.amount ?? 1,
    phase:e.phase ?? 'storm', weather:e.kind === 'weather' ? e.duration : 20,
  };
  for (const [key,value] of Object.entries(values)) form.elements.namedItem(key).value = value;
}

function eligibleItems(when, target) {
  if (when === 'kill') return ['coal','tree','stone'];
  if (when !== 'mine') return [];
  if (target === 'coalOre') return ['coal'];
  if (target === 'ironOre') return ['iron'];
  return [];
}

export function allowedEffects(when, target) {
  const allowed = ['speed','jump','vision'];
  if (['night','dawn','kill'].includes(when)) allowed.push('heal');
  if (eligibleItems(when,target).length) allowed.push('drop');
  if (['night','every','mine'].includes(when)) allowed.push('spawn');
  if (['every','night','dawn','kill','mine'].includes(when)) allowed.push('weather');
  return allowed;
}

// Keep invalid selections visible after a trigger change. Only the player changes a value.
export function readTuner(form, mode) {
  const f = form.elements;
  const catTip = form.querySelector('#ww-category-tip');
  if (catTip) catTip.textContent = categoryTips[f.category.value] || '';
  const invented = f.category.value !== 'rule';
  for (const field of form.querySelectorAll('[data-rule]')) field.hidden = invented;
  for (const field of form.querySelectorAll('[data-invention]')) field.hidden = !invented;
  if (invented) return readInvention(form);
  const when = f.when.value;
  setChoices(f.target,when,targets[when] || {});
  const target = f.target.value;
  const allowed = allowedEffects(when,target);
  const eligible = eligibleItems(when,target);
  for (const opt of f.effect.options) opt.disabled = !allowed.includes(opt.value);
  for (const opt of f.namedItem('item').options) opt.disabled = !eligible.includes(opt.value);
  const kind = f.effect.value;
  const fields = {
    speed:['percent','duration'], jump:['percent','duration'], vision:['duration'], heal:['heal'],
    drop:['item','amount','chance'], spawn:['mob','amount'], weather:['phase','weather'],
  }[kind];
  const visible = ['when','condition','effect',...fields];
  if (when === 'every') visible.push('interval');
  if (targets[when]) visible.push('target','count');
  for (const el of form.querySelectorAll('[data-rule] select')) el.parentElement.hidden = !visible.includes(el.name);
  form.querySelector('#ww-when-tip').textContent = triggerTips[when];
  form.querySelector('#ww-effect-tip').textContent = effectTip(kind, mode);
  const trigger = {kind:when};
  if (when === 'every') trigger.interval = +f.interval.value;
  if (targets[when]) Object.assign(trigger,{target,count:+f.count.value});
  const effect = {kind};
  for (const field of fields) {
    const key = field === 'heal' ? 'amount' : field === 'weather' ? 'duration' : field;
    const value = f.namedItem(field).value;
    effect[key] = ['mob','phase','item'].includes(field) ? value : Number(value);
  }
  return {format:2,trigger,condition:f.condition.value,effect};
}

export function batchIssue(cards) {
  if (cards.length > 5) return '最多 5 条，请减少选择。';
  if (checkCards(cards)) return '';
  if (cards.filter(card => toRule(card)?.effect.kind === 'weather').length > 1) return '每件作品限一张天气卡，请移除或取消选择。';
  return inventionConflict(cards) || '规则重复，请修改参数或取消选择。';
}

export function checkEdit(rule, cards, index) {
  const issue = cardIssue(rule);
  if (issue) return {issue};
  const card = checkCard(rule);
  if (!card) return {issue:'此组合不可用，请检查触发和效果。'};
  const next = [...cards];
  next[index ?? next.length] = card;
  return {card, issue:batchIssue(next)};
}

// Never mutate the draft, even when the room blocks part of a selection.
export function activation(cards, mode) {
  const allowed = [], blocked = [];
  for (const card of cards) (restriction(card,mode) ? blocked : allowed).push(card);
  return { allowed, blocked, shared:allowed.some(isShared) };
}
