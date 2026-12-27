import { feedback, received } from './feedback.js';

const ok=message=>({ok:true,message});
const fail=message=>({ok:false,message});
const present=p=>!p.left&&!p.returned&&p.online!==false;
const members=m=>m.players.filter(p=>present(p)&&p.earnedStage===m.journey.stage);

// The session generates the seed once. Each chapter has a stable draw,
// independent of player count, retry count, network messages and boss casts.
function draw(seed,index){
  let x=(seed+Math.imul(index,0x9e3779b9))>>>0;
  x=Math.imul(x^(x>>>16),0x85ebca6b);
  x=Math.imul(x^(x>>>13),0xc2b2ae35);
  return (x^(x>>>16))>>>0;
}

export function startEvents(m){
  const s=m.journey;
  if(m.endless||s.phase!=='cleared'||s.eventsStarted)return;
  s.eventsStarted=true;
  const party=members(m);
  if(!party.length)return;
  if([4,5].includes(s.stage)&&party.some(p=>p.starResult?.challenge))s.mirror={state:'available'};
  if(s.stage>6||m.wandered)return;
  m.wanderDraws??=[];
  if(m.wanderDraws.includes(s.stage))return;
  m.wanderDraws.push(s.stage);
  if(draw(s.seed,s.stage)>=0x40000000)return;
  m.wandered=true;
  s.wander={until:s.now+10000};
}

function finishChoices(m){
  const s=m.journey;
  if(!s.wander?.until)return;
  const party=m.players.filter(p=>!p.left&&!p.returned&&p.earnedStage===s.stage);
  if(s.now<s.wander.until&&party.some(p=>!p.blessing))return;
  for(const p of party){p.blessing||='skip';p.blessingStage=s.stage+1;}
  s.wander.until=0;
}

// Session result screens normally freeze gameplay. Only these two small
// timers progress there. No boss, cooldown or simulation steps are replayed.
export function tickEvents(m,elapsed){
  const s=m.journey;
  if(m.endless||s?.phase!=='cleared'||(!s.wander?.until&&s.mirror?.state!=='voting'))return false;
  m.time=s.now+=Math.max(0,elapsed);
  const pending=!!s.wander?.until;
  finishChoices(m);
  const side=s.mirror;
  if(side?.state==='voting'&&(s.now>=side.until||side.ids.some(id=>m.players.find(p=>p.id===id)?.left))){
    side.state='skipped';side.reason='未全员同意，已跳过';return true;
  }
  // A voter may reconnect after the last yes, before the deadline.
  if(side?.state==='voting'&&approved(m)){enterMirror(m);return true;}
  return pending&&!s.wander.until;
}

export function applyBlessing(m,p){
  if(m.endless||m.journey.stage!==p.blessingStage)return;
  if(!p.left){
    if(p.blessing==='shield')p.barriers.push({owner:null,hp:15,until:m.journey.now+20000});
    if(p.blessing==='energy')p.energy=20;
  }
  delete p.blessing;delete p.blessingStage;
}

const resetFields=['x','y','z','yaw','pitch','vy','kx','kz','hp','out','grounded','charge',
  'swungAt','attackAt','webUntil','reviveAt','revives','mistakeUntil','crouch','stats','lastHurtAt'];
function shuffle(s){
  const side=s.mirror;
  const prev=side.targets?.findIndex(e=>e.reflection)??-1;
  const random=draw(s.seed,100+s.attempt*67+(++side.serial));
  const real=prev<0?random%3:(prev+1+random%2)%3;
  // Keep all three silhouettes inside the initial portrait frustum.
  side.targets=[-3.25,0,3.25].map((x,i)=>({
    id:'mirror-'+side.serial+'-'+i,x,y:.5,z:i===1?-5:-4.5,hp:1,height:2.3,radius:.82,
    kind:'mirror',reflection:i===real
  }));
}

