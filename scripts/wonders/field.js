import * as THREE from 'three';
import { available, atSpring, canFind, book, clockSeconds, intact, landed, reachable, unobstructed } from './rules.js';
import { drawScene, eggModel, hatchling } from './models.js';
import { uploadPrefix } from '../dynamicGeometry.js';
import { WonderView } from './visibility.js';
import { flight } from './flight.js';
import { isSolidBlockId } from '../voxelTerrain.js';
import { animalKinds, stepAnimal } from './behavior.js';
import { landscape } from './landscape.js';
import { setMeadowTime } from '../wildScenery.js';

function batch(scene,name,geometry,material,capacity) {
  const mesh=new THREE.InstancedMesh(geometry,material,capacity);
  mesh.count=0;
  mesh.visible=false;
  mesh.name=name;
  mesh.frustumCulled=false;
  mesh.raycast=()=>{};
  scene.add(mesh);
  return mesh;
}

function translucent(scene,name,geometry,count,glow=false) {
  const mat=new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,
    blending:glow?THREE.AdditiveBlending:THREE.NormalBlending});
  geometry.setAttribute('fade',new THREE.InstancedBufferAttribute(new Float32Array(count),1));
  mat.customProgramCacheKey=()=>name;
  mat.onBeforeCompile=shader=>{
    shader.vertexShader='attribute float fade; varying float opacityScale;\n'+
      shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n opacityScale=fade;');
    shader.fragmentShader='varying float opacityScale;\n'+shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n diffuseColor.a*=opacityScale;'+
      (glow?'diffuseColor.a*=pow(max(0.,1.-length(vUv*2.-1.)),2.);':''));
  };
  if(glow) mat.defines={USE_UV:''};
  return batch(scene,name,geometry,mat,count);
}

export class WonderField {
  view=new WonderView();
  visible=new Set();
  followers=new Map();
  seated=new Set();
  animals=new Map();
  elapsed=0;
  remaining=0;
  retries=new Map();
  deerReady=0;
  constructor(panel) {
    this.panel=panel;
    this.blockId=(x,y,z)=>panel.world.getBlock(x,y,z)?.id;
    this.solidAt=(x,y,z)=>isSolidBlockId(this.blockId(x,y,z));
    this.solid=batch(panel.scene,'wonderModels',new THREE.BoxGeometry(),new THREE.MeshBasicMaterial(),3200);
    this.land=batch(panel.scene,'wonderLand',new THREE.BoxGeometry(),new THREE.MeshLambertMaterial(),1800);
    this.glass=translucent(panel.scene,'wonderWater',new THREE.BoxGeometry(),2200);
    this.halos=translucent(panel.scene,'wonderMist',new THREE.PlaneGeometry(),160,true);
    this.facets=batch(panel.scene,'wonderFacets',new THREE.OctahedronGeometry(.5),
      new THREE.MeshPhongMaterial({flatShading:true,shininess:24,emissive:0x613090}),240);
    this.batches=[this.solid,this.glass,this.halos,this.facets,this.land];
    const pose=new THREE.Object3D(), color=new THREE.Color();
    const put=(mesh,x,y,z,w,h,d,tint,alpha)=>{
      if (mesh.count>=mesh.instanceMatrix.count) return;
      pose.position.set(this.x+x,this.y+y,this.z+z);
      pose.scale.set(w,h,d);
      pose.updateMatrix();
      mesh.geometry.attributes.fade?.setX(mesh.count,alpha);
      mesh.setMatrixAt(mesh.count,pose.matrix);
      mesh.setColorAt(mesh.count++,color.setHex(tint));
    };
    this.box=(x,y,z,w,h,d,tint,roll=0,water=false,alpha=.67,yaw=this.yaw??0)=>{
      pose.rotation.set(0,yaw,roll);
      put(water?this.glass:this.decorating?this.land:this.solid,x,y,z,w,h,d,tint,alpha);
    };
    this.facet=(x,y,z,w,h,d,tint,tilt)=>{
      pose.rotation.set(.19,.34,tilt);
      put(this.facets,x,y,z,w,h,d,tint);
    };
    this.glow=(x,y,z,width,tint,alpha,flat=false)=>{
      if(flat) pose.rotation.set(-Math.PI/2,0,0);
      else if(this.view.camera) pose.quaternion.copy(this.view.rotation);
      else if(panel.player.camera) pose.quaternion.copy(panel.player.camera.quaternion);
      else pose.rotation.set(0,0,0);
      put(this.halos,x,y,z,width,width,1,tint,alpha);
    };
    this.read=(x,y,z)=>this.readSite(this.x+x,this.y-.5+y,this.z+z);
  }

  reset() {
    this.remaining=this.deerReady=this.spring=0;
    this.retries.clear();
    this.clearSeats();
    this.followers.clear();
    this.animals.clear();
    this.observer=null;
    this.elapsed=0;
    this.view.update(null);
    this.clearBatches();
  }

