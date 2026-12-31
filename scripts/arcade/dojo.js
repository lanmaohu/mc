// Single-player drills use a fresh campaign arena. Only the selected move
// runs. Its hitboxes, damage and challenge ledger remain the campaign's.
const moves=['','rock','charge','current','clone','fire','web'];
const last=['rock','charge','fire'];
const lessons={
  rock:['躲落石','等落石锁定，再走出光圈','已避开三处落石','落石砸中了你'],
  charge:['引冲锋','背靠石柱，锁定后横移','首领撞柱，你也躲开了冲锋','首领没有撞上石柱'],
  current:['找气泡','氧气下降后进入蓝色气泡','已进入气泡，氧气补满','没有及时补满氧气'],
  clone:['辨真身','只打脚下有影子的真身','认对了，击中的是真身','还没打中真身'],
  fire:['上石台','站上青色石台，等火浪过去','已站稳石台，避开火浪','火浪经过时没有站在石台上'],
  web:['躲网或破网','躲开光圈，或在 3 秒内两击破网','已躲开蛛网','未在 3 秒内打破蛛网']
};

export function dojoMoves(stage){
  if(!Number.isInteger(stage)||stage<1||stage>7)return [];
  return stage===7?[...last]:[moves[stage]];
}
export const validDojo=(stage,move)=>dojoMoves(stage).includes(move);
export const dojoName=move=>lessons[move]?.[0]||'破招';
export const dojoHint=move=>lessons[move]?.[1]||'';

export function beginDojo(m){
  const s=m.journey,p=m.players[0];
  // No prepare or lobby countdown. Closing and re-opening a result does
  // not reset the clock, only a new attempt does.
  m.countdown=0;
  m.stage='play';
  s.dojo=m.dojo;
  s.phase='fight';
  s.startedAt=s.now;
  s.until=s.now+30000;
  s.boss.move=m.dojo;
  if(s.stage===7)s.boss.phase=last.indexOf(m.dojo)+1;
  s.boss.castAt=s.now+2200;
  p.mistakeUntil=0;
  p.crouch=false;
}

const failed=reason=>({phase:'failed',reason});
export function dojoOutcome(s,p){
  const c=p.challenge,move=s.dojo;
  if(c.failure)return failed(c.failure);
  if(p.hp<=0)return failed('已倒地，重新练习不消耗复活次数');
  if(c.count){
    const reason=c.events.at(-1)?.kind==='free'?'及时两击破网':lessons[move][2];
    return {phase:'cleared',reason};
  }
  if(s.now>=s.until)return failed('30 秒已到，'+lessons[move][3]);
  // For the river and cave, reaching the bubble or landing a hit is the
  // objective. A boss wind-up can end before the player has done either.
  if(move==='current'||move==='clone'||!s.casts||s.warnings.length)return;
  if(move==='web'&&s.webs[0]&&s.now-s.webs[0].createdAt<=3000)return;
  return failed(lessons[move][3]);
}
