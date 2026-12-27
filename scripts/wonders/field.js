import * as THREE from 'three';
import { available, atSpring, canFind, book, clockSeconds, intact, reachable, unobstructed } from './rules.js';
import { drawScene, eggModel, hatchling } from './models.js';

function batch(scene,water) {
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial({
    transparent:water,opacity:water ? .67 : 1,depthWrite:!water
  }),water?1800:3200);
  mesh.count=0;
  mesh.name=water?'wonderWater':'wonderModels';
  mesh.frustumCulled=false;
  mesh.raycast=()=>{};
  scene.add(mesh);
  return mesh;
}

// Two reusable batches instead of hundreds of objects per grotto or animal.
export class WonderField {
  visible=new Set();
  followers=new Map();
  remaining=0;
  retry=0;
  constructor(panel) {
    this.panel=panel;
    this.solid=batch(panel.scene,false);
    this.glass=batch(panel.scene,true);
    const pose=new THREE.Object3D(), color=new THREE.Color();
    this.box=(x,y,z,w,h,d,tint,roll=0,water=false)=>{
      const mesh=water?this.glass:this.solid;
      if (mesh.count>=mesh.instanceMatrix.count) return;
      pose.position.set(this.x+x,this.y+y,this.z+z);
      pose.rotation.set(0,this.yaw??0,roll);
      pose.scale.set(w,h,d);
      pose.updateMatrix();
      mesh.setMatrixAt(mesh.count,pose.matrix);
      mesh.setColorAt(mesh.count++,color.setHex(tint));
    };
  }

  reset() {
    this.remaining=this.retry=this.deerReady=this.spring=0;
    this.followers.clear();
    this.glass.count=this.solid.count=0;
    this.visible.clear();
  }

  drawDragon(key,x,y,z,yaw,big,ride,t) {
    // Unmounted companions glide after the player in world space. Looking
    // around should not spin the pet with the first-person camera.
    if(!ride) {
      let p=this.followers.get(key);
      if(!p || Math.hypot(p.x-x,p.z-z)>9) {
        const side=big?2.7:1.55;
        p={x:x+Math.sin(yaw)*2.7-Math.cos(yaw)*side,z:z+Math.cos(yaw)*2.7+Math.sin(yaw)*side};
        this.followers.set(key,p);
      }
      const gap=Math.hypot(x-p.x,z-p.z);
      if(gap>3.8 || gap<1.8) {
        const step=(gap>3.8 ? .28 : -.18);
        p.x+=(x-p.x)*step;
        p.z+=(z-p.z)*step;
        if(gap<.3) p.x+=1.8;
      }
      yaw=Math.atan2(x-p.x,z-p.z);
      x=p.x; z=p.z;
      const occupied=h=>this.panel.world.getBlock(Math.round(x),Math.round(h),Math.round(z))?.id;
      const floor=y;
      while(y-floor<3 && (occupied(y+.4)||occupied(y+1.4))) y++;
      if(y-floor>=3) return;
    } else {
      this.followers.delete(key);
      if(key==='self') y-=.48;
    }
    this.x=x; this.y=y; this.z=z;
    this.yaw=yaw;
    const s=Math.sin(yaw),c=Math.cos(yaw);
    hatchling((u,h,v,...rest)=>this.box(c*u+s*v,h,c*v-s*u,...rest),t,big,ride);
    this.yaw=0;
  }

