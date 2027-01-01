import { ruleMatch } from './ruleBattle.js';
import { battleArmor, syncRuleActor, visibleInWorkshop, ruleCamera, drawRuleWarning } from './ruleScene.js';
import {syncCape} from './thunderView.js';
import {drawBastion} from './bastionView.js';
import { chestPoint } from '../sky/tactics.js';
import { FLAG_RADIUS, flagSite } from '../sky/beacon.js';
import { flagText } from './tacticalMap.js';
import * as T from 'three';
import { RemotePlayer } from '../multiplayer/remotePlayer.js';
import { zone } from '../sky/board.js';
import { mapFor } from '../sky/maps.js';
import { cameraPose, insideCompanion, readPerspective, savePerspective } from './journeyCamera.js';
import {drawCache} from './cacheView.js';
import { drawGold } from './mirrorView.js';
import { drawJourney } from './journeyView.js';
import { eye,dist } from './motion.js';

const colors={dawn:0xffcf68,dusk:0xcd97fa,ring:0x8579dc,spoke:0xeaba50,spur:0x76def1,red:0xf5474e,blue:0x328eff,center:0x46b597,north:0x6cbdd6,south:0x6cbdd6,
  cloud:0xc6ecff,wood:0xa05d36,stone:0x7d88a0,platform:0x80b7d4,crack:0xffcf36,warning:0xff7e28,
  iron:0xe8eff9,gold:0xffce27,diamond:0x34edff,emerald:0x00ec86};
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

// A separate cube batch retains thin, more opaque edges on close-up bosses.
// Never modify the shared material used by terrain, shadows or ground marks.
function ghostMaterial(){
  const side=32, pixels=new Uint8Array(side*side*4).fill(255);
  for(let i=0;i<side*side;i++){
    const x=i%side,y=Math.floor(i/side);
    pixels[i*4+3]=x===0||y===0||x===side-1||y===side-1?146:46;
  }
  const map=new T.DataTexture(pixels,side,side);
  map.needsUpdate=true;
  return new T.MeshLambertMaterial({map,transparent:true,depthWrite:false});
}

