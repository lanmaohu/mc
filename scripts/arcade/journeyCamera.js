import { eye, look, lineOfSight } from './motion.js';

// Preferences are deliberately local. They never enter player input, saves
// or network snapshots.
const key='mc.journey.thirdPerson';
export function readPerspective(){
  try{return globalThis.localStorage?.getItem(key)==='1';}
  catch{return false;}
}
export function savePerspective(enabled){
  try{globalThis.localStorage?.setItem(key,enabled?'1':'0');}
  catch{/* Private browsing: retain the in-memory preference for this match. */}
}

// The raised boom must not let the player peek over or around a pillar.
// Use the same eye ray and solid cells as arcade target selection.
export function eyeVisible(s,p,e){
  if(!s.pillars.length)return true;
  return lineOfSight(p,e,(x,y,z)=>y>0&&y<=2&&s.pillars.some(o=>Math.hypot(x-o.x,z-o.z)<=o.radius));
}

// A friendly character can occupy the same tile as the local camera.
// Test the actual camera position, including a boom shortened by a wall.
export function insideCompanion(camera,feet){
  return Math.hypot(camera.x-feet.x,camera.z-feet.z)<.78 &&
    camera.y>=feet.y-.1&&camera.y<feet.y+2.25;
}

function clipped(s,x,y,z){
  return Math.abs(x)>14.3||Math.abs(z)>14.3||y<.75||
    (y<3&&s.pillars.some(o=>Math.max(Math.abs(x-o.x),Math.abs(z-o.z))<o.radius+.2));
}

// Sweep from the eye instead of interpolating through walls. Raise the
// boom and tilt it back towards the eye ray at melee range. Only the render
// camera consumes this pose; attacks still originate at the player's eye.
export function cameraPose(s,p,yaw,pitch,third){
  const origin=eye(p);
  const pose={...origin,yaw,pitch,boom:0};
  if(!third||!s||p.hp<=0)return pose;
  const v=look(yaw,pitch);
  const up=look(yaw,pitch+Math.PI/2);
  const height=.52*Math.cos(pitch);
  for(let i=1;i<=36;i++){
    const d=i*.1;
    const x=origin.x+d*(up.x*height-v.x);
    const y=origin.y+d*(up.y*height-v.y);
    const z=origin.z+d*(up.z*height-v.z);
    if(clipped(s,x,y,z))break;
    Object.assign(pose,{x,y,z,boom:d,pitch:pitch-Math.atan2(d*height,3.5+d)});
  }
  return pose;
}
