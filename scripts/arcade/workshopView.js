import { DEFAULT_RULES, FIELDS, changedRules, chestTimes } from '../sky/workshopRules.js';

const art = new URL('./art/sky.svg', import.meta.url).href;
const keys = Object.keys(DEFAULT_RULES);
const escape = s => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh', {granularity:'grapheme'}) : null;
export const count = s => Array.from(graphemes ? graphemes.segment(s) : s).length;
const button = (key, text, style='', disabled=false, label='') =>
  `<button type="button" data-k="ws/${escape(key)}" class="${style}"${disabled?' disabled':''}${label?' aria-label="'+escape(label)+'"':''}>${escape(text)}</button>`;
const row = contents => '<div class="ws-row">'+contents+'</div>';
const tile = contents => '<div class="ws-tile">'+contents+'</div>';
const actions = (...buttons) => '<div class="ws-actions">'+buttons.join('')+'</div>';
const hint = text => '<small>'+escape(text)+'</small>';
const tag = (text,style='') => '<span class="ws-tag '+style+'">'+escape(text)+'</span>';
const clock = sec => [Math.floor(sec / 60),sec%60].map(n => String(n).padStart(2,'0')).join(':');
const number = (key, n) => key.endsWith('Ms') ? n/1000 : n;
const unit = key => key==='towerDamage'?'点':key==='bedMinute'?'分钟':'秒';
const value = (key, n) => number(key,n)+' '+unit(key);
const chestLine = rules => '宝箱 '+chestTimes(rules).map(clock).join(' / ');
const identity = w => escape(w.name)+(w.version?' · v'+w.version:' · 试玩');
const workLine = r => '第 '+r.bedMinute+' 分钟消床 · '+chestLine(r)+' · 箭塔伤害 '+r.towerDamage;

function changes(from, to) {
  const changed = changedRules(from, to);
  return keys.filter(key => Object.hasOwn(changed,key)).map(key => {
    const base = from[key]===DEFAULT_RULES[key]?'':hint('标准 '+value(key,DEFAULT_RULES[key]));
    return `<div class="ws-rule"><span>${escape(FIELDS[key].label)}${base}</span>
      <span class="ws-values"><s>${value(key,from[key])}</s> → <b>${value(key,to[key])}</b></span></div>`;
  }).join('');
}

export function workshopSummary(w) {
  const from = DEFAULT_RULES;
  const who = w.author ? '作者 '+w.author+' · ' : '';
  return `<section class="ws-summary">${row('<b>'+identity(w)+'</b>'+tag('自定义 · 不计榜','ws-sun'))}
    ${hint(who+'神通 · 云海天宫 · 本局规则已锁定')}
    ${changes(from,w.rules) || hint('六项规则均与标准神通一致')}
    ${hint(chestLine(w.rules)+'，共三轮 · 最迟 15:00 决胜')}</section>`;
}

function timeline(r) {
  const at = r.bedMinute*60;
  const times = [...chestTimes(r), at-30, at, 900];
  const titles = ['首轮宝箱','第二轮','第三轮','消床预警','床消失','最晚决胜'];
  const steps = times.map((t,i)=>({t,i})).sort((a,b)=>a.t-b.t).map(({t,i}) =>
    `<span class="${i<3?'':i===5?'ws-end':'ws-hot'}"><b>${clock(t)}</b>${titles[i]}</span>`);
  return tile('本局时间表　·　宝箱出现三轮，每轮 20 秒<div class="ws-time">'+steps.join('')+'</div>');
}