  update(dt,playing,sky) {
    const q=this.panel, {world,player,dayNight:clock,state}=q;
    this.sky=sky;
    player.dragonRide=!!(state?.companion?.ride && playing && !player.bedRest && !player.snowRide && !player.isDead);
    if(player.isDead) player.deerUntil=0;
    if(q.local && playing && player.onGround && !player.bedRest && !player.isDead &&
      player.health<player.maxHealth && atSpring(q.local.sites?.(Math.round(player.position.x),Math.round(player.position.z)),player.position,q.local.read)){
      this.spring=(this.spring??0)+dt;
      if(this.spring>=1){ player.heal(3); this.spring-=1; }
    } else this.spring=0;
    this.remaining-=dt;
    this.retry-=dt;
    if (this.remaining>0) return;
    this.remaining=.064;
    this.glass.count=this.solid.count=0;
    this.visible.clear();
    if (!state || player.snowRide || q.mpClient.arcade?.active) return;
    const pos=player.position, near=[];
    const t=clockSeconds(clock);
    for(const chunk of world.children) {
      if(!chunk.loaded) continue;
      for(const p of chunk.wonders??[]) {
        const d=Math.hypot(pos.x-p.x,pos.z-p.z);
        if(d>76 || !available(p,clock,sky)) continue;
        const read=(x,y,z)=>chunk.getBlock(x-chunk.position.x,y,z-chunk.position.z)?.id;
        if(!intact(p,read)) continue;
        if (p.kind==='fox' && Array.from({length:7},(_,i)=>p.x-i-1).some(x=>
            !read(x,p.y,p.z)||read(x,p.y+1,p.z))) continue;
        if(p.kind==='falls' && read(p.x,p.y+8,p.z-2)!==3) continue;
        if (p.kind==='turtle' && p.ore && read(p.x,p.y+1,p.z)===5) {
          near.push({p:{...p,showOre:true},d});
        } else near.push({p,d});
      }
    }
    const active=playing && !player.isDead && !player.bedRest && !player.interactionModalOpen;
    const put=(x,y,z)=>{this.x=x;this.y=y;this.z=z;};
    const pet=state.companion;
    if(pet && ['young','adult'].includes(pet.state) && !player.isDead && !player.bedRest) {
      const dir=player.camera.getWorldDirection(this.direction??=new THREE.Vector3());
      this.drawDragon('self',pos.x,pos.y-player.height,pos.z,Math.atan2(dir.x,dir.z),
        pet.state==='adult',player.dragonRide,t);
    }
    for(const id of this.followers.keys()) {
      if(id!=='self' && !state.creatures?.some(c=>c.id===id)) this.followers.delete(id);
    }
    for(const c of state.creatures??[]) {
      if(c.id) {
        const rp=q.mpClient.remotePlayersMap.get(c.id);
        if(!rp?.isLocatable || rp.isDead) continue;
        this.drawDragon(c.id,rp.position.x,rp.position.y,rp.position.z,rp.rotation.y,c.large,c.ride,t);
      } else if(Math.hypot(pos.x-c.x,pos.z-c.z)<48) {
        put(c.x,c.y-.5,c.z);
        eggModel(this.box,t);
      }
    }
    if(active && !state.finds?.thunder && !q.pending && this.retry<=0) {
      const y=Math.round(pos.y-1.25);
      search: for(let i=-2;i<=2;i++) for(let j=-2;j<=2;j++){
        const x=Math.round(pos.x)+i,z=Math.round(pos.z)+j;
        if(world.strikes?.has([x,y,z].join(',')) && world.getBlock(x,y,z)?.id===52 && Math.hypot(x-pos.x,z-pos.z)<=2.4){
          this.retry=1;
          q.submit('wild',{kind:'thunder',x,y,z});
          break search;
        }
      }
    }
    let rainbows=0, meteors=0, curtains=0;
    for(const {p,d} of near.sort((a,b)=>a.d-b.d)) {
      const {kind,x,y,z}=p;
      if(kind==='aurora' && (d>30 || ++curtains>1)) continue;
      if(kind==='bow' && ++rainbows>2 || kind==='meteor' && ++meteors>3) continue;
      this.visible.add(kind);
      this.x=x; this.y=y+.5; this.z=z;
      const previous=state.finds?.[kind];
      const eligible=canFind(p,previous,state.finds);
      const found=eligible ? undefined : previous;
      if (d<34 || ['falls','bow','meteor'].includes(kind)) drawScene(this.box,p,t,clock,found);
      if(active && kind==='deer' && reachable(p,pos) && !(performance.now()<this.deerReady)) {
        player.deerUntil=performance.now()+15000;
        this.deerReady=performance.now()+60000;
        q.hud.showToast('白鹿祝福 · 15 秒内移速提高 20%',2600);
      }
      if(kind==='air' && clock.timeOfDay<.23) continue;
      if(eligible && book[kind] && active && !q.pending && this.retry<=0 && reachable(p,pos) &&
        unobstructed(p,pos,(x,y,z)=>world.getBlock(x,y,z)?.id) &&
        (kind!=='meteor'||clock.timeOfDay>=.64)) {
        this.retry=1;
        q.submit('wild',{kind,x,z});
      }
    }
    for(const mesh of [this.glass,this.solid]) if (mesh.count) {
      mesh.instanceMatrix.needsUpdate=true;
      mesh.instanceColor.needsUpdate=true;
    }
  }
}
