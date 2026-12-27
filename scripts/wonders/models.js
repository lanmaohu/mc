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
function fox(b,t) {
  const fur=0xf17924, bib=0xffedcb;
  // Pause at the cache and turn back along the same trail.
  const u=(t%18)/18, dir=u<.5?1:-1;
  const x=-7+7*Math.min(1,Math.max(0,1.55*(1-Math.abs(2*u-1))-.15));
  const hop=Math.abs(Math.sin(t*6))*.08;
  const f=(a,h,z,w,d,l,c)=>b(x+a*dir,h+hop,z,w,d,l,c);
  f(0,.45,0,.78,.4,.42,fur);
  f(.38,.7,0,.44,.42,.5,fur);
  f(.57,.62,0,.32,.16,.36,bib);
  f(.74,.68,0,.09,.075,.11,dark);
  f(-.54,.58,0,.46,.22,.21,fur);
  f(-.84,.69,0,.2,.23,.21,bib);
  for(const s of [-1,1]) {
    f(.6,.75,s*.14,.055,.09,.06,dark);
    f(.37,.98,s*.17,.14,.19,.13,dark);
    f(.38,.93,s*.17,.16,.13,.15,fur);
    for(const l of [-1,1]) f(l*.23+.085*Math.sin(t*6+s*l*2),.17,s*.13,.13,.32,.13,dark);
  }
}
function falls(b,t) {
  // Water surface, three descending sheets, foam and spray.
  for(let i=-2;i<=2;i++) b(0,.94,i,Math.abs(i)===2?3:5,.105,.995,0x52dbe5,0,true);
  for(let i=-3;i<=3;i++) {
    const x=i*.58, h=7.98-Math.abs(i)*.035;
    b(x,1+h/2,-1.24,.61,h,.42,i%2?0x61d9fc:0x339ddd,0,true);
    b(x,h+.93,-1.72,.61,.16,1.24,0x93eeff,0,true);
    for(let k=0;k<4;k++) {
      const h=8.55-((t*5.7+Math.abs(i)*.51+k*1.85)%7.4);
      b(x+.13*Math.sin(k+i),h,-1.001,.1,.41+k*.14,.04,0xe4fdff,0,true);
    }
    b(x,1.12+.08*Math.sin(t*6+i),-.81,.69,.32,.65,0xe4ffff,0,true);
  }
  for(let i=1;i<=26;i++){
    const f=(t*.85+i*.613)%1;
    b(Math.sin(i*2.1)*2.18,1+3*f*(1-f),-.78+f*1.27,.14,.13,.14,0xe6ffff,0,true);
  }
}
function rainbow(b) {
  const bands=[0xd18aff,0x8571ff,0x489eff,0x60f493,0xffec7a,0xff964a,0xff5e70];
  for(let i=0;i<56;i++) {
    const a=Math.PI*(i+.5)/56;
    for(let j=0;j<7;j++) {
      const r=13+.34*j;
      b(14-r*Math.cos(a),r*Math.sin(a),0,.38,.89,.2,bands[j],-a,true);
    }
  }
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
export function drawScene(b,p,t,clock,found) {
  switch(p.kind) {
  case 'air': return airdrop(b,t,clock.timeOfDay,found);
  case 'egg': if(!found) eggModel(b,t); break;
  case 'deer': return stag(b,t);
  case 'moon': {
    const h=.52+.45*Math.max(0,Math.sin(t*3));
    b(0,h,0,.46,.45,.62,0xcab2ff);
    b(0,h+.25,.3,.47,.44,.39,0xfffbff);
    for(const s of [-1,1]){
      b(s*.12,h+.67,.26,.12,.49,.11,0xfcdaff,s*.13);
      b(s*.12,h+.26,.5,.067,.067,.045,dark);
    }
    if(!found) b(.55,.35,.48,.24,.51,.31,light,.65);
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
      b(0,.91,j,half*2+1,.12,1,j%2?0x28ddc2:0x29bede,0,true);
    }
    for(const [x,z] of [[-4,-3],[5,-1],[-2,5]]) {
      for(const i of [-1,1]) b(x+i*.65,6.2,z,.43,.46,.41,0x995827);
    }
    for(let i=0;i<12;i++){
      const s=(i*.21+t*.8)%1;
      b(Math.sin(i*5)*s,1+5*s*(1-s),Math.cos(i*5)*s,.11,.14,.11,0xb8fff8);
    }
    break;
  case 'turtle': {
    const wave=.06*Math.sin(t*2);
    b(0,.76,0,1.98,.29,2.02,0x235749);
    if(!p.showOre) b(0,.99,0,1.6,.16,1.6,0x4e9264);
    else for (const i of [-1,0,1]) {
      b(.2*i,1.17,0,.2,i ? .34:.57,.3,0xaa6042,-i*.2);
      b(.23*i,i?1.37:1.51,0,.15,.09,.22,0xffbd8d);
    }
    b(0,1.06+wave,1.15,.68,.55,.67,0x92c065);
    for(const s of [-1,1]){
      b(s*.24,1.14+wave,1.49,.09,.09,.05,dark);
      for(const j of [-1,1]) b(s*1.02,.76+wave,j*.61,.55,.2,.51,0x76a359);
    }
    // Keep a real ore block visible and reachable through the shell.
    for(let i=-1;i<=1;i++) for(let j=-1;j<=1;j++) if(i||j)
      b(i*.54,1.05,j*.54,.48,.15,.48,0x30694b);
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
  case 'cap':
    for(let i=0;i<12;i++) b(Math.sin(i*3)*2,(i*.32+t*.42)%2,Math.cos(i*3)*2,.11,.11,.11,0xffdf8e);
    break;
  case 'wings':
    for(let i=0;i<7;i++) butterfly(b,3*Math.sin(i*5+t*.51),1.5+.37*Math.sin(i+t),2.7*Math.cos(i*4+t*.61),t+i,
      [0xff3758,0xff9438,0xffeb52,0x9fff65,0x5ce6fd,0x6474fe,0xd693ff][i]);
    if(p.gold) butterfly(b,.58*Math.cos(t),1.6+.2*Math.sin(t),.62*Math.sin(t),t,gold);
    break;
  case 'falls': return falls(b,t);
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
  case 'geode': case 'shard':
    for(const i of [-1,0,1]) {
      const h=(i ? .33:.56)*(p.kind==='shard' ? .65:1.75);
      b(i*.19,h/2,0,.18,h,.2,0x9d57ff,-i*.28);
      b(i*.25,h,0,.12,.13,.12,0xe9ceff,.65);
    }
    break;
  case 'bow':
    rainbow(b);
    if(p.prize) chest(b,found);
    else b(0,.68+.12*Math.sin(t*2),0,.26,.38,.26,0xffe398,.78);
    break;
  case 'meteor': return meteor(b,t,clock.timeOfDay);
  case 'fox':
    fox(b,t);
    chest(b,found);
    break;
  case 'beetle': {
    const y=1.08+.19*Math.sin(t*2.2);
    b(0,y,0,.36,.28,.5,0x492a16);
    b(0,y,.26,.31,.28,.21,0xf7a42f);
    for(const s of [-1,1]){
      b(s*.135,y+.085,0,.22,.24,.46,gold,s*.15);
      b(s*.092,y+.04,.37,.055,.076,.055,dark);
      b(s*.16,y+.22,.31,.046,.24,.045,dark,-s*.45);
      b(s*.34,y+.17,-.09,.3,.045,.3,light,s*Math.sin(t*17)*.45);
      for(const j of [-1,0,1]) b(s*.24,y-.11,j*.14,.12,.065,.07,0x653b21);
    }
    for(let i=0;i<6;i++) b(.65*Math.cos(i*5+t),y+Math.sin(t+i*4)*.58,.55*Math.sin(i*5+t),.06,.09,.06,light);
  }
  }
}

export function hatchling(b,t,big=false,ride=false) {
  // Body, articulated tail, horns, saddle, legs and flapping paired wings.
  const scale=ride ? .93 : big?1.14:.57;
  const teal=0x21b9aa, ink=0x115570, crest=0xffcf5c;
  const bob=ride ? .08*Math.sin(t*5):.28+.16*Math.sin(t*3);
  const part=(x,y,z,w,h,d,c,r=0)=>b(x*scale,(y+bob)*scale,z*scale,w*scale,h*scale,d*scale,c,r);
  part(0,.65,0,.77,.66,1.5,teal);
  part(0,.53,.1,.6,.52,1.46,0xffd698);
  part(0,1.04,.64,.55,.94,.6,teal);
  part(0,1.42,1.01,.82,.58,.84,teal);
  part(0,1.25,1.57,.65,.34,.51,0x90e2ad);
  if(ride)part(0,1,0,.85,.14,.7,0x783540);
  for(let i=0;i<5;i++) part(.15*Math.sin(i+t*2),.65+.04*i,-.8-i*.235,.51-i*.08,.41-i*.064,.38,i===4?crest:teal);
  for(const s of [-1,1]){
    part(s*.26,1.47,1.45,.095,.14,.055,0x102140);
    part(s*.28,1.85,.86,.12,.38,.13,crest,-s*.25);
    for(const z of [-.49,.49])part(s*.34,.27,z,.2,.46,.23,ink);
    for(let i=0;i<5;i++){
      const flap=Math.sin(t*4)*.14*i;
      part(s*(.54+i*.23),1.05+i*.13+flap,-.01,.26,.13,1.2-.14*i,i===4?crest:ink);
      part(s*(.54+i*.23),1.05+i*.13+flap,-.1,.27,.14,.84-.13*i,0x75efc3);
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
function stag(b,t) {
  const h=1.58+.055*Math.sin(t*1.7);
  b(0,.96,0,.59,.62,1.37,0xd3fff9);
  b(0,1.32,.52,.41,.85,.4,0xf2ffff);
  b(0,h+.12,.77,.54,.41,.71,0xffffff);
  b(0,h+.06,1.16,.22,.12,.12,dark);
  for(const s of [-1,1]){
    for(const z of [-.47,.47]) b(s*.21,.39,z,.12,.8,.16,0xb6ddff);
    b(.19*s,h+.19,1.12,.06,.08,.06,0x183447);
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
