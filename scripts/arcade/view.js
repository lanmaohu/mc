import * as T from 'three';
import { RemotePlayer } from '../multiplayer/remotePlayer.js';
import { ISLANDS,BASES,zone } from '../sky/board.js';
import { islandBlocks } from './island.js';
import { floorBlocks } from './floors.js';
import { raceBlocks,COURSES } from './races.js';
import { MONSTERS } from './defense.js';
import { ground } from './journey.js';
import { eye,dist } from './motion.js';

const colors={red:0xf5474e,blue:0x328eff,center:0x46b597,north:0x6cbdd6,south:0x6cbdd6,
  cloud:0xc6ecff,wood:0xa05d36,stone:0x7d88a0,platform:0x80b7d4,crack:0xffcf36,warning:0xff7e28,
  start:0x45c8a7,moving:0x34cee0,blink:0xaf69ff,flag:0xffc335,finish:0x4affab,off:0x655789,
  grass:0x73b949,leaves:0x339358,leaf:0x339358,core:0x21dfdc,chest:0xe6a044,plank:0xd89b51,
  basin:0x3267a4,outlet:0x6c6b72,bridge:0xe9bc7f,crop:0xffb52d,seed:0xccf540,water:0x239bff,
  sign:0x7b4c31,sapling:0x8bde36,lava:0xff5331,iron:0xe8eff9,gold:0xffce27,diamond:0x34edff,emerald:0x00ec86};
const ore={iron:'铁',gold:'金',diamond:'钻石',emerald:'绿宝石'};
const secs=n=>Math.max(0,Math.ceil(n/1000))+'s';
function caption(){
  const c=document.createElement('canvas');c.width=384;c.height=64;
  const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;
  const s=new T.Sprite(new T.SpriteMaterial({map,depthWrite:false}));
  s.paint=text=>{
    if(text===s.text)return;
    s.text=text;
    const g=c.getContext('2d');g.clearRect(0,0,384,64);
    g.font='bold 29px sans-serif';g.textAlign='center';
    const r=Math.min(192,g.measureText(text).width/2+14);
    g.fillStyle='#07132bdb';g.fillRect(192-r,6,r*2,53);
    g.fillStyle='#fff7cf';g.fillText(text,192,43,360);map.needsUpdate=true;
  };
  return s;
}
export function pavilion(){
  const g=new T.Group(), cube=new T.BoxGeometry();
  const box=(x,y,z,w,h,d,color)=>{
    const o=new T.Mesh(cube,new T.MeshLambertMaterial({color}));
    o.position.set(x,y,z);o.scale.set(w,h,d);g.add(o);
  };
  box(0,0,0,3,.3,3,0xe4f7ff);
  for(const x of [-1,1])for(const z of [-1,1])box(x,1,z,.2,2,.2,0xd6473b);
  for(let i=0;i<4;i++)box(0,2+i*.28,0,3.5-i,.32,3.5-i,i===3?0xffcc30:0x148899);
  const s=caption();s.paint('☁  云亭 · 小游戏');s.scale.set(4,.67,1);s.position.y=3.65;g.add(s);
  return g;
}

