import {isSolidBlockId} from '../voxelTerrain.js';
import {BEDROCK_Y} from '../worldBounds.js';

// Read current terrain, not the copy from before the match.
export function returnSpot(pos,height,read,ceiling){
  const base=Math.floor(pos.y-height+.04);
  const ok=(x,floor,z)=>{
    if(floor<BEDROCK_Y||floor>=ceiling)return false;
    if(!isSolidBlockId(read(Math.round(x),floor,Math.round(z))))return false;
    for(const dx of [-.4,.4])for(const dz of [-.4,.4]){
      for(const y of [floor+1,floor+2]){
        if(isSolidBlockId(read(Math.round(x+dx),y,Math.round(z+dz))))return false;
      }
    }
    return true;
  };
  if(ok(pos.x,base,pos.z)&&Math.abs(pos.y-height-base-.5)<.3)return pos;
  const center={x:Math.round(pos.x),z:Math.round(pos.z)};
  for(const from of [center,{x:32,z:32}]){
    for(let r=0;r<=6;r++){
      for(let x=from.x-r;x<=from.x+r;x++)for(let z=from.z-r;z<=from.z+r;z++){
        if(Math.max(Math.abs(x-from.x),Math.abs(z-from.z))!==r)continue;
        if(from===center){
          for(const dy of [0,1,-1,2,-2,3,-3]){
            if(ok(x,base+dy,z))return {x,y:base+dy+height+.52,z};
          }
        }else{
          for(let y=ceiling-1;y>=BEDROCK_Y;y--)if(ok(x,y,z))return {x,y:y+height+.52,z};
        }
      }
    }
  }
  return {x:32,y:ceiling+height+.5,z:32};
}
