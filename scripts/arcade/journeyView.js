import { drawMirror } from './mirrorView.js';
import { lamps, LAMP_TIME } from './endless.js';
import { eyeVisible } from './journeyCamera.js';
import { threatened, escapeRoute } from './journeySafety.js';
import { blastRoute, drawBlast, drawElite } from './eliteView.js';
import { drawThunder } from './thunderView.js';

// One shared cube batch for the scenery, warning lines, silhouettes and adds.
// Each local rig turns as a unit. The true body and its two decoys share a rig.
const sides=[-1,1];
const floor=[0,0xb29473,0xdcb587,0x30969e,0x655572,0x67333b,0x51456d,0xb77b45];
const sky=[0,0x89cdea,0xf4ba97,0x61c7d4,0x423454,0xd56446,0x413655,0xffcd7e];
const ink=0x241e38, gold=0xffdb63, bone=0xffebcf, teal=0x6ef6fa;

function body(view,e,viewer,scale=1) {
  const yaw=Math.atan2(viewer.x-e.x,viewer.z-e.z);
  const c=Math.cos(yaw),s=Math.sin(yaw);
  return (x,y,z,color,w,h,d,turn=0)=>view.box(
    e.x+(c*x+s*z)*scale,e.y+y*scale,e.z+(c*z-s*x)*scale,
    color,w*scale,h*scale,d*scale,yaw+turn
  );
}

function eyes(part,y,z,color=gold,spread=.34){
  for(const sign of sides){
    part(sign*spread,y,z,ink,.32,.28,.07);
    part(sign*(spread-.04),y-.02,z+.04,color,.14,.14,.055);
  }
}

function spider(part,time,liftFeet=0) {
  part(0,1,-.62,0x65336e,1.9,1.46,1.9);
  part(0,1.62,-.79,0xad4a84,1.25,.3,1.25);
  part(0,.86,.63,0xad4a84,1.55,1.07,1.02);
  eyes(part,1.12,1.17,0xff99c1);
  for(const sign of sides){
    part(sign*.23,.47,1.16,bone,.15,.45,.17);
    part(sign*.6,.93,1.17,ink,.12,.14,.09);
    for(let leg=0;leg<4;leg++){
      const z=(leg-1.5)*.68, lift=liftFeet*Math.abs(z)+.09*Math.sin(time/230+leg*Math.PI+sign);
      const x=sign*(1.97-Math.abs(z)*.3);
      part(x*.73,1+lift,z*.88,0x90408a,1.19,.26,.26,-sign*z*.28);
      part(x,.59+lift,z,0x542653,.22,1.14,.25);
      part(x,1.12+lift,z,0xff99c1,.29,.19,.29);
    }
  }
}

function crown(part,phase) {
  part(0,2.63,0,0xc27d3e,1.87,.29,1.46);
  for(let i=-2;i<=2;i++){
    const h=.86-Math.abs(i)*.19;
    part(i*.35,2.76+h/2,.36,0xffe168,.27,h,.36);
    part(i*.35,2.78+h,.36,i===0?0xd43834:bone,.18,.16,.21);
  }
  part(0,2.58,.79,0xe13448,.25,.31,.13);
  for(const sign of sides){
    part(sign*.93,2.14,0,gold,.11,1.02,.1);
    part(sign*.93,1.61,0,0xd43834,.2,.27,.23);
    for(let i=0;i<phase;i++)part(sign*(1.12+i*.28),1.64+i*.31,-.27,gold,.3,.74,.25);
  }
}

