import { butterflyPoint } from './behavior.js';
import { falls, poolRow, rainbow } from './landscape.js';
// Models face +Z. The base of every local coordinate system is the ground.
const gold=0xffc041, light=0xfff4bc, dark=0x302438;
export function chest(b,open=false) {
  b(0,.29,0,.91,.54,.66,0x934221);
  b(0,open ? .79:.62,open?-.32:0,.95,open ? .56:.2,open ? .18:.7,0xd2792f);
  for(const s of [-1,1]) b(s*.32,.33,0,.08,.68,.72,gold);
  b(0,.43,.36,.17,.21,.06,light);
  if(open) b(0,.59,0,.64,.12,.42,gold);
}
export function butterfly(b,x,y,z,t,ink) {
  b(x,y,z,.044,.05,.2,dark);
  for (const s of [-1,1]) {
    const a=s*(.42+.65*Math.sin(t*9));
    b(x+s*.13*Math.cos(a),y+.13*Math.sin(Math.abs(a)),z,.25,.04,.19,ink,a);
    b(x+s*.09,y,z-.118,.12,.037,.09,light,a);
  }
}
function fox(b,t,m) {
  const fur=0xf17924, bib=0xffedcb;
  const x=m?.x??-7,dir=m?.lookBack?-1:1;
  const step=m?.running===false?0:Math.sin(t*10);
  const hop=Math.abs(step)*.13;
  const f=(a,h,z,w,d,l,c)=>b(x+a,h+hop,z,w,d,l,c);
  const face=(a,...v)=>f(.32+(a-.32)*dir,...v);
  f(0,.45,0,.78,.4,.42,fur);
  face(.38,.7,0,.44,.42,.5,fur);
  face(.57,.62,0,.32,.16,.36,bib);
  face(.74,.68,0,.09,.075,.11,dark);
  const wag=.12*Math.sin(t*5);
  f(-.54,.53,wag,.46,.22,.21,fur);
  f(-.84,.61,wag*1.67,.2,.23,.21,bib);
  for(const s of [-1,1]) {
    face(.58,.75,s*.225,.088,.091,.09,dark);
    face(.43,.63,s*.244,.21,.095,.062,bib);
    face(.37,.98,s*.17,.14,.19,.13,dark);
    face(.38,.93,s*.17,.16,.13,.15,fur);
    for(const l of [-1,1]) f(l*(.23+.109*step*s),.17,s*.13,.13,.32,.13,dark);
  }
}

function pose(b,m) {
  if(!m) return b;
  const yaw=m.yaw??0, c=Math.cos(yaw),s=Math.sin(yaw);
  return (x,y,z,w,h,d,tint,roll=0)=>b(m.x+x*c+z*s,(m.y??0)+y,m.z+z*c-x*s,
    w,h,d,tint,roll,m.alpha<1,m.alpha,yaw);
}