// All terrain and animated props share a single instanced cube draw. Only
// regenerate on snapshots, not on every camera turn.
export class SkyView{
  constructor(renderer){
    this.renderer=renderer;
    this.scene=new T.Scene();
    this.scene.background=new T.Color(0x90d7ff);
    this.scene.fog=new T.Fog(0xc6eaff,36,102);
    this.camera=new T.PerspectiveCamera(74,1,.04,145);
    const sun=new T.DirectionalLight(0xffedce,2.1);
    sun.position.set(-10,22,8);
    this.scene.add(new T.HemisphereLight(0xfffaff,0x939dde,1.9),sun);
    this.dummy=new T.Object3D();this.tint=new T.Color();
    this.labels=[];this.actors=new Map();
    this.geo=new T.BoxGeometry();this.mat=new T.MeshLambertMaterial();
    this.allocate(4096);
  }
  allocate(n){
    const old=this.mesh;
    this.mesh=new T.InstancedMesh(this.geo,this.mat,n);
    this.mesh.frustumCulled=false;
    if(old){
      this.mesh.instanceMatrix.array.set(old.instanceMatrix.array);
      const a=old.instanceColor;
      if(a){this.mesh.setColorAt(0,this.tint);this.mesh.instanceColor.array.set(a.array);}
      old.removeFromParent();old.dispose();
    }
    this.scene.add(this.mesh);
  }
  box(x,y,z,c,w=.99,h=.99,d=.99,angle=0){
    if(this.count===this.mesh.instanceMatrix.count)this.allocate(this.count*2);
    const o=this.dummy;o.position.set(x,y,z);o.scale.set(w,h,d);o.rotation.y=angle;o.updateMatrix();
    this.mesh.setMatrixAt(this.count,o.matrix);
    this.mesh.setColorAt(this.count++,this.tint.set(c??0x9bb5d0));
  }
  label(x,y,z,text,k=.54){
    const i=this.lb++;
    if(!this.labels[i])this.scene.add(this.labels[i]=caption());
    const s=this.labels[i];s.visible=true;s.position.set(x,y,z);s.scale.set(k*6,k,1);s.paint(text);
  }
  flag(x,y,z,c){
    this.box(x,y+1.35,z,0x703b30,.09,2.7,.09);
    this.box(x,y+2.25,z+.62,c,.1,.87,1.22);
    this.box(x,y+2.78,z,0xffd84b,.21,.2,.21);
  }
  bed(m){
    for(const {x,z,r,id} of ISLANDS){
      for(let a=-r;a<=r;a++)for(let b=-r;b<=r;b++){
        const rim=Math.max(Math.abs(a),Math.abs(b))===r;
        this.box(x+a,0,z+b,rim?colors[id]:(a+b)%2?0xe1e6ed:0xf3ebd8);
      }
      for(let k=1;k<r;k++)this.box(x,-k,z,k%2?0x777593:0x585b81,(r-k)*2+1,1,(r-k)*2+1);
      if(!BASES[id]){
        this.flag(x-2,.5,z-2,colors[id]);continue;
      }
      this.flag(x,.5,5,colors[id]);
      const {shop,beds}=BASES[id];
      const a=shop.x;
      this.box(a,1.35,-4,0xff8c37,1.35,.97,.93);
      this.box(a,1.13,-4,0xffedb6,1.4,.32,.96);
      for(const dx of [-.38,.38])this.box(a+dx,1.55,-3.52,0x1b2037,.14,.16,.1);
      this.box(a,2,-4,0xffcf33,1.6,.18,1.2);
      this.label(a,2.62,-4,'肥鱼商人 · E',.66);
      if(m.teams[id].bed){
        const bx=beds[0].x;
        this.box(bx,.72,.5,0x804c36,1,.4,2);
        this.box(bx,1.18,.5,colors[id],1,.56,2);
        this.box(bx,1.36,-.18,0xffffff,.88,.28,.57);
        this.label(bx,2,.5,id==='red'?'☀ 红日床':'☾ 蓝月床');
      }
    }
    for(const t of m.mines){
      this.box(t.x,.55,t.z,colors[t.kind],1,.09,1);
      this.box(t.x,1.15,t.z,colors[t.kind],.4,.49,.4,m.time/560);
      this.label(t.x,1.95,t.z,ore[t.kind]+' ×'+t.count+' '+(t.nextAt?secs(t.nextAt-m.time):'满'),.45);
    }
    for(const [k,v] of Object.entries(m.blocks))this.box(...k.split(',').map(Number),colors[v]);
    for(const t of m.tracks)this.box(t.x,t.y+.04,t.z,0x56546a,.33,.035,.45);
    for(const s of m.shots){
      const t=s.type==='tnt';
      if(t)this.label(s.x,s.y+.8,s.z,'TNT '+secs(s.at-m.time));
      const n=t?.85:s.type==='fireball'?.44:.13;
      this.box(s.x,s.y,s.z,t?colors.red:0xff9d0e,n,n,n);
    }
    if(m.time>720000){
      const r=zone(m.time);
      for(const sign of [-1,1]){
        this.box(sign*r.x,.7,0,colors.red,.13,.23,r.z*2);
        this.box(0,.7,sign*r.z,colors.red,r.x*2,.23,.13);
      }
    }
  }
  trials(m){
    if(m.race)for(const f of COURSES[m.race.course].platforms){
      if(['flag','finish'].includes(f.type)){
        this.flag(f.x,f.y+.5,f.z-1.4,colors[f.type]);
        this.label(f.x,f.y+3.75,f.z,f.type==='finish'?'终点':'检查点');
      }
    }
    const tiles=m.race?raceBlocks(m):m.island?islandBlocks(m):floorBlocks(m);
    for(const {x,y,z,type,remaining} of tiles){
      const color=type==='floor'?[0x32baba,0x8362cc,0xe97c46][-y/6]:colors[type];
      if(type==='off'){this.box(x,y-1,z,color,.75,.04,.75);continue;}
      if(remaining!==undefined){
        this.box(x,y-.22,z,color,.28,.55,.28);
        this.label(x,y+.5,z,secs(remaining));continue;
      }
      this.box(x,y,z,color,m.floors?.975:.994,.998,m.floors?.975:.994);
      if(type==='crack'||type==='red')this.box(x,y+.51,z,0x39233b,.1,.025,.97,.64);
      if(type==='chest'||type==='supply'){
        this.box(x,y+.14,z,0x82402b,1.01,.12,1.01);this.label(x,y+1,z,type==='chest'?'起步箱 · E':'种子箱');
      }
    }
    if(m.island){
      this.label(0,1.9,-2,'水 槽  ← 集石 →  岩 浆');
      this.label(4,2.2,0,'侧岛 → 沿东向搭桥');
    }
  }
  circle(o,color,h=.55){
    const n=Math.max(20,Math.ceil(o.radius*10));
    for(let i=0;i<n;i++){
      const a=i*2*Math.PI/n;
      this.box(o.x+Math.sin(a)*o.radius,h,o.z+Math.cos(a)*o.radius,color,.34,.095,.34);
    }
  }
  battle(m){
    const s=m.defense||m.journey, siege=!!m.defense;
    const r=siege?21:14;
    for(let x=-r;x<=r;x++)for(let z=-r;z<=r;z++){
      if(!siege&&!ground(m,x,z))continue;
      const path=Math.min(Math.abs(x),Math.abs(z))<=1;
      const floor=siege?(path?0xd8ad78:0x709b71):[0,0xab937b,0xb4a087,0x399699,0x726584,0x603746,0x505378,0xcc9044][s.stage];
      this.box(x,0,z,(x+z)%2?floor:floor+0x080808);
    }
    if(siege){
      this.box(0,1.25,0,0x17f7cb,1,1.5,1,m.time/850);
      this.label(0,2.5,0,'核心 '+s.core.hp);
      this.label(s.entry.x,4,s.entry.z,'▼ '+s.entry.name,.94);
      for(const a of s.walls){
        this.box(a.x,1.5,a.z,a.hp<40?0xb16b5c:0x697289,.998,2,.998);
        this.box(a.x,2.43,a.z,0x939eb9,.995,.18,.995);
      }
      for(const {x,z,tower:t} of s.pads){
        this.box(x,.57,z,0x418cff,1.45,.14,1.45);
        if(t){
          this.box(x,1.7,z,0x475386,.71,2.3,.71);
          this.box(x,2.92,z,t.damage===12?0x47dcff:0xffb93e,1.2,.46,1.2);
        }else this.label(x,1,z,'塔基',.38);
      }
      for(const {x,z,trap:t} of s.slots){
        this.box(x,.58,z,!t?0x984f32:t.kind==='spikes'?0xff6334:0x51efff,1,.16,1);
        if(t)this.label(x,.92,z,(t.kind==='spikes'?'刺':'冰')+' ×'+t.uses,.36);
      }
    }else{
      for(const o of s.pillars)this.box(o.x,1.55,o.z,0x716584,1.9,2.1,1.9);
      for(const o of s.bubbles){this.circle(o,0x51efff);this.label(o.x,1.5,o.z,'氧气 +');}
      for(const o of s.platforms)this.circle(o,0x63ffc7);
      for(const o of s.lava)this.box(o.x,.54,o.z,0xff5026,o.width,.09,o.depth);
      for(const o of s.webs)this.box(o.x,1,o.z,0xfffdeb,1,.9,.97);
    }
    for(const w of s.warnings){
      const c=w.kind==='current'?0x2eeeff:0xff192b;
      if(Number.isFinite(w.endX)){
        const dx=w.endX-w.x,dz=w.endZ-w.z;
        this.box(w.x+dx/2,.61,w.z+dz/2,c,w.width||3,.075,Math.hypot(dx,dz),Math.atan2(dx,dz));
      }else if(w.radius>0&&w.radius<18)this.circle(w,c,.66);
      this.label(w.x,3.4,w.z,w.text+' '+secs(w.at-m.time));
    }
    for(const e of siege?s.enemies:[s.boss,...s.clones]){
      if(e.hp<=0)continue;
      const {x,y,z,kind}=e, big=['bull','boss','clone'].includes(kind);
      const k=big?1.55:1;
      if(e.shadow)this.box(x,.526,z,0x281c38,1.82,.04,1.62);
      this.box(x,y+.56*k,z,0x422947,.73*k,1.12*k,.65*k);
      this.box(x,y+1.41*k,z,({flyer:0x87b7f1,shield:0x53698c,witch:0xa45aca,bomber:0xff742c,digger:0x854231})[kind]||0xb54351,k,.79*k,k);
      const a=Math.atan2(m.me.x-x,m.me.z-z);
      for(const sign of [-1,1]){
        this.box(x+k*(.5*Math.sin(a)+sign*.21*Math.cos(a)),y+1.45*k,z+k*(.5*Math.cos(a)-sign*.21*Math.sin(a)),0xffe944,.18*k,.12*k,.1*k,a);
        if(big)this.box(x+sign*.65,y+2.78,z,0xffdb99,.28,.63,.3);
        if(kind==='flyer')this.box(x+sign*.88,y+1,z,0x77bbff,.9,.17,.66);
      }
      this.label(x,y+2.32*k,z,(siege?MONSTERS[kind]:s.boss.name)+' '+e.hp,.52);
    }
  }
  sync(m){
    this.count=this.lb=0;
    if(m.mode==='bed')this.bed(m);
    else if(m.defense||m.journey)this.battle(m);
    else this.trials(m);
    for(let i=0;i<28;i++){
      const a=i*6.28/28;
      this.box(Math.sin(a)*55,-6+i%6*3,Math.cos(a)*55,0xffffff,9+i%7,1.2,5);
    }
    for(const actor of this.actors.values())actor.visible=false;
    for(const p of m.players){
      if(p.id===m.me.id||!p.online||p.left||p.out||p.eliminated||p.respawnAt||p.reviveAt)continue;
      let actor=this.actors.get(p.id);
      const color=m.mode==='bed'?colors[p.team]:0x44daed;
      const data={...p,y:p.y+1.75,swingSeq:p.swing,displayName:(m.mode==='bed'?(p.team==='red'?'☀ ':'☾ '):'')+p.name,
        color,maxHp:100,isActive:true,isCrouching:p.crouch,slot:9};
      if(!actor){
        actor=new RemotePlayer(data);this.scene.add(actor);this.actors.set(p.id,actor);
      }else actor.applyNetworkState(data,dist(p,actor.position)>4);
      this.box(p.x,p.y+2.2,p.z,color,.45,.16,.45);
      if(p.relic==='gold')this.box(p.x,p.y+1.65,p.z,0xffce31,.71,.1,.71);
      if(p.channel?.id==='pearl')this.box(p.x,p.y+2,p.z,0x48eaff,.25,4,.25);
    }
    for(const c of this.preview||[])this.box(c.x,c.y+.53,c.z,0x57ffbd,.96,.055,.96);
    for(let i=this.lb;i<this.labels.length;i++)this.labels[i].visible=false;
    this.mesh.count=this.count;
    this.mesh.instanceMatrix.needsUpdate=true;
    this.mesh.instanceColor.needsUpdate=true;
  }
  draw(m,yaw,pitch,dt){
    const cam=this.camera, ratio=innerWidth/innerHeight;
    if(cam.aspect!==ratio){cam.aspect=ratio;cam.updateProjectionMatrix();}
    const q=eye(m.me);
    const dest=new T.Vector3(q.x,q.y,q.z);
    cam.position.lerp(dest,!this.initial||cam.position.distanceTo(dest)>2.6?1:1-Math.exp(-dt*23));
    this.initial=true;
    cam.rotation.set(pitch,yaw,0,'YXZ');
    for(const actor of this.actors.values())if(actor.visible)actor.update(dt,cam.position);
    this.renderer.render(this.scene,cam);
  }
  dispose(){
    for(const a of this.actors.values())a.dispose();
    for(const s of this.labels){s.material.map.dispose();s.material.dispose();}
    this.mesh.dispose();this.geo.dispose();this.mat.dispose();this.scene.clear();
  }
}
