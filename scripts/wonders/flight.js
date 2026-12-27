const clamp=(n,limit)=>Math.min(limit,Math.max(-limit,n));
const angle=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));

// Test the body volume against current blocks, including leaves, overhangs
// and player edits. This never changes the owner's movement or collision.
export function clearBody(solid,x,y,z,big) {
  const r=big ? .76:.48;
  for(let i=Math.round(x-r);i<=Math.round(x+r);i++)
    for(let k=Math.round(z-r);k<=Math.round(z+r);k++)
      for(let j=Math.round(y+.1);j<=Math.round(y+(big?2.5:1.36));j++)
        if(solid(i,j,k)) return false;
  return true;
}

function spawn(rider,solid) {
  const {x,y,z,yaw,big}=rider;
  for(let lift=0;lift<=3;lift++) for(const offset of [-.59,.59,-1.4,1.4,2.5,-2.5,0,Math.PI]) {
    const a=yaw+offset;
    const u=x+Math.sin(a)*(big?3.8:3),v=z+Math.cos(a)*(big?3.8:3);
    if(clearBody(solid,u,y+lift,v,big))
      return {x:u,y:y+lift,z:v,ownerX:x,ownerY:y,ownerZ:z,yaw:a+Math.PI,idle:0,turn:0,big,ride:false};
  }
}

// Slide around the obstruction on the same side across ticks. If the route
// closes, gain altitude in place. Never jump across a blocked sample.
function glide(m,rider,dt,t,solid) {
  const {x,y,z,big}=rider;
  if(!m || m.ride || m.big!==big || Math.hypot(x-m.x,y-m.y,z-m.z)>12 ||
      !clearBody(solid,m.x,m.y,m.z,big)) return spawn(rider,solid);
  const gap=Math.hypot(x-m.x,z-m.z), range=big?3.6:2.75;
  m.idle=Math.hypot(x-m.ownerX,y-m.ownerY,z-m.ownerZ)<.038 ? m.idle+dt : 0;
  m.ownerX=x; m.ownerY=y; m.ownerZ=z;
  m.play=m.idle>1.25 && gap<range+1;
  const bearing=Math.atan2(x-m.x,z-m.z);
  const forward=clamp((gap-range)*2.2,7);
  const side=m.play?1.02*Math.cos(t*1.22):0;
  const heading=bearing+Math.atan2(side,forward);
  const travel=Math.min(.69,Math.hypot(forward,side)*dt);
  const targetY=y+(m.play ? .37*(1+Math.sin(t*2.35)):0);
  const rise=clamp(targetY-m.y,dt*4);
  const sign=m.side||1;
  let moved=false;
  const turns=m.side?[0,sign*.77,sign*1.57,sign*2.11]:[0,.77,-.77,1.57,-1.57];
  for(const turn of turns){
    const dx=travel*Math.sin(heading+turn),dz=travel*Math.cos(heading+turn);
    for(const dy of [(turn||m.side) && rise<0?0:rise,0]){
      if(!clearBody(solid,m.x+dx*.5,m.y+dy*.5,m.z+dz*.5,big)||
          !clearBody(solid,m.x+dx,m.y+dy,m.z+dz,big)) continue;
      m.x+=dx; m.z+=dz; m.y+=dy;
      if(turn) m.side=Math.sign(turn);
      else if(travel>.08) m.side=0;
      moved=true;
      break;
    }
    if(moved) break;
  }
  if((!moved || m.side && gap>range+1) && m.y<y+2.6 &&
      clearBody(solid,m.x,m.y+dt*3,m.z,big)) m.y+=dt*3;
  if(gap<range+.65) m.side=0;
  m.turn=clamp(angle(m.yaw,bearing),dt*4.5);
  m.yaw+=m.turn;
  return m;
}

export function flight(previous,rider,dt,t,solid) {
  if(!rider.ride) return glide(previous,rider,dt,t,solid);
  const {x,y,z,yaw,ground}=rider;
  const m=previous?.ride?previous:{yaw,y,ground,ride:true,bank:0,pitch:0,land:0,air:0};
  const delta=angle(m.yaw,yaw);
  m.yaw+=clamp(delta*(1-Math.exp(-10*dt)),dt*6.7);
  const follow=1-Math.exp(-9*dt);
  m.bank+=(clamp(-delta*.46,.32)-m.bank)*follow;
  m.pitch+=(clamp((y-m.y)*.74,.22)-m.pitch)*follow;
  m.land=ground && !m.ground?1:Math.max(0,m.land-dt*2.8);
  m.air+=((ground?0:1)-m.air)*follow;
  m.ground=ground;
  m.x=x;m.y=y;m.z=z;
  return m;
}

export function dragonSeat(joints,pose) {
  const body=joints.bodyGroup;
  if(!pose) {
    body.position.y=body.rotation.z=body.rotation.x=0;
    joints.leftArmPivot.rotation.x=joints.rightArmPivot.rotation.x=0;
    joints.leftLegPivot.rotation.x=joints.rightLegPivot.rotation.x=0;
    return;
  }
  body.position.y=.24-.12*pose.land;
  body.rotation.z=pose.bank*.64;
  body.rotation.x=.15-pose.pitch;
  joints.leftLegPivot.rotation.x=joints.rightLegPivot.rotation.x=-1.22;
  joints.leftArmPivot.rotation.x=-.79;
  joints.rightArmPivot.rotation.x=-.79;
}