function meteor(b,t,phase) {
  const elapsed=(phase-.6)*75;
  for(let j=0;j<8;j++) {
    const f=j===0?elapsed/3:(t*.37+j*.47)%1;
    if(f>=1) continue;
    for(let i=0;i<11;i++){
      const s=(1-f+i*.013), w=i===0 ? .6:.29-i*.023;
      b(27*s+Math.sin(3*j)*24,34*s+(j?12:0),j?-11-j*2:0,w,i ? .72:.51,w,i<4?0xfff4bc:0x6abfff,-.68);
    }
  }
  if(elapsed>=3) {
    b(0,.32,0,.72,.62,.79,0x27294a,.18);
    b(.08,.48,.04,.57,.69,.64,0x68dfff,-.3);
    b(-.09,.79,.07,.33,.3,.32,0xfffee6,.35);
    for(let i=0;i<7;i++) b(.56*Math.cos(i+t),.65+.8*((t+i*.24)%1),.56*Math.sin(i+t),.068,.09,.068,0x9feaff);
  }
}
export function drawScene(b,p,t,clock,found,fx,m) {
  switch(p.kind) {
  case 'air': return airdrop(b,t,clock.timeOfDay,found);
  case 'egg': if(!found) eggModel(b,t); break;
  case 'deer': return stag(pose(b,m),t,m);
  case 'moon': {
    const bunny=pose(b,m);
    const hop=m?.hop??Math.max(0,Math.sin(t*3));
    const h=.335+.57*hop,head=h+.23-(m?.nibble??0);
    bunny(0,h,0,.46,.45,.62,0xcab2ff);
    bunny(0,h+.08,-.33,.22,.22,.21,light);
    bunny(0,head,.3,.47,.44,.39,0xfffbff);
    if(m?.nibble) {
      bunny(.07,.094,.56,.125,.135,.096,0x85cf5d,.27);
      bunny(-.03,.11,.54,.063,.21,.093,0xaadd58,-.51);
    }
    bunny(0,head-.048,.515,.07,.046,.038,0xdb6c9f);
    for(const s of [-1,1]){
      bunny(s*.12,head+.42,.26,.12,.49,.11,0xfcdaff,s*(.13+hop*.31));
      bunny(s*.12,head+.02,.5,.067,.067,.045,dark);
      bunny(s*.12,head+.42,.322,.054,.34,.043,0xff81b4,s*(.13+hop*.31));
      bunny(s*.16,h-.25,-.06-hop*.19,.16,.17,.32,0xeddeff);
    }
    if(!found) b(-.88,.19,.28,.2,.34,.28,light,.65);
    break;
  }
  case 'bottle': {
    const h=1.21+.07*Math.sin(t*2);
    if(!found){
      b(0,h,0,.34,.44,.34,0x45c7ca,-.25,true);
      b(0,h,0,.18,.31,.22,light,-.25);
      b(.09,h+.27,0,.19,.2,.19,0x45c7ca,-.25);
      b(.12,h+.41,0,.16,.11,.16,0xc37536,-.25);
    }
    break;
  }
  case 'oasis':
    for(let j=-3;j<=3;j++) {
      const half=Math.floor(Math.sqrt(19-1.45*j*j));
      poolRow(b,fx?.read,j,half,.91,.12,j%2?0x28ddc2:0x29bede);
    }
    for(const [x,z] of [[-4,-3],[5,-1],[-2,5]]) {
      if(fx?.read && fx.read(x,6,z)!==11) continue;
      for(const i of [-1,1]) b(x+i*.65,6.2,z,.43,.46,.41,0x995827);
    }
    for(let i=0;i<12;i++){
      const s=(i*.21+t*.8)%1;
      b(Math.sin(i*5)*s,1+5*s*(1-s),Math.cos(i*5)*s,.11,.14,.11,0xb8fff8);
    }
    break;
  case 'turtle': {
    const shell=pose(b,m);
    const wave=.06*Math.sin(t*2),tuck=m?.tuck??0;
    const neck=1.25-.72*tuck, lift=1.06+wave-.24*tuck;
    shell(0,.76,0,1.98,.29,2.02,0x235749);
    if(!p.showOre) shell(0,.99,0,1.6,.16,1.6,0x4e9264);
    else for (const i of [-1,0,1]) {
      shell(.2*i,1.17,0,.2,i ? .34:.57,.3,0xaa6042,-i*.2);
      shell(.23*i,i?1.37:1.51,0,.15,.09,.22,0xffbd8d);
    }
    shell(0,lift,neck,.68,.55,.67,0x92c065);
    for(const s of [-1,1]){
      if(tuck<.82) shell(s*.24,lift+.08,neck+.34,.09,.09,.05,dark);
      for(const j of [-1,1]) shell(s*(1.02-tuck*.24),.76+wave,j*.61+Math.sin(t*2+j+s)*.15,.55,.2,.51,0x76a359);
    }
    // Keep a real ore block visible and reachable through the shell.
    for(let i=-1;i<=1;i++) for(let j=-1;j<=1;j++) if(i||j)
      shell(i*.54,1.05,j*.54,.48,.15,.48,0x30694b);
    if(m && !p.showOre) for(let i=0;i<3;i++){
      const f=(t*.62+i*.33)%1;
      b(m.x+.74*Math.sin(2*i+t),.84+.6*f,m.z+.98,.1,.09,.09,0xabffff,.3,true,.75-f*.52);
    }
    break;
  }
  case 'aurora':
    for(let i=-36;i<=36;i++){
      const bend=Math.sin(i*.21+t*.6),h=4+2*Math.cos(i*.15+t);
      for(let j=0;j<4;j++) b(i,14+3*bend+j*h*.41,-15+3*Math.sin(i*.14+t*.5),
        1.08,h*.47,.22,[0x7affc3,0x4bd7be,0x7587ed,0xc393ff][j],.09,true);
    }
    for(let i=0;i<10;i++) b(Math.sin(i*4),.6+((i*.25+t)%2),Math.cos(i*4),.09,.14,.09,0x60fff4);
    break;
  case 'elder': case 'isle': case 'fossil': return chest(b,found);
  case 'wings':
    for(let i=0;i<7;i++) butterfly(b,...butterflyPoint(m,p,t,i),t+i,
      [0xff3758,0xff9438,0xffeb52,0x9fff65,0x5ce6fd,0x6474fe,0xd693ff][i]);
    if(p.gold) butterfly(b,...butterflyPoint(m,p,t,7),t,gold);
    break;
  case 'falls': return falls(b,t,fx?.glow,fx?.read);
  case 'grotto':
    for(const s of [-1,1]){
      b(s*.55,1,-2,.21,2,.21,0xddae52);
      b(s*.5,.98,-1,.21,.24,.99,0xbd8246);
    }
    b(0,1.49,-2,1.11,1,.3,0xb74937);
    b(0,2.08,-2,.99,.17,.32,gold);
    b(-2,1.07,1,1.8,.2,1.35,0x8393a5);
    b(-2,1.25,1,.7,.11,.55,gold);
    for(const i of [-1,0,1]) b(-2+.22*i,1.43,1,.22,.23,.22,0xff91a6);
    break;
  case 'shard':
    for(const i of [-1,0,1]) {
      const h=(i ? .33:.56)*.65;
      b(i*.19,h/2,0,.18,h,.2,0x9d57ff,-i*.28);
      b(i*.25,h,0,.12,.13,.12,0xe9ceff,.65);
    }
    break;
  case 'bow':
    rainbow(b,clock,fx?.sky);
    if(p.prize) chest(b,found);
    else b(0,.68+.12*Math.sin(t*2),0,.26,.38,.26,0xffe398,.78);
    break;
  case 'meteor': return meteor(b,t,clock.timeOfDay);
  case 'fox':
    fox(b,t,m);
    chest(b,found);
    break;
  case 'beetle': {
    if(m) {
      b(m.leaf,.245,0,.066,.49,.066,0x38873a);
      b(m.leaf,.49,0,.63,.095,.51,0x78be42,.06);
      b(m.leaf*.86,.29,0,.32,.065,.24,0x51a647,.41);
    }
    const bug=pose(b,m),y=m?0:1.08+.19*Math.sin(t*2.2);
    bug(0,y,0,.36,.28,.5,0x492a16);
    bug(0,y,.26,.31,.28,.21,0xf7a42f);
    for(const s of [-1,1]){
      bug(s*.135,y+.085,0,.22,.24,.46,gold,s*.15);
      bug(s*.092,y+.04,.37,.055,.076,.055,dark);
      bug(s*.16,y+.22,.31,.046,.24,.045,dark,-s*.45);
      if(m?.airborne) bug(s*.34,y+.17,-.09,.3,.045,.3,light,s*Math.sin(t*17)*.45);
      for(const j of [-1,0,1]) bug(s*.24,y-.11,j*.14+(m?.perched?0:.053*Math.sin(t*13+j*2+s)),.12,.065,.07,0x653b21);
    }
    for(let i=0;i<6;i++) bug(.65*Math.cos(i*5+t),y+Math.sin(t+i*4)*.58,.55*Math.sin(i*5+t),.06,.09,.06,light);
  }
  }
}

