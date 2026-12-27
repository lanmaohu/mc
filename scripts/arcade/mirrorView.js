// Mirror sprites are upright, with the true image echoed across the water.
// The same geometry faces each viewer, keeping the clue visible from behind.
export function drawMirror(view,m){
  const s=m.journey;
  view.scene?.background?.set(0x151d46);
  view.scene?.fog?.color?.set(0x151d46);
  const box=view.box.bind(view);
  box(0,0,0,0x163559,29,1,29);
  for(let i=-14;i<=14;i++){
    box(i,.505,0,0x23537c,.03,.012,29);
    box(0,.505,i,0x23537c,29,.012,.03);
  }
  for(let i=0;i<36;i++){
    const a=i*Math.PI/18,x=21*Math.sin(a),z=21*Math.cos(a);
    const h=5+(i*5)%9;
    box(x,h/2,z,0x293666,4,h,4,a);
    box(x,h,z,0x77b1ce,3,.24,3,a);
    box(x*.88,2+.5*Math.sin(a+s.now/850),z*.88,0x89e1ee,.18,.18,.18);
  }
  for(let n=-5;n<=5;n++)box(0,7+n*.6,-15,0xffeab2,1.2*Math.sqrt(30-n*n),.61,.32);
  for(const e of s.mirror.targets){
    const yaw=Math.atan2(m.me.x-e.x,m.me.z-e.z),c=Math.cos(yaw),u=Math.sin(yaw);
    const part=(x,y,z,color,w,h,d)=>box(e.x+c*x+u*z,.5+y,e.z+c*z-u*x,color,w,h,d,yaw);
    const lift=.05*Math.sin(s.now/400+e.x);
    part(0,.9+lift,0,0x547db8,1.28,1.28,.64);
    part(0,1.9+lift,0,0xccf5fa,1.05,.8,.75);
    part(0,2.35+lift,0,0xf6c966,1.29,.15,.88);
    part(0,1.02+lift,.35,0xf7da70,.18,1.04,.1);
    for(const side of [-1,1]){
      part(side*.28,1.91+lift,.39,0x102947,.16,.18,.08);
      part(side*.74,1.2+lift,0,0x85c8ec,.24,.72,.58);
    }
    if(e.reflection){
      part(0,.05,.89,0x4196c6,1.28,.04,.98);
      part(0,.05,1.75,0x81d9ff,1.05,.04,.65);
      part(0,.05,2.18,0xffde78,1.28,.05,.13);
      for(const side of [-1,1])part(side*.28,.09,1.76,0x102947,.16,.04,.15);
      for(let i=0;i<3;i++)part(.12*Math.sin(i+s.now/230),.09,.64+i*.54,0xb8f8ff,1.65,.02,.04);
      view.label(e.x,3.45,e.z,'≈ 倒影 ≈',.45);
    }
  }
}

export function drawGold(view,p,time){
  const style=p.goldStyle??(p.relic==='gold'||p.loadout?.includes('gold')?1:0);
  if(!style)return;
  const y=p.y+1.65-(p.crouch?.27:0);
  view.box(p.x,y,p.z,0xffce31,.71,.1,.71,p.yaw);
  if(style<2)return;
  for(const offset of [-.48,0,.48]){
    const a=p.yaw+offset;
    view.box(p.x-.39*Math.sin(a),y+(offset?.06:.13),p.z-.39*Math.cos(a),0xfff2ba,.13,.13,.1,a);
  }
  if(style===3)for(let i=0;i<4;i++){
    const a=time/420+i*.25;
    view.box(p.x+.49*Math.sin(a),y+.1*Math.cos(a),p.z+.49*Math.cos(a),0xffec75,.1,.1,.1,a);
  }
}