function enterMirror(m){
  const s=m.journey,side=s.mirror;
  // Only save fields touched by the trial. Never rewind receipts, reconnect
  // state, leadership, account data or the persistent main chapter attempt.
  m.mirrorReturn={until:s.until,gaps:s.gaps,seats:m.players.map(p=>
    Object.fromEntries(resetFields.map(k=>[k,p[k]??null])))};
  s.phase='mirror';s.until=s.now+90000;s.gaps=[];
  Object.assign(side,{state:'active',until:s.until,round:1,serial:0,ready:s.now});
  for(const [i,p] of m.players.entries()){
    if(!side.ids.includes(p.id)){p.out=true;continue;}
    const x=[-1,1,-3,3][i];
    Object.assign(p,{x,y:.5,z:10,yaw:Math.atan2(x,15),pitch:-.06,hp:p.maxHp||100,
      out:false,grounded:true,charge:null,vy:0,kx:0,kz:0,swungAt:0,attackAt:0,webUntil:0,
      reviveAt:0,revives:0,mistakeUntil:0,crouch:false,stats:{},feedback:[]});
  }
  shuffle(s);
  return ok('镜月洞 · 击破有倒影的真身');
}

function exitMirror(m,state,reason){
  const s=m.journey,side=s.mirror,ret=m.mirrorReturn;
  s.phase='cleared';s.until=ret.until;s.gaps=ret.gaps;
  side.state=state;side.reason=reason;
  delete side.targets;
  side.ids=side.ids.filter(id=>members(m).some(p=>p.id===id));
  for(const [i,p] of m.players.entries()){
    if(p.left)continue;
    p.feedback=[];
    for(const [k,v] of Object.entries(ret.seats[i])){
      if(v===null)delete p[k];else p[k]=v;
    }
  }
  delete m.mirrorReturn;
  return ok(reason);
}

export function mirrorTick(m){
  const s=m.journey;
  if(s.now>=s.until)return exitMirror(m,'lost','镜阵超时');
  const party=members(m).filter(p=>s.mirror.ids.includes(p.id));
  if(!party.some(p=>p.hp>0))return exitMirror(m,'lost','队伍无人可战');
}

export function mirrorHit(m,p,e,now){
  const s=m.journey,side=s.mirror;
  if(!side.ids.includes(p.id)||p.out||now<side.ready)return fail('镜阵正在变换');
  if(!e.reflection){
    const loss=Math.min(p.hp,10);
    received(p,loss,now,e);p.hp-=loss;p.out=p.hp===0;
    p.mistakeUntil=now+1600;
  }else{
    feedback(p,'hit',1,now);
    if(side.round===3)return exitMirror(m,'won','镜月洞通关');
    side.round++;
  }
  // Let every client receive the new layout before another hit can count.
  side.ready=now+850;
  shuffle(s);
  return ok(e.reflection?'破阵成功':'误击幻象，扣 10 点生命');
}

function approved(m){
  const side=m.journey.mirror;
  const party=members(m);
  return side.ids.every(id=>side.votes.includes(id)&&party.some(q=>q.id===id));
}

export function eventAction(m,p,type,target){
  const s=m.journey,side=s.mirror;
  if(m.endless)return fail('当前不可操作');
  if(type==='leaveMirror'&&s.phase==='mirror'&&p.id===m.leader)return exitMirror(m,'lost','队长结束挑战');
  if(s.phase!=='cleared'||!members(m).includes(p))return fail('本轮未获得进度');
  if(type==='blessing'){
    if(!s.wander?.until||s.now>=s.wander.until||p.blessing||!['shield','energy','skip'].includes(target))
      return fail('当前不能选择');
    p.blessing=target;p.blessingStage=s.stage+1;
    finishChoices(m);
    return ok(target==='skip'?'已跳过':'下关开战时生效');
  }
  if(s.wander?.until||!side||!['yes','no'].includes(target))return fail('暂时无法进入镜月洞');
  if(type==='mirror'&&side.state==='available'&&m.leader===p.id){
    side.ids=members(m).map(q=>q.id);
    side.votes=[];side.state='voting';side.until=s.now+15000;
  }else if(type!=='vote'||side.state!=='voting'||!side.ids.includes(p.id)||s.now>=side.until)
    return fail('投票未开放');
  if(side.votes.includes(p.id))return fail('已经同意');
  if(target==='no'){
    side.state='skipped';side.reason='已跳过镜月洞';
    return ok(side.reason);
  }
  side.votes.push(p.id);
  if(approved(m))return enterMirror(m);
  return ok('已同意，等待队友');
}
