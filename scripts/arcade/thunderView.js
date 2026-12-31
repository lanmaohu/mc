import { BoxGeometry, Color, InstancedMesh, MeshLambertMaterial, Object3D } from 'three';
import { bearing } from './motion.js';
import { thunderGoal } from './thunder.js';

const distance=(p,q)=>Math.hypot(p.x-q.x,p.z-q.z);
const seconds=ms=>(Math.max(0,ms)/1000).toFixed(1)+'秒';
const active=t=>t.phase==='mark'||t.phase==='locked';

// Text only: use the same projected target and clock for the menu's danger
// strip and the unobstructed combat HUD. Never expose a marked player's ID.
export function thunderStatus(m,yaw) {
  if(!m?.secret)return null;
  const s=m.journey,p=m.me,t=s?.thunder;
  const now=m.time??s?.now??0;
  const hp=p?'♥ '+Math.max(0,Math.ceil(p.hp))+' · 听雷殿':'听雷殿';
  const line=(status,guide='',danger=false)=>({status,guide,danger,hp});
  if(m.paused)return line('比赛暂停 · 等待重连');
  if(!p||!t||m.countdown>0)return line('等待听雷殿开战');
  if(s.phase==='prepare')return line('把雷引到亮柱，锁定后撤离','踩亮台躲雷浪');
  if(s.phase!=='fight')return line(s.phase==='cleared'?'鸣雷大王已败':'挑战结束');
  if(p.hp<=0||p.out)return line(p.reviveAt?'等待复活':'等待队友');
  const goal=thunderGoal(s,p),dir=goal?bearing(p,goal,yaw??p.yaw??0):'';
  const left=seconds(t.nextAt-now);
  const tip=text=>goal&&p.crouch?'松开蹲键再移动':text;
  if(t.phase==='mark'){
    if(t.target!==p.id)return line('队友引雷 · 远离亮柱 '+left,'锁定后避开红圈');
    return line((goal?'引雷到亮柱 '+dir:'已到亮柱 · 等锁定')+' '+left,tip('锁定后离开红圈'),true);
  }
  if(t.phase==='locked'){
    return line((goal?'雷击锁定 · '+dir+'出红圈':'已出红圈 · 保持距离')+' '+left,
      tip('下一招 · 上石台'),!!goal);
  }
  if(t.phase==='wave'){
    const safe=!goal&&p.grounded!==false&&Math.abs(p.y-.5)<=.01;
    const move=goal?dir+'上亮台':safe?'已上台 · 站稳':'落地站稳';
    const next=t.wave===1&&s.boss.hp*2<=s.boss.maxHp?'下一重 · 换台':'站在青白纹内';
    return line((t.wave===2?'二重雷浪':'踏光避浪')+' · '+move+' '+left,tip(next),!safe);
  }
  if(t.phase==='rest'){
    const broken=t.brokenUntil>now;
    return line(broken?'已破甲 · 进攻 '+seconds(t.brokenUntil-now):'未破甲 · 下次引到亮柱再撤离','下一招 · 上石台');
  }
  return line('雷甲减伤 70% · 准备引雷','下一招 · 引雷破甲');
}

// A single draw call per cape. Each run of equal pixels becomes one cuboid;
// the raised collar meets the shoulders and the hem flares behind the knees.
const weave=[
  '..gggggggggg..',
  '..ggyyyyyygg..',
  '..dpllllllpd..',
  '.dpllllyyylpd.',
  '.dplllyyyllpd.',
  '.dpllyyylllpd.',
  '.dpllyyllllpd.',
  '.dplyyyyyylpd.',
  'dplllllyyyllpd',
  'dpllllyyyllbpd',
  'dpbbblyyllbbpd',
  'dpbwbyyllbbwpd',
  'dbbbwylbbwwbbd',
  'dpbbbllbbbbbpd',
  'ddppppppppppdd',
  'dddddd..dddddd'
];
const thread={d:0x292357,p:0x5745ae,l:0x8c76ef,g:0xf5b647,y:0xffef94,b:0x66ccfa,w:0xddf7ff};
const capes=new WeakMap();

