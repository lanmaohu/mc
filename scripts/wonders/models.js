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
  case 'bloom':
    for(let i=0;i<7;i++) butterfly(b,3*Math.sin(i*5+t*.51),1.5+.37*Math.sin(i+t),2.7*Math.cos(i*4+t*.61),t+i,i%2?0x8be9fe:0xf592ff);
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