  clearBatches() {
    for(const mesh of this.batches) {
      mesh.count=0;
      mesh.visible=false;
    }
    this.visible.clear();
  }

  drawDragon(key,x,y,z,yaw,big,ride,t) {
    const self=key==='self';
    const ground=self?this.panel.player.onGround:this.solidAt(Math.round(x),Math.round(y-.51),Math.round(z));
    const m=flight(this.followers.get(key),{x,y,z,yaw,big,ride,ground},this.step,t,this.solidAt);
    if(!m) {this.followers.delete(key);return;}
    this.followers.set(key,m);
    this.x=m.x; this.y=m.y; this.z=m.z;
    this.yaw=m.yaw;
    const s=Math.sin(m.yaw),c=Math.cos(m.yaw);
    const bank=m.bank??0,pitch=m.pitch??0;
    const occupied=(dx,h,dz)=>this.solidAt(Math.round(m.x+dx),Math.round(m.y+h),Math.round(m.z+dz));
    hatchling((u,h,v,w,height,d,color,roll)=>{
      h+=u*bank+v*pitch;
      const dx=c*u+s*v,dz=c*v-s*u;
      // Retract protruding tips near a wall instead of showing them through it.
      if(occupied(dx,h,dz) || occupied(dx*1.14,h+height*.4,dz*1.14)) return;
      this.box(dx,h,dz,w,height,d,color,roll+bank);
    },t,big,ride,m,self);
    this.yaw=0;
    return m;
  }

  clearSeats() {
    for(const peer of this.seated) peer.dragonPose=null;
    this.seated.clear();
  }

  // A failed save should not block the next landmark on the player's route.
  // Meadow and butterflies are saved together, so they share a retry window.
  submitSite({kind,x,y,z}) {
    const key=[kind==='wings'?'bloom':kind,x,y,z].join(',');
    if(this.retries.has(key)) return false;
    this.retries.set(key,1);
    this.panel.submit('wild',{kind,x,y,z});
    return true;
  }

  collectTimber(world,pos) {
    if(!world.strikes?.size) return false;
    const low=Math.max(1,Math.ceil(pos.y-2.25-1.6)), high=Math.min(30,Math.floor(pos.y-2.25+1.6));
    for(let x=Math.ceil(pos.x-2.4);x<=pos.x+2.4;x++) for(let z=Math.ceil(pos.z-2.4);z<=pos.z+2.4;z++) {
      if((x-pos.x)**2+(z-pos.z)**2>2.4**2) continue;
      for(let y=low;y<=high;y++){
        if(!world.strikes.has(x+','+y+','+z)) continue;
        const p={kind:'thunder',x,y,z};
        if(reachable(p,pos) && intact(p,this.blockId) && unobstructed(p,pos,this.blockId) && this.submitSite(p)) return true;
      }
    }
    return false;
  }

