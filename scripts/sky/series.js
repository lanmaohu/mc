// Squad identity survives colour changes. Store ordered seats for tie breaks,
// but calculate the score and all totals from the immutable round receipts.
const other=side=>side==='red'?'blue':'red';
const sideFor=(round,colour)=>round===2?other(colour):colour;
const score=(r,side)=>r.rounds.filter(item=>item.side===side).length;

export function startSeries(m){
  if(m.bestOf!==3)return;
  if(m.mode!=='bed'||m.practice||m.players.some(p=>p.bot))throw new RangeError('三局两胜只开放给好友对战');
  m.series={id:m.id,round:1,mapId:m.mapId,roster:m.players.map(({id,team})=>({id,side:team})),
    rounds:[],ready:[],wait:0};
}

const compare=(a,b)=>b.beds-a.beds||b.kills-a.kills||b.damage-a.damage;
function leaders(r){
  const totals=r.roster.map(({id})=>{
    const t={id,beds:0,kills:0,damage:0};
    for(const round of r.rounds){
      const p=round.stats.find(q=>q.id===id);
      t.beds+=p.beds;t.kills+=p.kills;t.damage+=p.damage;
    }
    return t;
  }).sort(compare);
  return totals.filter(t=>compare(t,totals[0])===0);
}

export function finishRound(m,verdict){
  const r=m.series;
  if(m.stage!=='play'||r.rounds.length!==r.round-1)throw new Error('本局已结算');
  if(verdict.abort||verdict.aborted)return {...verdict,abort:true};
  const side=verdict.winner?sideFor(r.round,verdict.winner):null;
  r.rounds.push({game:m.id,side,time:m.time,reason:verdict.reason,
    stats:m.players.map(p=>({id:p.id,beds:p.beds,kills:p.kills,damage:p.stats?.damage||0}))});
  const red=score(r,'red'),blue=score(r,'blue');
  if(r.round===3||Math.max(red,blue)===2){
    r.mvp=leaders(r);
    return {winner:red===blue?null:sideFor(r.round,red>blue?'red':'blue'),
      draw:red===blue,reason:red===blue?'三局战平':r.round===2?'连胜两局':'三局结束'};
  }
  m.stage='interval';m.result=null;
  r.ready=[];r.wait=10000;
  for(const p of m.players)p.dig=p.channel=p.mining=p.charge=null;
  return null;
}

export function resignSeries(p,timeout=false){
  return {winner:other(p.team),forfeit:true,reason:timeout?'队员断线超时，判负':'队员离场，判负'};
}

export function readySeries(m,id){
  const r=m.series;
  if(!r||m.stage!=='interval'||m.paused||r.ready.includes(id)||!r.roster.some(p=>p.id===id))return false;
  r.ready.push(id);
  return true;
}

// Rebuild the whole arena from the locked roster. Never spread player objects
// into the new round — temporary buffs and private boxes must not follow them.
export function nextSeries(m,id,seed,create){
  const r=m.series;
  if(m.stage!=='interval'||m.paused||r.rounds.length!==r.round||r.round>=3||
    (r.wait>0&&r.ready.length!==r.roster.length))return;
  const round=r.round+1;
  const roster=r.roster.map(({id,side})=>{
    const seat=m.players.find(p=>p.id===id);
    if(!seat||!seat.online||seat.left||seat.returned)throw new Error('系列赛席位不完整');
    const {name,role,duty}=seat;
    return {id,name,role,duty,team:sideFor(round,side)};
  });
  const next=create({id,mode:'bed',size:m.size,variant:m.variant,mapChoice:m.mapChoice,
    mapId:r.mapId,mapVersion:m.mapVersion,bestOf:3,seed},roster);
  next.series={...r,round,ready:[],wait:0};
  return next;
}

export function seriesView(m,me){
  const r=m.series;
  const side=sideFor(r.round,me.team);
  const name=id=>m.players.find(p=>p.id===id)?.name;
  return {round:r.round,mine:score(r,side),theirs:score(r,other(side)),
    wait:r.wait,ready:r.ready.length,voted:r.ready.includes(me.id),
    rounds:r.rounds.map(({side:winner,time,stats},i)=>({
      team:sideFor(i+1,side),win:winner===null?null:winner===side,time,
      ...Object.fromEntries(Object.entries(stats.find(t=>t.id===me.id)).filter(([key])=>key!=='id'))
    })),
    mvp:r.mvp?.map(({id,beds,kills,damage})=>({name:name(id),beds,kills,damage}))};
}

// Friendly reports are held separately from ranked history, quotas and season totals.
export function friendlyReport(m,p){
  const {rounds,mine,theirs,mvp}=seriesView(m,p);
  const label=m.result.abort?'中止':m.result.draw?'平局':m.result.winner===p.team?'获胜':'战败';
  return {label,mapId:m.mapId,size:m.size,rounds,mine,theirs,mvp,forfeit:!!m.result.forfeit};
}