export function hatchling(b,t,big=false,ride=false,m={},self=false) {
  // Body, articulated tail, horns, saddle, legs and flapping paired wings.
  const scale=ride ? .93 : big?1.14:.57;
  const teal=0x21b9aa, ink=0x115570, crest=0xffcf5c;
  const air=m.air??0,land=m.land??0;
  const bob=ride ? .033*Math.sin(t*5)-.15*land:.28+.16*Math.sin(t*3);
  const lower=ride && self ? .57:0;
  const flapPhase=ride?Math.sin(t*6.2):Math.sin(t*4.8);
  const spread=ride ? .61+.39*air+.18*land:1;
  const part=(x,y,z,w,h,d,c,r=0)=>b(x*scale,(y+bob)*scale,z*scale,w*scale,h*scale,d*scale,c,r);
  part(0,.65,0,.77,.66,1.5,teal);
  part(0,.53,.1,.6,.52,1.46,0xffd698);
  part(0,1.04-lower*.52,.64,.55,.94-lower*.51,.6,teal);
  part(0,1.42-lower,1.01,.82,.58,.84,teal);
  part(0,1.25-lower,1.57,.65,.34,.51,0x90e2ad);
  if(ride) {
    part(0,1,0,.93,.17,.8,0x783540);
    part(0,1.12,-.39,.94,.26,.14,0xc87444);
    for(const s of [-1,1]) part(s*.46,.76,0,.09,.43,.42,crest);
  }
  for(let i=0;i<5;i++) part(.15*Math.sin(i+t*2),.65+.04*i,-.8-i*.235,.51-i*.08,.41-i*.064,.38,i===4?crest:teal);
  for(const s of [-1,1]){
    part(s*.26,1.47-lower,1.45,.095,.14,.055,0x102140);
    part(s*.28,1.85-lower,.86,.12,.38,.13,crest,-s*.25);
    for(const z of [-.49,.49])part(s*.34,.27+air*.16+land*.07,z-air*.11,.2,.46-land*.13,.23,ink);
    for(let i=0;i<5;i++){
      const sweep=flapPhase*(ride ? .045+.15*air:.145)+.085+.11*land;
      const x=s*(.5+i*.255*spread),y=1.03+i*sweep;
      const fold=ride?(1-air)*i*.18:0;
      part(x,y,.05-fold,.31,.145,1.18-.14*i,i===4?crest:ink,s*sweep*2);
      part(x,y+.034,-.12-fold,.31,.154,.86-.14*i,0x75efc3,s*sweep*2);
    }
  }
}
export function eggModel(b,t) {
  b(0,.51,0,.74,.85,.74,0x49bcb9);
  b(0,1.01,0,.52,.38,.52,0x88f6cd);
  b(0,.39,0,.77,.15,.77,gold);
  for(const s of [-1,1]){
    b(.38*s,.75,.04,.04,.22,.25,light);
    b(.04,.75,.38*s,.25,.22,.04,light);
  }
  for(let i=0;i<6;i++) b(Math.sin(i+t)*.57,.5+(t*.4+i*.36)%1,Math.cos(i+t)*.6,.058,.08,.058,gold);
}
function stag(b,t,m) {
  const h=1.58+.055*Math.sin(t*1.7)+(m?.panic ? .16:0);
  b(0,.96,0,.59,.62,1.37,0xd3fff9);
  b(0,1.32,.52,.41,.85,.4,0xf2ffff);
  b(0,h+.12,.77,.54,.41,.71,0xffffff);
  b(0,h+.06,1.16,.22,.12,.12,dark);
  for(const s of [-1,1]){
    for(const z of [-.47,.47]) {
      const stride=m?.moving?Math.sin(t*(m.panic?12:4))*s*z:0;
      b(s*.21,.39+.19*Math.max(0,stride),z+stride*.4,.12,.8,.16,0xb6ddff);
    }
    b(.215*s,h+.19,1.12,.084,.085,.07,0x183447);
    b(.267*s,h+.19,.98,.04,.084,.082,0x183447);
    b(.39*s,h+.26,.57,.31,.155,.15,0x9cceff,s*.22);
    b(.34*s,h+.66,.53,.092,.96,.095,light,-s*.44);
    for(let j=0;j<3;j++) b((.36+j*.145)*s,h+.62+j*.21,.54,.36,.075,.08,gold,s*.85);
  }
  for(let i=0;i<14;i++)b(Math.sin(i*7+t)*.91,(i*.3+t*.4)%2.9,Math.cos(i*3+t),.051,.07,.051,0x70f5ff);
}
function airdrop(b,t,phase,found) {
  const y=Math.max(0,(.23-phase)*285);
  const sway=y>0 ? .52*Math.sin(t):0;
  chest((x,h,z,...extra)=>b(x+sway,y+h,z,...extra),found);
  if(y<=0) return;
  for(let i=-4;i<=4;i++){
    b(sway+.42*i,y+3.72-.052*i*i,0,.43,.23,2.1-.07*i*i,i%2?0xff6147:light);
  }
  for(const i of [-1,1]) for(const k of [-1,1]) b(sway+i,y+1.8,k*.42,.05,2.77,.045,0xf7f2ce,-i*.53);
}
