import { isSolidBlockId } from '../voxelTerrain.js';
import { RAINBOW_MS } from '../weatherSchedule.js';

const clamp=n=>Math.min(1,Math.max(0,n));
export function arcLight(phase,remaining=RAINBOW_MS/2) {
  const sun=phase<.6 ? (.12+phase/.6*.88)*Math.PI : (1+(phase-.6)/.4)*Math.PI;
  const fade=clamp(Math.min(remaining/4200,(RAINBOW_MS-remaining)/2600));
  return {yaw:.73*Math.cos(sun)+.22*(.5-remaining/RAINBOW_MS), alpha:.69*fade*fade*(3-2*fade)};
}

export function rainbow(b,clock,sky) {
  const {yaw,alpha}=arcLight(clock.timeOfDay,sky?.rainbowRemaining);
  const bands=[0xd18aff,0x8571ff,0x489eff,0x60f493,0xffec7a,0xff964a,0xff5e70];
  for(let i=0;i<56;i++) {
    const a=Math.PI*(i+.5)/56;
    for(let j=0;j<7;j++) {
      const r=13+.34*j, u=14-r*Math.cos(a);
      b(u*Math.cos(yaw),r*Math.sin(a),-u*Math.sin(yaw),.36,.87,.2,bands[j],-a,true,alpha,yaw);
    }
  }
}

// Join adjacent water cells, leaving dry gaps where players dug out the
// basin or built over it. This is decorative water, with no terrain writes.
export function poolRow(b,read,z,half,y,h,color) {
  let start=-half;
  for(let x=-half;x<=half+1;x++) {
    if(x<=half && (!read || (isSolidBlockId(read(x,0,z)) && !isSolidBlockId(read(x,1,z))))) continue;
    if(x>start) b((start+x-1)*.5,y,z,x-start,h,.995,color,0,true);
    start=x+1;
  }
}

function flowFloor(read,x) {
  if(!read) return 1;
  if(read(x,8,-2)!==3 || isSolidBlockId(read(x,9,-2))) return 9;
  for(let y=9;y>1;y--) if(isSolidBlockId(read(x,y,-1))) return y;
  return 1;
}

export function falls(b,t,glow,read) {
  const floors=[];
  for(let i=-2;i<=2;i++) {
    poolRow(b,read,i,Math.abs(i)===2?1:2,.94,.105,0x52dbe5);
    floors.push(flowFloor(read,i));
  }
  for(let i=-3;i<=3;i++) {
    const x=i*.57, phase=i*1.67+t*1.8;
    const floor=floors[Math.round(x)+2];
    if(floor>=9) continue;
    b(x,8.94,-1.72,.61,.16,1.24,0x93eeff,0,true);
    for(let k=0;k<5;k++) {
      const width=.5+.068*k+.115*Math.sin(phase-k*.86);
      const shift=.085*Math.sin(phase-k*.75);
      const top=8.16-1.57*k+.825;
      const height=Math.min(1.65,top-floor);
      if(height>0) b(x+shift,top-height/2,-1.25+k*.043,width,height,.43,i%2?0x61d9fc:0x339ddd,0,true);
      const drop=8.75-((t*6+i*.32+k*1.5+7.5)%7.5);
      if(drop>floor+.4) b(x+shift,drop,-.82,.06+.06*Math.sin(k+i)**2,.35+k*.1,.035,0xe4fdff,0,true);
    }
    b(x,floor+.15+.05*Math.sin(t*6+i),-.71,.78,.3,.73,0xd1f9ff,0,true,.55);
    const f=(t*.44+i*.37+2)%1;
    glow?.(x+.3*Math.sin(phase),floor+.3+f*1.8,-.3+f,2.3+f,0x9ceaff,.21*(1-f));
  }
  for(let i=1;i<=44;i++){
    const f=(t*(.74+i%4*.09)+i*.613)%1;
    const x=Math.sin(i*2.1)*(2.05+.42*f);
    const floor=floors[Math.round(x)+2];
    if(floor>=9) continue;
    b(x,floor+(3+i%4)*f*(1-f),-.78+f*(1+i%3*.45),
      .115,.15,.105,0xe6ffff,f,true,.9-f*.48);
  }
}

