import { checkRules, changedRules } from '../sky/workshopRules.js';
import { CONDITIONS, EFFECTS, MAX_CARDS, TARGETS, applyEdits, cardError, newCardId } from '../sky/workshopCards.js';

export const examples = [
  {name:'巨人乱斗', text:'每30秒随机一人变成巨人，血量翻倍，持续10秒。击杀后自己隐身10秒。床被拆后，失床一方全员加速20%，持续15秒。'},
  {name:'雷区求生', text:'每 30 秒随机选一人脚下落雷，基础伤害 20 点。复活者获得 10 秒二段跳。'},
  {name:'绝境反击', text:'每 20 秒，所有生命不高于 50% 的玩家回复 15 点。床被拆后，失床方全员加速 20% 持续 15 秒。'}
];

export function newCard() {
  return {id:newCardId(),event:'timer',every:30,target:'random',condition:'any',effect:'giant',seconds:10};
}

const defaults = {giant:{seconds:10},veil:{seconds:10},speed:{amount:20,seconds:15},
  double:{seconds:10},heal:{amount:15},lightning:{amount:20}};

// Rebuild the dependent controls when changing branches. Never carry an old
// magnitude into another unit or silently shorten a duration to fit a timer.
export function setField(card,key,value) {
  const c = {...card};
  if (key==='event' && Object.hasOwn(TARGETS,value)) {
    if (value===c.event || c.effect==='lightning') return card;
    c.event = value;
    c.target = value==='timer'?'random':value==='break'?'lost':'self';
    if (value==='timer') c.every = 30;
    else delete c.every;
  } else if (key==='target' && TARGETS[c.event].includes(value)) {
    if (c.effect==='lightning' && value!=='random') return card;
    c.target = value;
  } else if (key==='condition' && CONDITIONS.includes(value)) {
    c.condition = value;
  } else if (key==='effect' && Object.hasOwn(EFFECTS,value)) {
    if (c.effect===value || (value==='lightning' && (c.event!=='timer'||c.target!=='random'))) return card;
    delete c.seconds;
    delete c.amount;
    c.effect = value;
    Object.assign(c,defaults[value]);
  } else if (['seconds','amount','every'].includes(key) && Object.hasOwn(c,key)) {
    const [min,max,step] = key==='every' ? [15,120,5] : EFFECTS[c.effect][key];
    const n = c[key] + (value==='more'?step:-step);
    if (n>=min && n<=max) c[key]=n;
  }
  return c;
}

// Keep proposed changes separate from the applied draft. Selection can make
// two individually valid changes conflict; validate the entire set each time.
export function proposal(rules,cards,msg) {
  const {patch={},edits=[],issues=[]} = msg;
  if (!Array.isArray(edits) || !Array.isArray(issues) || !patch || typeof patch!=='object' ||
      Array.isArray(patch) || issues.some(i=>typeof i!=='string')) return null;
  const next = checkRules({...rules,...patch});
  if (!next) return null;
  const warnings = [...issues], changes = [];
  for (const edit of edits) {
    const removal = edit?.op==='remove';
    const before = cards.find(c=>c.id===(removal?edit.id:edit?.card?.id));
    const invalid = !['add','replace','remove'].includes(edit?.op) ||
      Object.keys(edit).length!==2 || (edit.op==='add' ? !!before : !before);
    const problem = invalid?'无法对应原规则，请重新描述。':removal?'':cardError(edit.card);
    if (problem) warnings.push(problem);
    else changes.push({edit,before,selected:!removal});
  }
  for (const [key,value] of Object.entries(changedRules(rules,next)))
    changes.push({key,value,selected:true});
  return {rules:next,issues:warnings,changes};
}

export function selectedProposal(rules,cards,suggestion) {
  const selected = suggestion.changes.filter(item=>item.selected);
  const next = {...rules}, edits = [];
  for (const change of selected) {
    if (change.key) next[change.key]=change.value;
    else edits.push(change.edit);
  }
  const size = selected.length;
  const remove = edits.filter(e=>e.op==='remove');
  const excess = cards.length + edits.filter(e=>e.op==='add').length - remove.length - MAX_CARDS;
  if (excess>0) return {size,error:'最多 '+MAX_CARDS+' 条规则。请取消 '+excess+' 条新增建议，或先删除旧规则。'};
  const result = edits.length ? applyEdits(cards,edits) : {cards};
  return {size,rules:next,remove,...result};
}