// Terrain and animated props share an opaque instanced cube draw. Only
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
    this.labelEye=new T.Vector3();
    this.geo=new T.BoxGeometry();this.mat=new T.MeshLambertMaterial();
    this.allocate(4096);
    this.ghost=new T.InstancedMesh(this.geo,ghostMaterial(),192);
    this.ghost.frustumCulled=false;
    this.ghost.count=0;
    this.scene.add(this.ghost);
    this.thirdPerson=readPerspective();
  }
  togglePerspective(){
    this.thirdPerson=!this.thirdPerson;
    if(!this.customBattle)savePerspective(this.thirdPerson);
    this.initial=false;
    return this.thirdPerson;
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
    if(this.fading&&this.ghost.count<this.ghost.instanceMatrix.count){
      this.ghost.setMatrixAt(this.ghost.count,o.matrix);
      this.ghost.setColorAt(this.ghost.count++,this.tint.set(c));
      return;
    }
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
    drawCache(this,this.customBattle?{...m,players:m.players.filter(p=>!p.crouch)}:m);
    const {islands,bases,storm}=mapFor(m);
    for(const {x,z,r,id,rx=r,rz=r,flat} of islands){
      for(let a=-rx;a<=rx;a++)for(let b=-rz;b<=rz;b++){
        const rim=Math.abs(a)===rx||Math.abs(b)===rz;
        this.box(x+a,0,z+b,rim?colors[id]:(a+b)%2?0xe1e6ed:0xf3ebd8);
      }
      if(flat){
        this.box(x,-.85,z,0x635687,rx*2+.54,.7,rz*2+.54);
        if(id==='dawn'||id==='dusk')this.box(x,-1.65,z,colors[id],2.4,1.1,2.4);
        continue;
      }
      for(let k=1;k<r;k++)this.box(x,-k,z,k%2?0x777593:0x585b81,(r-k)*2+1,1,(r-k)*2+1);
      if(!bases[id]){
        this.flag(x-2,.5,z-2,colors[id]);continue;
      }
      this.flag(x,.5,5,colors[id]);
      const {shop,beds}=bases[id];
      const a=shop.x;
      const c=chestPoint(id);
      this.box(c.x,.93,c.z,0x935326,.9,.86,.8);
      this.box(c.x,1.2,c.z,0xfec75f,.94,.08,.84);
      this.box(c.x,1.07,c.z+.43,0xffe692,.16,.28,.08);
      this.label(c.x,1.78,c.z,m.size===2?'私人 · 团队箱':'私人箱',.36);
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
      // The cache and the emerald generator are one block apart. Keep the
      // approach readable when the generator's label would fill the view.
      if(m.cache?.opens&&t.kind==='emerald'&&Math.hypot(m.me.x-t.x,m.me.z-t.z)<4)continue;
      this.label(t.x,1.95,t.z,ore[t.kind]+' ×'+t.count+' '+(t.nextAt?secs(t.nextAt-m.time):'满'),.45);
    }
    const site=flagSite(m);
    if(site){
      const {x,z}=site,b=m.beacon;
      const color=b.contested?0xff773d:b.team?colors[b.team]:0xffd253;
      this.circle({x,z,radius:FLAG_RADIUS},color,.575);
      this.flag(x,2.55,z,color);
      this.label(x,6,z,(z<0?'北旗':'南旗')+' · '+flagText(m),.82);
    }
    drawBastion(this,m);
    for(const [k,v] of Object.entries(m.blocks))if(v!=='tower')this.box(...k.split(',').map(Number),colors[v]);
    for(const t of m.tracks)this.box(t.x,t.y+.04,t.z,0x56546a,.33,.035,.45);
    for(const s of m.shots){
      const t=s.type==='tnt';
      if(t)this.label(s.x,s.y+.8,s.z,'TNT '+secs(s.at-m.time));
      const n=t?.85:s.type==='fireball'?.44:.13;
      this.box(s.x,s.y,s.z,t?colors.red:0xff9d0e,n,n,n);
    }
    if(m.time>720000){
      const r=zone(m.time,m);
      for(const sign of [-1,1]){
        this.box(storm.x+sign*r.x,.7,storm.z,colors.red,.13,.23,r.z*2);
        this.box(storm.x,.7,storm.z+sign*r.z,colors.red,r.x*2,.23,.13);
      }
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
    drawJourney(this,m);
    for(const e of m.journey.summons||[]){
      const {x,y,z}=e;
      if(e.kind==='tower'){
        for(const k of [-.24,.24])this.box(x+k,y+.7,z,0x724e38,.17,1.4,.17);
        this.box(x,y+1.38,z,0xd28c48,.92,.21,.75);
        this.box(x,y+1.76,z,0x256974,.62,.52,.53);
        this.box(x,y+1.78,z,0xffda60,1.12,.09,.16,m.time/500);
      }else{
        this.box(x,y+.53,z,0xa43d24,.46,.73,.42);
        this.box(x,y+1.1,z,0xf3ae5a,.57,.58,.57);
        this.box(x,y+1.26,z,0xffe95b,.62,.09,.62);
        this.box(x+.36,y+.8,z,0xe49834,.08,1.63,.08);
      }
      this.label(x,y+2.4,z,(e.kind==='tower'?'箭塔 ':'分身 ')+secs(e.until-m.time),.38);
    }
  }
  sync(m){
    this.count=this.lb=this.ghost.count=0;
    this.fading=false;
    // The journey camera preference must not change the first view of a PvP match.
    if(!this.customBattle&&ruleMatch(m))this.thirdPerson=false;
    this.customBattle=ruleMatch(m);
    if(this.customBattle)m={...m,players:m.players.filter(p=>visibleInWorkshop(m,p,this.thirdPerson))};
    if(this.thirdPerson&&(m.mode==='journey'||this.customBattle)){
      const p=m.me;
      if(m.journey&&p.hp>0&&!p.out)drawGold(this,p,m.time);
      const self={...p,y:p.y+1.75,swingSeq:p.swing,isCrouching:p.crouch,slot:9};
      if(this.customBattle)self.armorAppearance=battleArmor(p);
      if(!this.avatar){
        this.avatar=new RemotePlayer(self);
        this.scene.add(this.avatar);
      }else this.avatar.applyNetworkState(self,dist(p,this.avatar.position)>3);
      if(this.customBattle)syncRuleActor(this.avatar,p,m.time);
      else syncCape(this.avatar,p);
    }
    if(m.mode==='bed'){
      this.bed(m);
      drawRuleWarning(this,m);
    }
    else this.battle(m);
    for(let i=0;i<28;i++){
      const a=i*6.28/28;
      this.box(Math.sin(a)*55,-6+i%6*3,Math.cos(a)*55,0xffffff,9+i%7,1.2,5);
    }
    for(const actor of this.actors.values()){
      actor.wasVisible=actor.visible;
      actor.visible=false;
    }
    for(const p of m.players){
      if(p.id===m.me.id||p.id===m.follow||!p.online||p.left||p.out||p.eliminated||p.respawnAt||p.reviveAt)continue;
      let actor=this.actors.get(p.id);
      const color=m.mode==='bed'?colors[p.team]:0x44daed;
      const data={...p,y:p.y+1.75,swingSeq:p.swing,displayName:(m.mode==='bed'?(p.team==='red'?'☀ ':'☾ '):'')+p.name,
        color,maxHp:p.maxHp??100,isActive:true,isCrouching:p.crouch,slot:9};
      if(this.customBattle){
        data.armorAppearance=battleArmor(p);
        if(p.team!==m.me.team)data.opponent=true;
      }
      if(!actor){
        actor=new RemotePlayer(data);this.scene.add(actor);this.actors.set(p.id,actor);
      }else actor.applyNetworkState(data,dist(p,actor.position)>4||this.customBattle&&!actor.wasVisible);
      // Actors start hidden each snapshot so a seat missing from the public
      // view stays hidden. Only restore entries that passed all filters above.
      actor.visible=true;
      if(m.mode==='journey')syncCape(actor,p);
      if(this.customBattle){
        const height=syncRuleActor(actor,p,m.time);
        if(!p.crouch)this.box(p.x,p.y+height+.28,p.z,color,.45,.16,.45);
      }else this.box(p.x,p.y+2.2,p.z,color,.45,.16,.45);
      if(m.mode!=='journey'||!insideCompanion(this.camera.position,p))drawGold(this,p,m.time);
      if(p.channel?.id==='pearl')this.box(p.x,p.y+2,p.z,0x48eaff,.25,4,.25);
    }
    for(const c of this.preview||[])this.box(c.x,c.y+.53,c.z,0x57ffbd,.96,.055,.96);
    for(let i=this.lb;i<this.labels.length;i++)this.labels[i].visible=false;
    if(this.ghost.count){
      this.ghost.instanceMatrix.needsUpdate=true;
      this.ghost.instanceColor.needsUpdate=true;
    }
    this.mesh.count=this.count;
    this.mesh.instanceMatrix.needsUpdate=true;
    this.mesh.instanceColor.needsUpdate=true;
  }
  fitLabel(sprite,width,height,maxPixels){
    // Use camera depth, not radial distance. A name close to the edge of a
    // phone screen must not expand to cover the crosshair or a telegraph.
    const depth=-sprite.getWorldPosition(this.labelEye).applyMatrix4(this.camera.matrixWorldInverse).z;
    const limit=maxPixels*2*Math.max(0,depth)/(innerHeight*this.camera.projectionMatrix.elements[5]);
    const scale=Math.min(1,limit/width);
    sprite.scale.set(width*scale,height*scale,1);
  }
  draw(m,yaw,pitch,dt){
    this.yaw=yaw;
    const cam=this.camera, ratio=innerWidth/innerHeight;
    if(cam.aspect!==ratio){cam.aspect=ratio;cam.updateProjectionMatrix();}
    const ally=m.follow&&m.players.find(p=>p.id===m.follow);
    if(ally){yaw=ally.yaw;pitch=ally.pitch;}
    const third=(m.mode==='journey'||this.customBattle)&&this.thirdPerson&&!ally;
    const q=!third?eye(ally||m.me):this.customBattle?ruleCamera(m,yaw,pitch):cameraPose(m.journey,m.me,yaw,pitch,true);
    const dest=new T.Vector3(q.x,q.y,q.z);
    cam.position.lerp(dest,third||!this.initial||cam.position.distanceTo(dest)>2.6?1:1-Math.exp(-dt*23));
    this.initial=true;
    cam.rotation.set(q.pitch??pitch,yaw,0,'YXZ');
    cam.updateMatrixWorld();
    if(this.avatar){
      const actor=this.avatar;
      actor.visible=!!third&&q.boom>=1.6&&Math.abs(pitch)<1.18&&m.me.hp>0&&
        !(this.customBattle&&m.me.veilUntil>m.time);
      if(actor.visible){
        actor.targetYaw=yaw;
        actor.targetPitch=pitch;
        actor.update(dt,cam.position);
        for(const child of actor.children)if(child.isSprite)child.visible=false;
      }
    }
    for(const actor of this.actors.values())if(actor.visible){
      actor.update(dt,cam.position);
      for(const label of actor.children)if(label.isSprite&&label.visible){
        const base=label.userData.arcadeSize??=label.scale.clone();
        this.fitLabel(label,base.x,base.y,Math.min(160,innerWidth*.34));
      }
      if(this.customBattle){
        const scale=actor.bodyGroup.scale.y, feet=actor.position;
        const inside=Math.hypot(cam.position.x-feet.x,cam.position.z-feet.z)<.78*scale &&
          cam.position.y>=feet.y-.1 && cam.position.y<feet.y+2.25*scale;
        actor.bodyGroup.visible=!inside;
      }else if(m.mode==='journey')actor.bodyGroup.visible=!actor.isDead&&!insideCompanion(cam.position,actor.position);
    }
    this.renderer.render(this.scene,cam);
  }
  dispose(){
    this.lastWarning=null;
    for(const a of this.actors.values()){syncCape(a,null);a.dispose();}
    for(const s of this.labels){s.material.map.dispose();s.material.dispose();}
    if(this.avatar){syncCape(this.avatar,null);this.avatar.dispose();}
    this.ghost.material.map.dispose();this.ghost.material.dispose();this.ghost.dispose();
    this.mesh.dispose();this.geo.dispose();this.mat.dispose();this.scene.clear();
  }
}
