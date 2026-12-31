// One challenge ledger per seat and attempt. Only the authority records
// events. A reconnect resumes the ledger, a replay always creates a new one.
const goals=['','避开落石且整场未中','引首领撞柱 2 次','补满氧气且未受缺氧伤','命中真身且未误击分身',
  '站台避浪且未受熔岩伤','躲开点名或 3 秒内破网','避落石、引撞柱、站台避浪'];
const hints=['','等落石锁定后走出光圈','让柱子挡在冲锋路线上，锁定后横移','氧气下降后进入气泡',
  '只打脚下有影子的真身','站上石台等火浪过去','横移躲网，或两击破网救人','每段先破招，再攻击首领'];
const needed=n=>n===2?2:n===7?3:1;
const score=(n,c)=>!!c&&!c.failure&&c.count===needed(n);
export const challengeGoal=n=>goals[n];

export function beginChallenge(s,p){
  p.starResult=null;
  p.challenge={stage:s.stage,hard:s.hard,attempt:s.attempt,count:0,failure:'',events:[]};
  return p.challenge;
}

function ledger(s,p){
  const c=p.challenge;
  return c&&c.stage===s.stage&&c.attempt===s.attempt&&c.hard===s.hard?c:beginChallenge(s,p);
}

const inParty=p=>p.hp>0&&!p.left&&!p.returned&&p.online!==false&&!p.out&&p.remaining!==0&&p.eligible!==false;

export function lockCast(s,w,party){
  s.attackNo=(s.attackNo||0)+1;
  w.cast=s.attackNo;
  w.participants=party.filter(inParty).map(p=>p.id);
}

function log(s,p,kind,ok,cast=s.attackNo||0,actors=[p.id]){
  const c=ledger(s,p);
  c.events.push({kind,ok,cast,at:s.now,actors});
  // Only the most recent feedback needs to travel in the owner's snapshot.
  if(c.events.length>5)c.events.shift();
  return c;
}

function fail(s,p,kind,why){
  const c=ledger(s,p);
  if(!c.failure)log(s,p,kind,false).failure=why;
}

function earn(s,p,kind,w,actors){
  const c=ledger(s,p);
  if(c.failure||score(s.stage,c))return;
  if(w&&w.cast===c.lastCast&&kind===c.lastKind)return;
  log(s,p,kind,true,w?.cast,actors);
  c.count++;
  c.lastCast=w?.cast;
  c.lastKind=kind;
}

// A pillar collision is a shared event. All other tests are personal.
// Being offline when the cast locks or resolves cannot grant free progress.
export function resolveChallenge(s,w,party,struck){
  const participants=party.filter(p=>inParty(p)&&w.participants?.includes(p.id));
  const ids=participants.map(p=>p.id);
  for(const p of party){
    const hit=struck.has(p.id);
    if(w.kind==='rock'&&s.stage===1&&hit)fail(s,p,'rock','被落石击中');
    if(!ids.includes(p.id))continue;
    const c=ledger(s,p);
    // A final-chapter drill enters one phase directly. Other seals must
    // stay empty, and a regular run still needs all three in order.
    const seventh=phase=>s.stage===7&&s.boss.phase===phase&&(s.dojo===w.kind||c.count===phase-1);
    if(w.kind==='rock'&&!hit&&(s.stage===1||seventh(1))){
      earn(s,p,'rock',w);
    }
    if(s.dojo==='charge'&&hit)fail(s,p,'charge','冲锋撞到了你，锁定后要横移');
    if(w.kind==='charge'&&w.collision&&(s.stage===2||seventh(2))){
      earn(s,p,'pillar',w,ids);
    }
    // A temporary refuge prevents unavoidable damage but is not a stone
    // platform. The star requires actually standing on one at impact.
    if(w.kind==='fire'&&!hit&&p.grounded!==false&&p.y>=.49&&p.y<=.6&&
      (s.stage===5||seventh(3))&&
      s.platforms.some(o=>Math.hypot(o.x-p.x,o.z-p.z)<=o.radius)){
      earn(s,p,'fire',w);
      c.platformUntil=s.now+2000;
    }
    if(w.kind==='web'&&s.stage===6&&!hit)earn(s,p,'dodge',w);
  }
}