function mushrooms(b,p,t,night,read,glow) {
  for(const [x,z,color] of [[0,0,0x43deff],[-8,-5,0xff8cca],[7,6,0xffb540],[-6,7,0x996bff]]) {
    let base=1-p.y;
    while(base<0 && read(x,base+1,z)!==48) base++;
    if(base===0 || !isSolidBlockId(read(x,base,z))) continue;
    const floor=base;
    // Drop the halo onto the surrounding terrain, even on a sloping hillside.
    if(night) {
      for(const s of [-1,1]) {
        const dx=x+s*2;
        let y=base+1;
        while(y>=base-1 && !read(dx,y,z)) y--;
        if(Math.abs(y-base)<2) glow(dx,y+.03,z,6.8,color,.31+.04*Math.sin(t+x),true);
      }
      glow(x,floor+1.4,z,5,color,.18);
    }
    for(let i=0;i<12;i++) {
      const a=i*2.4+t*.32, f=(i*.32+t*.085)%1;
      const cx=x+Math.cos(a)*(1+i%3), cz=z+Math.sin(a)*(1+i%3);
      const y=floor+.24+f*5, w=.045+.075*Math.sin(f*Math.PI);
      b(cx,y,cz,w,w,w,night?color:0xffdf8e,t+i);
      if(night && i%3===0) glow(cx,y,cz,.65,color,.6);
    }
  }
}

function vine(b,x,y,z,n,t) {
  for(let j=0;j<n;j++) {
    const u=x+j*.019*Math.sin(t+j*.13+x);
    b(u,y-j*.43,z,.085,.48,.075,0x54853d);
    b(u+(j%2 ? .11:-.11),y-.08-j*.43,z,.26,.19,.17,j%3?0x5bab50:0x9cca55,j%2?-.47:.47);
  }
}

function elder(b,t,read) {
  // Leave the real hollow, doorway and spiral stair free.
  for(const s of [-1,1]){
    const trunk=1+3*s;
    if(read(trunk,-6,2)!==6) continue;
    for(const z of [-3,1,2]) {
      for(let j=0;j<5;j++) {
        const h=3.1/(1+j*.94);
        b(trunk+s*(.48+j*.77),-11+h/2,z+j*.47,1.17,h,1.15,0x63412a,s*.12);
      }
      for(let j=0;j<4;j++) {
        b(trunk+s*(.6+j*.97),-4.4+j*.99,z,1.55,2.23-j*.2,1.45,0x75462d,-s*.74);
      }
      b(trunk+s*4,-.65,z,3.35,1.76,3.4,0x428534);
      for(let i=0;i<4;i++) {
        b(trunk+s*(2.52+i*.93),-.47+.49*Math.sin(z+i),z+1.59,1,1.29,1.1,i%2?0x488526:0x589737);
        b(trunk+s*(.51+i*.93),-4+i*.91,z+.74,.23,1.82,.18,0x573820,-s*.74);
      }
      b(trunk+s*4.52,.65,z,2.5,1.1,2.57,0x64a342);
      vine(b,trunk+s*4.8,-1.42,z+1.51,8+Math.abs(2*z),t);
    }
    b(1+s*1.87,-9.17,2.56,.67,3.82,.32,0x593624);
    b(1+s*.92,-7.67,2.56,2.05,.61,.39,0x925432,-s*.44);
    b(1+s*1.89,-8.77,2.8,.26,.43,.25,0xffcc59);
    for(let j=0;j<4;j++) {
      b(1+s*(2.5+.27*j),-8.1+j*.84,2.55,.21,3.8+j*.62,.19,j%2?0x4a331f:0x66452d,.04*s);
    }
    for(let i=0;i<3;i++) vine(b,1+s*(1.65+i*1.34),-.43,5.52-i*.59,5+i*4,t);
  }
}