function figure(view,m,e){
  if(e.hp<=0||!eyeVisible(m.journey,m.me,e))return;
  const s=m.journey,n=s.stage,b=s.boss;
  const warning=s.warnings[0],winding=warning&&warning.kind!=='transition';
  const rise=winding?Math.max(0,1-(warning.at-s.now)/(warning.windup||1500)):0;
  const bob=.05*Math.sin(s.now/235);
  const stun=b.stunUntil>s.now;
  const part=body(view,e,m.me,1.14);
  if(e.shadow)view.box(e.x,.534,e.z,0x221930,2.05,.033,1.7);
  view.fading=Math.hypot(m.me.x-e.x,m.me.z-e.z)<=3.6;
  if(n===6)spider(part,s.now,rise*.46);
  else{
    const armor=[0,0x596c83,0xb35349,0x137f96,0x7f64aa,0xbc3432,0,0x422552][n];
    const head=[0,0x8d9eb1,0xe18862,0x2ac0c3,0xf5d9cf,0xbc3432,0,0xd43834][n];
    const crouching=n===2||n===5||b.move==='charge';
    const y=2.01+bob+(stun?-.19:crouching?-.34*rise:n===3 ? .22*rise:0);
    const h=n===1?1.91:1.52;
    part(0,1.02,0,armor,h,1.08,1.11);
    part(0,.72,.58,ink,h+.06,.21,.13);
    part(0,.72,.66,n===3?teal:gold,.32,.28,.12);
    part(0,y,0,head,1.56,1.18,1.37);
    for(const sign of sides){
      part(sign*.44,.36,0,armor,.62,.69,.68);
      part(sign*.44,.14,.11,ink,.66,.28,.92);
      const arm=n===1?1.36:1.05;
      const yArm=1.12+(stun?-.25:rise*(n===1?1.64:crouching?-.27:.75));
      part(sign*arm,yArm,0,head,n===1?.76:.5,1.02,.84);
      part(sign*arm,yArm-.41,.3,armor,n===1?1.02:.62,n===1?.93:.53,n===1?1.2:.65);
      part(sign*arm,yArm+.47,0,n===1?0xd5dfef:gold,n===1?.79:.56,.15,.89);
      if(n===1){
        part(sign*.38,y+.28,.68,armor,.77,.25,.24);
        part(sign*.55,y+.61,0,0xd5dfef,.46,.24,.88);
        for(let i=0;i<3;i++)part(sign*(arm+(i-1)*.29),yArm-.48,.92,0x8d9eb1,.17,.51,.11);
      }else if(n===2){
        part(sign*.79,y+.39,0,armor,.54,.59,.46);
        part(sign*.88,y+.42,.27,0xffa388,.28,.28,.13);
        part(sign*.61,y-.24,.93,bone,.19,.68,.28);
        part(sign*.68,y+.1,.93,bone,.13,.24,.21);
        part(sign*.17,y-.25,1.14,ink,.15,.17,.12);
      }else if(n===3){
        for(let i=0;i<3;i++)part(sign*(.82+i*.2),y+.12+.16*i,0,teal,.24,.73-.1*i,.14);
        part(sign*.38,y+.75,0,0x137f96,.29,.43,.96);
        part(sign*.47,y-.27,.71,teal,.46,.09,.09);
      }else if(n===4){
        part(sign*.84,y-.14,-.12,armor,.2,1.67,1.16);
        part(sign*(1.55+rise*.5),1.04+rise+.25*Math.sin(s.now/355+sign),.07,teal,.29,.5,.29);
        part(sign*.23,y-.44,.72,ink,.08,.31,.08);
      }else if(n===5){
        for(let k=0;k<3;k++)part(sign*(.76+k*.29),y+.43+.25*k,0,k===2?gold:0xf9b243,.48-k*.09,.52,.52);
        if(rise)part(sign*1.36,y+1.3,0,0xff5320,.21,rise*.95,.24);
        part(sign*.26,y-.21,.98,ink,.14,.15,.08);
        part(sign*.28,y-.56,.94,0xf9b243,.1,.34,.16);
      }
    }
    if(n===2)part(0,y-.26,.89,0xffa388,1.03,.57,.49);
    if(n===3)part(0,y+.84,0,teal,.24,.73,1.35);
    if(n===4){
      part(0,y+.66,0,armor,1.95,.23,1.68);
      part(0,y-.23,.71,ink,.14,.16,.06);
      part(0,y-.4,.71,ink,.65,.07,.11);
    }
    if(n===5){
      part(0,y-.24,.8,0xf6702b,1.03,.48,.34);
      part(0,y-.71,.96,gold,.62,.1,.16);
    }
    if(n===7){
      crown(part,b.phase);
      part(0,y-.57,.72,ink,.68,.6,.24);
      part(0,y-.81,.75,gold,.37,.22,.34);
    }
    eyes(part,y+.09,.71,b.enraged?0xff483a:n===4?teal:gold);
  }
  view.fading=false;
  if(winding){
    const a=s.now/320;
    for(const sign of sides)part(Math.sin(a)*sign*1.53,1.45+rise,Math.cos(a)*sign*1.53,0xffb845,.28,.28,.28);
  }
  const revealed=n===4&&e.shadow&&b.revealUntil>s.now;
  if(revealed)view.circle({x:e.x,z:e.z,radius:1.24},gold,.57);
  const tag=revealed?'✓ 真身':stun?'硬直':b.armorUntil>s.now?'硬甲 · 清小石人':b.enraged?'狂暴':b.name;
  view.label(e.x,e.y+(n===6?2.39:n===7?4.61:3.88),e.z,tag+' '+e.hp,.56);
}