function rulesPreview(s) {
  const { rules, suggestion } = s;
  const from = suggestion ? rules : DEFAULT_RULES;
  const r = suggestion?.rules || rules;
  const n = Object.keys(changedRules(from,r)).length;
  const title = suggestion ? (s.dirty||s.work?'本次建议':'标准神通 · 建议改动')+' '+n+' 项' :
    s.work ? identity(s.work) : s.dirty?'当前草稿':'标准神通模板';
  const badge = suggestion ? tag((6-n)+' 项不变','ws-mint') : tag(s.dirty?'未保存':s.work?'已保存':'云海天宫');
  let content = changes(from,r);
  if (!suggestion && !n) {
    content = '<div class="ws-defaults">'+keys.map(k=>'<div>'+escape(FIELDS[k].label)+'<b>'+value(k,r[k])+'</b></div>').join('')+'</div>';
  }
  const issues = (suggestion?.issues || []).map(t=>'<div class="ws-issue">'+escape(t)+'</div>').join('');
  const status = suggestion
    ? row(hint(n?'应用后可先试玩':'草稿未改动')+actions(button('reject','放弃建议'),
      n ? button('apply','应用 '+n+' 项','gold') : ''))
    : row(actions(button('undo','撤销上一步','',!s.undo))+
      actions(button('try','1V1 人机试玩'), s.work&&!s.dirty
        ? button('invite','邀请好友','gold') : button('save',s.work?'保存新版本':'命名保存', s.dirty?'gold':'')));
  return `<div class="ws-stack">${tile(row('<b>'+title+'</b>'+badge)+content+issues)}
    ${timeline(r)}${status}</div>`;
}

function editor(s) {
  const waiting = s.pending?.action==='suggest';
  const preview = !!s.suggestion;
  const quota = s.enabled===false?'AI 暂不可用':s.remaining==null?(s.error?'暂时无法生成':'正在读取额度'):'今日剩余 '+s.remaining+' / 10 次';
  const disabled = !!s.pending || !s.enabled || !s.remaining;
  const message = waiting ? '正在生成建议，最多等待 8 秒…' : s.enabled===false || s.remaining===0
    ? '可免费手调、试玩，已保存的玩法仍可开局。' : '只发送描述和六项参数，请勿填写个人信息。';
  const entry = `<div class="ws-stack ws-entry">
    <img class="ws-art${s.work||s.dirty?' ws-compact':''}" src="${art}" alt="云海天宫 · 两座飞岛与云桥">
    <div class="ws-prompt">
      ${row('<label for="ws-text">这局想怎么玩？</label>'+tag(count(s.text)+' / 200 字','ws-count'))}
      <textarea id="ws-text" data-ws="text" maxlength="4096" rows="3" placeholder="描述消床时间、拆床用时、宝箱节奏或箭塔伤害…"${preview?' readonly':''}>${escape(s.text)}</textarea>
      ${!s.text&&!preview&&!s.dirty&&!s.work?button('sample','试试「五分钟攻防」','ws-link'):''}
      ${row(tag(quota,'ws-sun')+actions(button('manual','手动调整'),button('generate',waiting?'生成中…':preview?'重新生成':'生成建议',preview?'':'gold',disabled)))}
    </div>
    ${row(hint(message)+tag('大厅内仍会受伤'))}
  </div>`;
  return `<div class="ws-grid${preview?' ws-preview':''}">${entry}${rulesPreview(s)}</div>`;
}

function manual(s) {
  return tile(keys.map(key => {
    const {label, min, max, step} = FIELDS[key], n = s.rules[key];
    const bounds = number(key,min)+'–'+value(key,max)+' · 每次 '+number(key,step);
    return `<div class="ws-rule ws-step"><div>${escape(label)}${hint(bounds)}</div>
      ${actions(button('less/'+key,'−','',n<=min,'减少'+label),
        '<b class="'+(n===DEFAULT_RULES[key]?'':'ws-changed')+'">'+value(key,n)+'</b>',
        button('more/'+key,'+','',n>=max,'增加'+label))}</div>`;
  }).join('')) + row(hint('手动调整不消耗 AI 次数')+actions(button('undo','撤销上一步','',!s.undo),button('reset','恢复标准值')));
}

function library(s) {
  if (!s.works.length) return tile('<b>还没有保存过的玩法</b>'+hint('从示例开始，或直接手调六项规则。')+button('done','回到编辑器'));
  return s.works.map((w,i) => tile(row('<b>'+identity(w)+'</b>'+tag('账号私有'))+
    hint(workLine(w.rules))+actions(button('pick/'+i,'邀请好友','gold'),button('edit/'+i,'继续编辑'),
      button('history/'+i,'版本记录'),button('rename/'+i,'改名'),button('delete/'+i,'删除','danger')))).join('');
}