function island(b,p,t,read) {
  // Hang vines from the actual rim, following the three playable profiles.
  for(let i=0;i<12;i++) {
    const a=i*Math.PI/6,c=Math.cos(a),s=Math.sin(a);
    let x=0,z=0;
    for(let r=1;r<=8;r++){
      const dx=Math.round(r*c),dz=Math.round(r*s);
      if(read(dx,0,dz)!==1) break;
      x=dx; z=dz;
    }
    if(!x && !z) continue;
    vine(b,x+c*.47,-.26,z+s*.47,5+(i*7+p.shape*3)%11,t);
    const w=.34+(i%4)*.15;
    b(x*1.09,-3.4-i%3+.18*Math.sin(t+i),z*1.09,w,w*1.18,w,0x76778a,t*.22+i);
  }
}

function crystals(b,t,read,glow,facet) {
  for(let i=0;i<18;i++) {
    const a=i*2.4, r=i===0?0:3.3+.62*Math.sin(i*1.9);
    const x=Math.round(Math.sin(a)*r),z=Math.round(Math.cos(a)*r);
    if(![3,47].includes(read(x,0,z))) continue;
    const hanging=i%4===1;
    let y=hanging?1:0;
    if(hanging) while(y<6 && !read(x,y,z)) y++;
    else while(y<3 && read(x,y+1,z)===47) y++;
    if(hanging ? y<2 || y>=6 || !isSolidBlockId(read(x,y,z)) : read(x,y+1,z)) continue;
    const k=hanging?-1:1, base=hanging?y-1:y;
    const clearance=read(x,y+2*k,z) ? .78 : 1.68;
    const h=Math.min(clearance,.5+1.18*(.5+.5*Math.sin(i*3.47)));
    for(const s of [-1,0,1]) {
      const size=s?h*.55:h, w=s?.23:.36;
      const cx=x+s*.24, cy=base+k*size*.4;
      b(cx,cy,z,w,.8*size,w,s?0x743eca:0xa561ff,-s*k*.27,true,.84);
      facet(cx+s*.085,base+k*size*.78,z,w*1.48,size*.73,w*1.48,0xd9afff,-s*k*.24);
      b(cx-.06,cy,z+w*.505,.035,size*.61,.026,0xdec5ff,-s*k*.27);
    }
    const pulse=.5+.5*Math.cos(t*2+i);
    glow(x,base+k*h*.7,z,2.6,0x995aff,.25+.2*pulse);
    const u=x+.29*Math.sin(t+i);
    b(u,base+k*h,z+.19,.055,.08+pulse*.17,.05,0xfbf0ff);
    b(u,base+k*h,z+.19,.08+pulse*.11,.043,.05,0xeaccff);
  }
}

function bones(b,p,read) {
  for(let i=-4;i<=4;i+=2) for(const s of [-1,1]) {
    const x=i-1, z=3*s-1;
    const v=z+s*1.15;
    if(read(x,4,z)===49) {
      const tilt=p.pose===2?-1:0;
      if(read(x+tilt,6,z-s)===49) {
        b(x+tilt,5.92,z-1.64*s,.67,.62,1.22,0xdcc69e,tilt*.32);
      }
    } else if(read(x,1,z)===49) {
      b(x-.52,.31,v-.56*s,.58,1.83,.65,0xdbc59e,-s*1.19);
    } else continue;
    b(x+.64,.04,v,1.38+p.pose*.23,.48,.57,0xddc79f,.19);
    b(x-.35,.07,v+.33*s,.53,.46,.33,0xf1deb8,-.22);
  }
}

export function landscape(p,t,clock,fx) {
  const {box,read,glow,facet}=fx;
  switch(p.kind) {
    case 'cap': return mushrooms(box,p,t,clock.timeOfDay>=.6,read,glow);
    case 'elder': return elder(box,t,read);
    case 'isle': return island(box,p,t,read);
    case 'geode': return crystals(box,t,read,glow,facet);
    case 'bones': return bones(box,p,read);
  }
}