export function supplyAir(s,p){
  if(inParty(p)&&p.oxygen<p.maxOxygen){
    const c=ledger(s,p);
    c.airUntil=s.now+1800;
    earn(s,p,'bubble');
  }
}

export function hazardLoss(s,p,kind){
  fail(s,p,kind,kind==='lava'?'受到熔岩伤害':'受到缺氧伤害');
}

export function splitHit(s,p,real){
  if(s.stage!==4||!s.clones.length||!inParty(p))return;
  if(!real)return fail(s,p,'decoy','误击分身');
  earn(s,p,'shadow');
  s.boss.revealUntil=s.now+2000;
}

export function brokenWeb(s,p,w,now){
  if(s.stage!==6||!inParty(p))return;
  if(now-w.createdAt<=3000){
    earn(s,p,'free',w,p.id===w.player?[p.id]:[p.id,w.player]);
  }else log(s,p,'late',false,w.cast);
}

function progressLabel(n,c){
  const k=c?.count||0;
  if(n===2)return '引首领撞柱 '+k+' / 2';
  if(n===7)return ['落石','撞柱','火浪'].map((name,i)=>(i<k?'◆':'◇')+name).join(' ');
  return goals[n];
}

export function starResult(s,p,clear,best=0){
  const c=ledger(s,p);
  const clean=clear&&p.hp>0&&!p.stats?.deaths;
  const challenge=clear&&score(s.stage,c);
  const stars=Number(clear)+Number(clean)+Number(challenge);
  let reason='';
  if(!clear)reason=s.phase==='failed'?s.reason:'本关未获得进度，重打补关';
  else{
    if(!clean)reason='本人曾倒地';
    if(!challenge){
      const why=c.failure||(!c.count?'尚未完成挑战':s.stage===2?'还差 1 次撞柱':'三段未全部破招');
      reason=[reason,why].filter(Boolean).join(' · ');
    }
  }
  return {stars,clear,clean,challenge,best:Math.max(stars,best),reason,progress:progressLabel(s.stage,c)};
}

const countdown=(until,now)=>Math.ceil((until-now)/1000)+' 秒';
export function challengeHint(s,p){
  const n=s.stage,c=p.challenge,b=s.boss;
  if(!c)return '';
  if(s.phase==='prepare')return '★ '+goals[n];
  if(s.phase!=='fight')return '';
  if(n===6){
    if(p.webImmuneUntil>s.now)return '脱困保护 '+countdown(p.webImmuneUntil,s.now);
    const web=s.webs.find(w=>w.player===p.id)||s.webs[0];
    if(web)return '破网 '+(2-web.hp)+'/2 · '+(web.createdAt+3000>s.now?'还剩 '+countdown(web.createdAt+3000,s.now):'继续救援');
  }
  if(b.stunUntil>s.now)return (b.move==='rock'?'落石已过 · 反击 ':'撞柱眩晕 ')+countdown(b.stunUntil,s.now);
  if(n===3&&c.airUntil>s.now)return '氧气已补满 · 水柱锁定后横移';
  if(n===4&&b.revealUntil>s.now)return '真身显形 '+countdown(b.revealUntil,s.now);
  if(c.platformUntil>s.now)return '✓ 石台安全 · 火浪已过';
  if(c.failure)return '挑战失误 · '+c.failure;
  if(n===7)return progressLabel(n,c)+(c.count<b.phase-1?' · 本次缺印':'');
  if(score(n,c))return '✓ 已达成 · '+goals[n];
  if(n===2)return progressLabel(n,c)+' · 锁定后横移';
  return hints[n];
}

export function retryHint(n){
  return hints[n];
}