function versions(s) {
  return hint('保留最近 10 版。恢复后另存为新版本。')+
    s.target.versions.map((v,i)=>tile(row('<b>'+identity(v)+'</b>'+(v.version===s.target.version
      ?tag('使用中','ws-mint'):button('restore/'+i,'恢复此版')))+
      (changes(DEFAULT_RULES,v.rules)||hint('与标准神通一致')))).join('');
}

function naming(s) {
  const next = (s.copy?0:s.work?.version||0)+1;
  return tile(row('<b>保存到我的玩法</b>'+tag('将生成 v'+next))+
    `<div class="ws-prompt">${row('<label for="ws-name">作品名称</label>'+tag(count(s.name)+' / 16 字','ws-count'))}
      <input id="ws-name" data-ws="name" maxlength="256" value="${escape(s.name)}" placeholder="给玩法取个名字" autocomplete="off"${s.pending?' disabled':''}>
    </div>`+hint('账号内不可重名。保存后可以邀请同房好友。')+hint(workLine(s.rules)))+
    (s.work&&!s.copy ? actions(button('copy','另存新作品'),button('reload','重新加载')) : '');
}

function invite(s) {
  const size = s.size, max = 2*size-1, players = s.players();
  const selected = s.availableSelection();
  return workshopSummary(s.work)+tile(row('<b>选择同房好友 · '+selected.length+' / '+max+'</b>'+
    actions(...[1,2].map(n=>button('size/'+n,n+'V'+n,n===size?'chosen':''))))+
    actions(...players.map(p=>button('friend/'+p.id,p.name,selected.includes(p.id)?'chosen':'',selected.length===max&&!selected.includes(p.id))))+
    hint(players.length?'发出邀请后，好友有 15 秒接受，随后有 30 秒准备。':'暂无空闲好友。可以先和电脑试一局。'));
}

export function workshopSheet(s) {
  let body, foot='';
  const locked = !!s.pending && !['list','suggest'].includes(s.pending.action);
  let menu = button('back','‹ 返回','',locked);
  if (s.confirm) {
    body = tile('<b>'+escape(s.confirm.title)+'</b>'+hint(s.confirm.message));
    foot = button('back','取消','',locked)+button('confirm',locked?'处理中…':'确认',s.confirm.danger?'danger':'gold',locked);
    menu = '';
  } else switch (s.page) {
    case 'manual':
      body = manual(s);
      foot = button('try','人机试玩')+button('done','完成调整','gold');
      break;
    case 'library':
      body = library(s);
      foot = button('refresh','刷新列表','',!!s.pending)+button('new','新建玩法','gold');
      break;
    case 'history':
      body = versions(s);
      break;
    case 'name':
      body = naming(s);
      foot = button('try','人机试玩','',locked)+button('submit',locked?'保存中…':'保存作品','gold',locked);
      break;
    case 'invite': {
      body = invite(s);
      const missing = s.size*2-1-s.availableSelection().length;
      foot = button('try','人机试玩')+button('send',missing?'还缺 '+missing+' 人':'发出邀请','gold',!!missing);
      break;
    }
    default:
      body = editor(s);
      menu = button('back','‹ 大厅')+button('library','我的玩法 '+s.works.length+'/20');
  }
  const title = {library:'我的玩法',manual:'调整规则',history:'版本记录',name:'保存作品',invite:'邀请好友'}[s.page] || 'AI 创造工坊';
  const note = s.error ? '<div class="ws-issue" role="alert">'+escape(s.error)+
    (s.retry?button('retry','重试'):'')+'</div>' : '';
  const badge = s.page==='editor'?'<div class="ws-meta">天空守床大战 · 神通 · 云海天宫 · 双方同规则</div>':'';
  return {title, menu, body:'<div class="ws-body">'+note+badge+body+'</div>', foot};
}