function makeCape() {
  const mesh=new InstancedMesh(new BoxGeometry(),new MeshLambertMaterial(),weave.length*14);
  const part=new Object3D(),color=new Color();
  let i=0;
  for(const [y,row] of weave.entries()){
    for(const run of row.matchAll(/([a-z])\1*/g)){
      const length=run[0].length;
      part.position.set((7-run.index-length/2)*.05,-.062*(y+.5),0);
      part.scale.set(length*.05,.062,y<2 ? .15 : .042);
      part.updateMatrix();
      mesh.setMatrixAt(i,part.matrix);
      mesh.setColorAt(i++,color.setHex(thread[run[1]]));
    }
  }
  mesh.count=i;
  mesh.name='流云雷纹';
  mesh.position.set(0,1.35,-.239);
  mesh.rotation.x=.23;
  return mesh;
}

export function syncCape(actor,p) {
  if(!actor?.bodyGroup)return;
  // Arcade motion faces -Z at yaw zero; the voxel skins face local +Z.
  // Correct the visual rig only. Its yaw, weapon rays and movement stay put.
  if(p)actor.bodyGroup.rotation.y=Math.PI;
  let cape=capes.get(actor);
  if(p?.wearCape!==true||p.hp<=0||p.left||p.out||actor.isInvisible){
    if(cape){
      cape.removeFromParent();
      cape.geometry.dispose();
      cape.material.dispose();
      cape.dispose();
      capes.delete(actor);
    }
    return;
  }
  if(!cape){
    cape=makeCape();
    capes.set(actor,cape);
  }
  if(cape.parent!==actor.bodyGroup)actor.bodyGroup.add(cape);
}

const ink=0x141633, navy=0x27315b, violet=0x67349d, purple=0x482477;
const gold=0xffc73f, cream=0xfff1a7, ice=0xa3ebff, mint=0x56ffd5;
const red=0xff4546, coral=0xff9987, sides=[-1,1];

function local(view,x,z,a) {
  const c=Math.cos(a),s=Math.sin(a);
  return (u,y,v,color,w,h,d,turn=0)=>
    view.box(x+c*u+s*v,y,z+c*v-s*u,color,w,h,d,a+turn);
}

// The playable deck stays unobstructed. Temple silhouettes and eaves sit
// outside even the third-person camera boom at the edge of the arena.
function court(view,t) {
  view.scene?.background?.set(0x253365);
  view.scene?.fog?.color?.set(0x475884);
  const r=t.half, wave=t.phase==='wave';
  for(let x=-r;x<=r;x++)for(let z=-r;z<=r;z++){
    const hue=wave?0x61324f:0x2b4069;
    view.box(x,0,z,hue+((x+z)%2?0x06070a:0),.988,1,.988);
    if(wave&&(x+z)%2===0)view.box(x,.51,z,0xa45166,.09,.015,.76,.78);
  }
  for(let i=0;i<36;i++){
    const a=i*Math.PI/18, h=3+(i*17%10);
    const x=Math.sin(a)*24,z=Math.cos(a)*24;
    view.box(x,h/2-4,z,0x34477d,4.8,h+4,4,a);
    view.box(x,h-1.88,z,0x49619b,4,.25,3.7,a);
    if(i%3===1)view.box(x,12+i%4,z,ice,.15,.15,.15);
  }
  for(let i=0;i<4;i++){
    const put=local(view,0,0,i*Math.PI/2);
    put(0,.535,-r-.29,0xa1afd9,2*r+.7,.05,.16);
    put(0,.54,-r-.44,gold,2*r+.96,.05,.05);
    for(const sign of sides){
      const x=sign*5.3;
      put(x,1,-13,0x1d2146,.95,10,.98);
      put(x,2,-12.5,0x894a70,.52,7,.14);
      for(const y of [.2,4.87,5.36])put(x,y,-13,0xc8916b,1.06,.15,1.09);
      put(x,5.59,-13,0x71375e,1.56,.37,1.4);
      put(x,5.88,-13,0x955673,2.05,.24,1.75);
      put(x*.7,5.35,-12.2,gold,.055,1.92,.055);
      put(x*.7,4.25,-12.2,0xf98647,.61,.82,.58);
      put(x*.7,4.28,-12.18,0xffda84,.63,.44,.61);
      for(const y of [3.79,4.72])put(x*.7,y,-12.2,ink,.67,.11,.67);
      put(x*.7,3.53,-12.2,0xe89467,.12,.45,.12);
      for(let k=0;k<3;k++){
        put(sign*(7.8+k*.44),1.8+k*.39,-15,0x56699c,2.9-k*.69,.4,1.15);
        put(sign*(6.81+k*.43),1.37+k*.37,-14.6,0x7a94bc,1.42-k*.25,.18,.51);
      }
      for(let j=0;j<3;j++)put(sign*(8+j*.47),6.28+j*.22,-13,0x52779a,.53,.53,3.84-j*.7);
    }
    put(0,5.89,-13,0x6c385e,13,.61,1.07);
    put(0,5.63,-12.42,0xd7965b,13,.09,.09);
    for(let k=0;k<4;k++)put(0,6.32+k*.39,-13,0x1d325c+k*0x090908,15.92-1.51*k,.42,3.9-.77*k);
    put(0,7.86,-13,0xa9c5d8,12,.23,.51);
    for(let x=-7;x<=7;x++)put(x,6.21,-11.08,0x6293af,.27,.25,.31);
    for(let k=0;k<3;k++)put(0,5.6+k*.26,-12.25,k===1?gold:ink,2.06-.3*k,.27,.19);
  }
}

