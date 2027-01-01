// The wire format is flat and closed. An omitted condition must never become "any".
export const MAX_CARDS = 5;
export const TARGETS = Object.freeze({
  timer: ['all','random'], kill: ['self','team'], break: ['self','team','lost'], respawn: ['self','team'],
});
export const CONDITIONS = Object.freeze(['any','bed','bedless','hp25','hp50','hp75']);
export const EFFECTS = Object.freeze({
  giant: {label:'巨人', seconds:[5,15,1]},
  veil: {label:'隐身', seconds:[3,10,1]},
  speed: {label:'加速', seconds:[5,20,1], amount:[10,30,5]},
  double: {label:'二段跳', seconds:[5,20,1]},
  heal: {label:'回血', amount:[5,30,5]},
  lightning: {label:'落雷', amount:[10,30,5]},
});
export const EVENT_LABELS = {timer:'定时', kill:'击杀对手', break:'床被拆掉', respawn:'复活'};
export const TARGET_LABELS = {all:'全体玩家', random:'随机一人', self:'自己', team:'己方全队', lost:'失床方全队'};
export const CONDITION_LABELS = {any:'不限', bed:'仍有床', bedless:'已无床', hp25:'生命不高于 25%', hp50:'生命不高于 50%', hp75:'生命不高于 75%'};

export function newCardId() {
  // Opaque editing handles, never used to authorize a request.
  return globalThis.crypto?.randomUUID?.() ?? 'r'+Date.now().toString(36)+Math.random().toString(36).slice(2);
}
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(id);
const plain = o => o && typeof o === 'object' && [Object.prototype,null].includes(Object.getPrototypeOf(o)) &&
  Reflect.ownKeys(o).every(k => typeof k === 'string' && Object.hasOwn(Object.getOwnPropertyDescriptor(o,k),'value'));
const inside = (v,[min,max,step]) => Number.isSafeInteger(v) && v >= min && v <= max && (v-min)%step === 0;
function fields(c) {
  const keys=['id','event','target','condition','effect'];
  if(c.event==='timer') keys.push('every');
  if(EFFECTS[c.effect].seconds) keys.push('seconds');
  if(EFFECTS[c.effect].amount) keys.push('amount');
  return keys;
}

export function cardError(c) {
  if(!plain(c) || !validId(c.id)) return '这条规则的编号无效。';
  if(typeof c.event !== 'string' || !Object.hasOwn(TARGETS,c.event) || !TARGETS[c.event].includes(c.target))
    return '触发事件与目标不匹配。';
  if(!CONDITIONS.includes(c.condition)) return '请明确生效条件。';
  if(typeof c.effect !== 'string' || !Object.hasOwn(EFFECTS,c.effect)) return '暂不支持这个效果。';
  const spec=EFFECTS[c.effect];
  if(c.event==='timer' && !inside(c.every,[15,120,5])) return '间隔需为 15–120 秒，每 5 秒一档。';
  if(c.effect==='lightning' && !(c.event==='timer' && c.target==='random'))
    return '落雷只能定时随机选择一人。';
  if(spec.seconds && !inside(c.seconds,spec.seconds))
    return spec.label+'时长需为 '+spec.seconds[0]+'–'+spec.seconds[1]+' 秒。';
  if(spec.amount && !inside(c.amount,spec.amount))
    return spec.label+'数值需为 '+spec.amount[0]+'–'+spec.amount[1]+(c.effect==='speed'?'%':' 点')+'，每 5 一档。';
  if(c.event==='timer' && spec.seconds && c.seconds>=c.every) return '持续时间必须短于触发间隔。';
  const keys=fields(c);
  return Reflect.ownKeys(c).length===keys.length && keys.every(k=>Object.hasOwn(c,k)) ? '' : '这条规则有多余或缺少的选项。';
}

export function cardsError(cards) {
  if(!Array.isArray(cards)) return '需要规则列表。';
  if(cards.length>MAX_CARDS) return '最多 5 条规则，请减少 '+(cards.length-MAX_CARDS)+' 条。';
  const ids=new Set(), seen=new Set();
  let lightning=false;
  for(const c of cards) {
    const issue=cardError(c);
    if(issue) return issue;
    if(ids.has(c.id)) return '规则编号重复。';
    ids.add(c.id);
    if(c.effect==='lightning') {
      if(lightning) return '每局最多一条落雷规则。';
      lightning=true;
    }
    const key=[c.event,c.every,c.target,c.condition,c.effect].join('/');
    if(seen.has(key)) return '已有相同规则，请修改原来的规则。';
    seen.add(key);
  }
  return '';
}
export function checkCards(cards) {
  return cardsError(cards) ? null : cards.map(c=>Object.fromEntries(fields(c).map(k=>[k,c[k]])));
}

// Validate the final set, not the transient intermediate list (delete + add at the limit).
export function applyEdits(cards,edits) {
  const clean=checkCards(cards);
  if(!clean || !Array.isArray(edits) || edits.length>2*MAX_CARDS) return {error:'请重新检查规则和建议。'};
  const byId=new Map(clean.map(c=>[c.id,c])), touched=new Set();
  for(const edit of edits) {
    if(!plain(edit) || Reflect.ownKeys(edit).length!==2 || !['add','remove','replace'].includes(edit.op))
      return {error:'未知的编辑操作。'};
    const remove=edit.op==='remove';
    if(!remove) {
      const issue=cardError(edit.card);
      if(issue) return {error:issue};
    }
    const id=remove ? edit.id : edit.card.id;
    if(!validId(id) || touched.has(id) || byId.has(id)===(edit.op==='add'))
      return {error:'建议与当前草稿冲突，请重新生成。'};
    touched.add(id);
    if(remove) byId.delete(id);
    else byId.set(id,edit.card);
  }
  const next=[...byId.values()], error=cardsError(next);
  return error ? {error} : {cards:checkCards(next)};
}

export function cardTimes(c) {
  return c.event==='timer' ? [c.every,2*c.every,3*c.every] : [];
}
export function cardLines(c) {
  const when=c.event==='timer' ? '每 '+c.every+' 秒' : EVENT_LABELS[c.event]+'后';
  const who={
    kill:{self:'击杀者',team:'击杀方全队'},break:{self:'拆床者',team:'拆床方全队'},
    respawn:{self:'复活者',team:'复活方全队'},
  }[c.event]?.[c.target] ?? TARGET_LABELS[c.target];
  const condition=c.condition==='any' ? '' : '（'+CONDITION_LABELS[c.condition]+'）';
  const subject=when+'，'+who+condition;
  const time='持续 '+c.seconds+' 秒';
  switch(c.effect) {
    case 'giant':return [subject+'变成巨人','生命翻倍，'+time];
    case 'veil':return [subject+'隐身','最长 '+c.seconds+' 秒，攻击或受击会现身'];
    case 'speed':return [subject+'加速','移速 +'+c.amount+'%，'+time];
    case 'double':return [subject+'获得二段跳',time];
    case 'heal':return [subject+'回血','恢复 '+c.amount+' 点，不超过生命上限'];
    case 'lightning':return [subject+'脚下预警','2 秒后落雷，基础伤害 '+c.amount+' 点，可躲避'];
  }
}
export const cardText=c=>cardLines(c).join('，');