function scenery(view,s){
  const box=view.box.bind(view),n=s.stage,phase=s.boss.phase;
  const skyTone=n===7?[0,0xffce87,0xf68f61,0x463970][phase]:sky[n];
  view.scene?.background?.set(skyTone);
  view.scene?.fog?.color?.set(skyTone);
  // Pixel skyline. Every obstacle inside the playable square is also listed
  // in the authoritative pillars. Scenic pillars remain outside the arena.
  for(let i=0;i<36;i++){
    const a=i*Math.PI/18,x=22*Math.sin(a),z=22*Math.cos(a);
    const height=3+((i*29)%10);
    if(n===1||n===4||n===5||n===6){
      const rock=n===1?0x596c83:n===5?0x512832:0x3b2c50;
      box(x,height/2-3,z,rock,4.8,height+2,4.8,a);
      box(x,height-1.82,z,n===1?0x7b975e:rock+0x171819,4.4,.62,4.4,a);
      if(n===5&&i%4===0)box(x*.88,height/2-1,z*.88,0xff7a2a,.71,height,.71,a);
      if(n===4&&i%3===0){
        box(x*.79,2,z*.79,0x9484aa,.74,4,.74);
        box(x*.79,4.2,z*.79,teal,.58,.82,.58);
      }
      if(n===6&&i%3===0){
        box(x*.87,5,z*.87,bone,.08,9,.08);
        box(x*.87,2+Math.sin(i)*1.12,z*.87,0xeedaf3,.6,1.35,.6);
      }
    }
    if(n===3){
      box(x,-.41,z,0x1e7292,6,1.6,6,a);
      for(let j=0;j<3;j++)box(x-j*.6,.68+.54*j+.16*Math.cos(i+s.now/600),z,teal,.92,.48,1.61,a);
    }
  }
  if(n===2||n===7){
    for(let k=0;k<4;k++){
      const a=k*Math.PI/2;
      const local=(x,y,z,c,w,h,d)=>box(Math.cos(a)*x+Math.sin(a)*z,y,Math.cos(a)*z-Math.sin(a)*x,c,w,h,d,a);
      const lintel=n===7?5.7:3.8,roof=n===7?0xa52f3a:0x1c5360;
      for(let x=-15;x<=15;x+=5){
        local(x,lintel/2,-16.5,0x9c3630,.71,lintel,.71);
        local(x,lintel-.59,-16.5,gold,1.01,.46,1.02);
        local(x,lintel-1.33,-15.72,0xec4730,.61,.78,.61);
      }
      for(let y=0;y<(n===7?5:3);y++)local(0,lintel+y*.45,-16.5,roof,34-y,.52,4.21-y*.57);
      local(0,lintel-.32,-14.83,gold,33,.22,.19);
      if(n===7){
        local(0,lintel+3.2,-16.1,0x462941,10,2.21,2.5);
        local(0,lintel+4.52,-16.1,gold,12,.58,3.28);
        local(0,lintel+4.98,-16.1,roof,9.91,.36,2.4);
        view.label(Math.sin(a)*-14.7,lintel+3.2,Math.cos(a)*-14.7,['','雷音寺 · 山门','雷音寺 · 金刚殿','雷音寺 · 九重天'][phase],1.08);
      }
    }
  }
}