function king(view,m) {
  const s=m.journey,t=s.thunder,b=s.boss,p=m.me;
  if(b.hp<=0)return;
  const part=local(view,b.x,b.z,Math.atan2(p.x-b.x,p.z-b.z));
  const near=distance(b,p)<3.35, broken=t.brokenUntil>s.now;
  const raise=active(t) ? .43 : t.phase==='wave' ? .76 : 0;
  view.box(b.x,.528,b.z,ink,2.55,.043,1.53);
  view.fading=near;
  // A violet thunder spirit, with stepped horns, a heavy jaw and a golden
  // seal across the cuirass. Broken armour reveals the split core below.
  part(0,1.81,0,purple,1.78,1.38,1.06);
  part(0,1.36,.52,ink,1.83,.19,.14);
  part(0,2.92,0,violet,1.66,1.24,1.31);
  part(0,2.59,.64,0x38215e,1.15,.36,.27);
  part(0,2.53,.79,ink,.72,.11,.08);
  part(0,2.82,.71,0x884ab3,.35,.21,.27);
  part(0,3.49,0,broken?ink:gold,1.72,.14,1.34);
  part(0,3.36,.69,broken?0x9663bf:cream,.21,.26,.08);
  for(const sign of sides){
    part(sign*.51,.92,0,0x361d5e,.61,.8,.71);
    part(sign*.51,.72,.09,ink,.67,.41,.97);
    part(sign*.51,.89,.12,0x9561c0,.66,.11,.95);
    part(sign*.35,2.55,.82,cream,.12,.16,.1);
    part(sign*.4,3.02,.67,ink,.52,.31,.07);
    part(sign*.36,3.01,.713,0xffcd36,.27,.21,.05);
    part(sign*.36,3.06,.745,cream,.22,.07,.02);
    for(let i=0;i<3;i++){
      part(sign*(.74+.18*i),3.59+i*.2,0,0xe79226,.4-i*.07,.32,.53-i*.1);
      part(sign*(.74+.18*i),3.65+i*.2,.27-i*.05,gold,.38-i*.07,.21,.07);
    }
    part(sign*1.23,4.17,0,cream,.16,.2,.21);
    part(sign*1.09,1.92+raise,0,0x502983,.57,.88,.77);
    part(sign*1.11,2.35+raise,0,broken?purple:0x8a51bf,.76,.4,.95);
    if(!broken)part(sign*1.11,2.47+raise,.03,gold,.79,.13,1);
    part(sign*1.15,1.51+raise,.24,ink,.61,.55,.86);
    part(sign*1.15,1.61+raise,.25,broken?0xb688d5:gold,.64,.14,.89);
    for(let i=0;i<3;i++)part(sign*(.98+.18*i),1.39+raise,.69,violet,.15,.29,.17);
  }
  if(broken){
    for(const sign of sides)part(sign*.48,1.9,.56,0x8b56b4,.48,.76,.19);
    for(let i=0;i<4;i++)part(i%2 ? .08 : -.08,1.59+.19*i,.58,mint,.25,.18,.11);
  }else{
    part(0,1.95,.56,gold,1.46,.86,.12);
    part(0,1.95,.63,0x7c40b3,1.31,.73,.07);
    for(const [i,x] of [.14,.05,-.04,.07,-.03,-.13].entries()){
      part(x,2.2-i*.105,.69,cream,i===2 ? .36 : .21,.109,.05);
    }
  }
  view.fading=false;
  if(!near&&!s.warnings.length)view.label(b.x,4.65,b.z,broken?'鸣雷大王 · 破甲':'鸣雷大王 · 雷甲',.4);
}

