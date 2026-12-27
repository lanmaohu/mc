import { eye,clamp,lineOfSight } from './motion.js';
import { blocked } from './journey.js';

const wrap=y=>Math.atan2(Math.sin(y),Math.cos(y));
const directions=['↑ 前方','↖ 左前','← 左侧','↙ 左后','↓ 后方','↘ 右后','→ 右侧','↗ 右前'];

export function describeEvent(event,yaw){
  const n=Math.max(0,Math.round(event.value));
  switch(event.kind){
    case 'hit':return '命中 −'+n;
    case 'hurt':{
      const side=Number.isFinite(event.yaw)?directions[(Math.round(wrap(event.yaw-yaw)*4/Math.PI)+8)%8]:'受伤';
      return side+' −'+n;
    }
    case 'heal':return '回复 +'+n;
    case 'shield':return '护盾挡下 '+n;
    case 'bed':return '床已被摧毁';
  }
}

// A reconnect replays a snapshot, not a second batch of damage.
export class BattleFeedback{
  constructor(){this.latest=-1;this.labels=new Map();}
  update(m,yaw,now){
    if(this.game!==m.id){this.game=m.id;this.latest=-1;this.labels.clear();}
    for(const e of m.me.feedback||[]){
      if(!Number.isSafeInteger(e.id)||e.id<=this.latest)continue;
      this.latest=e.id;
      if(m.time-e.at>1250)continue;
      const text=describeEvent(e,yaw);
      if(text)this.labels.set(e.kind,{text,id:e.id,until:now+1250});
    }
  }
  draw(root,now,quiet){
    const active=[];
    for(const [kind,v] of this.labels){
      if(now>=v.until)this.labels.delete(kind);
      else active.push([kind,v]);
    }
    const stamp=active.map(([,v])=>v.id).join('/')+(quiet?'q':'');
    if(root.dataset.stamp===stamp)return;
    root.dataset.stamp=stamp;
    // Keep existing nodes so finishing an older message never replays a flash.
    for(const e of [...root.children])if(!active.some(([,v])=>String(v.id)===e.dataset.event))e.remove();
    root.classList.toggle('ca-quiet',quiet);
    for(const [kind,v] of active){
      if(root.querySelector('[data-event="'+v.id+'"]'))continue;
      const badge=document.createElement('b');
      badge.dataset.event=v.id;
      badge.className='ca-'+kind;
      badge.textContent=v.text;
      root.append(badge);
    }
  }
}

// Only nudge a touch attack already aimed close to a visible target. Disable
// attraction during clone phases, where identifying the boss is the puzzle.
export function touchAim(m,yaw,pitch){
  const j=m.journey,p=m.me;
  if(m.mode!=='journey'||j?.phase!=='fight'||j.clones.length||p.hp<=0)return null;
  const origin=eye(p);
  const solid=(x,y,z)=>y>0&&y<=2&&blocked(m,x,z);
  let best=.18, next=null;
  for(const q of [j.boss,...j.webs,...(j.mobs||[])]){
    if(!(q.hp>0)||q.guarded)continue;
    const x=q.x-p.x,z=q.z-p.z,d=Math.hypot(x,z);
    if(d<.35||d>24)continue;
    const dx=wrap(Math.atan2(-x,-z)-yaw);
    const dy=Math.atan2(q.y+(q.height||1.8)*.5-origin.y,d)-pitch;
    const angle=Math.hypot(dx,dy);
    if(angle>=best||!lineOfSight(p,q,solid))continue;
    const obstructed=j.pillars.some(a=>{
      const u=clamp(((a.x-p.x)*x+(a.z-p.z)*z)/(d*d),0,1);
      return Math.hypot(a.x-p.x-x*u,a.z-p.z-z*u)<=a.radius;
    });
    if(obstructed)continue;
    best=angle;
    next={yaw:wrap(yaw+dx*.45),pitch:clamp(pitch+dy*.45,-1.5,1.5)};
  }
  return next;
}
