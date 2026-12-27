// The same anchored slots drive the editor, live controls and layout tests.
// Keep the whole upper half free for game state, the warning strip and reticle.
import { clamp } from './motion.js';

const actions=['attack','jump','crouch','dig','place'];
const gear=['shop','bag','bridge','skill','switch','length','undo'];
const slots=[...actions,...gear];
export const layoutKey=wide=>'cloud-arcade.controls.v2.'+(wide?'landscape':'portrait');
export const defaults=()=>({left:false,size:100,look:100,stick:100,assist:false,quiet:false,positions:{}});
export const limits={size:[80,140,10],look:[40,180,5],stick:[40,180,5]};
const valid=id=>slots.includes(id)||id==='joy';
export function loadLayout(wide){
  const v=defaults();
  try{
    const data=JSON.parse(localStorage.getItem(layoutKey(wide)));
    for(const field of ['left','assist','quiet'])v[field]=data?.[field]===true;
    for(const [field,[min,max]] of Object.entries(limits)){
      if(Number.isInteger(data?.[field]))v[field]=clamp(data[field],min,max);
    }
    for(const [id,pair] of Object.entries(data?.positions||{})){
      if(valid(id)&&Array.isArray(pair)&&pair.length===2&&pair.every(n=>Number.isFinite(n)&&n>=0&&n<=1))v.positions[id]=pair;
    }
  }catch{/* Private browsing may deny storage. Use the in-memory preferences. */}
  return v;
}
export function saveLayout(wide,settings){
  try{localStorage.setItem(layoutKey(wide),JSON.stringify(settings));return true;}catch{return false;}
}

const spacing=4,margin=7;
function arrangement(w,h,size){
  const step=size+spacing, joy=Math.floor(size*1.82);
  const width=w-2*margin, height=h-Math.ceil(h*.5)-28-margin;
  const padding=3*step-spacing, rows=2*step-spacing;
  // Tall screens stack two equipment rows above the two thumb zones.
  const middle=width-joy-padding-2*spacing;
  const sideBySide=middle>=4*step-spacing;
  const count=sideBySide?Math.floor((middle+spacing)/step):Math.floor((width+spacing)/step);
  if(width<joy+spacing+padding||count<4)return null;
  const gearRows=Math.ceil(gear.length/count);
  if((sideBySide?rows:rows+spacing+gearRows*step-spacing)>height)return null;
  const boxes={joy:{x:margin,y:h-margin-joy,size:joy}};
  actions.forEach((id,i)=>{
    const column=[1,0,2,0,1][i],row=Number(i>2);
    boxes[id]={x:w-margin-size-column*step,y:h-margin-size-row*step,size};
  });
  gear.forEach((id,i)=>{
    const row=Math.floor(i/count),col=i%count;
    const n=Math.min(count,gear.length-count*row);
    const x=sideBySide?margin+joy+spacing:margin;
    const space=sideBySide?middle:width;
    boxes[id]={
      x:Math.floor(x+(space-n*step+spacing)/2)+col*step,
      y:h-margin-size-row*step-(sideBySide?0:step*2),size
    };
  });
  return boxes;
}

export const collides=(a,b)=>a.x<b.x+b.size+2&&b.x<a.x+a.size+2&&a.y<b.y+b.size+2&&b.y<a.y+a.size+2;
function fits(box,w,h){
  return box.x>=4&&box.x+box.size<=w-4&&box.y>=Math.ceil(h/2)+28&&box.y+box.size<=h-4;
}
export function layout(w,h,prefs){
  const desired=Math.round(prefs.size*.56);
  let size=desired,boxes;
  while(size>=44&&!(boxes=arrangement(w,h,size)))size--;
  if(!boxes)return null;
  const constrained=size!==desired;
  // Restore any disjoint saved placements as a set (including swaps).
  const custom={...boxes};
  for(const [id,[fx,fy]] of Object.entries(prefs.positions)){
    if(!boxes[id])continue;
    const length=boxes[id].size;
    custom[id]={x:Math.round(fx*(w-length)),y:Math.round(fy*(h-length)),size:length};
  }
  let restored=Object.entries(custom).every(([id,b])=>fits(b,w,h)&&
    Object.entries(custom).every(([key,other])=>key===id||!collides(b,other)));
  if(restored)boxes=custom;
  if(prefs.left)for(const b of Object.values(boxes))b.x=w-b.size-b.x;
  return {boxes,size,constrained,restored};
}

export function moveKey(w,h,prefs,id,x,y){
  const current=layout(w,h,prefs);
  const b=current?.boxes[id];
  if(!b)return false;
  const dest={...b,x:Math.round(x),y:Math.round(y)};
  if(!fits(dest,w,h))return false;
  const conflicts=Object.entries(current.boxes).filter(([key,box])=>key!==id&&collides(dest,box));
  if(conflicts.length>1||conflicts.length&&conflicts[0][1].size!==b.size)return false;
  const pos=current.restored?{...prefs.positions}:{};
  const pin=({x,y,size})=>[(prefs.left?w-size-x:x)/(w-size),y/(h-size)];
  if(conflicts.length){
    const [other,box]=conflicts[0];
    pos[other]=pin(b);
    pos[id]=pin(box);
  }else pos[id]=pin(dest);
  prefs.positions=pos;
  return true;
}

export function positionKeys(root,arranged){
  if(!arranged)return;
  for(const el of root.querySelectorAll('button,.ca-joy')){
    const id=el.dataset.slot||el.dataset.hold||el.dataset.k;
    const b=arranged.boxes[id==='gear'?'shop':id?.startsWith('do/')?'attack':id];
    if(!b)continue;
    Object.assign(el.style,{left:b.x+'px',top:b.y+'px',width:b.size+'px',height:b.size+'px'});
  }
}