  update(dt,playing,sky,camera) {
    const q=this.panel, {world,player,dayNight:clock,state}=q;
    this.sky=sky;
    if(clock) setMeadowTime(clockSeconds(clock));
    const exploring=!!state && playing && !player.bedRest && !player.snowRide && !player.isDead && !q.mpClient.arcade?.active;
    player.dragonRide=exploring && !!state.companion?.ride;
    if(player.isDead) player.deerUntil=0;
    if(q.local && exploring && player.onGround &&
      player.health<player.maxHealth && atSpring(q.local.sites?.(Math.round(player.position.x),Math.round(player.position.z)),player.position,q.local.read)){
      this.spring=(this.spring??0)+dt;
      if(this.spring>=1){ player.heal(3); this.spring-=1; }
    } else this.spring=0;
    this.elapsed+=dt;
    this.remaining-=dt;
    if (this.remaining>0 && !this.view.changed(camera)) return;
    for(const [key,delay] of this.retries) {
      if(delay<=this.elapsed) this.retries.delete(key);
      else this.retries.set(key,delay-this.elapsed);
    }
    this.remaining=.064;
    this.step=Math.min(.2,this.elapsed);
    this.elapsed=0;
    this.clearBatches();
    this.clearSeats();
    if (!state || player.snowRide || q.mpClient.arcade?.active) {
      this.followers.clear();
      this.animals.clear();
      this.observer=null;
      return;
    }
    this.view.update(camera);
    const pos=player.position, near=[];
    const t=clockSeconds(clock);
    const last=this.observer;
    const observer=this.observer={x:pos.x,y:pos.y,z:pos.z,phase:clock.timeOfDay,
      hidden:!playing||player.isDead||player.bedRest||player.isInvisible,crouching:player.isCrouching};
    const activeSites=new Set();
    for(const chunk of world.children) {
      if(!chunk.loaded || !chunk.wonders?.length) continue;
      const read=(x,y,z)=>chunk.getBlock(x-chunk.position.x,y,z-chunk.position.z)?.id;
      for(const p of chunk.wonders) {
        const d=Math.hypot(pos.x-p.x,pos.z-p.z);
        if(d>76 || !available(p,clock,sky)) continue;
        // The surface skeleton stays visible before the buried chest is dug up.
        if(p.kind==='fossil' && d<42) near.push({p:{...p,kind:'bones',y:p.y+3},d,read});
        if(!intact(p,read)) continue;
        const site=p.kind==='turtle' && p.ore && read(p.x,p.y+1,p.z)===5?{...p,showOre:true}:p;
        let motion;
        if(d<34 && animalKinds.has(p.kind)) {
          activeSites.add(p);
          const approach=last?Math.hypot(last.x-p.x,last.z-p.z)-d:0;
          observer.closing=approach>3?0:approach/Math.max(.01,this.step);
          motion=stepAnimal(this.animals.get(p)??{},site,t,this.step,observer,
            (i,j,k)=>read(p.x+i,p.y+j,p.z+k),chunk.meadowFlowers);
          this.animals.set(p,motion);
        }
        near.push({p:site,d,motion,read});
      }
    }
    for(const p of this.animals.keys()) if(!activeSites.has(p)) this.animals.delete(p);
    const active=exploring && !player.interactionModalOpen;
    const put=(x,y,z)=>{this.x=x;this.y=y;this.z=z;};
    const pet=state.companion;
    if(pet && ['young','adult'].includes(pet.state) && !player.isDead && !player.bedRest) {
      const dir=player.camera.getWorldDirection(this.direction??=new THREE.Vector3());
      this.drawDragon('self',pos.x,pos.y-player.height,pos.z,Math.atan2(dir.x,dir.z),
        pet.state==='adult',player.dragonRide,t);
    } else this.followers.delete('self');
    for(const id of this.followers.keys()) {
      if(id!=='self' && !state.creatures?.some(c=>c.id===id)) this.followers.delete(id);
    }
    for(const c of state.creatures??[]) {
      if(c.id) {
        const rp=q.mpClient.remotePlayersMap.get(c.id);
        if(!rp?.isLocatable || rp.isDead || rp.snowRide || rp.isSleepingOnBed ||
            Math.hypot(pos.x-rp.position.x,pos.z-rp.position.z)>42) {
          this.followers.delete(c.id);
          continue;
        }
        const m=this.drawDragon(c.id,rp.position.x,rp.position.y,rp.position.z,rp.rotation.y,c.large,c.ride,t);
        if(m?.ride) {
          rp.dragonPose=m;
          this.seated.add(rp);
        }
      } else if(Math.hypot(pos.x-c.x,pos.z-c.z)<48) {
        put(c.x,c.y-.5,c.z);
        eggModel(this.box,t);
      }
    }
    // A local submit can finish synchronously. Still send at most one request per scan.
    let sent=active && !state.finds?.thunder && !q.pending && this.collectTimber(world,pos);
    let rainbows=0, meteors=0, curtains=0;
    for(const {p,d,motion,read} of near.sort((a,b)=>a.d-b.d)) {
      const {kind,x,y,z}=p;
      if(kind==='aurora' && (d>30 || ++curtains>1)) continue;
      if(kind==='bow' && ++rainbows>2 || kind==='meteor' && ++meteors>3) continue;
      const previous=state.finds?.[kind];
      const eligible=canFind(p,previous,state.finds);
      const distant=kind==='falls'||kind==='bow'||kind==='meteor';
      if((d<42 || distant) && this.view.includes(p,d)) {
        this.x=x; this.y=y+.5; this.z=z;
        // All landscape probes are contained in their generating chunk.
        this.readSite=read;
        if(d<42) {
          this.decorating=kind==='elder'||kind==='bones'||kind==='isle';
          landscape(p,t,clock,this);
          this.decorating=false;
        }
        if(d<34 || distant) drawScene(this.box,p,t,clock,eligible?undefined:previous,this,motion);
        this.readSite=null;
      }
      if(kind==='bones') continue;
      this.visible.add(kind);
      if(!active) continue;
      const bless=kind==='deer' && performance.now()>=this.deerReady;
      const claim=eligible && book[kind] && !sent && !q.pending && landed(kind,clock);
      if(!(bless || claim) || !reachable(p,pos) || !unobstructed(p,pos,this.blockId)) continue;
      if(bless) {
        const now=performance.now();
        player.deerUntil=now+15000;
        this.deerReady=now+60000;
        q.hud.showToast('白鹿祝福 · 15 秒内移速提高 20%',2600);
      }
      if(claim) sent=this.submitSite(p);
    }
    for(const mesh of this.batches) if (mesh.count) {
      mesh.visible=true;
      uploadPrefix(mesh.geometry.attributes.fade,mesh.count);
      uploadPrefix(mesh.instanceMatrix,mesh.count);
      uploadPrefix(mesh.instanceColor,mesh.count);
    }
  }
}