function telegraph(view,s,w){
  if(w.kind==='blast')return drawBlast(view,w,s.now);
  const color=w.kind==='current'?teal:w.kind==='poison'?0xdf6bff:0xff4b44;
  // Keep the countdown in the HUD. A second floating caption can fill the
  // camera when the target and the third-person boom overlap.
  if(Number.isFinite(w.endX)){
    const dx=w.endX-w.x,dz=w.endZ-w.z;
    const angle=Math.atan2(dx,dz);
    view.box(w.x+dx*.5,.61,w.z+dz*.5,color,w.width,.08,Math.max(.01,Math.hypot(dx,dz)),angle);
    view.circle(w,color,.65);
    view.circle({x:w.endX,z:w.endZ,radius:w.radius},color,.65);
    for(const f of [.25,.5,.75])for(const sign of sides){
      const offset=sign*.28;
      view.box(w.x+f*dx+Math.cos(angle)*offset,.68,w.z+f*dz-Math.sin(angle)*offset,bone,.16,.04,.83,angle-sign*.8);
    }
  }else if(w.radius>0&&w.kind!=='fire'){
    view.circle(w,color,.69);
    for(const angle of [0,Math.PI/2])view.box(w.x,.66,w.z,bone,w.radius*.76,.05,.14,angle);
    if(w.kind==='rock')view.box(w.x,3+3*(w.at-s.now)/(w.windup||1500),w.z,0x596c83,1.4,1.4,1.4,s.now/950);
  }
}

function minion(view,m,e){
  const p=body(view,e,m.me,e.splitChild ? .8 : 1);
  if(e.kind==='cage'){
    for(const a of sides)for(const b of sides)p(a*.54,.86,b*.54,bone,.16,1.72,.16);
    p(0,1.87,0,bone,1.36,.15,1.36);
    if(e.id==='guide'){
      p(0,.56,0,teal,.66,.84,.58);
      p(0,1.21,0,0xf6c893,.69,.63,.62);
      p(0,1.59,0,gold,.9,.14,.83);
      eyes(p,1.23,.31,ink,.16);
    }
  }else if(e.kind==='spider')spider(body(view,e,m.me,.36),m.time);
  else {
    const c=e.kind==='stone'?0x8d9eb1:e.kind==='boar'?0xd67657:bone;
    p(0,.55,0,c,.77,.97,.7);p(0,1.12,0,c,.9,.74,.88);
    eyes(p,1.19,.45,0xffbc45,.24);
    for(const sign of sides)p(sign*.48,.56,.02,c,.22,.58,.34);
    if(e.kind==='archer'){
      p(0,1.52,0,0x5b3764,1,.17,.91);
      p(.61,.83,.37,gold,.11,.84,.11);
      for(const sign of sides)p(.57,.83+sign*.47,.22,gold,.13,.15,.36);
      p(.61,.83,.08,bone,.04,.94,.04);
    }
    if(e.kind==='boar')p(0,.92,.53,0xffa388,.57,.28,.25);
  }
  if(e.elite)return drawElite(view,e,p);
  const height=e.kind==='cage'?2.2:e.splitChild?1.5:1.76;
  view.label(e.x,e.y+height,e.z,(e.guarded?'封印 · ':'')+e.name+' '+(e.splitChild?Math.ceil(e.hp):e.hp),.37);
}

