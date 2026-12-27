import * as THREE from 'three';
import { available, atSpring, canFind, book, clockSeconds, intact, reachable } from './rules.js';
import { drawScene } from './models.js';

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
      pose.rotation.z=roll;
      pose.scale.set(w,h,d);
      pose.updateMatrix();
      mesh.setMatrixAt(mesh.count,pose.matrix);
      mesh.setColorAt(mesh.count++,color.setHex(tint));
    };
  }

  reset() {
    this.remaining=this.retry=0;
    this.glass.count=this.solid.count=0;
    this.visible.clear();
  }

  update(dt,playing,sky) {
    const q=this.panel, {world,player,dayNight:clock,state}=q;
    this.sky=sky;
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
    let rainbows=0, meteors=0, curtains=0;
    for(const {p,d} of near.sort((a,b)=>a.d-b.d)) {
      const {kind,x,y,z}=p;
      if(kind==='aurora' && (d>30 || ++curtains>1)) continue;
      if(kind==='bow' && ++rainbows>2 || kind==='meteor' && ++meteors>3) continue;
      this.visible.add(kind);
      this.x=x; this.y=y+.5; this.z=z;
      const found=state.finds?.[kind];
      if (d<34 || ['falls','bow','meteor'].includes(kind)) drawScene(this.box,p,t,clock,found);
      if(canFind(p,found) && book[kind] && active && !q.pending && this.retry<=0 && reachable(p,pos) &&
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