function conductor(view,m,pole,lit) {
  const {x,z}=pole,p=m.me;
  view.box(x,.57,z,navy,1.22,.12,1.22);
  view.box(x,.66,z,lit?gold:0x7797bc,1.01,.13,1.01);
  if(!lit){
    view.box(x,.79,z,0x354378,.69,.25,.69);
    view.box(x,.95,z,0x91b3d6,.56,.07,.56);
    return;
  }
  view.circle(pole,gold,.62);
  // A passable conductor must never put an opaque wall across the camera.
  const camera=view.camera?.position;
  const blocked=q=>Math.abs(q.x*z-q.z*x)<.7*Math.hypot(q.x,q.z)&&q.x*x+q.z*z>=x*x+z*z;
  const close=distance(pole,p)<.86||camera&&distance(camera,pole)<.86;
  const behind=blocked(p)||camera&&blocked(camera);
  view.fading=!!(close||behind);
  view.box(x,2.59,z,0xffae24,.46,3.76,.46);
  for(const sign of sides){
    view.box(x+sign*.21,2.62,z+sign*.21,cream,.09,3.82,.09);
    view.box(x+sign*.21,2.62,z-sign*.21,cream,.09,3.82,.09);
  }
  for(const y of [.94,4.35])view.box(x,y,z,gold,.91,.2,.91);
  view.box(x,4.65,z,0xe88023,.64,.48,.64);
  view.box(x,5.03,z,cream,.42,.39,.42,Math.PI/4);
  view.fading=false;
  if(!close&&!behind)view.label(x,5.64,z,'引雷柱',.35);
}

function platform(view,q,lit) {
  const {x,z,radius}=q;
  // A flat inlay on unlit stones, an uninterrupted bright rim when safe.
  for(let i=0;i<32;i++){
    const a=i*Math.PI/16;
    view.box(x+Math.sin(a)*radius,.565,z+Math.cos(a)*radius,lit?ice:0x526797,
      lit ? .405 : .26,.02,lit ? .12 : .052,a);
  }
  if(!lit)return;
  // Bands inscribed within the exact safe disk. Contrast, contour and
  // texture distinguish it from the wave without any flashing.
  for(let i=-9;i<=9;i++){
    const h=radius/10, width=2*Math.sqrt(radius*radius-((Math.abs(i)+.5)*h)**2);
    view.box(x,.535,z+i*h,i%3?0x197577:0x319d99,width,.035,h);
  }
  view.circle(q,mint,.594);
  for(const sign of sides){
    view.box(x+.38*sign,.599,z-.16,ice,.21,.047,1.14,sign*.83);
    view.box(x+.38*sign,.599,z+.54,ice,.21,.047,1.14,sign*.83);
  }
}

function warning(view,m) {
  const s=m.journey,t=s.thunder,w=s.warnings[0],p=m.me;
  if(!w||s.phase!=='fight')return;
  if(active(t)){
    const locked=t.phase==='locked';
    view.circle(w,locked?red:coral,.704);
    for(let i=0;i<4;i++){
      const put=local(view,w.x,w.z,i*Math.PI/2);
      put(0,.674,w.radius-.31,locked?red:coral,.14,.08,.58);
      if(locked)put(0,.83,w.radius,coral,.1,.32,.1);
    }
    if(locked){
      for(const a of [-.78,.78])view.box(w.x,.69,w.z,red,1.19,.06,.14,a);
    }
  }
  const goal=thunderGoal(s,p);
  if(!goal)return;
  const length=distance(goal,p);
  const step=local(view,p.x,p.z,Math.atan2(goal.x-p.x,goal.z-p.z));
  for(let d=Math.min(1.42,length);d<=length;d+=1.38){
    for(const sign of sides)step(.19*sign,.79,d-.22,mint,.15,.075,.63,-sign*.74);
  }
}

export function drawThunder(view,m) {
  const s=m.journey,t=s.thunder;
  court(view,t);
  for(const q of t.platforms)platform(view,q,t.phase==='wave'&&s.platforms.some(l=>l.x===q.x&&l.z===q.z));
  t.pillars.forEach((pole,i)=>conductor(view,m,pole,active(t)&&i===t.lit));
  warning(view,m);
  king(view,m);
}
