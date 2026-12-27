import { landmarks } from './landmarks.js';
import { inPark } from '../snow/layout.js';

// Freeze the pre-upgrade edit footprint once. Subsequent edits inside a grotto
// must not make the entire mountain disappear on the next load.
export function preserveChunks(saved, changes, offline = false) {
  if (Array.isArray(saved)) return saved;
  const origins = new Set();
  if (offline) {
    for (const key of Object.keys(changes)) origins.add(key.split(',', 2).join(','));
  } else {
    for (const {x,z} of changes.values()) origins.add([32*Math.floor(x/32),32*Math.floor(z/32)].join(','));
  }
  return [...origins];
}

// Pre-wonders saves keep their existing exclusions. In a first-generation
// wonder world, keep the old landmark solids wherever players have edited.
// Persist this decision once, so future edits cannot change the terrain.
export function preserveLayout({wildPreserve,wildVersion},changes,offline=false) {
  if(!Array.isArray(wildPreserve) || wildVersion>=2) return preserveChunks(wildPreserve,changes,offline);
  const old=new Set(wildPreserve);
  for(const key of preserveChunks(null,changes,offline)) if(!old.has(key)) old.add('v1:'+key);
  return [...old];
}

// All shapes stay within their own chunk. No calls to the base terrain RNG.
export function shapeWilds(t, hash) {
  const {x:ox,z:oz} = t.position;
  const {seed,terrain:{waterOffset:water}} = t.params;
  const sites = [];
  if (t.size.width!==32 || t.size.height!==32 || inPark(ox+16,oz+16,33)) return sites;
  const roll = n=>hash(seed,ox,n+600,oz);
  const id = (x,y,z)=>t.getBlock(x,y,z)?.id;
  const set = (x,y,z,b)=>t.setBlockId(x,y,z,b);
  const floor = (x,z)=>{
    for (let y=30;y>=0;y--) if (id(x,y,z)) return y;
    return -1;
  };
  const site = (kind,x,y,z,props={})=>sites.push({kind,x:ox+x,y,z:oz+z,base:id(x,y,z),...props});
  const natural = [1,8,10,14];
  const cx = 16, cz = 16;
  const ground = (x,z)=>{
    const h=floor(x,z);
    return h>water && natural.includes(id(x,h,z)) ? h : -1;
  };
  const randomSpot = (salt,valid,action,tries=32)=>{
    for (let j=0;j<tries;j++) {
      const x=3+Math.floor(roll(salt+j*2)*26), z=3+Math.floor(roll(salt+j*2+1)*26);
      const y=floor(x,z);
      if (valid(x,y,z) && !sites.some(p=>Math.hypot(p.x-ox-x,p.z-oz-z)<4)) {
        action(x,y,z);
        return;
      }
    }
  };
  const land = (x,y,z)=>y>water && natural.includes(id(x,y,z));
  const preserved = t.params.wildPreserve?.includes(ox+','+oz);
  const central = Math.hypot(ox-16,oz-16)<46;
  const landmark = Math.abs(Math.abs(ox-16)-69)<26 && Math.abs(oz-16)<26 ||
    Math.abs(Math.abs(oz-16)-69)<26 && Math.abs(ox-16)<26;
  const large = !preserved && !central && !landmark;
  const style = roll(1);
  let h = ground(cx,cz);
  const each = (r,fn)=>{
    for (let i=-r;i<=r;i++) for(let j=-r;j<=r;j++) fn(cx+i,cz+j,i,j,Math.hypot(i,j));
  };
  if (large && h>water && h<19 && style<.13) {
    // A horseshoe of stepped rock, fed by a spring. A second entrance is
    // intentionally absent. The walk-through curtain faces south.
    const cave = roll(2)<.63;
    each(10,(x,z,i,j)=>{
      const d = Math.hypot(i*.92,j+2);
      const roof = Math.round(9.8-d*.95+hash(seed,x+ox,690,z+oz)*1.8);
      if (d>8.4 || j>2) return;
      const lip = j===2 && Math.abs(i)<=2;
      const top = h+(lip?7:Math.max(1,roof));
      for(let y=0;y<=Math.max(top,floor(x,z));y++) {
        const door = Math.abs(i)<=1 && j>=0 && j<=2;
        const room = i*i+(j+2)**2<=14;
        if (y<h && id(x,y,z)) continue;
        const open = cave && (door||room) && y>h && y<=h+(door?3:4);
        set(x,y,z,open||y>top ? 0 : y===top && !lip ? 1 : 3);
      }
    });
    each(8,(x,z,i,j)=>{
      if (j<3 || i*i+(j-4)**2>18) return;
      const pond = i*i+(j-4)**2<8;
      for (let y=0;y<=Math.max(h,floor(x,z));y++) {
        if(y<h && id(x,y,z)) continue;
        set(x,y,z,y>h || pond && y===h ? 0 : pond ? 3 : 1);
      }
    });
    // Walkable steps to the south, even when the cliff faces a steep valley.
    for(let i=-1;i<=1;i++) {
      let walking=h;
      for(let j=8;j<=14;j++) {
        const x=16+i,z=16+j,old=floor(x,z);
        walking=Math.max(water+1,walking-1,Math.min(walking+1,old));
        for(let y=old+1;y<walking;y++) set(x,y,z,2);
        set(x,walking,z,1);
        for(let y=walking+1;y<=old;y++) set(x,y,z,0);
      }
    }
    site('falls',16,h-1,20,{height:8});
    if (cave) {
      for(const [x,z] of [[13,16],[19,16],[15,11],[17,11]]) set(x,h+2,z,46);
      set(14,h+1,15,3);
      set(16,h+1,12,3);
      set(16,h+2,11,46);
      set(18,h+1,15,45);
      site('grotto',16,h,14);
    }
  } else if (large && style<.32 && h>=water+7) {
    const y0=h-6;
    each(5,(x,z,i,j,d)=>{
      if (d>4.65) return;
      const tall=5-Math.floor(d*.6);
      for(let y=1;y<=tall;y++) set(x,y0+y,z,0);
      set(x,y0,z,3);
      if (d>3 && hash(seed,ox+x,691,oz+z)<.38) {
        const n=hash(seed,x+ox,692,z+oz)<.35?2:1;
        for(let k=1;k<=n;k++) set(x,y0+k,z,47);
      }
      if (d>2 && hash(seed,ox+x,693,oz+z)<.18) set(x,y0+tall,z,47);
    });
    set(16,y0,16,47);
    site('geode',16,y0,16);
    // Violet fragments on the surface mark the shaft, not the treasure itself.
    site('shard',16,h,16);
  }
  if (large && style>=.32) landmarks({h,id,set,each,roll,site,style,floor,water,
    original:t.params.wildPreserve?.includes('v1:'+ox+','+oz)});
  if (roll(3)<.24) randomSpot(100,(x,y,z)=>land(x,y,z)&&[1,14].includes(id(x,y,z)) &&
    x>=9 && x<=23 && z>=9 && z<=23,(x,y,z)=>site('bloom',x,y,z));
  if (roll(4)<.15) randomSpot(200,(x,y,z)=>land(x,y,z)&&x>9&&
    Array.from({length:8},(_,i)=>ground(x-i,z)===y).every(Boolean),
    (x,y,z)=>site('fox',x,y,z),48);
  if (roll(5)<.042) randomSpot(300,land,(x,y,z)=>site('beetle',x,y,z));
  if (roll(6)<.36) randomSpot(400,land,(x,y,z)=>site('meteor',x,y,z));
  if (roll(7)<.19) randomSpot(500,land,(x,y,z)=>site('bow',x,y,z,{prize:roll(8)<.45}));
  const meadow=sites.find(p=>p.kind==='bloom');
  if(meadow) site('wings',meadow.x-ox,meadow.y,meadow.z-oz,{gold:roll(9)<.16});
  randomSpot(600,(x,y,z)=>y>water && id(x,y,z)===10,(x,y,z)=>site('aurora',x,y,z));
  if(roll(10)<.36) randomSpot(700,(x,y,z)=>y===water-1 && id(x,y,z)===8,(x,y,z)=>{
    const ore=large && roll(11)<.57;
    if(ore) set(x,y+1,z,5);
    site('turtle',x,y,z,{ore});
  },60);
  if(roll(12)<.19) randomSpot(800,land,(x,y,z)=>site('air',x,y,z));
  if(roll(13)<.53) randomSpot(900,(x,y,z)=>y===water-1 && id(x,y,z)===8,
    (x,y,z)=>site('bottle',x,y,z,{note:Math.floor(roll(24)*3)}),72);
  if(roll(14)<.028) randomSpot(1100,land,(x,y,z)=>site('egg',x,y,z));
  if(roll(15)<.24) randomSpot(1200,(x,y,z)=>land(x,y,z) && id(x,y,z)!==8 &&
    [1,-1,2,-2,3,-3].some(i=>[6,11].includes(id(x+i,y+1,z))||[6,11].includes(id(x,y+1,z+i))),
    (x,y,z)=>site('deer',x,y,z),72);
  if(roll(16)<.30) randomSpot(1400,land,(x,y,z)=>site('moon',x,y,z));
  if(large && roll(17)<.15) randomSpot(1500,(x,y,z)=>land(x,y,z) &&
    y>water+1 && [4,5,46].includes(id(x,y-1,z)),(x,y,z)=>{
      set(x,y-1,z,51);
      site('luck',x,y-1,z);
    },220);
  return sites;
}