function safeArrow(view,m){
  const yaw=view.yaw??m.me.yaw;
  const route=m.journey.warnings[0]?.kind==='blast'?blastRoute(m,yaw):escapeRoute(m.journey,m.me,m.time,yaw);
  if(route.state!=='move')return;
  const {x,z,dx,dz}=route;
  const angle=Math.atan2(dx,dz);
  const color=0x63ffc7;
  view.box(x-dx*.42,.81,z-dz*.42,color,.15,.06,.84,angle);
  for(const sign of sides){
    view.box(x-dx*.2+sign*dz*.17,.81,z-dz*.2-sign*dx*.17,color,.15,.06,.58,angle-sign*.76);
  }
}

function drawLamps(view,m){
  const s=m.journey;
  if(!m.endless?.lamps||m.me.lamp?.lit||s.phase==='cleared'||
     (s.phase!=='prepare'&&s.now>=s.startedAt+LAMP_TIME))return;
  for(const lamp of lamps){
    const {x,z,kind,amount}=lamp,heal=kind==='heal';
    const color=heal?0x61f5bc:gold;
    const full=heal?m.me.hp>=m.me.maxHp:m.me.energy>=100;
    view.circle(lamp,full?0x999aa9:color,.55);
    view.box(x,.82,z,ink,.18,.64,.18);
    view.box(x,1.45,z,color,.76,.74,.76,Math.PI/4);
    for(const y of [1.06,1.84])view.box(x,y,z,ink,.88,.13,.88,Math.PI/4);
    view.box(x,2,z,color,.22,.22,.22);
    view.label(x,2.6,z,(heal?'生命':'能量')+(full?'已满':' +'+amount),.48);
  }
}

export function drawJourney(view,m) {
  if(m.secret&&m.journey.thunder)return drawThunder(view,m);
  if(m.journey.phase==='mirror')return drawMirror(view,m);
  const s=m.journey,gate=s.warnings.find(w=>w.kind==='fire');
  scenery(view,s);
  const stageFloor=s.stage===7?[0,0xc38847,0xb5683e,0x4c4373][s.boss.phase]:floor[s.stage];
  for(let x=-14;x<=14;x++)for(let z=-14;z<=14;z++){
    if(s.gaps.some(g=>!g.bridged&&g.x===x&&g.z===z))continue;
    const hot=gate&&threatened(s,gate,{x,z});
    const base=hot?0xee542d:stageFloor;
    view.box(x,0,z,(x+z)%2?base:base+0x080808);
    if(s.stage===3&&(x+2*z)%7===0)view.box(x,.52,z,0x70d8ce,.75,.022,.19);
  }
  for(const o of s.pillars){
    view.box(o.x,1.61,o.z,0x977976,1.82,2.22,1.82);
    for(const y of [.72,2.55])view.box(o.x,y,o.z,0xe7bc77,2,.34,2);
  }
  for(const o of s.bubbles){
    view.circle(o,teal);
    view.label(o.x,1.7,o.z,'氧气 +',.45);
    for(let i=0;i<4;i++)view.box(o.x+Math.cos(i)*.7,.58+(i*.37+s.now/1450)%1.86,o.z+Math.sin(i)*.7,teal,.16,.16,.16);
  }
  for(const o of s.platforms){
    const safe=m.me.challenge?.platformUntil>s.now&&Math.hypot(o.x-m.me.x,o.z-m.me.z)<=o.radius;
    view.circle(o,safe?0xffe57e:0x63ffc7,.61);
    if(safe)view.circle({...o,radius:o.radius*.82},0x63ffc7,.62);
  }
  for(const o of gate?.refuges||[])view.circle(o,0x63ffc7,.61);
  for(const o of s.lava)view.box(o.x,.54,o.z,0xff5026,o.width,.09,o.depth);
  for(const o of s.webs){
    for(let i=0;i<4;i++)view.box(o.x,1,o.z,bone,.08,.62,1.54,i*Math.PI/4);
  }
  drawLamps(view,m);
  for(const w of s.warnings)telegraph(view,s,w);
  safeArrow(view,m);
  for(const e of [s.boss,...s.clones])figure(view,m,e);
  for(const e of s.mobs||[])if(e.hp>0&&eyeVisible(s,m.me,e))minion(view,m,e);
}
